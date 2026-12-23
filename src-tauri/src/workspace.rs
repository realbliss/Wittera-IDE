use serde::Serialize;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
};
use tauri::State;
pub type Result<T> = std::result::Result<T, String>;
pub fn err(e: impl ToString) -> String {
    e.to_string()
}
pub struct Workspace(pub Mutex<PathBuf>);
const MAX: u64 = 3 * 1024 * 1024;
#[cfg(windows)]
use std::os::windows::{fs::MetadataExt, process::CommandExt};
fn linked(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(unix)]
    {
        meta.file_type().is_symlink()
    }
}
const IGNORE: &[&str] = &[
    ".git",
    "node_modules",
    ".tools",
    "target",
    ".venv",
    "__pycache__",
    ".next",
    ".idea",
    ".DS_Store",
];
pub fn atomic(path: &Path, text: &str, create: bool) -> Result<()> {
    let mut tmp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("Нет папки")?).map_err(err)?;
    tmp.write_all(text.as_bytes()).map_err(err)?;
    #[cfg(unix)]
    if !create {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = path.symlink_metadata() {
            if linked(&meta) {
                return Err("Замена ссылки запрещена".into());
            }
            tmp.as_file()
                .set_permissions(fs::Permissions::from_mode(
                    meta.permissions().mode() & 0o777,
                ))
                .map_err(err)?;
        }
    }
    tmp.as_file().sync_all().map_err(err)?;
    if create {
        tmp.persist_noclobber(path)
    } else {
        tmp.persist(path)
    }
    .map_err(err)?;
    Ok(())
}
pub fn startup(data: &Path) -> Result<PathBuf> {
    fs::create_dir_all(data).map_err(err)?;
    if let Ok(last) = fs::read_to_string(data.join("workspace.txt")) {
        if Path::new(&last).is_absolute() && Path::new(&last).is_dir() {
            return Ok(PathBuf::from(last));
        }
    }
    let root = data.join("nova-agent");
    if !root.exists() {
        macro_rules! seed {($($file:literal),*)=>{$({
            let path=root.join($file);
            fs::create_dir_all(path.parent().unwrap()).map_err(err)?;
            atomic(&path,include_str!(concat!("../../example/",$file)),true)?;
        })*}}
        seed!(
            "src/agent.ts",
            "src/index.ts",
            "src/tools.ts",
            "src/types.ts",
            "src/providers/client.ts",
            "tests/agent.test.ts",
            "package.json",
            "README.md",
            "tsconfig.json",
            ".gitignore"
        );
    }
    Ok(root)
}
impl Workspace {
    pub fn path(&self, root: &str) -> Result<PathBuf> {
        let p = self.0.lock().unwrap();
        if p.to_string_lossy() != root {
            return Err("Проект уже изменился".into());
        }
        Ok(p.clone())
    }
}
#[tauri::command]
pub fn current(state: State<Workspace>) -> String {
    state.0.lock().unwrap().to_string_lossy().into()
}
#[tauri::command]
pub async fn choose(state: State<'_, Workspace>, app: tauri::AppHandle) -> Result<Option<String>> {
    use tauri::Manager;
    let Some(handle) = rfd::AsyncFileDialog::new()
        .set_title("Открыть папку проекта")
        .pick_folder()
        .await
    else {
        return Ok(None);
    };
    let p = handle.path();
    fs::read_dir(p).map_err(err)?;
    let root = p.to_string_lossy().to_string();
    atomic(
        &app.path()
            .app_local_data_dir()
            .map_err(err)?
            .join("workspace.txt"),
        &root,
        false,
    )?;
    *state.0.lock().unwrap() = p.into();
    Ok(Some(root))
}
fn valid(part: &str) -> bool {
    let stem = part
        .split('.')
        .next()
        .unwrap()
        .trim_end()
        .to_ascii_uppercase();
    !(part.is_empty()
        || part.ends_with(['.', ' '])
        || part
            .chars()
            .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
        || part.eq_ignore_ascii_case(".git")
        || matches!(
            stem.as_str(),
            "CON" | "PRN" | "NUL" | "AUX" | "CONIN$" | "CONOUT$"
        )
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit()))
}
fn resolve(root: &Path, path: &str, parents: bool) -> Result<PathBuf> {
    let mut p = root.to_owned();
    let parts = path.split('/').collect::<Vec<_>>();
    if !parts.iter().all(|v| valid(v)) {
        return Err("Недопустимый путь внутри проекта".into());
    }
    for (i, s) in parts.iter().enumerate() {
        p.push(s);
        match p.symlink_metadata() {
            Ok(meta) if linked(&meta) => {
                return Err("Ссылки и точки подключения не поддерживаются".into())
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if parents && i + 1 < parts.len() {
                    fs::create_dir(&p).map_err(err)?
                }
            }
            Err(e) => return Err(err(e)),
        }
    }
    Ok(p)
}
fn load(p: &Path) -> Result<String> {
    let meta = p.metadata().map_err(err)?;
    if !meta.is_file() || meta.len() > MAX {
        return Err("Нужен текстовый файл до 3 МБ".into());
    }
    let s = fs::read_to_string(p).map_err(|_| "Файл не в кодировке UTF-8")?;
    if s.contains('\0') {
        return Err("Двоичный файл".into());
    }
    Ok(s)
}
#[derive(Serialize)]
pub struct Entry {
    path: String,
    dir: bool,
}
#[tauri::command]
pub fn listing(root: String, path: String, state: State<Workspace>) -> Result<Vec<Entry>> {
    let base = state.path(&root)?;
    let dir = if path.is_empty() {
        base
    } else {
        resolve(&base, &path, false)?
    };
    let mut files = vec![];
    for e in fs::read_dir(dir).map_err(err)?.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !valid(&name) || IGNORE.contains(&name.as_str()) {
            continue;
        }
        let Ok(meta) = e.metadata() else { continue };
        if linked(&meta) {
            continue;
        }
        files.push(Entry {
            path: if path.is_empty() {
                name
            } else {
                format!("{path}/{name}")
            },
            dir: meta.is_dir(),
        })
    }
    files.sort_by_key(|e| (!e.dir, e.path.to_lowercase()));
    Ok(files)
}
#[tauri::command]
pub async fn read_file(root: String, path: String, state: State<'_, Workspace>) -> Result<String> {
    load(&resolve(&state.path(&root)?, &path, false)?)
}
fn save(base: &Path, path: &str, text: &str, expected: Option<String>) -> Result<()> {
    if text.len() > MAX as usize {
        return Err("Файл больше 3 МБ".into());
    }
    let p = resolve(base, path, expected.is_none())?;
    if let Some(old) = expected {
        if load(&p)? != old {
            return Err("Файл изменён на диске. Откройте его заново перед сохранением.".into());
        }
        atomic(&p, text, false)
    } else {
        if p.exists() {
            return Err("Файл уже существует".into());
        }
        atomic(&p, text, true)
    }
}
#[tauri::command]
pub async fn write_file(
    root: String,
    path: String,
    text: String,
    expected: Option<String>,
    state: State<'_, Workspace>,
) -> Result<()> {
    save(&state.path(&root)?, &path, &text, expected)
}
#[derive(Serialize)]
pub struct Hit {
    path: String,
    line: usize,
    preview: String,
}
#[tauri::command]
pub async fn search(
    root: String,
    query: String,
    names: bool,
    state: State<'_, Workspace>,
) -> Result<Vec<Hit>> {
    let base = state.path(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let q = query.to_lowercase();
        let mut hits = vec![];
        let walker = ignore::WalkBuilder::new(&base)
            .hidden(false)
            .follow_links(false)
            .require_git(false)
            .filter_entry(|e| {
                e.depth() == 0
                    || (!IGNORE.contains(&e.file_name().to_string_lossy().as_ref())
                        && e.metadata().is_ok_and(|m| !linked(&m)))
            })
            .build();
        for entry in walker.flatten().take(30000) {
            if hits.len() >= 200 {
                break;
            }
            if !entry.file_type().is_some_and(|t| t.is_file()) {
                continue;
            }
            let path = entry
                .path()
                .strip_prefix(&base)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            if names {
                if path.to_lowercase().contains(&q) {
                    hits.push(Hit {
                        path,
                        line: 1,
                        preview: String::new(),
                    })
                }
            } else if let Ok(s) = load(entry.path()) {
                for (i, line) in s.lines().enumerate() {
                    if line.to_lowercase().contains(&q) {
                        hits.push(Hit {
                            path: path.clone(),
                            line: i + 1,
                            preview: line.trim().chars().take(180).collect(),
                        });
                        if hits.len() >= 200 {
                            break;
                        }
                    }
                }
            }
        }
        hits
    })
    .await
    .map_err(err)
}
#[tauri::command]
pub async fn git_status(root: String, state: State<'_, Workspace>) -> Result<Vec<String>> {
    let base = state.path(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut git = Command::new("git");
        #[cfg(windows)]
        git.creation_flags(0x08000000);
        let out = git
            .current_dir(base)
            .args([
                "--no-optional-locks",
                "-c",
                "core.fsmonitor=false",
                "-c",
                "core.quotepath=false",
                "status",
                "-b",
                "--porcelain=v1",
                "-uall",
                "--no-renames",
                "--",
                ".",
            ])
            .output()
            .map_err(err)?;
        if !out.status.success() {
            return Err("В этой папке нет репозитория Git".into());
        }
        Ok(String::from_utf8_lossy(&out.stdout)
            .lines()
            .take(501)
            .map(str::to_string)
            .collect())
    })
    .await
    .map_err(err)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn confined() {
        for name in [
            "../key",
            "a/../../key",
            "a\\b",
            "D:/p",
            "c:abc",
            "file:stream",
            "CON.txt",
            "../",
            "/.env",
            ".giT/config",
            "sub/.. /escape",
            "",
        ] {
            assert!(resolve(Path::new("."), name, false).is_err(), "{name}")
        }
    }
    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_and_preserves_execute_bits() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let root = tempfile::tempdir().unwrap();
        let p = root.path();
        save(p, "run.sh", "echo a", None).unwrap();
        std::fs::set_permissions(p.join("run.sh"), std::fs::Permissions::from_mode(0o755)).unwrap();
        save(p, "run.sh", "echo b", Some("echo a".into())).unwrap();
        assert_eq!(
            p.join("run.sh").metadata().unwrap().permissions().mode() & 0o777,
            0o755
        );
        symlink(p, p.join("link")).unwrap();
        assert!(resolve(p, "link/run.sh", false).is_err());
    }
    #[test]
    fn conflicts() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        save(p, "src/a", "first", None).unwrap();
        assert!(save(p, "src/a", "dup", None).is_err());
        assert!(save(p, "src/a", "new", Some("old".into())).is_err());
        assert_eq!(load(&p.join("src/a")).unwrap(), "first");
        save(p, "src/a", "тест", Some("first".into())).unwrap();
        assert_eq!(load(&p.join("src/a")).unwrap(), "тест");
    }
}
