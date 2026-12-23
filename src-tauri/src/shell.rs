use crate::workspace::{err, Result, Workspace};
use std::{
    io::{BufRead, BufReader, Read},
    path::PathBuf,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{ipc::Channel, State};
#[derive(Default)]
pub struct Shell(pub Mutex<Option<u32>>);
#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const HIDDEN: u32 = 0x08000000;
#[cfg(windows)]
fn system(name: &str) -> PathBuf {
    PathBuf::from(std::env::var_os("SystemRoot").unwrap_or("C:\\Windows".into()))
        .join("System32")
        .join(name)
}
impl Shell {
    pub fn stop(&self) {
        if let Some(pid) = self.0.lock().unwrap().as_ref() {
            #[cfg(target_os = "macos")]
            if *pid > 1 {
                // Each command has its own process group.
                unsafe {
                    libc::killpg(*pid as i32, libc::SIGKILL);
                }
            }
            #[cfg(windows)]
            let _ = Command::new(system("taskkill.exe"))
                .args(["/F", "/T", "/PID", &pid.to_string()])
                .creation_flags(HIDDEN)
                .output();
        }
    }
}
#[tauri::command]
pub fn stop_shell(shell: State<Shell>) {
    shell.stop()
}
fn reader(
    pipe: impl Read + Send + 'static,
    channel: Channel<String>,
    size: Arc<AtomicUsize>,
) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        let mut buf = BufReader::new(pipe);
        let mut bytes = Vec::new();
        loop {
            bytes.clear();
            let Ok(n) = buf.by_ref().take(16384).read_until(b'\n', &mut bytes) else {
                break;
            };
            if n == 0 {
                break;
            }
            if size.fetch_add(n, Ordering::Relaxed) < 2_000_000 {
                let _ = channel.send(String::from_utf8_lossy(&bytes).to_string());
            }
        }
    })
}
#[tauri::command]
pub async fn execute(
    root: String,
    command: String,
    on_output: Channel<String>,
    state: State<'_, Workspace>,
    shell: State<'_, Shell>,
) -> Result<i32> {
    let dir = state.path(&root)?;
    run(dir, command, on_output, &shell).await
}

async fn run(
    dir: PathBuf,
    command: String,
    on_output: Channel<String>,
    shell: &Shell,
) -> Result<i32> {
    let mut child = {
        let mut pid = shell.0.lock().unwrap();
        if pid.is_some() {
            return Err("Уже выполняется команда".into());
        }
        #[cfg(windows)]
        let mut ps = Command::new(system("WindowsPowerShell\\v1.0\\powershell.exe"));
        #[cfg(windows)]
        ps.args(["-NoLogo","-NoProfile","-NonInteractive","-Command",
            &format!("[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding;\n{command}\nif (!$?) {{ exit 1 }}")])
            .creation_flags(HIDDEN);
        #[cfg(target_os = "macos")]
        let mut ps = {
            use std::os::unix::process::CommandExt;
            let mut zsh = Command::new("/bin/zsh");
            zsh.process_group(0).args(["-f", "-c", &command]);
            zsh
        };
        let child = ps
            .current_dir(dir)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(err)?;
        *pid = Some(child.id());
        child
    };
    let count = Arc::new(AtomicUsize::new(0));
    let out = reader(
        child.stdout.take().unwrap(),
        on_output.clone(),
        count.clone(),
    );
    let errors = reader(
        child.stderr.take().unwrap(),
        on_output.clone(),
        count.clone(),
    );
    let result = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Ok(s.code().unwrap_or(-1)),
            Err(e) => break Err(err(e)),
            _ => tokio::time::sleep(Duration::from_millis(50)).await,
        }
    };
    shell.0.lock().unwrap().take();
    for _ in 0..10 {
        if out.is_finished() && errors.is_finished() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    if count.load(Ordering::Relaxed) > 2_000_000 {
        let _ = on_output.send("\nВывод ограничен 2 МБ.".into());
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn terminal_uses_project_directory_and_unicode() {
        let project = tempfile::tempdir().unwrap();
        std::fs::write(project.path().join("sample.txt"), "Ответ из проекта").unwrap();
        let shell = Shell::default();
        let result = Arc::new(Mutex::new(String::new()));
        let data = result.clone();
        let channel = Channel::new(move |payload| {
            if let tauri::ipc::InvokeResponseBody::Json(raw) = payload {
                data.lock()
                    .unwrap()
                    .push_str(&serde_json::from_str::<String>(&raw).unwrap());
            }
            Ok(())
        });
        let code = tauri::async_runtime::block_on(run(
            project.path().to_owned(),
            if cfg!(windows) {
                "Get-Content -Encoding UTF8 -LiteralPath sample.txt"
            } else {
                "cat sample.txt"
            }
            .into(),
            channel,
            &shell,
        ))
        .unwrap();
        assert_eq!(code, 0);
        assert_eq!(result.lock().unwrap().trim(), "Ответ из проекта");
        assert!(shell.0.lock().unwrap().is_none());
    }
}
