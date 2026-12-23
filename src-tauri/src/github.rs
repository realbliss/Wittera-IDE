use crate::workspace::{atomic, err, Result, Workspace};
use std::{
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, Manager, State};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "macos")]
fn gh_bin() -> PathBuf {
    if let Ok(path) = std::env::current_exe() {
        let tool = path.with_file_name("gh");
        if tool.is_file() {
            return tool;
        }
    }
    "gh".into()
}
#[cfg(windows)]
fn gh_bin() -> PathBuf {
    let file = std::env::current_exe().unwrap().with_file_name("gh.exe");
    if file.exists() {
        return file;
    }
    #[cfg(debug_assertions)]
    {
        let dev = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.tools/github/bin/gh.exe");
        if dev.exists() {
            return dev;
        }
    }
    "gh.exe".into()
}
fn process(dir: &Path, gh: bool) -> Command {
    let bin = gh_bin();
    let mut c = Command::new(if gh {
        bin.clone()
    } else {
        PathBuf::from("git")
    });
    #[cfg(windows)]
    c.creation_flags(0x08000000);
    c.current_dir(dir)
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GH_NO_EXTENSION_UPDATE_NOTIFIER", "1")
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_COLOR", "1")
        .env("GH_HOST", "github.com")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "Never")
        .env("GH_PAGER", "cat")
        .env("GIT_PAGER", "cat")
        .env_remove("GH_DEBUG")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if !gh {
        c.env("WITTERA_GH", bin.to_string_lossy().replace('\\', "/"));
        c.args([
            "--literal-pathspecs",
            "-c",
            "core.quotepath=false",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "color.ui=false",
            "-c",
            "credential.https://github.com.helper=",
            "-c",
            r#"credential.https://github.com.helper=!"$WITTERA_GH" auth git-credential"#,
        ]);
    }
    c
}
fn collect(mut cmd: Command, progress: Option<Channel<String>>) -> Result<String> {
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Проверьте установку Git и GitHub CLI · {e}"))?;
    let out = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let stdout = thread::spawn(move || {
        let mut data = vec![];
        let _ = out.take(3_000_000).read_to_end(&mut data);
        String::from_utf8_lossy(&data).into_owned()
    });
    let errors = thread::spawn(move || {
        let mut data = String::new();
        for line in BufReader::new(stderr).lines().map_while(|r| r.ok()) {
            if data.len() < 8000 {
                data.push_str(&line);
                data.push('\n')
            }
            if let Some(channel) = &progress {
                let _ = channel.send(line);
            }
        }
        data
    });
    let start = Instant::now();
    loop {
        if let Some(status) = child.try_wait().map_err(err)? {
            let text = stdout.join().unwrap_or_default();
            let log = errors.join().unwrap_or_default();
            if !status.success() {
                return Err(if log.is_empty() {
                    format!("Команда не выполнена · {text}")
                } else {
                    log
                });
            }
            return Ok(text.trim_end_matches(['\r', '\n']).to_string());
        }
        if start.elapsed() > Duration::from_secs(900) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Истекло время выполнения".into());
        }
        thread::sleep(Duration::from_millis(40));
    }
}
fn valid_repo(s: &str) -> bool {
    let parts = s.split('/').collect::<Vec<_>>();
    parts.len() == 2
        && parts.iter().all(|p| {
            !p.is_empty()
                && !p.starts_with('-')
                && *p != "."
                && *p != ".."
                && p.bytes()
                    .all(|x| x.is_ascii_alphanumeric() || b"._-".contains(&x))
        })
}
fn exec(
    dir: &Path,
    action: &str,
    values: &[String],
    progress: Option<Channel<String>>,
) -> Result<String> {
    let get = |idx| values.get(idx).map(String::as_str).unwrap_or("");
    let a = get(0);
    let b = get(1);
    let d = get(2);
    let num = a.parse::<u64>().is_ok_and(|n| n > 0);
    let branch = !a.is_empty() && !a.starts_with('-') && !a.contains(char::is_whitespace);
    let file = !a.is_empty()
        && !a.contains('\\')
        && !a.contains(':')
        && a.split('/').all(|c| !matches!(c, "" | "." | ".."));
    let git = |args: &[&str]| {
        let mut cmd = process(dir, false);
        cmd.args(args);
        collect(cmd, None)
    };
    let gh = |args: &[&str]| {
        let mut cmd = process(dir, true);
        cmd.args(args);
        collect(cmd, None)
    };
    if matches!(
        action,
        "commit"
            | "stage"
            | "unstage"
            | "publish"
            | "pull"
            | "push"
            | "switch"
            | "newBranch"
            | "prCheckout"
    ) && !git(&["rev-parse", "--show-prefix"])?.is_empty()
    {
        return Err("Для этой операции откройте корневую папку репозитория".into());
    }
    match action {
        "account" => gh(&["api", "user", "--jq", ".login"]),
        "login" => {
            let mut cmd = process(dir, true);
            cmd.args([
                "auth",
                "login",
                "--hostname",
                "github.com",
                "--git-protocol",
                "https",
                "--web",
                "--skip-ssh-key",
            ]);
            collect(cmd, progress)
        }
        "repos" => gh(&[
            "api",
            "user/repos?per_page=100&sort=pushed",
            "--jq",
            "[.[]|{name:.full_name,private}]",
        ]),
        "init" => git(&["init", "-b", "main"]),
        "publish" if valid_repo(&format!("user/{a}")) => {
            git(&["rev-parse", "--verify", "HEAD"])
                .map_err(|_| "Сначала создайте первый коммит")?;
            if git(&["remote", "get-url", "origin"]).is_ok() {
                return Err("У проекта уже есть origin".into());
            }
            gh(&[
                "repo",
                "create",
                a,
                if b == "public" {
                    "--public"
                } else {
                    "--private"
                },
                "--source=.",
                "--remote=origin",
                "--push",
            ])
        }
        "repo" => gh(&[
            "repo",
            "view",
            "--json",
            "nameWithOwner,defaultBranchRef,url",
        ]),
        "branches" => git(&["branch", "--format=%(refname:short)"]),
        "log" => git(&["log", "-40", "--pretty=format:%h  %s  ·  %an, %ar"]),
        "switch" if branch => git(&["switch", a]),
        "newBranch" if branch => git(&["switch", "-c", a]),
        "diff" if file => git(&["diff", "--no-ext-diff", "--no-textconv", "--", a]),
        "cached" if file => git(&[
            "diff",
            "--cached",
            "--no-ext-diff",
            "--no-textconv",
            "--",
            a,
        ]),
        "stage" if file => git(&["add", "--", a]),
        "unstage" if file => git(&["reset", "--", a]),
        "commit" if !a.trim().is_empty() => git(&["commit", "-m", a]),
        "fetch" => git(&["fetch", "origin"]),
        "pull" => git(&["pull", "--ff-only", "origin"]),
        "push" => git(&["push", "-u", "origin", "HEAD"]),
        "prs" => gh(&[
            "pr",
            "list",
            "--limit",
            "80",
            "--json",
            "number,title,author,headRefName,baseRefName,isDraft",
        ]),
        "pr" if num => gh(&[
            "pr",
            "view",
            a,
            "--json",
            "title,body,comments,headRefName,baseRefName,url,mergeable,headRefOid",
        ]),
        "prDiff" if num => gh(&["pr", "diff", a, "--color", "never"]),
        "prCheckout" if num => gh(&["pr", "checkout", a]),
        "prCreate" if !a.trim().is_empty() && !d.trim().is_empty() => {
            let head = git(&["branch", "--show-current"])?;
            if head.is_empty() || head == d {
                return Err(
                    "Выберите отдельную ветку для изменений и отправьте её в origin".into(),
                );
            }
            gh(&[
                "pr", "create", "--head", &head, "--base", d, "--title", a, "--body", b,
            ])
        }
        "merge" if num && b.len() == 40 && b.bytes().all(|c| c.is_ascii_hexdigit()) => {
            gh(&["pr", "merge", a, "--squash", "--match-head-commit", b])
        }
        "issues" => gh(&[
            "issue",
            "list",
            "--limit",
            "80",
            "--json",
            "number,title,author,labels",
        ]),
        "issue" if num => gh(&["issue", "view", a, "--json", "title,body,comments,url"]),
        "issueCreate" if !a.trim().is_empty() => {
            gh(&["issue", "create", "--title", a, "--body", b])
        }
        "issueClose" if num => gh(&["issue", "close", a]),
        "comment" if num && !b.is_empty() => gh(&[
            if d == "pr" { "pr" } else { "issue" },
            "comment",
            a,
            "--body",
            b,
        ]),
        "runs" => gh(&[
            "run",
            "list",
            "--limit",
            "40",
            "--json",
            "databaseId,displayTitle,status,conclusion,workflowName,headBranch",
        ]),
        "run" if num => gh(&[
            "run",
            "view",
            a,
            "--json",
            "displayTitle,status,conclusion,jobs,url",
        ]),
        "rerun" if num => gh(&["run", "rerun", a, "--failed"]),
        _ => Err("Проверьте параметры операции GitHub".into()),
    }
}
#[tauri::command]
pub async fn github(
    root: String,
    action: String,
    values: Vec<String>,
    progress: Channel<String>,
    state: State<'_, Workspace>,
) -> Result<String> {
    let dir = state.path(&root)?;
    tauri::async_runtime::spawn_blocking(move || exec(&dir, &action, &values, Some(progress)))
        .await
        .map_err(err)?
}
#[tauri::command]
pub async fn clone_repo(
    repo: String,
    state: State<'_, Workspace>,
    app: tauri::AppHandle,
) -> Result<Option<String>> {
    if !valid_repo(&repo) {
        return Err("Укажите владельца и имя в формате owner/repo".into());
    }
    let Some(parent) = rfd::AsyncFileDialog::new()
        .set_title("Где создать копию репозитория?")
        .pick_folder()
        .await
    else {
        return Ok(None);
    };
    let name = repo.split('/').next_back().unwrap().to_string();
    let target = parent.path().join(&name);
    if target.exists() {
        return Err("Папка с таким именем уже существует".into());
    }
    let dir = parent.path().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let mut c = process(&dir, false);
        c.args([
            "clone",
            "--",
            &format!("https://github.com/{repo}.git"),
            &name,
        ]);
        collect(c, None)
    })
    .await
    .map_err(err)??;
    let path = target.to_string_lossy().to_string();
    atomic(
        &app.path()
            .app_local_data_dir()
            .map_err(err)?
            .join("workspace.txt"),
        &path,
        false,
    )?;
    *state.0.lock().unwrap() = target;
    Ok(Some(path))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validate_input() {
        assert!(valid_repo("user/test-repo"));
        for bad in [
            "-a/b",
            "a/..",
            "repo",
            "user/../../bad",
            "user/name?",
            "user/abc\\def",
        ] {
            assert!(!valid_repo(bad))
        }
        assert!(exec(Path::new("."), "prDiff", &["--help".into()], None).is_err());
    }
    #[test]
    fn change_index_and_branch() {
        let folder = tempfile::tempdir().unwrap();
        let dir = folder.path();
        let call = |action: &str, arg: &str| exec(dir, action, &[arg.into()], None).unwrap();
        call("init", "");
        for (k, v) in [
            ("user.email", "test@example.invalid"),
            ("user.name", "Test"),
            ("commit.gpgsign", "false"),
            ("core.hooksPath", "disabled"),
        ] {
            assert!(Command::new("git")
                .current_dir(dir)
                .args(["config", "--local", k, v])
                .status()
                .unwrap()
                .success());
        }
        let name = "a b.txt";
        std::fs::write(dir.join(name), "first").unwrap();
        call("stage", name);
        assert!(call("cached", name).contains("+first"));
        call("unstage", name);
        assert_eq!(call("cached", name), "");
        call("stage", name);
        call("commit", "first commit");
        call("newBranch", "feature/test");
        assert!(call("branches", "").contains("feature/test"));
        call("switch", "main");
        assert!(call("log", "").contains("first commit"));
    }
}
