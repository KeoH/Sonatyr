//! Optional integration with Atelyr's `.atelyr/assets-meta.json`.
//!
//! Matches Atelyr's exact PascalCase `status` schema (`"Placeholder"` / `"Final"`)
//! and preserves any unknown/extra JSON fields when updating records.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::fs_util::write_json_atomic;
use crate::models::{AtelyrAssetStatus, AtelyrSyncSummary};

pub const ATELYR_DIR: &str = ".atelyr";
pub const ASSETS_META_FILE: &str = "assets-meta.json";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AtelyrAssetRecord {
    #[serde(default)]
    pub status: AtelyrAssetStatus,
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AtelyrAssetsMetaFile {
    #[serde(default)]
    pub assets: BTreeMap<String, AtelyrAssetRecord>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

pub fn atelyr_meta_path(game_root: &Path) -> PathBuf {
    game_root.join(ATELYR_DIR).join(ASSETS_META_FILE)
}

/// Returns `true` when the game folder contains an Atelyr `.atelyr/` directory.
pub fn has_atelyr_workspace(game_root: &Path) -> bool {
    game_root.join(ATELYR_DIR).is_dir()
}

fn normalize_dir_prefix(export_dir: &str) -> String {
    let trimmed = export_dir.replace('\\', "/");
    let trimmed = trimmed.trim().trim_start_matches("./").trim_matches('/');
    if trimmed.is_empty() {
        String::new()
    } else {
        format!("{trimmed}/")
    }
}

fn is_audio_asset_ext(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("wav") | Some("ogg") | Some("mp3") | Some("mid") | Some("midi")
    )
}

fn is_syncable_export_file(path: &Path) -> bool {
    if is_audio_asset_ext(path) {
        return true;
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    name == "manifest.json" || name.ends_with(".soundbank.json")
}

fn to_posix_rel_under(game_root: &Path, candidate: &Path) -> Option<String> {
    let rel = if candidate.is_absolute() {
        candidate.strip_prefix(game_root).ok()?
    } else {
        candidate
    };
    let mut parts = Vec::new();
    for comp in rel.components() {
        match comp {
            std::path::Component::Normal(s) => parts.push(s.to_string_lossy().into_owned()),
            std::path::Component::CurDir => {}
            _ => return None,
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

fn read_meta_file(path: &Path) -> AtelyrAssetsMetaFile {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<AtelyrAssetsMetaFile>(&raw).ok())
        .unwrap_or_default()
}

/// Inspects `.atelyr/assets-meta.json` and counts tracked audio assets inside `export_dir`.
pub fn inspect_atelyr_audio(game_root: &Path, export_dir: &str) -> AtelyrSyncSummary {
    let meta_path = atelyr_meta_path(game_root);
    let has_atelyr = has_atelyr_workspace(game_root);
    if !has_atelyr {
        return AtelyrSyncSummary {
            has_atelyr: false,
            meta_path: meta_path.to_string_lossy().into_owned(),
            tracked_audio_count: 0,
            placeholder_count: 0,
            final_count: 0,
        };
    }

    let prefix = normalize_dir_prefix(export_dir);
    let meta = read_meta_file(&meta_path);
    let mut tracked_audio_count = 0usize;
    let mut placeholder_count = 0usize;
    let mut final_count = 0usize;

    for (key, rec) in &meta.assets {
        let norm_key = key.replace('\\', "/");
        let norm_key = norm_key.trim_start_matches("./");
        let matches = if prefix.is_empty() {
            is_syncable_export_file(Path::new(norm_key))
        } else {
            norm_key.starts_with(&prefix) && is_syncable_export_file(Path::new(norm_key))
        };
        if !matches {
            continue;
        }
        tracked_audio_count += 1;
        match rec.status {
            AtelyrAssetStatus::Placeholder => placeholder_count += 1,
            AtelyrAssetStatus::Final => final_count += 1,
        }
    }

    AtelyrSyncSummary {
        has_atelyr: true,
        meta_path: meta_path.to_string_lossy().into_owned(),
        tracked_audio_count,
        placeholder_count,
        final_count,
    }
}

/// Updates `.atelyr/assets-meta.json` entries for `exported_paths` to `status`.
/// Returns `Ok(0)` without creating `.atelyr/` if the project does not use Atelyr.
pub fn mark_exported_assets(
    game_root: &Path,
    exported_paths: &[String],
    status: AtelyrAssetStatus,
) -> Result<usize, String> {
    if !has_atelyr_workspace(game_root) {
        return Ok(0);
    }

    let meta_path = atelyr_meta_path(game_root);
    let mut meta = read_meta_file(&meta_path);
    let canonical_root = game_root.canonicalize().ok();
    let mut updated = 0usize;

    for raw in exported_paths {
        let p = Path::new(raw);
        let rel = to_posix_rel_under(game_root, p).or_else(|| {
            let root = canonical_root.as_ref()?;
            let cand = p.canonicalize().ok()?;
            to_posix_rel_under(root, &cand)
        });
        let Some(key) = rel else {
            continue;
        };
        let entry = meta.assets.entry(key).or_default();
        entry.status = status;
        updated += 1;
    }

    if updated > 0 {
        write_json_atomic(&meta_path, &meta)?;
    }
    Ok(updated)
}

fn collect_export_files(dir: &Path, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_export_files(&path, out);
        } else if path.is_file() && is_syncable_export_file(&path) {
            out.push(path.to_string_lossy().into_owned());
        }
    }
}

/// Scans `game_root.join(export_dir)` for exported audio/manifest files and marks them in Atelyr.
pub fn sync_export_dir(
    game_root: &Path,
    export_dir: &str,
    status: AtelyrAssetStatus,
) -> Result<usize, String> {
    if !has_atelyr_workspace(game_root) {
        return Ok(0);
    }
    let dir = game_root.join(export_dir);
    if !dir.is_dir() {
        return Ok(0);
    }
    let mut files = Vec::new();
    collect_export_files(&dir, &mut files);
    files.sort();
    mark_exported_assets(game_root, &files, status)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noop_when_atelyr_dir_is_missing() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("assets/audio/main.wav");
        let updated =
            mark_exported_assets(dir.path(), &[file.to_string_lossy().into_owned()], AtelyrAssetStatus::Final)
                .unwrap();
        assert_eq!(updated, 0);
        assert!(!dir.path().join(".atelyr").exists());

        let summary = inspect_atelyr_audio(dir.path(), "assets/audio");
        assert!(!summary.has_atelyr);
        assert_eq!(summary.tracked_audio_count, 0);
    }

    #[test]
    fn preserves_extra_fields_and_updates_status() {
        let dir = tempfile::tempdir().unwrap();
        let atelyr_dir = dir.path().join(".atelyr");
        std::fs::create_dir_all(&atelyr_dir).unwrap();
        let initial = serde_json::json!({
            "version": 1,
            "assets": {
                "assets/audio/music/theme/base.wav": {
                    "status": "Placeholder",
                    "owner": "audio-team",
                    "notes": "temp piano"
                },
                "assets/sprites/hero.png": {
                    "status": "Final"
                }
            }
        });
        write_json_atomic(&atelyr_dir.join(ASSETS_META_FILE), &initial).unwrap();

        let outside = tempfile::tempdir().unwrap();
        let outside_wav = outside.path().join("outside.wav");
        let inside_wav = dir.path().join("assets/audio/music/theme/base.wav");
        let inside_manifest = dir.path().join("assets/audio/music/theme/manifest.json");

        let count = mark_exported_assets(
            dir.path(),
            &[
                inside_wav.to_string_lossy().into_owned(),
                inside_manifest.to_string_lossy().into_owned(),
                outside_wav.to_string_lossy().into_owned(),
            ],
            AtelyrAssetStatus::Final,
        )
        .unwrap();
        assert_eq!(count, 2);

        let raw: serde_json::Value =
            crate::fs_util::read_json(&atelyr_dir.join(ASSETS_META_FILE)).unwrap();
        assert_eq!(raw["version"], 1);
        assert_eq!(
            raw["assets"]["assets/audio/music/theme/base.wav"]["status"],
            "Final"
        );
        assert_eq!(
            raw["assets"]["assets/audio/music/theme/base.wav"]["owner"],
            "audio-team"
        );
        assert_eq!(
            raw["assets"]["assets/audio/music/theme/base.wav"]["notes"],
            "temp piano"
        );
        assert_eq!(
            raw["assets"]["assets/audio/music/theme/manifest.json"]["status"],
            "Final"
        );
        assert_eq!(raw["assets"]["assets/sprites/hero.png"]["status"], "Final");

        let summary = inspect_atelyr_audio(dir.path(), "assets/audio");
        assert!(summary.has_atelyr);
        assert_eq!(summary.tracked_audio_count, 2);
        assert_eq!(summary.final_count, 2);
        assert_eq!(summary.placeholder_count, 0);
    }

    #[test]
    fn sync_export_dir_scans_nested_audio_and_manifests() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(".atelyr")).unwrap();
        let nested = dir.path().join("assets/audio/sfx/jump");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::write(nested.join("jump_01.wav"), b"RIFF").unwrap();
        std::fs::write(nested.join("jump.soundbank.json"), b"{}").unwrap();
        std::fs::write(nested.join("readme.txt"), b"ignore").unwrap();

        let count = sync_export_dir(dir.path(), "assets/audio", AtelyrAssetStatus::Placeholder).unwrap();
        assert_eq!(count, 2);

        let summary = inspect_atelyr_audio(dir.path(), "assets/audio");
        assert_eq!(summary.tracked_audio_count, 2);
        assert_eq!(summary.placeholder_count, 2);
        assert_eq!(summary.final_count, 0);
    }
}
