//! File access for the UI, confined to the vault folder the user picked.
//! The UI only ever passes paths relative to that folder; anything that
//! could escape it ("..", absolute paths, drive letters) is refused.

use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::thread::sleep;
use std::time::Duration;

use tauri::State;

#[derive(Default)]
pub struct VaultRoot(Mutex<Option<PathBuf>>);

type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Validate a vault-relative path ("entries/x.jenc") and join it to the root.
pub fn resolve(root: &Path, rel: &str) -> Res<PathBuf> {
    if rel.is_empty() || rel.contains('\\') || rel.contains('\0') || rel.contains(':') {
        return Err(format!("Unsafe vault path: {rel}"));
    }
    let p = Path::new(rel);
    let mut out = root.to_path_buf();
    for c in p.components() {
        match c {
            Component::Normal(seg) => out.push(seg),
            _ => return Err(format!("Unsafe vault path: {rel}")),
        }
    }
    if rel.split('/').any(|s| s.is_empty() || s == "." || s == "..") {
        return Err(format!("Unsafe vault path: {rel}"));
    }
    Ok(out)
}

fn root(state: &State<VaultRoot>) -> Res<PathBuf> {
    state.0.lock().map_err(err)?.clone().ok_or_else(|| "No journal folder selected".to_string())
}

/// Sync clients (OneDrive) briefly lock files; retry a few times.
fn with_retry<T>(mut f: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    let mut delay = 25;
    for _ in 0..6 {
        match f() {
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
                sleep(Duration::from_millis(delay));
                delay *= 2;
            }
            other => return other,
        }
    }
    f()
}

pub fn write_atomic(target: &Path, text: &str) -> std::io::Result<()> {
    let mut suffix = [0u8; 8];
    getrandom::fill(&mut suffix).map_err(|e| std::io::Error::other(e.to_string()))?;
    let hex: String = suffix.iter().map(|b| format!("{b:02x}")).collect();
    let mut tmp = target.as_os_str().to_owned();
    tmp.push(format!(".{hex}.tmp"));
    let tmp = PathBuf::from(tmp);
    {
        let mut f = fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()?;
    }
    // std::fs::rename replaces the target atomically on Windows and Unix.
    let res = with_retry(|| fs::rename(&tmp, target));
    if res.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    res
}

#[tauri::command]
pub fn vault_set_root(state: State<VaultRoot>, path: String) -> Res<()> {
    let p = fs::canonicalize(&path).map_err(|e| format!("Can't open folder: {e}"))?;
    if !p.is_dir() {
        return Err("Not a folder".into());
    }
    *state.0.lock().map_err(err)? = Some(p);
    Ok(())
}

#[tauri::command]
pub fn vault_clear_root(state: State<VaultRoot>) -> Res<()> {
    *state.0.lock().map_err(err)? = None;
    Ok(())
}

#[tauri::command]
pub fn vault_read_text(state: State<VaultRoot>, path: String) -> Res<String> {
    let p = resolve(&root(&state)?, &path)?;
    with_retry(|| fs::read_to_string(&p)).map_err(err)
}

#[tauri::command]
pub fn vault_write_text_atomic(state: State<VaultRoot>, path: String, text: String) -> Res<()> {
    let p = resolve(&root(&state)?, &path)?;
    write_atomic(&p, &text).map_err(err)
}

#[tauri::command]
pub fn vault_list(state: State<VaultRoot>, dir: String) -> Res<Vec<String>> {
    let p = resolve(&root(&state)?, &dir)?;
    let rd = match fs::read_dir(&p) {
        Ok(rd) => rd,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(err(e)),
    };
    let mut names = vec![];
    for entry in rd {
        let entry = entry.map_err(err)?;
        if entry.file_type().map_err(err)?.is_file() {
            if let Some(name) = entry.file_name().to_str() {
                names.push(name.to_string());
            }
        }
    }
    Ok(names)
}

#[tauri::command]
pub fn vault_remove(state: State<VaultRoot>, path: String) -> Res<()> {
    let p = resolve(&root(&state)?, &path)?;
    match with_retry(|| fs::remove_file(&p)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(err(e)),
        _ => Ok(()),
    }
}

#[tauri::command]
pub fn vault_exists(state: State<VaultRoot>, path: String) -> Res<bool> {
    Ok(resolve(&root(&state)?, &path)?.exists())
}

#[tauri::command]
pub fn vault_mkdirp(state: State<VaultRoot>, dir: String) -> Res<()> {
    fs::create_dir_all(resolve(&root(&state)?, &dir)?).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_rejects_escapes() {
        let root = Path::new("vault-root");
        for bad in ["", "../x", "/etc/passwd", "a/../../b", "C:/x", "a\\b", "a//b", "./a", "a/.."] {
            assert!(resolve(root, bad).is_err(), "{bad} should be rejected");
        }
        assert_eq!(resolve(root, "entries/a.jenc").unwrap(), root.join("entries").join("a.jenc"));
    }

    #[test]
    fn atomic_write_replaces_and_cleans_up() {
        let dir = std::env::temp_dir().join(format!("journal-fs-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.jenc");
        write_atomic(&f, "one").unwrap();
        write_atomic(&f, "two").unwrap();
        assert_eq!(fs::read_to_string(&f).unwrap(), "two");
        let names: Vec<_> = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(names.len(), 1);
        fs::remove_dir_all(&dir).unwrap();
    }
}
