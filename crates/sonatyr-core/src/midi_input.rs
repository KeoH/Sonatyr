//! Live USB-MIDI input monitoring and quantized pattern recording (Phase 2C).
//!
//! Tauri-independent module built on `midir` (ALSA on Linux, CoreMIDI on macOS,
//! WinMM on Windows) plus an always-available built-in simulator port so recording
//! and live monitoring can be tested without a physical MIDI controller.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use uuid::Uuid;

use crate::midi::{TimedMidiEvent, TICKS_PER_QUARTER};
use crate::models::{MidiInputStatus, MidiLiveNoteEvent, MidiPortInfo, PatternNote};

pub const SIMULATOR_PORT_ID: &str = "simulator";
pub const SIMULATOR_PORT_NAME: &str = "MIDI Simulator (no keyboard)";
#[cfg(not(target_os = "android"))]
const MIDIR_PREFIX: &str = "midir:";
#[cfg(not(target_os = "android"))]
const CLIENT_NAME: &str = "sonatyr";

const DEFAULT_SIM_STEP_MS: u64 = 280;
const SIM_ARPEGGIO_KEYS: [u8; 4] = [60, 64, 67, 72]; // C4, E4, G4, C5

/// Callback invoked for each accepted live MIDI message: `(raw_bytes, parsed_note_event)`.
pub type LiveMidiSink = Arc<dyn Fn(&[u8], Option<MidiLiveNoteEvent>) + Send + Sync>;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// Lists available MIDI input ports. Never fails: if the system MIDI backend is
/// unavailable, only the built-in simulator is returned.
pub fn list_ports() -> Vec<MidiPortInfo> {
    let mut ports: Vec<MidiPortInfo> = Vec::new();
    #[cfg(not(target_os = "android"))]
    match midir::MidiInput::new(CLIENT_NAME) {
        Ok(input) => {
            for port in input.ports() {
                match input.port_name(&port) {
                    Ok(name) => {
                        if name.starts_with(CLIENT_NAME) {
                            continue;
                        }
                        let is_virtual = name.contains("Through");
                        ports.push(MidiPortInfo {
                            id: format!("{MIDIR_PREFIX}{name}"),
                            name,
                            is_virtual,
                        });
                    }
                    Err(e) => log::warn!("midi_input: could not read port name: {e}"),
                }
            }
        }
        Err(e) => log::warn!("midi_input: system MIDI unavailable ({e}); simulator only"),
    }
    ports.push(MidiPortInfo {
        id: SIMULATOR_PORT_ID.to_string(),
        name: SIMULATOR_PORT_NAME.to_string(),
        is_virtual: true,
    });
    ports
}

/// Decodes a raw NoteOn/NoteOff message into a [`MidiLiveNoteEvent`].
/// NoteOn with velocity 0 is treated as NoteOff per the MIDI specification.
pub fn parse_live_note_event(bytes: &[u8]) -> Option<MidiLiveNoteEvent> {
    let status = *bytes.first()?;
    if !(0x80..0xF0).contains(&status) || bytes.len() < 3 {
        return None;
    }
    let key = bytes[1] & 0x7F;
    let vel = bytes[2] & 0x7F;
    match status & 0xF0 {
        0x90 if vel > 0 => Some(MidiLiveNoteEvent {
            key,
            velocity: vel,
            is_note_on: true,
        }),
        0x90 | 0x80 => Some(MidiLiveNoteEvent {
            key,
            velocity: vel,
            is_note_on: false,
        }),
        _ => None,
    }
}

fn filter_channel_message(bytes: &[u8]) -> Option<Vec<u8>> {
    let status = *bytes.first()?;
    if !(0x80..0xF0).contains(&status) {
        return None;
    }
    let needed = match status & 0xF0 {
        0x80 | 0x90 | 0xB0 | 0xE0 => 3,
        _ => return None,
    };
    if bytes.len() < needed {
        return None;
    }
    Some(bytes[..needed].to_vec())
}

fn us_to_ticks(time_us: u64, bpm: u32) -> f64 {
    let safe_bpm = bpm.max(1) as f64;
    (time_us as f64) * safe_bpm * (TICKS_PER_QUARTER as f64) / 60_000_000.0
}

fn quantize_tick(raw_ticks: f64, grid_ticks: u32) -> u32 {
    let grid = grid_ticks.max(1) as f64;
    ((raw_ticks / grid).round().max(0.0) as u32) * grid_ticks.max(1)
}

/// Converts timestamped raw MIDI events into quantized [`PatternNote`] entries
/// bounded inside `[0, total_pattern_ticks)`.
pub fn quantize_events_to_notes(
    events: &[TimedMidiEvent],
    bpm: u32,
    grid_ticks: u32,
    total_pattern_ticks: u32,
) -> Vec<PatternNote> {
    let grid = grid_ticks.max(1);
    let total = total_pattern_ticks.max(grid);
    let mut open_notes: HashMap<u8, VecDeque<(u64, u8)>> = HashMap::new();
    let mut notes: Vec<PatternNote> = Vec::new();
    let last_time_us = events.last().map(|e| e.time_us).unwrap_or(0);

    let push_note = |out: &mut Vec<PatternNote>, key: u8, velocity: u8, start_us: u64, end_us: u64| {
        let start_tick = quantize_tick(us_to_ticks(start_us, bpm), grid);
        if start_tick >= total {
            return;
        }
        let end_tick = quantize_tick(us_to_ticks(end_us.max(start_us), bpm), grid);
        let raw_dur = end_tick.saturating_sub(start_tick).max(grid);
        let max_dur = total - start_tick;
        let duration = raw_dur.min(max_dur);
        if duration == 0 {
            return;
        }
        out.push(PatternNote {
            id: format!("midi_{}", Uuid::new_v4().simple()),
            tick: start_tick,
            duration,
            key,
            velocity: velocity.clamp(1, 127),
            voice: 0,
            accidental: None,
            tie_next: false,
            arpeggio: false,
            staff: None,
        });
    };

    for ev in events {
        let Some(parsed) = parse_live_note_event(&ev.bytes) else {
            continue;
        };
        if parsed.is_note_on {
            open_notes
                .entry(parsed.key)
                .or_default()
                .push_back((ev.time_us, parsed.velocity));
        } else if let Some(queue) = open_notes.get_mut(&parsed.key) {
            if let Some((start_us, vel)) = queue.pop_front() {
                push_note(&mut notes, parsed.key, vel, start_us, ev.time_us);
            }
        }
    }

    // Close any notes still held when recording stopped.
    for (key, mut queue) in open_notes {
        while let Some((start_us, vel)) = queue.pop_front() {
            push_note(&mut notes, key, vel, start_us, last_time_us);
        }
    }

    notes.sort_by_key(|n| (n.tick, n.key));
    notes
}

struct SharedCapture {
    sink: LiveMidiSink,
    recording: Arc<AtomicBool>,
    record_t0: Arc<Mutex<Option<Instant>>>,
    events: Arc<Mutex<Vec<TimedMidiEvent>>>,
}

impl SharedCapture {
    fn handle_raw(&self, bytes: &[u8]) {
        let Some(msg) = filter_channel_message(bytes) else {
            return;
        };
        if self.recording.load(Ordering::SeqCst) {
            if let Some(t0) = *lock(&self.record_t0) {
                let elapsed_us = t0.elapsed().as_micros() as u64;
                lock(&self.events).push(TimedMidiEvent::new(elapsed_us, msg.clone()));
            }
        }
        let note_ev = parse_live_note_event(&msg);
        (self.sink)(&msg, note_ev);
    }
}

enum ActiveConnection {
    Simulator,
    #[cfg(not(target_os = "android"))]
    Midir(#[allow(dead_code)] midir::MidiInputConnection<()>),
}

struct SimThread {
    stop_tx: Sender<()>,
    handle: JoinHandle<()>,
}

/// Manages a connected MIDI input port (or simulator), live monitoring flag, and take buffer.
pub struct MidiInputEngine {
    shared: Arc<SharedCapture>,
    monitoring: AtomicBool,
    connected_port: Mutex<Option<String>>,
    connection: Mutex<Option<ActiveConnection>>,
    sim_thread: Mutex<Option<SimThread>>,
    sim_step_ms: u64,
}

impl MidiInputEngine {
    pub fn new(sink: LiveMidiSink) -> Self {
        Self::with_sim_step(sink, DEFAULT_SIM_STEP_MS)
    }

    fn with_sim_step(sink: LiveMidiSink, sim_step_ms: u64) -> Self {
        Self {
            shared: Arc::new(SharedCapture {
                sink,
                recording: Arc::new(AtomicBool::new(false)),
                record_t0: Arc::new(Mutex::new(None)),
                events: Arc::new(Mutex::new(Vec::new())),
            }),
            monitoring: AtomicBool::new(true),
            connected_port: Mutex::new(None),
            connection: Mutex::new(None),
            sim_thread: Mutex::new(None),
            sim_step_ms: sim_step_ms.max(10),
        }
    }

    pub fn status(&self) -> MidiInputStatus {
        MidiInputStatus {
            connected_port: lock(&self.connected_port).clone(),
            monitoring: self.monitoring.load(Ordering::SeqCst),
            recording: self.shared.recording.load(Ordering::SeqCst),
        }
    }

    pub fn set_monitoring(&self, enabled: bool) -> MidiInputStatus {
        self.monitoring.store(enabled, Ordering::SeqCst);
        self.status()
    }

    pub fn connect(&self, port_id: &str) -> Result<MidiInputStatus, String> {
        self.disconnect();
        if port_id == SIMULATOR_PORT_ID {
            *lock(&self.connection) = Some(ActiveConnection::Simulator);
            *lock(&self.connected_port) = Some(SIMULATOR_PORT_ID.to_string());
            return Ok(self.status());
        }

        #[cfg(not(target_os = "android"))]
        {
            let target_name = port_id
                .strip_prefix(MIDIR_PREFIX)
                .ok_or_else(|| format!("Unknown MIDI port id: {port_id}"))?;
            let input = midir::MidiInput::new(CLIENT_NAME)
                .map_err(|e| format!("Failed to initialize MIDI input: {e}"))?;
            let port = input
                .ports()
                .into_iter()
                .find(|p| input.port_name(p).ok().as_deref() == Some(target_name))
                .ok_or_else(|| format!("MIDI port not found: {target_name}"))?;
            let shared = Arc::clone(&self.shared);
            let conn = input
                .connect(
                    &port,
                    "sonatyr-in",
                    move |_stamp, message, _| {
                        shared.handle_raw(message);
                    },
                    (),
                )
                .map_err(|e| format!("Failed to open MIDI port {target_name}: {e}"))?;
            *lock(&self.connection) = Some(ActiveConnection::Midir(conn));
            *lock(&self.connected_port) = Some(port_id.to_string());
            return Ok(self.status());
        }

        #[cfg(target_os = "android")]
        Err(format!("MIDI port not supported on this platform: {port_id}"))
    }

    pub fn disconnect(&self) -> MidiInputStatus {
        self.stop_sim_thread();
        self.shared.recording.store(false, Ordering::SeqCst);
        *lock(&self.shared.record_t0) = None;
        lock(&self.shared.events).clear();
        *lock(&self.connection) = None;
        *lock(&self.connected_port) = None;
        self.status()
    }

    pub fn start_recording(&self) -> Result<MidiInputStatus, String> {
        let port = lock(&self.connected_port).clone();
        let Some(port_id) = port else {
            return Err("No MIDI input port is connected".to_string());
        };
        if self.shared.recording.load(Ordering::SeqCst) {
            return Ok(self.status());
        }
        lock(&self.shared.events).clear();
        *lock(&self.shared.record_t0) = Some(Instant::now());
        self.shared.recording.store(true, Ordering::SeqCst);

        if port_id == SIMULATOR_PORT_ID {
            self.start_sim_thread()?;
        }
        Ok(self.status())
    }

    pub fn stop_recording_quantized(
        &self,
        bpm: u32,
        grid_ticks: u32,
        total_pattern_ticks: u32,
    ) -> Result<Vec<PatternNote>, String> {
        self.stop_sim_thread();
        self.shared.recording.store(false, Ordering::SeqCst);
        *lock(&self.shared.record_t0) = None;
        let events = std::mem::take(&mut *lock(&self.shared.events));
        Ok(quantize_events_to_notes(
            &events,
            bpm,
            grid_ticks,
            total_pattern_ticks,
        ))
    }

    pub fn cancel_recording(&self) -> MidiInputStatus {
        self.stop_sim_thread();
        self.shared.recording.store(false, Ordering::SeqCst);
        *lock(&self.shared.record_t0) = None;
        lock(&self.shared.events).clear();
        self.status()
    }

    fn start_sim_thread(&self) -> Result<(), String> {
        self.stop_sim_thread();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let shared = Arc::clone(&self.shared);
        let step = Duration::from_millis(self.sim_step_ms);
        let hold = Duration::from_millis((self.sim_step_ms * 3) / 4);
        let gap = step.saturating_sub(hold);
        let handle = std::thread::Builder::new()
            .name("midi-sim-rec".into())
            .spawn(move || {
                for (idx, &key) in SIM_ARPEGGIO_KEYS.iter().enumerate() {
                    let vel = (90 + (idx as u8 * 5)).min(120);
                    shared.handle_raw(&[0x90, key, vel]);
                    if !matches!(stop_rx.recv_timeout(hold), Err(RecvTimeoutError::Timeout)) {
                        shared.handle_raw(&[0x80, key, 0]);
                        return;
                    }
                    shared.handle_raw(&[0x80, key, 0]);
                    if !gap.is_zero()
                        && !matches!(stop_rx.recv_timeout(gap), Err(RecvTimeoutError::Timeout))
                    {
                        return;
                    }
                }
            })
            .map_err(|e| format!("Failed to start MIDI simulator thread: {e}"))?;
        *lock(&self.sim_thread) = Some(SimThread { stop_tx, handle });
        Ok(())
    }

    fn stop_sim_thread(&self) {
        if let Some(sim) = lock(&self.sim_thread).take() {
            let _ = sim.stop_tx.send(());
            let _ = sim.handle.join();
        }
    }
}

impl Drop for MidiInputEngine {
    fn drop(&mut self) {
        self.stop_sim_thread();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_live_note_handles_on_off_and_ignores_cc() {
        assert_eq!(
            parse_live_note_event(&[0x90, 60, 100]),
            Some(MidiLiveNoteEvent {
                key: 60,
                velocity: 100,
                is_note_on: true,
            })
        );
        assert_eq!(
            parse_live_note_event(&[0x92, 64, 0]),
            Some(MidiLiveNoteEvent {
                key: 64,
                velocity: 0,
                is_note_on: false,
            })
        );
        assert_eq!(
            parse_live_note_event(&[0x80, 67, 40]),
            Some(MidiLiveNoteEvent {
                key: 67,
                velocity: 40,
                is_note_on: false,
            })
        );
        assert_eq!(parse_live_note_event(&[0xB0, 64, 127]), None);
        assert_eq!(parse_live_note_event(&[0xF8]), None);
    }

    #[test]
    fn quantize_handles_overlapping_short_taps_and_truncation() {
        // At 120 BPM, 1 quarter note (480 ticks) = 500_000 us, 1/16 (120 ticks) = 125_000 us.
        let events = vec![
            // Short tap on C4 slightly early -> snaps to tick 0, clamped to grid (120).
            TimedMidiEvent::new(5_000, vec![0x90, 60, 96]),
            TimedMidiEvent::new(30_000, vec![0x80, 60, 0]),
            // Overlapping same-pitch E4 notes.
            TimedMidiEvent::new(500_000, vec![0x90, 64, 100]),
            TimedMidiEvent::new(750_000, vec![0x90, 64, 80]),
            TimedMidiEvent::new(1_000_000, vec![0x80, 64, 0]),
            TimedMidiEvent::new(1_250_000, vec![0x80, 64, 0]),
            // Note starting inside bar 1 but extending past total_pattern_ticks (1920).
            TimedMidiEvent::new(1_750_000, vec![0x90, 67, 110]),
            TimedMidiEvent::new(2_500_000, vec![0x80, 67, 0]),
            // Out-of-range note starting at/after total_pattern_ticks (1920).
            TimedMidiEvent::new(2_050_000, vec![0x90, 72, 90]),
            TimedMidiEvent::new(2_300_000, vec![0x80, 72, 0]),
        ];

        let notes = quantize_events_to_notes(&events, 120, 120, 1920);
        assert_eq!(notes.len(), 4);

        assert_eq!(notes[0].key, 60);
        assert_eq!(notes[0].tick, 0);
        assert_eq!(notes[0].duration, 120);

        assert_eq!(notes[1].key, 64);
        assert_eq!(notes[1].tick, 480);
        assert_eq!(notes[1].duration, 480);

        assert_eq!(notes[2].key, 64);
        assert_eq!(notes[2].tick, 720);
        assert_eq!(notes[2].duration, 480);

        assert_eq!(notes[3].key, 67);
        assert_eq!(notes[3].tick, 1680);
        assert_eq!(notes[3].duration, 240); // truncated at 1920
    }

    #[test]
    fn simulator_recording_produces_quantized_notes() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let seen_cb = Arc::clone(&seen);
        let engine = MidiInputEngine::with_sim_step(
            Arc::new(move |_raw, ev| {
                if let Some(n) = ev {
                    lock(&seen_cb).push(n);
                }
            }),
            20,
        );

        let ports = list_ports();
        assert!(ports.iter().any(|p| p.id == SIMULATOR_PORT_ID));

        let st = engine.connect(SIMULATOR_PORT_ID).expect("connect sim");
        assert_eq!(st.connected_port.as_deref(), Some(SIMULATOR_PORT_ID));

        let st = engine.start_recording().expect("start rec");
        assert!(st.recording);

        std::thread::sleep(Duration::from_millis(140));
        let notes = engine
            .stop_recording_quantized(120, 120, 1920)
            .expect("stop rec");
        assert_eq!(notes.len(), 4);
        let keys: Vec<u8> = notes.iter().map(|n| n.key).collect();
        assert_eq!(keys, vec![60, 64, 67, 72]);
        assert!(!engine.status().recording);
        assert!(!lock(&seen).is_empty());
    }
}
