//! Per-machine configuration and XDG/OS application directories.

use std::path::{Path, PathBuf};

use chrono::Utc;
use sonatyr_core::fs_util::{read_json, write_json_atomic};
use sonatyr_core::models::{MachineConfig, RecentProject};

const APP_DIR_NAME: &str = "sonatyr";
const CONFIG_FILE_NAME: &str = "config.json";
const DEFAULT_SF2_NAME: &str = "default_piano.sf2";
const MAX_RECENTS: usize = 12;

#[derive(Clone, Debug)]
pub struct AppDirs {
    pub config_dir: PathBuf,
    pub config_file: PathBuf,
    pub assets_dir: PathBuf,
    pub builtin_sf2: PathBuf,
}

impl AppDirs {
    pub fn new(data_dir: impl Into<PathBuf>, config_dir: impl Into<PathBuf>) -> Self {
        let data_dir = data_dir.into();
        let config_dir = config_dir.into();
        let assets_dir = data_dir.join("assets");
        let builtin_sf2 = assets_dir.join(DEFAULT_SF2_NAME);
        let config_file = config_dir.join(CONFIG_FILE_NAME);
        Self {
            config_dir,
            config_file,
            assets_dir,
            builtin_sf2,
        }
    }

    pub fn default_location() -> Self {
        let config_dir = if cfg!(target_os = "windows") {
            std::env::var_os("APPDATA")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("."))
                .join(APP_DIR_NAME)
        } else if cfg!(target_os = "macos") {
            std::env::var_os("HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("."))
                .join("Library/Application Support")
                .join(APP_DIR_NAME)
        } else {
            std::env::var_os("XDG_CONFIG_HOME")
                .map(PathBuf::from)
                .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
                .unwrap_or_else(|| PathBuf::from("."))
                .join(APP_DIR_NAME)
        };

        let data_dir = if cfg!(target_os = "windows") {
            std::env::var_os("LOCALAPPDATA")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("."))
                .join(APP_DIR_NAME)
        } else if cfg!(target_os = "macos") {
            config_dir.clone()
        } else {
            std::env::var_os("XDG_DATA_HOME")
                .map(PathBuf::from)
                .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
                .unwrap_or_else(|| PathBuf::from("."))
                .join(APP_DIR_NAME)
        };

        Self::new(data_dir, config_dir)
    }

    pub fn ensure_dirs(&self) -> Result<(), String> {
        std::fs::create_dir_all(&self.config_dir)
            .map_err(|e| format!("Could not create config directory: {e}"))?;
        std::fs::create_dir_all(&self.assets_dir)
            .map_err(|e| format!("Could not create assets directory: {e}"))?;
        Ok(())
    }
}

pub fn load_config(dirs: &AppDirs) -> MachineConfig {
    if dirs.config_file.is_file() {
        read_json::<MachineConfig>(&dirs.config_file).unwrap_or_default()
    } else {
        MachineConfig::default()
    }
}

pub fn save_config(dirs: &AppDirs, config: &MachineConfig) -> Result<(), String> {
    write_json_atomic(&dirs.config_file, config)
}

pub fn record_recent_project(config: &mut MachineConfig, path: &Path, name: &str) {
    let path_str = path.to_string_lossy().into_owned();
    config.recent_projects.retain(|r| r.path != path_str);
    config.recent_projects.insert(
        0,
        RecentProject {
            path: path_str,
            name: name.to_string(),
            last_opened_at: Utc::now().to_rfc3339(),
        },
    );
    config.recent_projects.truncate(MAX_RECENTS);
}

pub fn remove_recent_project(config: &mut MachineConfig, path: &str) {
    config.recent_projects.retain(|r| r.path != path);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_round_trip_and_recents() {
        let dir = tempfile::tempdir().unwrap();
        let dirs = AppDirs::new(dir.path().join("data"), dir.path().join("conf"));
        dirs.ensure_dirs().unwrap();
        let mut cfg = load_config(&dirs);
        assert!(cfg.recent_projects.is_empty());

        record_recent_project(&mut cfg, Path::new("/games/alpha"), "Alpha");
        record_recent_project(&mut cfg, Path::new("/games/beta"), "Beta");
        record_recent_project(&mut cfg, Path::new("/games/alpha"), "Alpha Remastered");
        assert_eq!(cfg.recent_projects.len(), 2);
        assert_eq!(cfg.recent_projects[0].name, "Alpha Remastered");

        save_config(&dirs, &cfg).unwrap();
        let reloaded = load_config(&dirs);
        assert_eq!(reloaded.recent_projects.len(), 2);

        let mut edited = reloaded;
        remove_recent_project(&mut edited, "/games/alpha");
        assert_eq!(edited.recent_projects.len(), 1);
        assert_eq!(edited.recent_projects[0].name, "Beta");
    }

    #[test]
    fn recents_are_capped_at_limit() {
        let mut cfg = MachineConfig::default();
        for i in 0..20 {
            record_recent_project(&mut cfg, Path::new(&format!("/g/{i}")), &format!("Game {i}"));
        }
        assert_eq!(cfg.recent_projects.len(), MAX_RECENTS);
        assert_eq!(cfg.recent_projects[0].name, "Game 19");
    }
}
