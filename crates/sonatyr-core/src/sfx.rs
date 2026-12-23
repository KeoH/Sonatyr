//! Deterministic layered procedural SFX synthesizer, preset library, `.sonatyr/sfx/` JSON
//! persistence, waveform peak extraction, and Divyr `.soundbank.json` batch variation exporter.

use std::f32::consts::TAU;
use std::path::Path;

use chrono::Utc;
use uuid::Uuid;

use crate::exporter::write_audio_file;
use crate::fs_util::{read_json, write_json_atomic};
use crate::models::{
    DivyrSoundbank, ExportFormat, ExportSfxRequest, ExportSfxResult, ProjectConfig, SfxCategory,
    SfxDocument, SfxLayer, SfxSummary, SfxVariationConfig, SfxWaveform, SFX_SCHEMA_VERSION,
};
use crate::project::{resolve_export_path, slugify, sonatyr_dir, SFX_DIR};

const MAX_SFX_SECS: f32 = 8.0;

#[derive(Clone, Debug)]
struct XorShift64(u64);

impl XorShift64 {
    fn new(seed: u64) -> Self {
        Self(if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed })
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn next_f32(&mut self) -> f32 {
        ((self.next_u64() >> 40) as f32) / ((1u32 << 24) as f32)
    }

    fn next_signed(&mut self) -> f32 {
        self.next_f32() * 2.0 - 1.0
    }
}

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

fn sfx_dir(game_root: &Path) -> std::path::PathBuf {
    sonatyr_dir(game_root).join(SFX_DIR)
}

fn sfx_path(game_root: &Path, slug: &str) -> Result<std::path::PathBuf, String> {
    if slug.is_empty()
        || slug.contains("..")
        || slug.contains('/')
        || slug.contains('\\')
        || !slug
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(format!("Invalid SFX slug '{slug}'"));
    }
    Ok(sfx_dir(game_root).join(format!("{slug}.sfx.json")))
}

fn base_layer(id: &str, name: &str, waveform: SfxWaveform) -> SfxLayer {
    SfxLayer {
        id: id.to_string(),
        name: name.to_string(),
        enabled: true,
        waveform,
        duty_cycle: 0.5,
        delay_ms: 0.0,
        duration_ms: 220.0,
        start_freq_hz: 440.0,
        end_freq_hz: 220.0,
        freq_curve: 1.0,
        attack_ms: 2.0,
        decay_ms: 80.0,
        sustain: 0.35,
        release_ms: 60.0,
        vibrato_hz: 0.0,
        vibrato_depth: 0.0,
        lowpass_hz: 12_000.0,
        highpass_hz: 20.0,
        bitcrush_bits: 0,
        gain: 0.8,
    }
}

/// Generates a polished multi-layer procedural SFX preset for any game category.
pub fn preset_sfx(category: SfxCategory, name_override: Option<&str>, seed: u64) -> SfxDocument {
    let (default_name, layers, var) = match category {
        SfxCategory::Jump => (
            "Jump",
            vec![SfxLayer {
                duty_cycle: 0.25,
                duration_ms: 190.0,
                start_freq_hz: 220.0,
                end_freq_hz: 660.0,
                freq_curve: 0.75,
                attack_ms: 2.0,
                decay_ms: 90.0,
                sustain: 0.3,
                release_ms: 60.0,
                bitcrush_bits: 0,
                gain: 0.85,
                ..base_layer("l1", "Square Rise", SfxWaveform::Square)
            }],
            SfxVariationConfig {
                count: 4,
                pitch_jitter_pct: 5.0,
                ..SfxVariationConfig::default()
            },
        ),
        SfxCategory::Coin => (
            "Coin Pickup",
            vec![
                SfxLayer {
                    duration_ms: 95.0,
                    start_freq_hz: 988.0,
                    end_freq_hz: 988.0,
                    attack_ms: 1.0,
                    decay_ms: 40.0,
                    sustain: 0.6,
                    release_ms: 35.0,
                    gain: 0.75,
                    ..base_layer("l1", "Ping 1", SfxWaveform::Square)
                },
                SfxLayer {
                    delay_ms: 70.0,
                    duration_ms: 240.0,
                    start_freq_hz: 1319.0,
                    end_freq_hz: 1319.0,
                    attack_ms: 1.0,
                    decay_ms: 120.0,
                    sustain: 0.2,
                    release_ms: 90.0,
                    gain: 0.7,
                    ..base_layer("l2", "Ping 2", SfxWaveform::Sine)
                },
            ],
            SfxVariationConfig {
                count: 3,
                pitch_jitter_pct: 2.5,
                ..SfxVariationConfig::default()
            },
        ),
        SfxCategory::Laser => (
            "Laser Shot",
            vec![
                SfxLayer {
                    duration_ms: 180.0,
                    start_freq_hz: 1480.0,
                    end_freq_hz: 160.0,
                    freq_curve: 0.55,
                    attack_ms: 1.0,
                    decay_ms: 70.0,
                    sustain: 0.3,
                    release_ms: 70.0,
                    lowpass_hz: 5200.0,
                    gain: 0.8,
                    ..base_layer("l1", "Zap Sweep", SfxWaveform::Saw)
                },
                SfxLayer {
                    duration_ms: 60.0,
                    start_freq_hz: 2400.0,
                    end_freq_hz: 800.0,
                    lowpass_hz: 4500.0,
                    gain: 0.28,
                    ..base_layer("l2", "Snap Noise", SfxWaveform::Noise)
                },
            ],
            SfxVariationConfig {
                count: 5,
                pitch_jitter_pct: 8.0,
                cooldown_ms: 35,
                ..SfxVariationConfig::default()
            },
        ),
        SfxCategory::Hit => (
            "Hit Impact",
            vec![
                SfxLayer {
                    duration_ms: 120.0,
                    start_freq_hz: 210.0,
                    end_freq_hz: 55.0,
                    freq_curve: 0.5,
                    attack_ms: 1.0,
                    decay_ms: 60.0,
                    sustain: 0.1,
                    release_ms: 40.0,
                    gain: 0.9,
                    ..base_layer("l1", "Body Thump", SfxWaveform::Triangle)
                },
                SfxLayer {
                    duration_ms: 95.0,
                    start_freq_hz: 900.0,
                    end_freq_hz: 240.0,
                    lowpass_hz: 2600.0,
                    bitcrush_bits: 6,
                    gain: 0.55,
                    ..base_layer("l2", "Crunch", SfxWaveform::Noise)
                },
            ],
            SfxVariationConfig {
                count: 5,
                pitch_jitter_pct: 10.0,
                cutoff_jitter_pct: 15.0,
                ..SfxVariationConfig::default()
            },
        ),
        SfxCategory::Explosion => (
            "Explosion",
            vec![
                SfxLayer {
                    duration_ms: 680.0,
                    start_freq_hz: 110.0,
                    end_freq_hz: 28.0,
                    freq_curve: 0.45,
                    attack_ms: 2.0,
                    decay_ms: 260.0,
                    sustain: 0.25,
                    release_ms: 280.0,
                    lowpass_hz: 420.0,
                    gain: 0.9,
                    ..base_layer("l1", "Sub Boom", SfxWaveform::Sine)
                },
                SfxLayer {
                    duration_ms: 720.0,
                    start_freq_hz: 600.0,
                    end_freq_hz: 120.0,
                    attack_ms: 4.0,
                    decay_ms: 340.0,
                    sustain: 0.22,
                    release_ms: 300.0,
                    lowpass_hz: 1800.0,
                    bitcrush_bits: 6,
                    gain: 0.72,
                    ..base_layer("l2", "Noise Blast", SfxWaveform::Noise)
                },
                SfxLayer {
                    duration_ms: 320.0,
                    start_freq_hz: 420.0,
                    end_freq_hz: 140.0,
                    attack_ms: 2.0,
                    decay_ms: 140.0,
                    sustain: 0.1,
                    release_ms: 150.0,
                    lowpass_hz: 3200.0,
                    gain: 0.3,
                    ..base_layer("l3", "Debris", SfxWaveform::Metallic)
                },
            ],
            SfxVariationConfig {
                count: 4,
                pitch_jitter_pct: 9.0,
                duration_jitter_pct: 12.0,
                cutoff_jitter_pct: 18.0,
                ..SfxVariationConfig::default()
            },
        ),
        SfxCategory::Powerup => (
            "Power-Up",
            vec![SfxLayer {
                duration_ms: 420.0,
                start_freq_hz: 330.0,
                end_freq_hz: 1046.0,
                freq_curve: 1.2,
                attack_ms: 4.0,
                decay_ms: 140.0,
                sustain: 0.55,
                release_ms: 140.0,
                vibrato_hz: 11.0,
                vibrato_depth: 0.04,
                gain: 0.75,
                ..base_layer("l1", "Shimmer Rise", SfxWaveform::Triangle)
            }],
            SfxVariationConfig {
                count: 2,
                pitch_jitter_pct: 2.0,
                ..SfxVariationConfig::default()
            },
        ),
        SfxCategory::UiClick => (
            "UI Click",
            vec![SfxLayer {
                duration_ms: 42.0,
                start_freq_hz: 1100.0,
                end_freq_hz: 620.0,
                attack_ms: 0.5,
                decay_ms: 22.0,
                sustain: 0.0,
                release_ms: 15.0,
                gain: 0.65,
                ..base_layer("l1", "Tick", SfxWaveform::Sine)
            }],
            SfxVariationConfig {
                count: 3,
                pitch_jitter_pct: 3.0,
                cooldown_ms: 25,
                ..SfxVariationConfig::default()
            },
        ),
        SfxCategory::Footstep => (
            "Footstep Stone",
            vec![SfxLayer {
                duration_ms: 85.0,
                start_freq_hz: 340.0,
                end_freq_hz: 90.0,
                attack_ms: 1.5,
                decay_ms: 35.0,
                sustain: 0.05,
                release_ms: 35.0,
                lowpass_hz: 1400.0,
                highpass_hz: 160.0,
                gain: 0.78,
                ..base_layer("l1", "Step Grit", SfxWaveform::Noise)
            }],
            SfxVariationConfig {
                count: 6,
                pitch_jitter_pct: 12.0,
                duration_jitter_pct: 10.0,
                cutoff_jitter_pct: 20.0,
                cooldown_ms: 80,
                max_voices: 2,
                volume_jitter_pct: 12.0,
            },
        ),
        SfxCategory::Door => (
            "Door Open",
            vec![
                SfxLayer {
                    duration_ms: 280.0,
                    start_freq_hz: 160.0,
                    end_freq_hz: 240.0,
                    attack_ms: 18.0,
                    decay_ms: 100.0,
                    sustain: 0.35,
                    release_ms: 120.0,
                    vibrato_hz: 16.0,
                    vibrato_depth: 0.05,
                    lowpass_hz: 950.0,
                    gain: 0.6,
                    ..base_layer("l1", "Creak", SfxWaveform::Saw)
                },
                SfxLayer {
                    delay_ms: 210.0,
                    duration_ms: 110.0,
                    start_freq_hz: 120.0,
                    end_freq_hz: 52.0,
                    lowpass_hz: 500.0,
                    gain: 0.75,
                    ..base_layer("l2", "Latch Thud", SfxWaveform::Triangle)
                },
            ],
            SfxVariationConfig::default(),
        ),
        SfxCategory::Custom => (
            "Custom SFX",
            vec![base_layer("l1", "Layer 1", SfxWaveform::Square)],
            SfxVariationConfig::default(),
        ),
    };

    let name = name_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_name)
        .to_string();
    let slug = slugify(&name);
    SfxDocument {
        schema_version: SFX_SCHEMA_VERSION,
        id: Uuid::new_v4().to_string(),
        slug,
        name,
        category,
        seed,
        master_gain: 0.85,
        layers,
        variation: var,
        export_subpath: "sfx".to_string(),
        updated_at: now_iso(),
    }
}

/// Applies deterministic small mutations to layer parameters for creative exploration.
pub fn mutate_sfx(doc: &SfxDocument, amount: f32, new_seed: u64) -> SfxDocument {
    let amt = amount.clamp(0.01, 0.8);
    let mut rng = XorShift64::new(new_seed);
    let mut out = doc.clone();
    out.seed = new_seed;
    for l in &mut out.layers {
        l.start_freq_hz = (l.start_freq_hz * (1.0 + rng.next_signed() * amt)).clamp(24.0, 8000.0);
        l.end_freq_hz = (l.end_freq_hz * (1.0 + rng.next_signed() * amt)).clamp(20.0, 8000.0);
        l.duration_ms = (l.duration_ms * (1.0 + rng.next_signed() * amt * 0.6)).clamp(20.0, 4000.0);
        l.lowpass_hz = (l.lowpass_hz * (1.0 + rng.next_signed() * amt)).clamp(150.0, 16_000.0);
        l.duty_cycle = (l.duty_cycle + rng.next_signed() * amt * 0.25).clamp(0.1, 0.9);
    }
    out.updated_at = now_iso();
    out
}

#[inline]
fn soft_clip(x: f32) -> f32 {
    if x.abs() <= 0.92 {
        x
    } else {
        x.signum() * (0.92 + 0.08 * ((x.abs() - 0.92) / 0.08).tanh())
    }
}

/// Synthesizes a procedural SFX into interleaved stereo `f32` PCM.
pub fn synthesize_sfx(
    doc: &SfxDocument,
    sample_rate: u32,
    pitch_mult: f32,
    dur_mult: f32,
    cutoff_mult: f32,
    seed_override: Option<u64>,
) -> Vec<f32> {
    let sr = sample_rate.max(8_000) as f32;
    let dt = 1.0 / sr;
    let max_total_ms = doc
        .layers
        .iter()
        .filter(|l| l.enabled)
        .map(|l| l.delay_ms.max(0.0) + l.duration_ms.max(10.0) * dur_mult.max(0.25))
        .fold(0.0f32, f32::max)
        .min(MAX_SFX_SECS * 1000.0);

    let total_frames = ((max_total_ms * 0.001 * sr).ceil() as usize).max(128);
    let mut mono = vec![0.0f32; total_frames];
    let mut rng = XorShift64::new(seed_override.unwrap_or(doc.seed));

    for layer in doc.layers.iter().filter(|l| l.enabled) {
        let start_frame = ((layer.delay_ms.max(0.0) * 0.001 * sr).round() as usize).min(total_frames);
        let len_frames = ((layer.duration_ms.max(10.0) * dur_mult.max(0.25) * 0.001 * sr).round() as usize)
            .max(1)
            .min(total_frames.saturating_sub(start_frame));

        let attack_s = (layer.attack_ms.max(0.5)) * 0.001;
        let decay_s = (layer.decay_ms.max(1.0)) * 0.001;
        let sustain_lvl = layer.sustain.clamp(0.0, 1.0);
        let release_s = (layer.release_ms.max(2.0)) * 0.001;
        let dur_s = (len_frames as f32) * dt;
        let rel_start_s = (dur_s - release_s).max(attack_s);

        let lp_hz = (layer.lowpass_hz * cutoff_mult.max(0.2)).clamp(80.0, sr * 0.45);
        let hp_hz = layer.highpass_hz.clamp(10.0, sr * 0.45);
        let lp_alpha = (TAU * lp_hz * dt) / (TAU * lp_hz * dt + 1.0);
        let hp_alpha = 1.0 / (TAU * hp_hz * dt + 1.0);

        let mut phase = 0.0f32;
        let mut phase2 = 0.0f32;
        let mut lp_state = 0.0f32;
        let mut hp_state = 0.0f32;
        let mut prev_in = 0.0f32;
        let mut noise_val = 0.0f32;
        let mut noise_acc = 0.0f32;

        for i in 0..len_frames {
            let t = i as f32 * dt;
            let p = (i as f32) / (len_frames.max(1) as f32);
            let curved = p.powf(layer.freq_curve.clamp(0.25, 4.0));
            let base_freq = layer.start_freq_hz + (layer.end_freq_hz - layer.start_freq_hz) * curved;
            let vib = if layer.vibrato_hz > 0.0 && layer.vibrato_depth > 0.0 {
                1.0 + (TAU * layer.vibrato_hz * t).sin() * layer.vibrato_depth.clamp(0.0, 0.5)
            } else {
                1.0
            };
            let freq = (base_freq * pitch_mult.max(0.25) * vib).clamp(16.0, sr * 0.45);

            // Envelope
            let env = if t < attack_s {
                t / attack_s
            } else if t < rel_start_s {
                let d_t = t - attack_s;
                if d_t < decay_s {
                    1.0 - (1.0 - sustain_lvl) * (d_t / decay_s)
                } else {
                    sustain_lvl
                }
            } else {
                let r_t = (t - rel_start_s) / release_s.max(0.001);
                let held_level = if rel_start_s < attack_s + decay_s {
                    1.0 - (1.0 - sustain_lvl) * ((rel_start_s - attack_s) / decay_s)
                } else {
                    sustain_lvl
                };
                (held_level * (1.0 - r_t)).max(0.0)
            };

            let raw = match layer.waveform {
                SfxWaveform::Sine => (phase * TAU).sin(),
                SfxWaveform::Square => {
                    if phase < layer.duty_cycle.clamp(0.08, 0.92) {
                        0.9
                    } else {
                        -0.9
                    }
                }
                SfxWaveform::Saw => 2.0 * phase - 1.0,
                SfxWaveform::Triangle => {
                    if phase < 0.25 {
                        phase * 4.0
                    } else if phase < 0.75 {
                        2.0 - phase * 4.0
                    } else {
                        phase * 4.0 - 4.0
                    }
                }
                SfxWaveform::Noise => {
                    noise_acc += freq * 4.0 * dt;
                    while noise_acc >= 1.0 {
                        noise_acc -= 1.0;
                        noise_val = rng.next_signed();
                    }
                    noise_val
                }
                SfxWaveform::Metallic => {
                    phase2 = (phase2 + freq * 1.4142 * dt).fract();
                    0.55 * (phase * TAU).sin() + 0.45 * if phase2 < 0.5 { 1.0 } else { -1.0 }
                }
            };
            phase = (phase + freq * dt).fract();

            // Filters
            lp_state += lp_alpha * (raw - lp_state);
            hp_state = hp_alpha * (hp_state + lp_state - prev_in);
            prev_in = lp_state;
            let mut filtered = if layer.highpass_hz > 25.0 { hp_state } else { lp_state };

            if (2..=12).contains(&layer.bitcrush_bits) {
                let levels = ((1u32 << layer.bitcrush_bits) as f32) * 0.5;
                filtered = (filtered * levels).round() / levels;
            }

            mono[start_frame + i] += filtered * env * layer.gain.clamp(0.0, 2.0);
        }
    }

    let mut stereo = Vec::with_capacity(total_frames * 2);
    let mg = doc.master_gain.clamp(0.0, 1.5);
    for s in mono {
        let v = soft_clip(s * mg);
        stereo.push(v);
        stereo.push(v);
    }
    stereo
}

/// Computes `bins` normalized waveform peaks (`0.0..=1.0`) and overall peak amplitude.
pub fn waveform_peaks(interleaved_stereo: &[f32], bins: usize) -> (Vec<f32>, f32) {
    let frames = interleaved_stereo.len() / 2;
    let bins = bins.max(1);
    if frames == 0 {
        return (vec![0.0; bins], 0.0);
    }
    let overall_peak = interleaved_stereo
        .iter()
        .fold(0.0f32, |m, v| m.max(v.abs()));
    let mut out = Vec::with_capacity(bins);
    for b in 0..bins {
        let s = (b * frames) / bins;
        let e = (((b + 1) * frames) / bins).max(s + 1).min(frames);
        let mut p = 0.0f32;
        for f in s..e {
            let v = interleaved_stereo[f * 2].abs().max(interleaved_stereo[f * 2 + 1].abs());
            if v > p {
                p = v;
            }
        }
        out.push(if overall_peak > 1e-6 { p / overall_peak } else { 0.0 });
    }
    (out, overall_peak)
}

pub fn list_sfx(game_root: &Path) -> Result<Vec<SfxSummary>, String> {
    let dir = sfx_dir(game_root);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    let rd = std::fs::read_dir(&dir)
        .map_err(|e| format!("Could not read SFX dir '{}': {e}", dir.display()))?;
    for entry in rd.flatten() {
        let p = entry.path();
        if p.file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.ends_with(".sfx.json"))
        {
            if let Ok(doc) = read_json::<SfxDocument>(&p) {
                out.push(SfxSummary {
                    id: doc.id,
                    slug: doc.slug,
                    name: doc.name,
                    category: doc.category,
                    layer_count: doc.layers.len(),
                    updated_at: doc.updated_at,
                });
            }
        }
    }
    out.sort_by(|a, b| a.slug.cmp(&b.slug));
    Ok(out)
}

pub fn load_sfx(game_root: &Path, slug: &str) -> Result<SfxDocument, String> {
    read_json(&sfx_path(game_root, slug)?)
}

pub fn save_sfx(game_root: &Path, doc: &SfxDocument) -> Result<(), String> {
    let path = sfx_path(game_root, &doc.slug)?;
    let mut saved = doc.clone();
    saved.schema_version = SFX_SCHEMA_VERSION;
    saved.updated_at = now_iso();
    write_json_atomic(&path, &saved)
}

pub fn delete_sfx(game_root: &Path, slug: &str) -> Result<(), String> {
    let path = sfx_path(game_root, slug)?;
    if path.is_file() {
        std::fs::remove_file(&path).map_err(|e| format!("Could not delete SFX '{slug}': {e}"))?;
    }
    Ok(())
}

fn fmt_ext(format: ExportFormat) -> &'static str {
    match format {
        ExportFormat::Wav => "wav",
        ExportFormat::Ogg => "ogg",
        ExportFormat::Mp3 => "mp3",
    }
}

/// Exports a single SFX or a batch of seeded variations + Divyr `.soundbank.json`.
pub fn export_sfx(
    game_root: &Path,
    config: &ProjectConfig,
    doc: &SfxDocument,
    sample_rate: u32,
    req: &ExportSfxRequest,
) -> Result<ExportSfxResult, String> {
    let subpath = req
        .target_subpath
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&doc.export_subpath);
    let out_dir = resolve_export_path(game_root, &config.export_dir, subpath)?;
    std::fs::create_dir_all(&out_dir)
        .map_err(|e| format!("Could not create SFX export dir '{}': {e}", out_dir.display()))?;

    let ext = fmt_ext(req.format);
    let mut files = Vec::new();
    let mut rel_files = Vec::new();
    let mut soundbank_path = None;

    if req.batch_variations {
        let count = doc.variation.count.clamp(2, 12);
        let mut rng = XorShift64::new(doc.seed ^ 0xA5A5_5A5A_1234_5678);
        for i in 0..count {
            let p_j = 1.0 + rng.next_signed() * (doc.variation.pitch_jitter_pct / 100.0);
            let d_j = 1.0 + rng.next_signed() * (doc.variation.duration_jitter_pct / 100.0);
            let c_j = 1.0 + rng.next_signed() * (doc.variation.cutoff_jitter_pct / 100.0);
            let v_seed = doc.seed.wrapping_add(u64::from(i).wrapping_mul(104_729));
            let pcm = synthesize_sfx(doc, sample_rate, p_j, d_j, c_j, Some(v_seed));
            let fname = format!("{}_{:02}.{ext}", doc.slug, i + 1);
            let dest = out_dir.join(&fname);
            write_audio_file(&pcm, sample_rate, req.format, 0, 0, &dest)?;
            files.push(dest.to_string_lossy().into_owned());
            rel_files.push(fname);
        }

        if req.write_soundbank {
            let vol_j = (doc.variation.volume_jitter_pct / 100.0).clamp(0.0, 0.45);
            let pitch_j = (doc.variation.pitch_jitter_pct / 100.0).clamp(0.0, 0.45);
            let sb = DivyrSoundbank {
                schema_version: 1,
                name: doc.slug.clone(),
                strategy: "random_no_repeat".to_string(),
                files: rel_files,
                volume_range: [1.0 - vol_j, 1.0],
                pitch_range: [1.0 - pitch_j, 1.0 + pitch_j],
                cooldown_ms: doc.variation.cooldown_ms,
                max_voices: doc.variation.max_voices.max(1),
            };
            let sb_path = out_dir.join(format!("{}.soundbank.json", doc.slug));
            write_json_atomic(&sb_path, &sb)?;
            soundbank_path = Some(sb_path.to_string_lossy().into_owned());
        }
    } else {
        let pcm = synthesize_sfx(doc, sample_rate, 1.0, 1.0, 1.0, None);
        let fname = format!("{}.{ext}", doc.slug);
        let dest = out_dir.join(&fname);
        write_audio_file(&pcm, sample_rate, req.format, 0, 0, &dest)?;
        files.push(dest.to_string_lossy().into_owned());
    }

    Ok(ExportSfxResult {
        output_dir: out_dir.to_string_lossy().into_owned(),
        files,
        soundbank_path,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::init_project;

    #[test]
    fn all_presets_synthesize_audible_finite_pcm_deterministically() {
        let cats = [
            SfxCategory::Jump,
            SfxCategory::Coin,
            SfxCategory::Laser,
            SfxCategory::Hit,
            SfxCategory::Explosion,
            SfxCategory::Powerup,
            SfxCategory::UiClick,
            SfxCategory::Footstep,
            SfxCategory::Door,
        ];
        for c in cats {
            let doc = preset_sfx(c, None, 42);
            let pcm1 = synthesize_sfx(&doc, 22_050, 1.0, 1.0, 1.0, None);
            let pcm2 = synthesize_sfx(&doc, 22_050, 1.0, 1.0, 1.0, None);
            assert_eq!(pcm1, pcm2, "seed must be deterministic for {c:?}");
            let (peaks, peak) = waveform_peaks(&pcm1, 64);
            assert_eq!(peaks.len(), 64);
            assert!(peak > 0.05, "preset {c:?} too quiet ({peak})");
            assert!(pcm1.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
        }
    }

    #[test]
    fn sfx_crud_and_batch_soundbank_export() {
        let dir = tempfile::tempdir().unwrap();
        let overview = init_project(dir.path(), "SFX Game", "assets/audio", false).unwrap();
        let doc = preset_sfx(SfxCategory::Footstep, Some("Footstep Gravel"), 77);
        save_sfx(dir.path(), &doc).unwrap();
        let list = list_sfx(dir.path()).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].slug, "footstep_gravel");

        let loaded = load_sfx(dir.path(), "footstep_gravel").unwrap();
        assert_eq!(loaded.layers.len(), 1);

        let res = export_sfx(
            dir.path(),
            &overview.config,
            &loaded,
            22_050,
            &ExportSfxRequest {
                slug: loaded.slug.clone(),
                format: ExportFormat::Wav,
                batch_variations: true,
                write_soundbank: true,
                target_subpath: None,
                atelyr_status: None,
            },
        )
        .unwrap();
        assert_eq!(res.files.len(), 6);
        assert!(res.soundbank_path.is_some());
        let sb: DivyrSoundbank =
            serde_json::from_str(&std::fs::read_to_string(res.soundbank_path.unwrap()).unwrap())
                .unwrap();
        assert_eq!(sb.files.len(), 6);
        assert_eq!(sb.strategy, "random_no_repeat");

        delete_sfx(dir.path(), "footstep_gravel").unwrap();
        assert!(list_sfx(dir.path()).unwrap().is_empty());
    }
}
