//! `.sonatyr/` hidden project workspace manager (modular, Git-friendly JSON).
//!
//! Layout inside a game folder:
//! ```text
//! <game-root>/
//! ├── .sonatyr/
//! │   ├── .gitignore           # ignores .cache/
//! │   ├── project.json         # metadata, export_dir, default BPM/format/SoundFont
//! │   ├── .cache/
//! │   ├── songs/
//! │   │   └── <slug>/
//! │   │       ├── song.json
//! │   │       └── patterns/
//! │   │           └── <pat_id>.json
//! │   └── sfx/                 # reserved for Phase 2 procedural SFX
//! └── <export_dir>/            # user-chosen location for rendered WAV/MP3/OGG
//! ```

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

use chrono::Utc;
use uuid::Uuid;

use crate::fs_util::{atomic_write, read_json, write_json_atomic};
use crate::models::{
    ClipDef, ExportFormat, FolderCheckResult, PatternClef, PatternDocument, PatternNote,
    ProjectConfig, ProjectOverview, SceneDef, SongBundle, SongDocument, SongSummary, StemDef,
    TrackDef, TrackEngine, PATTERN_SCHEMA_VERSION, PROJECT_SCHEMA_VERSION, SONG_SCHEMA_VERSION,
};

pub const SONATYR_DIR: &str = ".sonatyr";
pub const PROJECT_FILE: &str = "project.json";
pub const SONGS_DIR: &str = "songs";
pub const PATTERNS_DIR: &str = "patterns";
pub const SFX_DIR: &str = "sfx";
pub const CACHE_DIR: &str = ".cache";
pub const DEFAULT_EXPORT_DIR: &str = "assets/audio";

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

pub fn sonatyr_dir(game_root: &Path) -> PathBuf {
    game_root.join(SONATYR_DIR)
}

pub fn project_file(game_root: &Path) -> PathBuf {
    sonatyr_dir(game_root).join(PROJECT_FILE)
}

pub fn songs_dir(game_root: &Path) -> PathBuf {
    sonatyr_dir(game_root).join(SONGS_DIR)
}

pub fn song_dir(game_root: &Path, slug: &str) -> Result<PathBuf, String> {
    let safe = validate_slug(slug)?;
    Ok(songs_dir(game_root).join(safe))
}

pub fn has_sonatyr_project(game_root: &Path) -> bool {
    project_file(game_root).is_file()
}

/// Inspects a folder so the UI can decide whether to open an existing `.sonatyr/` project
/// or offer initialization inside the chosen game directory.
pub fn check_folder(game_root: &Path) -> FolderCheckResult {
    let exists = game_root.is_dir();
    let has_project = exists && has_sonatyr_project(game_root);
    let project_name = if has_project {
        read_json::<ProjectConfig>(&project_file(game_root))
            .ok()
            .map(|c| c.name)
    } else {
        None
    };
    let suggested_name = game_root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "My Game".to_string());
    FolderCheckResult {
        path: game_root.to_string_lossy().into_owned(),
        exists,
        has_project,
        project_name,
        suggested_name,
    }
}

/// Converts any display title into a safe lowercase ASCII slug.
pub fn slugify(input: &str) -> String {
    let mut out = String::new();
    let mut prev_sep = false;
    for ch in input.trim().chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() {
            out.push(lower);
            prev_sep = false;
        } else if !prev_sep && !out.is_empty() {
            out.push('_');
            prev_sep = true;
        }
    }
    let trimmed = out.trim_matches('_').to_string();
    if trimmed.is_empty() {
        "song".to_string()
    } else {
        trimmed
    }
}

fn validate_slug(slug: &str) -> Result<&str, String> {
    if slug.is_empty()
        || slug.contains("..")
        || slug.contains('/')
        || slug.contains('\\')
        || !slug
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(format!("Invalid identifier '{slug}'"));
    }
    Ok(slug)
}

fn has_parent_dir_traversal(path: &Path) -> bool {
    path.components().any(|c| matches!(c, Component::ParentDir))
}

/// Resolves an export destination from `game_root`, `export_dir`, and `relative_file`.
/// Relative `export_dir` values are forbidden from escaping `game_root` via `..`.
pub fn resolve_export_path(
    game_root: &Path,
    export_dir: &str,
    relative_file: &str,
) -> Result<PathBuf, String> {
    let rel_file = Path::new(relative_file);
    if rel_file.is_absolute() || has_parent_dir_traversal(rel_file) {
        return Err(format!("Invalid export file path '{relative_file}'"));
    }
    let trimmed_dir = export_dir.trim();
    let base_dir = if trimmed_dir.is_empty() {
        game_root.join(DEFAULT_EXPORT_DIR)
    } else {
        let p = Path::new(trimmed_dir);
        if p.is_absolute() {
            p.to_path_buf()
        } else {
            if has_parent_dir_traversal(p) {
                return Err(format!(
                    "Relative export_dir '{export_dir}' cannot escape the game folder"
                ));
            }
            game_root.join(p)
        }
    };
    Ok(base_dir.join(rel_file))
}

/// Initializes a `.sonatyr/` workspace inside `game_root`.
pub fn init_project(
    game_root: &Path,
    name: &str,
    export_dir: &str,
    create_starter_song: bool,
) -> Result<ProjectOverview, String> {
    if !game_root.exists() {
        std::fs::create_dir_all(game_root).map_err(|e| {
            format!(
                "Could not create game directory '{}': {e}",
                game_root.display()
            )
        })?;
    }
    if has_sonatyr_project(game_root) {
        return open_project(game_root);
    }

    let root = sonatyr_dir(game_root);
    std::fs::create_dir_all(root.join(SONGS_DIR))
        .map_err(|e| format!("Could not create songs directory: {e}"))?;
    std::fs::create_dir_all(root.join(SFX_DIR))
        .map_err(|e| format!("Could not create sfx directory: {e}"))?;
    std::fs::create_dir_all(root.join(CACHE_DIR))
        .map_err(|e| format!("Could not create cache directory: {e}"))?;

    atomic_write(&root.join(".gitignore"), b".cache/\n")?;

    let clean_name = if name.trim().is_empty() {
        check_folder(game_root).suggested_name
    } else {
        name.trim().to_string()
    };
    let clean_export = if export_dir.trim().is_empty() {
        DEFAULT_EXPORT_DIR.to_string()
    } else {
        let candidate = export_dir.trim().to_string();
        let p = Path::new(&candidate);
        if !p.is_absolute() && has_parent_dir_traversal(p) {
            return Err(format!(
                "Relative export_dir '{candidate}' cannot escape the game folder"
            ));
        }
        candidate
    };
    let now = now_iso();
    let config = ProjectConfig {
        schema_version: PROJECT_SCHEMA_VERSION,
        name: clean_name,
        export_dir: clean_export,
        default_export_format: ExportFormat::Wav,
        default_bpm: 120,
        default_soundfont: None,
        created_at: now.clone(),
        updated_at: now,
    };
    write_json_atomic(&project_file(game_root), &config)?;

    if create_starter_song {
        create_starter_main_theme(game_root)?;
    }

    open_project(game_root)
}

/// Opens an existing `.sonatyr/` project inside `game_root`.
pub fn open_project(game_root: &Path) -> Result<ProjectOverview, String> {
    let cfg_path = project_file(game_root);
    if !cfg_path.is_file() {
        return Err(format!(
            "No Sonatyr project found at '{}'",
            game_root.display()
        ));
    }
    let config: ProjectConfig = read_json(&cfg_path)?;
    if config.schema_version > PROJECT_SCHEMA_VERSION {
        return Err(format!(
            "Project schema version {} is newer than supported version {}",
            config.schema_version, PROJECT_SCHEMA_VERSION
        ));
    }
    let songs = list_songs(game_root)?;
    Ok(ProjectOverview {
        root_path: game_root.to_string_lossy().into_owned(),
        config,
        songs,
    })
}

/// Updates and persists `.sonatyr/project.json`.
pub fn update_project_config(
    game_root: &Path,
    mut config: ProjectConfig,
) -> Result<ProjectConfig, String> {
    if !has_sonatyr_project(game_root) {
        return Err(format!(
            "No Sonatyr project found at '{}'",
            game_root.display()
        ));
    }
    let p = Path::new(config.export_dir.trim());
    if !p.is_absolute() && has_parent_dir_traversal(p) {
        return Err(format!(
            "Relative export_dir '{}' cannot escape the game folder",
            config.export_dir
        ));
    }
    config.schema_version = PROJECT_SCHEMA_VERSION;
    config.name = config.name.trim().to_string();
    config.export_dir = if config.export_dir.trim().is_empty() {
        DEFAULT_EXPORT_DIR.to_string()
    } else {
        config.export_dir.trim().to_string()
    };
    config.default_bpm = config.default_bpm.clamp(30, 240);
    config.updated_at = now_iso();
    write_json_atomic(&project_file(game_root), &config)?;
    Ok(config)
}

fn summarize_song(doc: &SongDocument) -> SongSummary {
    SongSummary {
        id: doc.id.clone(),
        slug: doc.slug.clone(),
        title: doc.title.clone(),
        bpm: doc.bpm,
        time_sig_num: doc.time_sig_num,
        time_sig_den: doc.time_sig_den,
        track_count: doc.tracks.len(),
        stem_count: doc.stems.len(),
        updated_at: doc.updated_at.clone(),
    }
}

/// Lists all valid songs in `.sonatyr/songs/`.
pub fn list_songs(game_root: &Path) -> Result<Vec<SongSummary>, String> {
    let dir = songs_dir(game_root);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut entries: Vec<SongSummary> = Vec::new();
    let rd = std::fs::read_dir(&dir)
        .map_err(|e| format!("Could not read songs directory '{}': {e}", dir.display()))?;
    for item in rd.flatten() {
        let p = item.path();
        if !p.is_dir() {
            continue;
        }
        let song_json = p.join("song.json");
        if song_json.is_file() {
            if let Ok(doc) = read_json::<SongDocument>(&song_json) {
                entries.push(summarize_song(&doc));
            }
        }
    }
    entries.sort_by(|a, b| a.slug.cmp(&b.slug));
    Ok(entries)
}

fn unique_song_slug(game_root: &Path, title: &str) -> String {
    let base = slugify(title);
    let root = songs_dir(game_root);
    if !root.join(&base).exists() {
        return base;
    }
    for n in 2..1000u32 {
        let candidate = format!("{base}_{n}");
        if !root.join(&candidate).exists() {
            return candidate;
        }
    }
    format!("{base}_{}", Uuid::new_v4().simple())
}

fn default_stems_and_scenes() -> (Vec<StemDef>, Vec<SceneDef>) {
    let stems = vec![
        StemDef {
            id: "base".to_string(),
            name: "Base".to_string(),
            color: "#8b5cf6".to_string(),
            default_volume: 1.0,
        },
        StemDef {
            id: "combat".to_string(),
            name: "Combat".to_string(),
            color: "#22d3ee".to_string(),
            default_volume: 0.0,
        },
    ];
    let mut exp_vols = BTreeMap::new();
    exp_vols.insert("base".to_string(), 1.0);
    exp_vols.insert("combat".to_string(), 0.0);

    let mut com_vols = BTreeMap::new();
    com_vols.insert("base".to_string(), 1.0);
    com_vols.insert("combat".to_string(), 1.0);

    let scenes = vec![
        SceneDef {
            id: "exploration".to_string(),
            name: "Exploration".to_string(),
            stem_volumes: exp_vols,
        },
        SceneDef {
            id: "combat".to_string(),
            name: "Combat".to_string(),
            stem_volumes: com_vols,
        },
    ];
    (stems, scenes)
}

/// Creates a new song folder inside `.sonatyr/songs/<slug>/` with default adaptive stems.
pub fn create_song(game_root: &Path, title: &str, bpm: u32) -> Result<SongDocument, String> {
    if !has_sonatyr_project(game_root) {
        return Err(format!(
            "No Sonatyr project found at '{}'",
            game_root.display()
        ));
    }
    let clean_title = if title.trim().is_empty() {
        "Untitled Theme".to_string()
    } else {
        title.trim().to_string()
    };
    let slug = unique_song_slug(game_root, &clean_title);
    let (stems, scenes) = default_stems_and_scenes();
    let doc = SongDocument {
        schema_version: SONG_SCHEMA_VERSION,
        id: Uuid::new_v4().to_string(),
        slug: slug.clone(),
        title: clean_title,
        bpm: bpm.clamp(30, 240),
        time_sig_num: 4,
        time_sig_den: 4,
        key_fifths: 0,
        intro_bars: 0,
        loop_start_bar: 0,
        loop_end_bar: 4,
        export_subpath: format!("music/{slug}"),
        stems,
        scenes,
        tracks: vec![TrackDef {
            id: "trk_main".to_string(),
            name: "Main Piano".to_string(),
            stem_id: "base".to_string(),
            engine: TrackEngine::Soundfont,
            gm_program: 0,
            is_percussion: false,
            volume: 100,
            pan: 0,
            muted: false,
            solo: false,
            pattern_ids: Vec::new(),
            clips: Vec::new(),
            chiptune_patch: None,
        }],
        updated_at: now_iso(),
    };
    save_song(game_root, &doc)?;
    Ok(doc)
}

fn pnote(id: &str, tick: u32, duration: u32, key: u8, velocity: u8, staff: Option<&str>) -> PatternNote {
    PatternNote {
        id: id.to_string(),
        tick,
        duration,
        key,
        velocity,
        voice: 0,
        accidental: None,
        tie_next: false,
        arpeggio: false,
        staff: staff.map(str::to_string),
    }
}

fn create_starter_main_theme(game_root: &Path) -> Result<SongDocument, String> {
    let mut doc = create_song(game_root, "Main Theme", 120)?;
    doc.tracks = vec![
        TrackDef {
            id: "trk_chords".to_string(),
            name: "Piano Chords".to_string(),
            stem_id: "base".to_string(),
            engine: TrackEngine::Soundfont,
            gm_program: 0,
            is_percussion: false,
            volume: 96,
            pan: -10,
            muted: false,
            solo: false,
            pattern_ids: vec!["pat_base_chords".to_string()],
            clips: vec![ClipDef {
                id: "clip_base_1".to_string(),
                pattern_id: "pat_base_chords".to_string(),
                start_bar: 0,
                repeats: 1,
                transpose: 0,
                muted: false,
            }],
            chiptune_patch: None,
        },
        TrackDef {
            id: "trk_lead".to_string(),
            name: "Combat Lead".to_string(),
            stem_id: "combat".to_string(),
            engine: TrackEngine::Soundfont,
            gm_program: 48,
            is_percussion: false,
            volume: 90,
            pan: 12,
            muted: false,
            solo: false,
            pattern_ids: vec!["pat_combat_lead".to_string()],
            clips: vec![ClipDef {
                id: "clip_lead_1".to_string(),
                pattern_id: "pat_combat_lead".to_string(),
                start_bar: 0,
                repeats: 1,
                transpose: 0,
                muted: false,
            }],
            chiptune_patch: None,
        },
        TrackDef {
            id: "trk_drums".to_string(),
            name: "Combat Drums".to_string(),
            stem_id: "combat".to_string(),
            engine: TrackEngine::Soundfont,
            gm_program: 0,
            is_percussion: true,
            volume: 96,
            pan: 0,
            muted: false,
            solo: false,
            pattern_ids: vec!["pat_combat_drums".to_string()],
            clips: vec![ClipDef {
                id: "clip_drums_1".to_string(),
                pattern_id: "pat_combat_drums".to_string(),
                start_bar: 0,
                repeats: 4,
                transpose: 0,
                muted: false,
            }],
            chiptune_patch: None,
        },
    ];
    save_song(game_root, &doc)?;

    // 4-bar progression in A minor: Am -> F -> C -> G
    let chords = PatternDocument {
        schema_version: PATTERN_SCHEMA_VERSION,
        id: "pat_base_chords".to_string(),
        name: "Base Chords".to_string(),
        bars: 4,
        clef: PatternClef::Grand,
        notes: vec![
            // Bar 1: Am
            pnote("c1", 0, 1920, 45, 78, Some("bass")),
            pnote("c2", 0, 1920, 57, 74, Some("treble")),
            pnote("c3", 0, 1920, 60, 74, Some("treble")),
            pnote("c4", 0, 1920, 64, 74, Some("treble")),
            // Bar 2: F
            pnote("c5", 1920, 1920, 41, 78, Some("bass")),
            pnote("c6", 1920, 1920, 53, 74, Some("treble")),
            pnote("c7", 1920, 1920, 57, 74, Some("treble")),
            pnote("c8", 1920, 1920, 60, 74, Some("treble")),
            // Bar 3: C
            pnote("c9", 3840, 1920, 48, 78, Some("bass")),
            pnote("c10", 3840, 1920, 55, 74, Some("treble")),
            pnote("c11", 3840, 1920, 60, 74, Some("treble")),
            pnote("c12", 3840, 1920, 64, 74, Some("treble")),
            // Bar 4: G
            pnote("c13", 5760, 1920, 43, 78, Some("bass")),
            pnote("c14", 5760, 1920, 55, 74, Some("treble")),
            pnote("c15", 5760, 1920, 59, 74, Some("treble")),
            pnote("c16", 5760, 1920, 62, 74, Some("treble")),
        ],
    };
    let lead = PatternDocument {
        schema_version: PATTERN_SCHEMA_VERSION,
        id: "pat_combat_lead".to_string(),
        name: "Combat Motif".to_string(),
        bars: 4,
        clef: PatternClef::Treble,
        notes: vec![
            pnote("l1", 0, 480, 69, 92, Some("treble")),
            pnote("l2", 480, 480, 72, 96, Some("treble")),
            pnote("l3", 960, 480, 76, 98, Some("treble")),
            pnote("l4", 1440, 480, 74, 90, Some("treble")),
            pnote("l5", 1920, 960, 72, 92, Some("treble")),
            pnote("l6", 2880, 480, 69, 88, Some("treble")),
            pnote("l7", 3360, 480, 72, 90, Some("treble")),
            pnote("l8", 3840, 960, 76, 98, Some("treble")),
            pnote("l9", 4800, 960, 79, 100, Some("treble")),
            pnote("l10", 5760, 960, 74, 94, Some("treble")),
            pnote("l11", 6720, 960, 71, 88, Some("treble")),
        ],
    };
    let mut drum_notes = Vec::new();
    for beat in 0..4u32 {
        let t = beat * 480;
        // Kick on 1 & 3, Snare on 2 & 4, closed HH on every eighth
        if beat % 2 == 0 {
            drum_notes.push(pnote(&format!("dk_{beat}"), t, 120, 36, 112, None));
        } else {
            drum_notes.push(pnote(&format!("ds_{beat}"), t, 120, 38, 102, None));
        }
        drum_notes.push(pnote(&format!("dh_{beat}_a"), t, 120, 42, 78, None));
        drum_notes.push(pnote(&format!("dh_{beat}_b"), t + 240, 120, 42, 64, None));
    }
    let drums = PatternDocument {
        schema_version: PATTERN_SCHEMA_VERSION,
        id: "pat_combat_drums".to_string(),
        name: "Combat Beat".to_string(),
        bars: 1,
        clef: PatternClef::Percussion,
        notes: drum_notes,
    };
    save_pattern(game_root, &doc.slug, &chords)?;
    save_pattern(game_root, &doc.slug, &lead)?;
    save_pattern(game_root, &doc.slug, &drums)?;
    Ok(doc)
}

pub fn load_song(game_root: &Path, slug: &str) -> Result<SongDocument, String> {
    let dir = song_dir(game_root, slug)?;
    read_json(&dir.join("song.json"))
}

pub fn save_song(game_root: &Path, doc: &SongDocument) -> Result<(), String> {
    let dir = song_dir(game_root, &doc.slug)?;
    std::fs::create_dir_all(dir.join(PATTERNS_DIR))
        .map_err(|e| format!("Could not create patterns directory: {e}"))?;
    let mut to_save = doc.clone();
    to_save.schema_version = SONG_SCHEMA_VERSION;
    to_save.bpm = to_save.bpm.clamp(30, 240);
    to_save.updated_at = now_iso();
    write_json_atomic(&dir.join("song.json"), &to_save)
}

pub fn delete_song(game_root: &Path, slug: &str) -> Result<(), String> {
    let dir = song_dir(game_root, slug)?;
    if dir.is_dir() {
        std::fs::remove_dir_all(&dir)
            .map_err(|e| format!("Could not delete song '{}': {e}", slug))?;
    }
    Ok(())
}

pub fn save_pattern(
    game_root: &Path,
    song_slug: &str,
    pattern: &PatternDocument,
) -> Result<(), String> {
    let sdir = song_dir(game_root, song_slug)?;
    let pat_id = validate_slug(&pattern.id)?;
    let path = sdir.join(PATTERNS_DIR).join(format!("{pat_id}.json"));
    write_json_atomic(&path, pattern)
}

pub fn load_pattern(
    game_root: &Path,
    song_slug: &str,
    pattern_id: &str,
) -> Result<PatternDocument, String> {
    let sdir = song_dir(game_root, song_slug)?;
    let pat_id = validate_slug(pattern_id)?;
    let path = sdir.join(PATTERNS_DIR).join(format!("{pat_id}.json"));
    read_json(&path)
}

pub fn delete_pattern(
    game_root: &Path,
    song_slug: &str,
    pattern_id: &str,
) -> Result<(), String> {
    let sdir = song_dir(game_root, song_slug)?;
    let pat_id = validate_slug(pattern_id)?;
    let path = sdir.join(PATTERNS_DIR).join(format!("{pat_id}.json"));
    if path.is_file() {
        std::fs::remove_file(&path)
            .map_err(|e| format!("Could not delete pattern '{pat_id}': {e}"))?;
    }
    Ok(())
}

/// Loads a song document together with every pattern JSON inside its `patterns/` folder.
pub fn load_song_bundle(game_root: &Path, song_slug: &str) -> Result<SongBundle, String> {
    let song = load_song(game_root, song_slug)?;
    let pdir = song_dir(game_root, song_slug)?.join(PATTERNS_DIR);
    let mut patterns = BTreeMap::new();
    if pdir.is_dir() {
        let rd = std::fs::read_dir(&pdir)
            .map_err(|e| format!("Could not read patterns dir '{}': {e}", pdir.display()))?;
        for entry in rd.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()) == Some("json") {
                if let Ok(pat) = read_json::<PatternDocument>(&p) {
                    patterns.insert(pat.id.clone(), pat);
                }
            }
        }
    }
    Ok(SongBundle { song, patterns })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn init_creates_hidden_layout_and_starter_song() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!has_sonatyr_project(dir.path()));
        let check_before = check_folder(dir.path());
        assert!(check_before.exists);
        assert!(!check_before.has_project);

        let overview = init_project(dir.path(), "My RPG", "assets/audio", true).unwrap();
        assert!(has_sonatyr_project(dir.path()));
        assert_eq!(overview.config.name, "My RPG");
        assert_eq!(overview.config.export_dir, "assets/audio");
        assert_eq!(overview.songs.len(), 1);
        assert_eq!(overview.songs[0].slug, "main_theme");
        assert_eq!(overview.songs[0].stem_count, 2);

        let gitignore = std::fs::read_to_string(dir.path().join(".sonatyr/.gitignore")).unwrap();
        assert!(gitignore.contains(".cache/"));
        assert!(dir.path().join(".sonatyr/sfx").is_dir());

        let pat = load_pattern(dir.path(), "main_theme", "pat_base_chords").unwrap();
        assert_eq!(pat.notes.len(), 16);
        let bundle = load_song_bundle(dir.path(), "main_theme").unwrap();
        assert_eq!(bundle.patterns.len(), 3);
        assert_eq!(bundle.song.tracks.len(), 3);
    }

    #[test]
    fn song_crud_and_unique_slugs() {
        let dir = tempfile::tempdir().unwrap();
        init_project(dir.path(), "Demo", "audio", false).unwrap();
        let s1 = create_song(dir.path(), "Boss Battle!", 150).unwrap();
        let s2 = create_song(dir.path(), "Boss Battle!", 160).unwrap();
        assert_eq!(s1.slug, "boss_battle");
        assert_eq!(s2.slug, "boss_battle_2");

        let loaded = load_song(dir.path(), "boss_battle").unwrap();
        assert_eq!(loaded.bpm, 150);

        delete_song(dir.path(), "boss_battle").unwrap();
        let list = list_songs(dir.path()).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].slug, "boss_battle_2");
    }

    #[test]
    fn rejects_path_traversal() {
        let dir = tempfile::tempdir().unwrap();
        assert!(validate_slug("../evil").is_err());
        assert!(validate_slug("a/b").is_err());
        assert!(resolve_export_path(dir.path(), "../outside", "a.wav").is_err());
        assert!(resolve_export_path(dir.path(), "assets/audio", "../escape.wav").is_err());
        assert_eq!(
            resolve_export_path(dir.path(), "assets/audio", "music/theme.wav").unwrap(),
            dir.path().join("assets/audio/music/theme.wav")
        );
    }
}
