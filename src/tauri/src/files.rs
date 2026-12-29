//! Files, without knowing what is in them.

use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::Path,
    sync::Mutex,
    thread::sleep,
    time::{Duration, UNIX_EPOCH},
};

use base64::{Engine, prelude::BASE64_STANDARD};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::{
    Dm,
    calls::{Answer, say},
};

/// Everything inside a folder but what is hidden, as `[path from it, stamp]`. The stamp changes when the file does.
pub fn list(folder: &Path) -> Answer {
    fn walk(folder: &Path, inside: &str, found: &mut Vec<Value>) -> io::Result<()> {
        for entry in fs::read_dir(folder.join(inside))? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let path = format!("{inside}{name}");
            if entry.file_type()?.is_dir() {
                walk(folder, &format!("{path}/"), found)?;
            } else if let Ok(stamp) = stamp(&entry.path()) {
                found.push(json!([path, stamp]));
            }
        }
        Ok(())
    }
    let mut found = Vec::new();
    walk(folder, "", &mut found).map_err(say)?;
    Ok(Value::Array(found))
}

/// When it was last changed, in milliseconds, and its size.
pub fn stamp(file: &Path) -> io::Result<String> {
    let about = fs::metadata(file)?;
    let since = about.modified()?.duration_since(UNIX_EPOCH).unwrap_or_default();
    let changed = since.as_secs() as f64 * 1000. + f64::from(since.subsec_nanos()) / 1e6;
    Ok(format!("{changed} {}", about.len()))
}

pub fn folders(folder: &Path) -> Answer {
    let Ok(entries) = fs::read_dir(folder) else { return Ok(json!([])) };
    let names = entries.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.file_name().to_string_lossy().into_owned());
    Ok(names.collect())
}

/// The text of each file, or null when it cannot be read.
pub fn read(paths: &[Value]) -> Value {
    let text = |path: &Value| fs::read(path.as_str()?).ok().map(|bytes| String::from_utf8_lossy(&bytes).into_owned());
    paths.iter().map(text).collect()
}

pub fn base64(file: &Path) -> Answer {
    fs::read(file).map(|bytes| json!(BASE64_STANDARD.encode(bytes))).map_err(say)
}

/// Either the old contents or the new ones, never half a file.
pub fn write_atomically(file: &Path, contents: &[u8]) -> io::Result<()> {
    let folder = file.parent().unwrap_or(file);
    fs::create_dir_all(folder)?;
    let temporary = folder.join(format!(".{}.{}.tmp", file.file_name().unwrap_or_default().to_string_lossy(), std::process::id()));
    let mut handle = File::create(&temporary)?;
    let written = handle.write_all(contents).and_then(|()| handle.sync_all());
    drop(handle);
    let mut result = written;
    if result.is_ok() {
        result = fs::rename(&temporary, file);
        // An antivirus or an editor may be holding the file for an instant.
        for tries in 1..5 {
            if result.is_ok() {
                break;
            }
            sleep(Duration::from_millis(20 * tries));
            result = fs::rename(&temporary, file);
        }
    }
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

/// A new file, which never takes the place of another.
pub fn add(file: &Path, contents: &[u8]) -> io::Result<()> {
    fs::create_dir_all(file.parent().unwrap_or(file))?;
    OpenOptions::new().write(true).create_new(true).open(file)?.write_all(contents)
}

/// Takes away the unfinished writes of a run that ended badly.
pub fn tidy(folder: &Path) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let kind = entry.file_type()?;
        if kind.is_dir() && !name.starts_with('.') {
            tidy(&entry.path())?;
        } else if kind.is_file() && is_leftover(&name) {
            let _ = fs::remove_file(entry.path());
        }
    }
    Ok(())
}

/// Whether it is called as `write_atomically` calls them: `.name.md.1234.tmp`.
fn is_leftover(name: &str) -> bool {
    let Some((file, process)) = name.strip_prefix('.').and_then(|n| n.strip_suffix(".tmp")).and_then(|n| n.rsplit_once('.')) else { return false };
    let ours = [".md", ".yaml", ".yml", ".json"].iter().any(|end| file.len() > end.len() && file.ends_with(end));
    ours && !process.is_empty() && process.bytes().all(|b| b.is_ascii_digit())
}

pub fn hash(contents: &[u8]) -> String {
    Sha256::digest(contents).iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Default)]
pub struct Watchers(Mutex<HashMap<String, RecommendedWatcher>>);

/// Tells the worker whenever something changes in the folder, other than what Git keeps for itself.
pub fn watch(app: &AppHandle, folder: &Path) -> Result<(), String> {
    let (teller, root) = (app.clone(), folder.to_path_buf());
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        let of_git = |path: &std::path::PathBuf| path.strip_prefix(&root).is_ok_and(|inside| inside.starts_with(".git"));
        if event.is_ok_and(|event| event.paths.is_empty() || !event.paths.iter().all(of_git)) {
            teller.state::<Dm>().tell(json!({ "type": "changed", "folder": root }));
        }
    })
    .map_err(say)?;
    watcher.watch(folder, RecursiveMode::Recursive).map_err(say)?;
    app.state::<Watchers>().0.lock().unwrap().insert(folder.to_string_lossy().into_owned(), watcher);
    Ok(())
}

pub fn unwatch(app: &AppHandle, folder: &Path) -> Result<(), String> {
    let watcher = app.state::<Watchers>().0.lock().unwrap().remove(&*folder.to_string_lossy());
    drop(watcher);
    Ok(())
}

pub fn unwatch_all(app: &AppHandle) {
    let watchers = std::mem::take(&mut *app.state::<Watchers>().0.lock().unwrap());
    drop(watchers);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leftovers_are_only_its_own() {
        assert!(is_leftover(".hanul.md.1234.tmp") && is_leftover(".state.json.7.tmp"));
        for name in ["hanul.md", ".hanul.md", ".hanul.md.tmp", ".hanul.md.12a.tmp", ".photo.png.12.tmp", "hanul.md.12.tmp", "..md.1.tmp.md"] {
            assert!(!is_leftover(name), "{name}");
        }
    }

    #[test]
    fn writes_whole_files_and_tidies_up() {
        let folder = std::env::temp_dir().join(format!("seneschal-test-{}", std::process::id()));
        let file = folder.join("a").join("ñ.md");
        write_atomically(&file, b"one").unwrap();
        write_atomically(&file, b"two").unwrap();
        fs::write(folder.join("a").join(".x.md.9.tmp"), "").unwrap();
        tidy(&folder).unwrap();
        assert_eq!(fs::read_dir(folder.join("a")).unwrap().count(), 1);
        assert_eq!(read(&[json!(file), json!("nowhere")]), json!(["two", null]));
        assert_eq!(list(&folder).unwrap()[0][0], "a/ñ.md");
        assert!(add(&file, b"three").is_err());
        fs::remove_dir_all(&folder).unwrap();
    }
}
