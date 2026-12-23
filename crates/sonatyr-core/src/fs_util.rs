//! Filesystem helpers for safe atomic writes.

use std::io::Write;
use std::path::{Path, PathBuf};

/// Writes `bytes` atomically via a sibling temporary file followed by `rename`.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Could not create directory '{}': {e}", parent.display()))?;
        }
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "out".into());
    let tmp: PathBuf = path.with_file_name(format!(".{name}.{}.tmp", std::process::id()));
    let result = (|| -> std::io::Result<()> {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, path)
    })();
    if let Err(e) = result {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Could not write '{}': {e}", path.display()));
    }
    Ok(())
}

/// Serializes `value` as pretty-printed JSON with a trailing newline and writes it atomically.
pub fn write_json_atomic<T: serde::Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let mut json = serde_json::to_string_pretty(value)
        .map_err(|e| format!("Could not serialize JSON for '{}': {e}", path.display()))?;
    json.push('\n');
    atomic_write(path, json.as_bytes())
}

/// Reads and deserializes a JSON file.
pub fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    let text = std::fs::read_to_string(path)
        .map_err(|e| format!("Could not read '{}': {e}", path.display()))?;
    serde_json::from_str(&text)
        .map_err(|e| format!("Invalid JSON in '{}': {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atomic_write_creates_parents_and_leaves_no_tmp() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("nested").join("hello.txt");
        atomic_write(&target, b"sonatyr").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"sonatyr");
        assert_eq!(std::fs::read_dir(target.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn json_round_trip_adds_trailing_newline() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("item.json");
        let val = serde_json::json!({ "hello": "world", "count": 42 });
        write_json_atomic(&target, &val).unwrap();
        let raw = std::fs::read_to_string(&target).unwrap();
        assert!(raw.ends_with('\n'));
        let decoded: serde_json::Value = read_json(&target).unwrap();
        assert_eq!(decoded, val);
    }
}
