//! Headless operations wrapping `sonatyr-core` for both `sonatyr-cli` and the MCP server.

use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::Utc;
use rustysynth::SoundFont;
use serde::{Deserialize, Serialize};
use sonatyr_core::atelyr;
use sonatyr_core::exporter::{detect_encoder_capabilities, export_song_bundle};
use sonatyr_core::models::{
    AtelyrAssetStatus, AtelyrSyncSummary, EncoderCapabilities, ExportFormat, ExportMode,
    ExportSfxRequest, ExportSfxResult, ExportSongRequest, ExportSongResult, PatternDocument,
    ProjectOverview, SfxCategory, SfxDocument, SfxSummary, SongBundle, SongDocument, SongSummary,
};
use sonatyr_core::project::{self, CACHE_DIR, SONATYR_DIR};
use sonatyr_core::sf2_builder;
use sonatyr_core::sfx;
use sonatyr_core::soundfont;

pub const DEFAULT_SAMPLE_RATE: u32 = 44_100;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceInspectReport {
    pub overview: ProjectOverview,
    pub songs: Vec<SongSummary>,
    pub sfx: Vec<SfxSummary>,
    pub encoders: EncoderCapabilities,
    pub atelyr: AtelyrSyncSummary,
}

#[derive(Debug, Clone)]
pub struct RenderSongOptions {
    pub mode: ExportMode,
    pub format: ExportFormat,
    pub seamless_loop: bool,
    pub include_intro: bool,
    pub write_manifest: bool,
    pub target_subpath: Option<String>,
    pub out_dir_override: Option<String>,
    pub soundfont_path: Option<PathBuf>,
    pub sample_rate: u32,
    pub atelyr_status: Option<AtelyrAssetStatus>,
}

impl Default for RenderSongOptions {
    fn default() -> Self {
        Self {
            mode: ExportMode::AdaptiveStems,
            format: ExportFormat::Wav,
            seamless_loop: true,
            include_intro: true,
            write_manifest: true,
            target_subpath: None,
            out_dir_override: None,
            soundfont_path: None,
            sample_rate: DEFAULT_SAMPLE_RATE,
            atelyr_status: None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct RenderSfxOptions {
    pub format: ExportFormat,
    pub batch_variations: bool,
    pub write_soundbank: bool,
    pub target_subpath: Option<String>,
    pub out_dir_override: Option<String>,
    pub sample_rate: u32,
    pub atelyr_status: Option<AtelyrAssetStatus>,
}

impl Default for RenderSfxOptions {
    fn default() -> Self {
        Self {
            format: ExportFormat::Wav,
            batch_variations: false,
            write_soundbank: true,
            target_subpath: None,
            out_dir_override: None,
            sample_rate: DEFAULT_SAMPLE_RATE,
            atelyr_status: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenderAllReport {
    pub songs: Vec<ExportSongResult>,
    pub sfx: Vec<ExportSfxResult>,
    pub soundfont_used: String,
    pub atelyr_updated: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenderSongOutput {
    pub result: ExportSongResult,
    pub soundfont_used: String,
    pub atelyr_updated: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenderSfxOutput {
    pub result: ExportSfxResult,
    pub atelyr_updated: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AtelyrSyncOutput {
    pub updated_count: usize,
    pub summary: AtelyrSyncSummary,
}

fn load_sf2(path: &Path) -> Result<Arc<SoundFont>, String> {
    let bytes = std::fs::read(path)
        .map_err(|e| format!("Could not read SoundFont '{}': {e}", path.display()))?;
    SoundFont::new(&mut Cursor::new(bytes))
        .map(Arc::new)
        .map_err(|e| format!("Invalid SoundFont '{}': {e}", path.display()))
}

/// Resolves an `.sf2` SoundFont for headless rendering:
/// 1. Explicit CLI/MCP override path
/// 2. `project.json`'s `default_soundfont` (if present on disk)
/// 3. Discovered system SoundFont
/// 4. Synthesized built-in acoustic piano fallback inside `.sonatyr/.cache/`
pub fn resolve_soundfont(
    game_root: &Path,
    override_sf2: Option<&Path>,
) -> Result<(Arc<SoundFont>, PathBuf), String> {
    if let Some(p) = override_sf2 {
        return Ok((load_sf2(p)?, p.to_path_buf()));
    }

    let project_sf = project::open_project(game_root)
        .ok()
        .and_then(|ov| ov.config.default_soundfont);
    if let Some(sf_str) = project_sf {
        let sf_path = PathBuf::from(&sf_str);
        if sf_path.is_file() {
            if let Ok(sf) = load_sf2(&sf_path) {
                return Ok((sf, sf_path));
            }
        }
    }

    let cache_dir = game_root.join(SONATYR_DIR).join(CACHE_DIR);
    let builtin_path = cache_dir.join("builtin_piano.sf2");

    for cand in soundfont::discover(&cache_dir, &builtin_path) {
        if cand.is_builtin {
            continue;
        }
        let p = PathBuf::from(&cand.path);
        if let Ok(sf) = load_sf2(&p) {
            return Ok((sf, p));
        }
    }

    sf2_builder::ensure_soundfont(&builtin_path)?;
    Ok((load_sf2(&builtin_path)?, builtin_path))
}

pub fn init_workspace(
    game_root: &Path,
    name: Option<&str>,
    export_dir: Option<&str>,
    create_starter_song: bool,
) -> Result<ProjectOverview, String> {
    let default_name = game_root
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("My Game");
    let proj_name = name.unwrap_or(default_name);
    let exp = export_dir.unwrap_or("assets/audio");
    project::init_project(game_root, proj_name, exp, create_starter_song)
}

pub fn inspect_workspace(game_root: &Path) -> Result<WorkspaceInspectReport, String> {
    let overview = project::open_project(game_root)?;
    let songs = project::list_songs(game_root)?;
    let sfx_list = sfx::list_sfx(game_root)?;
    let encoders = detect_encoder_capabilities();
    let atelyr_summary = atelyr::inspect_atelyr_audio(game_root, &overview.config.export_dir);
    Ok(WorkspaceInspectReport {
        overview,
        songs,
        sfx: sfx_list,
        encoders,
        atelyr: atelyr_summary,
    })
}

pub fn get_song_bundle(game_root: &Path, slug: &str) -> Result<SongBundle, String> {
    project::load_song_bundle(game_root, slug)
}

pub fn create_song(game_root: &Path, title: &str, bpm: u32) -> Result<SongDocument, String> {
    project::create_song(game_root, title, bpm)
}

pub fn update_song(game_root: &Path, song: &SongDocument) -> Result<(), String> {
    project::save_song(game_root, song)
}

pub fn upsert_pattern(
    game_root: &Path,
    slug: &str,
    pattern: &PatternDocument,
) -> Result<(), String> {
    project::save_pattern(game_root, slug, pattern)
}

pub fn create_sfx(
    game_root: &Path,
    category: SfxCategory,
    name: Option<&str>,
    mutate_amount: Option<f32>,
) -> Result<SfxDocument, String> {
    let seed = Utc::now().timestamp_nanos_opt().unwrap_or(42) as u64;
    let mut doc = sfx::preset_sfx(category, name, seed);
    if let Some(amt) = mutate_amount {
        if amt > 0.0 {
            doc = sfx::mutate_sfx(&doc, amt, seed.wrapping_add(1337));
        }
    }
    sfx::save_sfx(game_root, &doc)?;
    Ok(doc)
}

fn split_out_dir_override(raw: &str) -> Result<(String, String), String> {
    let trimmed = raw.trim().trim_end_matches(['/', '\\']);
    if trimmed.is_empty() {
        return Err("--out-dir cannot be empty".to_string());
    }
    let p = Path::new(trimmed);
    let leaf = p
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or_else(|| format!("invalid --out-dir '{raw}'"))?;
    let parent = p
        .parent()
        .map(|d| d.to_string_lossy().into_owned())
        .unwrap_or_default();
    let export_dir = if parent.is_empty() {
        ".".to_string()
    } else {
        parent
    };
    Ok((export_dir, leaf))
}

pub fn render_song(
    game_root: &Path,
    slug: &str,
    opts: &RenderSongOptions,
) -> Result<RenderSongOutput, String> {
    let overview = project::open_project(game_root)?;
    let bundle = project::load_song_bundle(game_root, slug)?;
    let (sf, sf_path) = resolve_soundfont(game_root, opts.soundfont_path.as_deref())?;

    let mut cfg = overview.config.clone();
    let target_subpath = if let Some(out_dir) = &opts.out_dir_override {
        let (parent, leaf) = split_out_dir_override(out_dir)?;
        cfg.export_dir = parent;
        Some(leaf)
    } else {
        opts.target_subpath.clone()
    };

    let req = ExportSongRequest {
        slug: slug.to_string(),
        format: opts.format,
        mode: opts.mode,
        seamless_loop: opts.seamless_loop,
        include_intro: opts.include_intro,
        write_manifest: opts.write_manifest,
        target_subpath,
        atelyr_status: opts.atelyr_status,
    };

    let result = export_song_bundle(game_root, &cfg, &bundle, sf, opts.sample_rate, &req)?;

    let mut atelyr_updated = 0usize;
    if let Some(status) = opts.atelyr_status {
        let mut all = result.files.clone();
        if let Some(manifest) = &result.manifest_path {
            all.push(manifest.clone());
        }
        atelyr_updated = atelyr::mark_exported_assets(game_root, &all, status)?;
    }

    Ok(RenderSongOutput {
        result,
        soundfont_used: sf_path.to_string_lossy().into_owned(),
        atelyr_updated,
    })
}

pub fn render_sfx(
    game_root: &Path,
    slug: &str,
    opts: &RenderSfxOptions,
) -> Result<RenderSfxOutput, String> {
    let overview = project::open_project(game_root)?;
    let doc = sfx::load_sfx(game_root, slug)?;

    let mut cfg = overview.config.clone();
    let target_subpath = if let Some(out_dir) = &opts.out_dir_override {
        let (parent, leaf) = split_out_dir_override(out_dir)?;
        cfg.export_dir = parent;
        Some(leaf)
    } else {
        opts.target_subpath.clone()
    };

    let req = ExportSfxRequest {
        slug: slug.to_string(),
        format: opts.format,
        batch_variations: opts.batch_variations,
        write_soundbank: opts.write_soundbank,
        target_subpath,
        atelyr_status: opts.atelyr_status,
    };

    let result = sfx::export_sfx(game_root, &cfg, &doc, opts.sample_rate, &req)?;

    let mut atelyr_updated = 0usize;
    if let Some(status) = opts.atelyr_status {
        let mut all = result.files.clone();
        if let Some(sb) = &result.soundbank_path {
            all.push(sb.clone());
        }
        atelyr_updated = atelyr::mark_exported_assets(game_root, &all, status)?;
    }

    Ok(RenderSfxOutput {
        result,
        atelyr_updated,
    })
}

pub fn render_all(
    game_root: &Path,
    song_opts: &RenderSongOptions,
    sfx_opts: &RenderSfxOptions,
) -> Result<RenderAllReport, String> {
    let overview = project::open_project(game_root)?;
    let songs = project::list_songs(game_root)?;
    let sfx_list = sfx::list_sfx(game_root)?;
    let (sf, sf_path) = resolve_soundfont(game_root, song_opts.soundfont_path.as_deref())?;

    let mut song_results = Vec::new();
    let mut sfx_results = Vec::new();
    let mut atelyr_updated = 0usize;

    for s in &songs {
        let bundle = project::load_song_bundle(game_root, &s.slug)?;
        let req = ExportSongRequest {
            slug: s.slug.clone(),
            format: song_opts.format,
            mode: song_opts.mode,
            seamless_loop: song_opts.seamless_loop,
            include_intro: song_opts.include_intro,
            write_manifest: song_opts.write_manifest,
            target_subpath: song_opts.target_subpath.clone(),
            atelyr_status: song_opts.atelyr_status,
        };
        let res = export_song_bundle(
            game_root,
            &overview.config,
            &bundle,
            Arc::clone(&sf),
            song_opts.sample_rate,
            &req,
        )?;
        if let Some(status) = song_opts.atelyr_status {
            let mut all = res.files.clone();
            if let Some(manifest) = &res.manifest_path {
                all.push(manifest.clone());
            }
            atelyr_updated += atelyr::mark_exported_assets(game_root, &all, status)?;
        }
        song_results.push(res);
    }

    for item in &sfx_list {
        let doc = sfx::load_sfx(game_root, &item.slug)?;
        let req = ExportSfxRequest {
            slug: item.slug.clone(),
            format: sfx_opts.format,
            batch_variations: sfx_opts.batch_variations,
            write_soundbank: sfx_opts.write_soundbank,
            target_subpath: sfx_opts.target_subpath.clone(),
            atelyr_status: sfx_opts.atelyr_status,
        };
        let res = sfx::export_sfx(
            game_root,
            &overview.config,
            &doc,
            sfx_opts.sample_rate,
            &req,
        )?;
        if let Some(status) = sfx_opts.atelyr_status {
            let mut all = res.files.clone();
            if let Some(sb) = &res.soundbank_path {
                all.push(sb.clone());
            }
            atelyr_updated += atelyr::mark_exported_assets(game_root, &all, status)?;
        }
        sfx_results.push(res);
    }

    Ok(RenderAllReport {
        songs: song_results,
        sfx: sfx_results,
        soundfont_used: sf_path.to_string_lossy().into_owned(),
        atelyr_updated,
    })
}

pub fn sync_atelyr(
    game_root: &Path,
    status: AtelyrAssetStatus,
) -> Result<AtelyrSyncOutput, String> {
    let overview = project::open_project(game_root)?;
    let updated_count = atelyr::sync_export_dir(game_root, &overview.config.export_dir, status)?;
    let summary = atelyr::inspect_atelyr_audio(game_root, &overview.config.export_dir);
    Ok(AtelyrSyncOutput {
        updated_count,
        summary,
    })
}

pub fn parse_export_format(s: &str) -> Result<ExportFormat, String> {
    match s.to_ascii_lowercase().as_str() {
        "wav" => Ok(ExportFormat::Wav),
        "ogg" => Ok(ExportFormat::Ogg),
        "mp3" => Ok(ExportFormat::Mp3),
        other => Err(format!("Unsupported format '{other}' (expected wav, ogg, or mp3)")),
    }
}

pub fn parse_export_mode(s: &str) -> Result<ExportMode, String> {
    match s.to_ascii_lowercase().as_str() {
        "adaptive_stems" | "stems" => Ok(ExportMode::AdaptiveStems),
        "full_mix" | "full" => Ok(ExportMode::FullMix),
        "midi" => Ok(ExportMode::Midi),
        other => Err(format!(
            "Unsupported mode '{other}' (expected adaptive_stems, full_mix, or midi)"
        )),
    }
}

pub fn parse_atelyr_status(s: &str) -> Result<AtelyrAssetStatus, String> {
    match s.to_ascii_lowercase().as_str() {
        "placeholder" => Ok(AtelyrAssetStatus::Placeholder),
        "final" => Ok(AtelyrAssetStatus::Final),
        other => Err(format!(
            "Unsupported Atelyr status '{other}' (expected placeholder or final)"
        )),
    }
}

pub fn parse_sfx_category(s: &str) -> Result<SfxCategory, String> {
    match s.to_ascii_lowercase().as_str() {
        "jump" => Ok(SfxCategory::Jump),
        "coin" => Ok(SfxCategory::Coin),
        "laser" => Ok(SfxCategory::Laser),
        "hit" => Ok(SfxCategory::Hit),
        "explosion" => Ok(SfxCategory::Explosion),
        "powerup" => Ok(SfxCategory::Powerup),
        "ui_click" | "click" | "ui" => Ok(SfxCategory::UiClick),
        "footstep" | "step" => Ok(SfxCategory::Footstep),
        "door" => Ok(SfxCategory::Door),
        "custom" => Ok(SfxCategory::Custom),
        other => Err(format!("Unsupported SFX category '{other}'")),
    }
}
