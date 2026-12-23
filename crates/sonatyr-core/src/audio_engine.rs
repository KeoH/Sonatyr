//! Real-time audio engine: SoundFont synthesizer (`rustysynth`), internal MIDI sequencer,
//! `cpal` output thread with null-clock fallback, and streaming offline WAV renderer.

use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use rustysynth::{SoundFont, Synthesizer, SynthesizerSettings};

use crate::chiptune::ChiptuneSynth;
use crate::midi::{read_timed_events, TimedMidiEvent};
use crate::models::{ChannelEngine, PlaybackProgress};
use crate::wav::WavWriter;

pub type ProgressEmitter = Arc<dyn Fn(PlaybackProgress) + Send + Sync>;

const PREFERRED_SAMPLE_RATE: u32 = 44_100;
const TARGET_BUFFER_FRAMES: u32 = 256;
const BLOCK_FRAMES: usize = 64;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(50);
const MASTER_VOLUME: f32 = 0.6;
pub const MIN_PLAYBACK_RATE: f32 = 0.25;
pub const MAX_PLAYBACK_RATE: f32 = 1.5;
const MIN_LOOP_US: u64 = 100_000;
const EXPORT_TAIL_SECS: u32 = 2;
const EXPORT_BLOCK_FRAMES: usize = 4096;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

#[derive(Default)]
struct Sequencer {
    key: Option<String>,
    events: Vec<TimedMidiEvent>,
    duration_us: u64,
    next_idx: usize,
    pos_us: f64,
    is_playing: bool,
    loop_us: Option<(u64, u64)>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct ChannelMix {
    volume: u8,
    muted: bool,
}

const DEFAULT_CHANNEL_VOLUME: u8 = 100;
const DEFAULT_MIX: [ChannelMix; 16] = [ChannelMix {
    volume: DEFAULT_CHANNEL_VOLUME,
    muted: false,
}; 16];

struct OneShotPcm {
    samples: Vec<f32>, // interleaved stereo
    pos_frame: usize,
    sample_rate: u32,
}

#[inline]
fn soft_clip(x: f32) -> f32 {
    if x.abs() <= 0.92 {
        x
    } else {
        x.signum() * (0.92 + 0.08 * ((x.abs() - 0.92) / 0.08).tanh())
    }
}

struct AudioState {
    synth: Option<Synthesizer>,
    chiptune: ChiptuneSynth,
    channel_engines: [ChannelEngine; 16],
    oneshot: Option<OneShotPcm>,
    sound_font: Option<Arc<SoundFont>>,
    sound_font_path: PathBuf,
    sample_rate: u32,
    seq: Sequencer,
    rate: f32,
    live_synth: bool,
    mix: [ChannelMix; 16],
    emit_pending: bool,
    left: Vec<f32>,
    right: Vec<f32>,
}

fn new_synth(sf: &Arc<SoundFont>, sample_rate: u32) -> Option<Synthesizer> {
    let settings = SynthesizerSettings::new(sample_rate as i32);
    match Synthesizer::new(sf, &settings) {
        Ok(mut s) => {
            s.set_master_volume(MASTER_VOLUME);
            for ch in 0..16 {
                s.process_midi_message(ch, 0xC0, 0, 0);
            }
            Some(s)
        }
        Err(e) => {
            log::error!("audio_engine: could not create synthesizer at {sample_rate} Hz: {e}");
            None
        }
    }
}

fn load_sound_font(path: &Path) -> Option<Arc<SoundFont>> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) => {
            log::error!(
                "audio_engine: could not read SoundFont {}: {e}",
                path.display()
            );
            return None;
        }
    };
    match SoundFont::new(&mut Cursor::new(bytes)) {
        Ok(sf) => Some(Arc::new(sf)),
        Err(e) => {
            log::error!("audio_engine: invalid SoundFont {}: {e}", path.display());
            None
        }
    }
}

impl AudioState {
    fn new(sound_font: Option<Arc<SoundFont>>, sound_font_path: PathBuf, sample_rate: u32) -> Self {
        let synth = sound_font.as_ref().and_then(|sf| new_synth(sf, sample_rate));
        Self {
            synth,
            chiptune: ChiptuneSynth::new(sample_rate),
            channel_engines: std::array::from_fn(|_| ChannelEngine::Soundfont),
            oneshot: None,
            sound_font,
            sound_font_path,
            sample_rate,
            seq: Sequencer::default(),
            rate: 1.0,
            live_synth: false,
            mix: DEFAULT_MIX,
            emit_pending: false,
            left: vec![0.0; BLOCK_FRAMES],
            right: vec![0.0; BLOCK_FRAMES],
        }
    }

    fn set_sample_rate(&mut self, sample_rate: u32) {
        if sample_rate == self.sample_rate {
            return;
        }
        self.sample_rate = sample_rate;
        self.chiptune.set_sample_rate(sample_rate);
        self.synth = self
            .sound_font
            .as_ref()
            .and_then(|sf| new_synth(sf, sample_rate));
    }

    fn pos_us(&self) -> u64 {
        self.seq.pos_us as u64
    }

    fn pos_ms(&self) -> u64 {
        self.pos_us() / 1000
    }

    fn send(&mut self, bytes: &[u8]) {
        let Some(&status) = bytes.first() else {
            return;
        };
        if !(0x80..0xF0).contains(&status) {
            return;
        }
        let d1 = bytes.get(1).copied().unwrap_or(0);
        let d2 = bytes.get(2).copied().unwrap_or(0);
        let channel = status & 0x0F;
        if status & 0xF0 == 0x90 && d2 > 0 && self.mix[usize::from(channel)].muted {
            return;
        }
        match self.channel_engines[usize::from(channel)] {
            ChannelEngine::Chiptune(_) => {
                self.chiptune.process_midi_message(channel, status & 0xF0, d1, d2);
            }
            ChannelEngine::Soundfont => {
                if let Some(synth) = self.synth.as_mut() {
                    synth.process_midi_message(
                        channel as i32,
                        (status & 0xF0) as i32,
                        d1 as i32,
                        d2 as i32,
                    );
                }
            }
        }
    }

    /// Sends each channel's mix volume (CC7) to both SoundFont and Chiptune engines.
    fn apply_mix(&mut self) {
        for (ch, m) in self.mix.iter().enumerate() {
            self.chiptune.process_midi_message(ch as u8, 0xB0, 7, m.volume);
            if let Some(s) = self.synth.as_mut() {
                s.process_midi_message(ch as i32, 0xB0, 7, i32::from(m.volume));
            }
        }
    }

    fn load(&mut self, key: String, events: Vec<TimedMidiEvent>, duration_us: u64, start_ms: u64) {
        let loop_us = if self.seq.key.as_deref() == Some(key.as_str()) {
            self.seq.loop_us
        } else {
            None
        };
        self.seq = Sequencer {
            key: Some(key),
            events,
            duration_us,
            next_idx: 0,
            pos_us: 0.0,
            is_playing: false,
            loop_us: loop_us.filter(|(_, end)| *end <= duration_us),
        };
        let start = if start_ms.saturating_mul(1000) >= duration_us {
            0
        } else {
            start_ms
        };
        self.position_at(start);
        self.seq.is_playing = duration_us > 0;
        self.emit_pending = true;
    }

    fn resume_if_paused_at(&mut self, key: &str, start_ms: u64) -> bool {
        if self.seq.key.as_deref() != Some(key) || self.seq.is_playing {
            return false;
        }
        let pos = self.pos_ms();
        if pos.abs_diff(start_ms) <= 5 && pos < self.seq.duration_us / 1000 {
            self.seq.is_playing = true;
            self.emit_pending = true;
            return true;
        }
        false
    }

    fn reset_synth(&mut self) {
        self.chiptune.reset();
        if let Some(s) = self.synth.as_mut() {
            for ch in 0..16 {
                s.process_midi_message(ch, 0xB0, 120, 0);
                s.process_midi_message(ch, 0xB0, 121, 0);
                s.process_midi_message(ch, 0xB0, 123, 0);
            }
            s.note_off_all(true);
            s.reset_all_controllers();
            s.reset();
            for ch in 0..16 {
                s.process_midi_message(ch, 0xC0, 0, 0);
            }
        }
        self.apply_mix();
    }

    fn position_at(&mut self, ms: u64) {
        let target_us = ms.saturating_mul(1000).min(self.seq.duration_us);
        self.reset_synth();
        self.chase_to(target_us);
    }

    fn loop_back(&mut self, start_us: u64) {
        self.chiptune.note_off_all(false);
        if let Some(s) = self.synth.as_mut() {
            for ch in 0..16 {
                s.process_midi_message(ch, 0xB0, 64, 0);
            }
            s.note_off_all(false);
        }
        self.chase_to(start_us);
    }

    fn chase_to(&mut self, target_us: u64) {
        let idx = self.seq.events.partition_point(|e| e.time_us < target_us);
        let chase: Vec<Vec<u8>> = self.seq.events[..idx]
            .iter()
            .filter(|e| {
                matches!(
                    e.bytes.first().map(|s| s & 0xF0),
                    Some(0xB0) | Some(0xC0) | Some(0xE0)
                )
            })
            .map(|e| e.bytes.clone())
            .collect();
        for b in chase {
            self.send(&b);
        }
        self.seq.next_idx = idx;
        self.seq.pos_us = target_us as f64;
    }

    fn dispatch_until(&mut self, until_us: u64) {
        while self.seq.next_idx < self.seq.events.len()
            && self.seq.events[self.seq.next_idx].time_us <= until_us
        {
            let bytes = std::mem::take(&mut self.seq.events[self.seq.next_idx].bytes);
            self.send(&bytes);
            self.seq.events[self.seq.next_idx].bytes = bytes;
            self.seq.next_idx += 1;
        }
    }

    fn render_interleaved(&mut self, out: &mut [f32]) {
        let frames = out.len() / 2;
        let sr = self.sample_rate as f32;
        let mut done = 0;
        while done < frames {
            let n = BLOCK_FRAMES.min(frames - done);
            if self.seq.is_playing && self.seq.key.is_some() {
                let pos = self.pos_us();
                self.dispatch_until(pos);
            }
            let (left, right) = (&mut self.left[..n], &mut self.right[..n]);
            match self.synth.as_mut() {
                Some(s) => s.render(left, right),
                None => {
                    left.fill(0.0);
                    right.fill(0.0);
                }
            }
            self.chiptune.render_add(left, right);
            if let Some(os) = self.oneshot.as_mut() {
                let ratio = os.sample_rate as f32 / sr;
                let total_frames = os.samples.len() / 2;
                let mut f_pos = os.pos_frame as f32;
                for i in 0..n {
                    let idx = f_pos as usize;
                    if idx < total_frames {
                        left[i] += os.samples[idx * 2];
                        right[i] += os.samples[idx * 2 + 1];
                        f_pos += ratio;
                    } else {
                        self.oneshot = None;
                        break;
                    }
                }
                if let Some(os) = self.oneshot.as_mut() {
                    os.pos_frame = f_pos as usize;
                    if os.pos_frame >= total_frames {
                        self.oneshot = None;
                    }
                }
            }
            for i in 0..n {
                let o = (done + i) * 2;
                out[o] = soft_clip(self.left[i]);
                out[o + 1] = soft_clip(self.right[i]);
            }
            if self.seq.is_playing && self.seq.key.is_some() {
                self.seq.pos_us += n as f64 * 1_000_000.0 / sr as f64 * self.rate as f64;
                if let Some((start, end)) =
                    self.seq.loop_us.filter(|(_, end)| self.pos_us() >= *end)
                {
                    self.dispatch_until(end);
                    self.loop_back(start);
                    self.emit_pending = true;
                } else if self.pos_us() >= self.seq.duration_us {
                    let end = self.seq.duration_us;
                    self.dispatch_until(end);
                    self.seq.pos_us = end as f64;
                    self.seq.is_playing = false;
                    self.emit_pending = true;
                }
            }
            done += n;
        }
    }

    fn progress(&self) -> Option<PlaybackProgress> {
        self.seq.key.as_ref().map(|k| PlaybackProgress {
            key: k.clone(),
            position_ms: self.pos_ms(),
            duration_ms: self.seq.duration_us / 1000,
            is_playing: self.seq.is_playing,
        })
    }
}

/// Real-time thread-safe audio engine (`Send + Sync`).
pub struct AudioEngine {
    state: Arc<Mutex<AudioState>>,
    output_available: Arc<AtomicBool>,
    callback_frames: Arc<AtomicU32>,
    output_latency_us: Arc<AtomicU32>,
    shutdown: Arc<AtomicBool>,
    audio_stop: Mutex<Option<Sender<()>>>,
    threads: Mutex<Vec<JoinHandle<()>>>,
}

impl AudioEngine {
    /// Creates an engine backed by `cpal` (falls back to null clock if no output device exists).
    pub fn new(sf2_path: &Path, emitter: ProgressEmitter) -> Self {
        let engine = Self::build(sf2_path, emitter);
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let (ready_tx, ready_rx) = mpsc::channel::<bool>();
        let state = Arc::clone(&engine.state);
        let available = Arc::clone(&engine.output_available);
        let meters = OutputMeters {
            frames: Arc::clone(&engine.callback_frames),
            latency_us: Arc::clone(&engine.output_latency_us),
        };
        let spawn = std::thread::Builder::new()
            .name("sonatyr-audio-output".into())
            .spawn(move || audio_thread(state, available, meters, stop_rx, ready_tx));
        match spawn {
            Ok(handle) => {
                lock(&engine.threads).push(handle);
                *lock(&engine.audio_stop) = Some(stop_tx);
                match ready_rx.recv_timeout(Duration::from_secs(5)) {
                    Ok(true) => log::info!("audio_engine: audio output active"),
                    Ok(false) => log::warn!("audio_engine: no audio device; null output mode"),
                    Err(_) => log::warn!("audio_engine: audio device is slow to respond"),
                }
            }
            Err(e) => log::error!("audio_engine: could not spawn audio thread: {e}"),
        }
        engine
    }

    /// Creates a headless engine for tests/offline diagnostics: time advances via `render_offline`.
    pub fn new_headless(sf2_path: &Path, emitter: ProgressEmitter) -> Self {
        Self::build(sf2_path, emitter)
    }

    fn build(sf2_path: &Path, emitter: ProgressEmitter) -> Self {
        let sf = load_sound_font(sf2_path);
        let state = Arc::new(Mutex::new(AudioState::new(
            sf,
            sf2_path.to_path_buf(),
            PREFERRED_SAMPLE_RATE,
        )));
        let shutdown = Arc::new(AtomicBool::new(false));
        let engine = Self {
            state: Arc::clone(&state),
            output_available: Arc::new(AtomicBool::new(false)),
            callback_frames: Arc::new(AtomicU32::new(0)),
            output_latency_us: Arc::new(AtomicU32::new(0)),
            shutdown: Arc::clone(&shutdown),
            audio_stop: Mutex::new(None),
            threads: Mutex::new(Vec::new()),
        };
        let spawn = std::thread::Builder::new()
            .name("sonatyr-audio-progress".into())
            .spawn(move || progress_thread(state, emitter, shutdown));
        match spawn {
            Ok(h) => lock(&engine.threads).push(h),
            Err(e) => log::error!("audio_engine: could not spawn progress thread: {e}"),
        }
        engine
    }

    pub fn has_audio_device(&self) -> bool {
        self.output_available.load(Ordering::SeqCst)
    }

    pub fn callback_frames(&self) -> u32 {
        self.callback_frames.load(Ordering::Relaxed)
    }

    pub fn output_latency_us(&self) -> u32 {
        self.output_latency_us.load(Ordering::Relaxed)
    }

    pub fn sound_font(&self) -> Option<Arc<SoundFont>> {
        lock(&self.state).sound_font.clone()
    }

    pub fn active_soundfont_path(&self) -> PathBuf {
        lock(&self.state).sound_font_path.clone()
    }

    pub fn gm_programs(&self) -> Vec<u8> {
        lock(&self.state)
            .sound_font
            .as_ref()
            .map(|sf| crate::soundfont::gm_programs(sf))
            .unwrap_or_default()
    }

    pub fn synth_available(&self) -> bool {
        lock(&self.state).synth.is_some()
    }

    pub fn sample_rate(&self) -> u32 {
        lock(&self.state).sample_rate
    }

    pub fn load_soundfont(&self, path: &Path) -> Result<(), String> {
        let sf = load_sound_font(path)
            .ok_or_else(|| format!("Failed to load SoundFont '{}'", path.display()))?;
        let mut st = lock(&self.state);
        let synth = new_synth(&sf, st.sample_rate)
            .ok_or_else(|| format!("SoundFont '{}' is incompatible", path.display()))?;
        st.sound_font = Some(sf);
        st.sound_font_path = path.to_path_buf();
        st.synth = Some(synth);
        if st.seq.key.is_some() {
            let pos = st.pos_ms();
            st.position_at(pos);
        }
        log::info!("audio_engine: active SoundFont {}", path.display());
        Ok(())
    }

    pub fn is_playing(&self) -> bool {
        lock(&self.state).seq.is_playing
    }

    pub fn position_ms(&self) -> u64 {
        lock(&self.state).pos_ms()
    }

    pub fn active_key(&self) -> Option<String> {
        lock(&self.state).seq.key.clone()
    }

    pub fn current_progress(&self) -> Option<PlaybackProgress> {
        lock(&self.state).progress()
    }

    pub fn play_sequence(
        &self,
        key: &str,
        events: Vec<TimedMidiEvent>,
        duration_us: u64,
        start_ms: u64,
    ) -> Result<(), String> {
        let mut st = lock(&self.state);
        if st.resume_if_paused_at(key, start_ms) {
            return Ok(());
        }
        st.load(key.to_string(), events, duration_us, start_ms);
        Ok(())
    }

    pub fn replace_sequence(
        &self,
        key: &str,
        events: Vec<TimedMidiEvent>,
        duration_us: u64,
    ) -> bool {
        let mut st = lock(&self.state);
        if st.seq.key.as_deref() != Some(key) {
            return false;
        }
        if let Some(s) = st.synth.as_mut() {
            for ch in 0..16 {
                s.process_midi_message(ch, 0xB0, 64, 0);
            }
            s.note_off_all(false);
        }
        let pos = st.pos_us().min(duration_us);
        st.seq.events = events;
        st.seq.duration_us = duration_us;
        st.seq.loop_us = st.seq.loop_us.filter(|(_, end)| *end <= duration_us);
        st.chase_to(pos);
        if pos >= duration_us {
            st.seq.is_playing = false;
        }
        st.emit_pending = true;
        true
    }

    pub fn set_channel_mix(&self, mix: &[(u8, u8, bool)]) {
        let mut st = lock(&self.state);
        for &(ch, volume, muted) in mix.iter().filter(|(ch, _, _)| *ch < 16) {
            let slot = usize::from(ch);
            let was_muted = st.mix[slot].muted;
            let vol = volume.min(127);
            st.mix[slot] = ChannelMix { volume: vol, muted };
            st.chiptune.process_midi_message(ch, 0xB0, 7, vol);
            if muted && !was_muted {
                st.chiptune.process_midi_message(ch, 0xB0, 120, 0);
            }
            if let Some(s) = st.synth.as_mut() {
                s.process_midi_message(i32::from(ch), 0xB0, 7, i32::from(vol));
                if muted && !was_muted {
                    s.process_midi_message(i32::from(ch), 0xB0, 120, 0);
                }
            }
        }
    }

    /// Configures whether each MIDI channel uses SoundFont or a Chiptune patch.
    pub fn set_channel_engines(&self, engines: &[(u8, ChannelEngine)]) {
        let mut st = lock(&self.state);
        st.channel_engines = std::array::from_fn(|_| ChannelEngine::Soundfont);
        for (ch, eng) in engines.iter().filter(|(ch, _)| *ch < 16) {
            st.channel_engines[usize::from(*ch)] = eng.clone();
            if let ChannelEngine::Chiptune(patch) = eng {
                st.chiptune.set_channel_patch(*ch, patch.clone());
            }
        }
    }

    /// Plays a short interleaved stereo PCM buffer (used for procedural SFX auditioning).
    pub fn play_pcm_oneshot(&self, samples: Vec<f32>, sample_rate: u32) {
        let mut st = lock(&self.state);
        st.oneshot = Some(OneShotPcm {
            samples,
            pos_frame: 0,
            sample_rate: sample_rate.max(8_000),
        });
    }

    pub fn pause(&self) -> Result<(), String> {
        let mut st = lock(&self.state);
        if st.seq.is_playing {
            st.seq.is_playing = false;
            if let Some(s) = st.synth.as_mut() {
                s.note_off_all(false);
            }
        }
        st.emit_pending = st.seq.key.is_some();
        Ok(())
    }

    pub fn seek(&self, ms: u64) -> Result<(), String> {
        let mut st = lock(&self.state);
        if st.seq.key.is_none() {
            return Err("No active sequence loaded".to_string());
        }
        st.position_at(ms);
        st.emit_pending = true;
        Ok(())
    }

    pub fn stop(&self) -> Result<(), String> {
        let mut st = lock(&self.state);
        st.seq.is_playing = false;
        st.reset_synth();
        st.seq.next_idx = 0;
        st.seq.pos_us = 0.0;
        st.emit_pending = st.seq.key.is_some();
        Ok(())
    }

    pub fn set_loop(&self, range: Option<(u64, u64)>) -> Result<(), String> {
        let mut st = lock(&self.state);
        let Some((start_ms, end_ms)) = range else {
            st.seq.loop_us = None;
            return Ok(());
        };
        if st.seq.key.is_none() {
            return Err("No active sequence loaded".to_string());
        }
        let start = start_ms.saturating_mul(1000);
        let end = end_ms.saturating_mul(1000).min(st.seq.duration_us);
        if end < start + MIN_LOOP_US {
            return Err("Loop region is too short".to_string());
        }
        st.seq.loop_us = Some((start, end));
        let pos = st.pos_us();
        if pos < start || pos >= end {
            st.position_at(start / 1000);
            st.emit_pending = true;
        }
        Ok(())
    }

    pub fn set_live_synth(&self, enabled: bool) {
        let mut st = lock(&self.state);
        if st.live_synth && !enabled && !st.seq.is_playing {
            if let Some(s) = st.synth.as_mut() {
                s.note_off_all(false);
            }
        }
        if enabled && !st.live_synth && st.mix != DEFAULT_MIX {
            st.mix = DEFAULT_MIX;
            st.apply_mix();
        }
        st.live_synth = enabled;
    }

    pub fn send_live_midi(&self, bytes: &[u8]) {
        let mut st = lock(&self.state);
        if st.live_synth {
            st.send(bytes);
        }
    }

    pub fn render_offline(&self, frames: usize) -> Vec<f32> {
        let mut out = vec![0.0f32; frames * 2];
        lock(&self.state).render_interleaved(&mut out);
        out
    }
}

impl Drop for AudioEngine {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::SeqCst);
        if let Some(tx) = lock(&self.audio_stop).take() {
            let _ = tx.send(());
        }
        for h in lock(&self.threads).drain(..) {
            let _ = h.join();
        }
    }
}

/// Renders a MIDI file offline without touching the live engine.
pub fn render_file_offline(
    sound_font: Arc<SoundFont>,
    path: &Path,
    sample_rate: u32,
    sink: impl FnMut(&[f32]) -> Result<(), String>,
) -> Result<u64, String> {
    let (events, duration_ms) = read_timed_events(path)?;
    let duration_us = (duration_ms * 1000).max(events.last().map(|e| e.time_us).unwrap_or(0));
    render_events_offline(sound_font, events, duration_us, sample_rate, sink)
}

/// Renders in-memory MIDI events offline using per-channel SoundFont/Chiptune engines.
pub fn render_events_offline_with_engines(
    sound_font: Arc<SoundFont>,
    events: Vec<TimedMidiEvent>,
    duration_us: u64,
    sample_rate: u32,
    engines: &[(u8, ChannelEngine)],
    mut sink: impl FnMut(&[f32]) -> Result<(), String>,
) -> Result<u64, String> {
    let mut st = AudioState::new(Some(sound_font), PathBuf::new(), sample_rate);
    if st.synth.is_none() {
        return Err("No valid SoundFont loaded for offline render".to_string());
    }
    for (ch, eng) in engines.iter().filter(|(ch, _)| *ch < 16) {
        st.channel_engines[usize::from(*ch)] = eng.clone();
        if let ChannelEngine::Chiptune(patch) = eng {
            st.chiptune.set_channel_patch(*ch, patch.clone());
        }
    }
    st.seq = Sequencer {
        key: Some("offline".into()),
        events,
        duration_us,
        is_playing: duration_us > 0,
        ..Sequencer::default()
    };
    let mut buf = vec![0.0f32; EXPORT_BLOCK_FRAMES * 2];
    let mut frames = 0u64;
    while st.seq.is_playing {
        st.render_interleaved(&mut buf);
        sink(&buf)?;
        frames += EXPORT_BLOCK_FRAMES as u64;
    }
    let tail = (sample_rate * EXPORT_TAIL_SECS) as usize;
    let mut done = 0;
    while done < tail {
        let n = EXPORT_BLOCK_FRAMES.min(tail - done);
        st.render_interleaved(&mut buf[..n * 2]);
        sink(&buf[..n * 2])?;
        done += n;
    }
    Ok(frames + tail as u64)
}

/// Renders in-memory MIDI events offline to an interleaved stereo sink.
pub fn render_events_offline(
    sound_font: Arc<SoundFont>,
    events: Vec<TimedMidiEvent>,
    duration_us: u64,
    sample_rate: u32,
    sink: impl FnMut(&[f32]) -> Result<(), String>,
) -> Result<u64, String> {
    render_events_offline_with_engines(sound_font, events, duration_us, sample_rate, &[], sink)
}

/// Streams rendered stereo PCM directly to a 16-bit WAV file.
pub fn render_events_to_wav(
    sound_font: Arc<SoundFont>,
    sample_rate: u32,
    events: Vec<TimedMidiEvent>,
    duration_us: u64,
    dest_path: &Path,
) -> Result<PathBuf, String> {
    let mut writer = WavWriter::create(dest_path, sample_rate, 2)?;
    render_events_offline(sound_font, events, duration_us, sample_rate, |chunk| {
        writer.write(chunk)
    })?;
    writer.finish(sample_rate)
}

fn progress_thread(
    state: Arc<Mutex<AudioState>>,
    emitter: ProgressEmitter,
    shutdown: Arc<AtomicBool>,
) {
    while !shutdown.load(Ordering::SeqCst) {
        std::thread::sleep(PROGRESS_INTERVAL);
        let progress = {
            let mut st = lock(&state);
            if st.seq.is_playing || st.emit_pending {
                st.emit_pending = false;
                st.progress()
            } else {
                None
            }
        };
        if let Some(p) = progress {
            emitter(p);
        }
    }
}

fn run_null_clock(state: &Arc<Mutex<AudioState>>, stop_rx: &mpsc::Receiver<()>) {
    let start = Instant::now();
    let mut rendered: u64 = 0;
    let mut scratch: Vec<f32> = vec![0.0; 4096 * 2];
    loop {
        match stop_rx.recv_timeout(Duration::from_millis(10)) {
            Ok(()) | Err(RecvTimeoutError::Disconnected) => return,
            Err(RecvTimeoutError::Timeout) => {}
        }
        let mut st = lock(state);
        let sr = st.sample_rate as u64;
        let target = (start.elapsed().as_micros() as u64).saturating_mul(sr) / 1_000_000;
        if target > rendered + sr {
            rendered = target - sr;
        }
        while rendered < target {
            let n = ((target - rendered) as usize).min(4096);
            st.render_interleaved(&mut scratch[..n * 2]);
            rendered += n as u64;
        }
    }
}

#[derive(Clone)]
struct OutputMeters {
    frames: Arc<AtomicU32>,
    latency_us: Arc<AtomicU32>,
}

fn audio_thread(
    state: Arc<Mutex<AudioState>>,
    available: Arc<AtomicBool>,
    frames: OutputMeters,
    stop_rx: mpsc::Receiver<()>,
    ready_tx: Sender<bool>,
) {
    let failed = Arc::new(AtomicBool::new(false));
    match open_output_stream(&state, &failed, &frames) {
        Ok(stream) => {
            available.store(true, Ordering::SeqCst);
            let _ = ready_tx.send(true);
            loop {
                match stop_rx.recv_timeout(Duration::from_millis(200)) {
                    Ok(()) | Err(RecvTimeoutError::Disconnected) => {
                        drop(stream);
                        return;
                    }
                    Err(RecvTimeoutError::Timeout) => {
                        if failed.load(Ordering::SeqCst) {
                            log::error!("audio_engine: device failed; switching to null output");
                            drop(stream);
                            available.store(false, Ordering::SeqCst);
                            run_null_clock(&state, &stop_rx);
                            return;
                        }
                    }
                }
            }
        }
        Err(e) => {
            log::warn!("audio_engine: audio output unavailable: {e}");
            available.store(false, Ordering::SeqCst);
            let _ = ready_tx.send(false);
            run_null_clock(&state, &stop_rx);
        }
    }
}

fn choose_config(device: &cpal::Device) -> Result<cpal::SupportedStreamConfig, String> {
    use cpal::traits::DeviceTrait;
    use cpal::SampleFormat;
    let supported = |f: SampleFormat| {
        matches!(
            f,
            SampleFormat::F32 | SampleFormat::I16 | SampleFormat::U16 | SampleFormat::I32
        )
    };
    let default = device.default_output_config().ok();
    let rate = default
        .as_ref()
        .map(|d| d.sample_rate().0)
        .unwrap_or(PREFERRED_SAMPLE_RATE);
    if let Ok(configs) = device.supported_output_configs() {
        let mut candidates: Vec<cpal::SupportedStreamConfigRange> = configs
            .filter(|c| {
                supported(c.sample_format())
                    && c.channels() >= 1
                    && c.min_sample_rate().0 <= rate
                    && c.max_sample_rate().0 >= rate
            })
            .collect();
        candidates.sort_by_key(|c| {
            (
                c.channels() != 2,
                c.sample_format() != SampleFormat::F32,
                c.channels(),
            )
        });
        if let Some(c) = candidates.into_iter().next() {
            return Ok(c.with_sample_rate(cpal::SampleRate(rate)));
        }
    }
    let def = default.ok_or_else(|| "no output configuration".to_string())?;
    if supported(def.sample_format()) {
        Ok(def)
    } else {
        Err(format!(
            "unsupported sample format: {:?}",
            def.sample_format()
        ))
    }
}

fn low_latency_buffer(supported: &cpal::SupportedStreamConfig) -> Option<cpal::BufferSize> {
    match supported.buffer_size() {
        cpal::SupportedBufferSize::Range { min, max } if *min <= *max => {
            Some(cpal::BufferSize::Fixed(TARGET_BUFFER_FRAMES.clamp(*min, *max)))
        }
        cpal::SupportedBufferSize::Range { .. } => None,
        cpal::SupportedBufferSize::Unknown => Some(cpal::BufferSize::Fixed(TARGET_BUFFER_FRAMES)),
    }
}

fn open_output_stream(
    state: &Arc<Mutex<AudioState>>,
    failed: &Arc<AtomicBool>,
    frames: &OutputMeters,
) -> Result<cpal::Stream, String> {
    use cpal::traits::{HostTrait, StreamTrait};
    use cpal::SampleFormat;

    let host = cpal::default_host();
    let device = host
        .default_output_device()
        .ok_or_else(|| "no output device".to_string())?;
    let supported = choose_config(&device)?;
    let format = supported.sample_format();
    let config: cpal::StreamConfig = supported.config();
    let sr = config.sample_rate.0;
    if !(16_000..=192_000).contains(&sr) {
        return Err(format!("unsupported sample rate: {sr} Hz"));
    }
    lock(state).set_sample_rate(sr);
    let channels = config.channels as usize;
    let build = |cfg: &cpal::StreamConfig| match format {
        SampleFormat::F32 => build_stream::<f32>(&device, cfg, channels, state, failed, frames),
        SampleFormat::I16 => build_stream::<i16>(&device, cfg, channels, state, failed, frames),
        SampleFormat::U16 => build_stream::<u16>(&device, cfg, channels, state, failed, frames),
        SampleFormat::I32 => build_stream::<i32>(&device, cfg, channels, state, failed, frames),
        other => Err(format!("unsupported sample format: {other:?}")),
    };
    let low_latency = low_latency_buffer(&supported).and_then(|buffer_size| {
        let cfg = cpal::StreamConfig {
            buffer_size,
            ..config.clone()
        };
        build(&cfg).ok()
    });
    let stream = match low_latency {
        Some(stream) => stream,
        None => build(&config)?,
    };
    stream
        .play()
        .map_err(|e| format!("could not start output stream: {e}"))?;
    log::info!(
        "audio_engine: output {} Hz, {channels} channels, {format:?}",
        sr
    );
    Ok(stream)
}

fn build_stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    channels: usize,
    state: &Arc<Mutex<AudioState>>,
    failed: &Arc<AtomicBool>,
    frames_out: &OutputMeters,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample + cpal::FromSample<f32>,
{
    use cpal::traits::DeviceTrait;
    let st = Arc::clone(state);
    let failed_cb = Arc::clone(failed);
    let meters = frames_out.clone();
    let mut scratch: Vec<f32> = Vec::new();
    let channels = channels.max(1);
    device
        .build_output_stream(
            config,
            move |data: &mut [T], info: &cpal::OutputCallbackInfo| {
                let frames = data.len() / channels;
                meters.frames.store(frames as u32, Ordering::Relaxed);
                let ts = info.timestamp();
                if let Some(lat) = ts.playback.duration_since(&ts.callback) {
                    meters
                        .latency_us
                        .store(lat.as_micros().min(u32::MAX as u128) as u32, Ordering::Relaxed);
                }
                if scratch.len() < frames * 2 {
                    scratch.resize(frames * 2, 0.0);
                }
                lock(&st).render_interleaved(&mut scratch[..frames * 2]);
                for (f, frame) in data.chunks_mut(channels).enumerate() {
                    let l = scratch[f * 2];
                    let r = scratch[f * 2 + 1];
                    if channels == 1 {
                        frame[0] = T::from_sample(0.5 * (l + r));
                    } else {
                        for (c, s) in frame.iter_mut().enumerate() {
                            let v = match c {
                                0 => l,
                                1 => r,
                                _ => 0.0,
                            };
                            *s = T::from_sample(v);
                        }
                    }
                }
            },
            move |err| {
                log::error!("audio_engine: stream error: {err}");
                if matches!(err, cpal::StreamError::DeviceNotAvailable) {
                    failed_cb.store(true, Ordering::SeqCst);
                }
            },
            None,
        )
        .map_err(|e| format!("could not create output stream: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::midi::instrument_preview_events;
    use std::sync::OnceLock;

    fn sf2_path() -> &'static PathBuf {
        static P: OnceLock<(tempfile::TempDir, PathBuf)> = OnceLock::new();
        &P.get_or_init(|| {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("default_piano.sf2");
            crate::sf2_builder::ensure_soundfont(&path).unwrap();
            (dir, path)
        })
        .1
    }

    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|v| v * v).sum::<f32>() / x.len().max(1) as f32).sqrt()
    }

    fn peak(x: &[f32]) -> f32 {
        x.iter().fold(0f32, |m, v| m.max(v.abs()))
    }

    #[test]
    fn headless_playback_renders_non_silent_pcm() {
        let eng = AudioEngine::new_headless(sf2_path(), Arc::new(|_| {}));
        assert!(eng.synth_available());
        let (evs, dur) = instrument_preview_events(0);
        eng.play_sequence("preview:0", evs, dur, 0).unwrap();
        let out = eng.render_offline(22_050);
        assert_eq!(out.len(), 44_100);
        assert!(rms(&out) > 0.01, "rms={}", rms(&out));
        assert!(out.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
        eng.stop().unwrap();
        assert!(!eng.is_playing());
    }

    #[test]
    fn offline_wav_export_writes_valid_riff() {
        let dir = tempfile::tempdir().unwrap();
        let eng = AudioEngine::new_headless(sf2_path(), Arc::new(|_| {}));
        let sf = eng.sound_font().unwrap();
        let (evs, dur) = instrument_preview_events(0);
        let dest = dir.path().join("exports").join("test.wav");
        render_events_to_wav(sf, 22_050, evs, dur, &dest).unwrap();
        let bytes = std::fs::read(&dest).unwrap();
        assert!(bytes.len() > 44);
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(&bytes[8..12], b"WAVE");
    }

    #[test]
    fn live_note_on_and_off_work() {
        let eng = AudioEngine::new_headless(sf2_path(), Arc::new(|_| {}));
        eng.send_live_midi(&[0x90, 60, 100]);
        assert!(peak(&eng.render_offline(4_410)) < 1e-4);
        eng.set_live_synth(true);
        eng.send_live_midi(&[0x90, 64, 100]);
        assert!(rms(&eng.render_offline(8_820)) > 0.005);
        eng.send_live_midi(&[0x80, 64, 0]);
        eng.set_live_synth(false);
    }
}
