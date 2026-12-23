//! Polyphonic 16-channel Chiptune / Retro synthesizer in pure Rust.
//!
//! Supports authentic classic waveforms (Pulse 12.5/25/50%, Triangle, Sawtooth, Sine,
//! 15-bit LFSR Noise, and 2-operator FM), ADSR envelope, vibrato LFO, rapid chord arpeggiator,
//! bit-depth quantization (bitcrusher), sample-and-hold decimation, and equal-power panning.

use std::f32::consts::{FRAC_PI_2, TAU};

use crate::models::{ChipWaveform, ChiptunePatch, ChiptunePreset};

const MAX_VOICES: usize = 32;
const VOICE_GAIN: f32 = 0.22;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum EnvStage {
    Attack,
    Decay,
    Sustain,
    Release,
    Off,
}

#[derive(Clone, Debug)]
struct Voice {
    channel: u8,
    key: u8,
    velocity: f32,
    phase: f32,
    mod_phase: f32,
    lfo_phase: f32,
    age_secs: f32,
    env_level: f32,
    env_stage: EnvStage,
    sustained: bool,
    lfsr: u16,
    noise_sample: f32,
    noise_acc: f32,
    hold_counter: u8,
    hold_sample: f32,
    order: u64,
}

#[derive(Clone, Debug)]
struct ChannelState {
    patch: ChiptunePatch,
    volume: f32,
    pan: f32, // -1.0 .. 1.0
    sustain_down: bool,
}

impl Default for ChannelState {
    fn default() -> Self {
        Self {
            patch: ChiptunePatch::default(),
            volume: 100.0 / 127.0,
            pan: 0.0,
            sustain_down: false,
        }
    }
}

pub struct ChiptuneSynth {
    sample_rate: f32,
    channels: [ChannelState; 16],
    voices: Vec<Voice>,
    next_order: u64,
}

impl ChiptuneSynth {
    pub fn new(sample_rate: u32) -> Self {
        Self {
            sample_rate: sample_rate.max(8_000) as f32,
            channels: std::array::from_fn(|_| ChannelState::default()),
            voices: Vec::with_capacity(MAX_VOICES),
            next_order: 1,
        }
    }

    pub fn set_sample_rate(&mut self, sample_rate: u32) {
        self.sample_rate = sample_rate.max(8_000) as f32;
    }

    pub fn set_channel_patch(&mut self, ch: u8, patch: ChiptunePatch) {
        if let Some(c) = self.channels.get_mut(usize::from(ch)) {
            c.patch = patch;
        }
    }

    pub fn reset(&mut self) {
        self.voices.clear();
        for c in &mut self.channels {
            c.sustain_down = false;
            c.volume = 100.0 / 127.0;
            c.pan = 0.0;
        }
    }

    pub fn note_off_all(&mut self, immediate: bool) {
        if immediate {
            self.voices.clear();
        } else {
            for v in &mut self.voices {
                v.sustained = false;
                if v.env_stage != EnvStage::Off {
                    v.env_stage = EnvStage::Release;
                }
            }
        }
    }

    pub fn process_midi_message(&mut self, ch: u8, status: u8, d1: u8, d2: u8) {
        let ch_idx = usize::from(ch & 0x0F);
        match status & 0xF0 {
            0x90 if d2 > 0 => self.note_on(ch & 0x0F, d1.min(127), d2.min(127)),
            0x80 | 0x90 => self.note_off(ch & 0x0F, d1.min(127)),
            0xB0 => match d1 {
                7 => self.channels[ch_idx].volume = f32::from(d2.min(127)) / 127.0,
                10 => self.channels[ch_idx].pan = ((f32::from(d2.min(127)) - 64.0) / 64.0).clamp(-1.0, 1.0),
                64 => {
                    let down = d2 >= 64;
                    self.channels[ch_idx].sustain_down = down;
                    if !down {
                        for v in &mut self.voices {
                            if v.channel == (ch & 0x0F) && v.sustained {
                                v.sustained = false;
                                v.env_stage = EnvStage::Release;
                            }
                        }
                    }
                }
                120 => self.voices.retain(|v| v.channel != (ch & 0x0F)),
                123 => {
                    for v in &mut self.voices {
                        if v.channel == (ch & 0x0F) {
                            v.sustained = false;
                            v.env_stage = EnvStage::Release;
                        }
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }

    fn note_on(&mut self, channel: u8, key: u8, velocity: u8) {
        // Retrigger existing voice on the same channel + key
        if let Some(pos) = self.voices.iter().position(|v| v.channel == channel && v.key == key) {
            self.voices.remove(pos);
        }
        if self.voices.len() >= MAX_VOICES {
            // Steal oldest releasing voice, or oldest overall
            let steal = self
                .voices
                .iter()
                .enumerate()
                .min_by_key(|(_, v)| (v.env_stage != EnvStage::Release, v.order))
                .map(|(i, _)| i)
                .unwrap_or(0);
            self.voices.remove(steal);
        }
        let order = self.next_order;
        self.next_order = self.next_order.wrapping_add(1);
        self.voices.push(Voice {
            channel,
            key,
            velocity: f32::from(velocity) / 127.0,
            phase: 0.0,
            mod_phase: 0.0,
            lfo_phase: 0.0,
            age_secs: 0.0,
            env_level: 0.0,
            env_stage: EnvStage::Attack,
            sustained: false,
            lfsr: 0x7FFF ^ u16::from(key).wrapping_mul(131),
            noise_sample: 1.0,
            noise_acc: 0.0,
            hold_counter: 0,
            hold_sample: 0.0,
            order,
        });
    }

    fn note_off(&mut self, channel: u8, key: u8) {
        let sustain_down = self.channels[usize::from(channel)].sustain_down;
        for v in &mut self.voices {
            if v.channel == channel && v.key == key && v.env_stage != EnvStage::Release {
                if sustain_down {
                    v.sustained = true;
                } else {
                    v.env_stage = EnvStage::Release;
                }
            }
        }
    }

    /// Mixes active chiptune voices additively into interleaved-free `left` / `right` buffers.
    pub fn render_add(&mut self, left: &mut [f32], right: &mut [f32]) {
        if self.voices.is_empty() {
            return;
        }
        let n = left.len().min(right.len());
        let dt = 1.0 / self.sample_rate;

        for voice in &mut self.voices {
            let ch = &self.channels[usize::from(voice.channel)];
            let patch = &ch.patch;
            let attack_s = (patch.attack_ms.max(0.5)) * 0.001;
            let decay_s = (patch.decay_ms.max(1.0)) * 0.001;
            let sustain_lvl = patch.sustain.clamp(0.0, 1.0);
            let release_s = (patch.release_ms.max(2.0)) * 0.001;

            let pan_angle = (ch.pan + 1.0) * 0.5 * FRAC_PI_2;
            let gain_l = pan_angle.cos() * ch.volume * voice.velocity * VOICE_GAIN;
            let gain_r = pan_angle.sin() * ch.volume * voice.velocity * VOICE_GAIN;

            for i in 0..n {
                // Advance ADSR envelope
                match voice.env_stage {
                    EnvStage::Attack => {
                        voice.env_level += dt / attack_s;
                        if voice.env_level >= 1.0 {
                            voice.env_level = 1.0;
                            voice.env_stage = EnvStage::Decay;
                        }
                    }
                    EnvStage::Decay => {
                        voice.env_level -= (1.0 - sustain_lvl) * (dt / decay_s);
                        if voice.env_level <= sustain_lvl {
                            voice.env_level = sustain_lvl;
                            voice.env_stage = EnvStage::Sustain;
                        }
                    }
                    EnvStage::Sustain => {
                        voice.env_level = sustain_lvl;
                    }
                    EnvStage::Release => {
                        voice.env_level -= dt / release_s;
                        if voice.env_level <= 0.0 {
                            voice.env_level = 0.0;
                            voice.env_stage = EnvStage::Off;
                            break;
                        }
                    }
                    EnvStage::Off => break,
                }

                // Rapid 8-bit chord arpeggio offset
                let arp_offset = if !patch.arp_semitones.is_empty() && patch.arp_rate_hz > 0.1 {
                    let step = (voice.age_secs * patch.arp_rate_hz) as usize % patch.arp_semitones.len();
                    f32::from(patch.arp_semitones[step])
                } else {
                    0.0
                };

                // Vibrato LFO in cents
                let vib_cents = if patch.vibrato_depth_cents > 0.0 && patch.vibrato_rate_hz > 0.0 {
                    voice.lfo_phase = (voice.lfo_phase + patch.vibrato_rate_hz * dt).fract();
                    (voice.lfo_phase * TAU).sin() * patch.vibrato_depth_cents
                } else {
                    0.0
                };

                let midi_note = f32::from(voice.key) + arp_offset + vib_cents / 100.0;
                let freq = (440.0 * 2.0f32.powf((midi_note - 69.0) / 12.0)).clamp(16.0, self.sample_rate * 0.45);

                let raw = match patch.waveform {
                    ChipWaveform::Pulse12 => pulse(voice.phase, 0.125),
                    ChipWaveform::Pulse25 => pulse(voice.phase, 0.25),
                    ChipWaveform::Pulse50 => pulse(voice.phase, 0.5),
                    ChipWaveform::Triangle => triangle(voice.phase),
                    ChipWaveform::Sawtooth => 2.0 * voice.phase - 1.0,
                    ChipWaveform::Sine => (voice.phase * TAU).sin(),
                    ChipWaveform::Noise => {
                        voice.noise_acc += freq * 8.0 * dt;
                        while voice.noise_acc >= 1.0 {
                            voice.noise_acc -= 1.0;
                            let bit = (voice.lfsr ^ (voice.lfsr >> 1)) & 1;
                            voice.lfsr = (voice.lfsr >> 1) | (bit << 14);
                            voice.noise_sample = if voice.lfsr & 1 == 1 { 1.0 } else { -1.0 };
                        }
                        voice.noise_sample
                    }
                    ChipWaveform::Fm2Op => {
                        let ratio = patch.fm_ratio.clamp(0.25, 16.0);
                        let index = patch.fm_index.clamp(0.0, 12.0);
                        voice.mod_phase = (voice.mod_phase + freq * ratio * dt).fract();
                        let mod_sig = (voice.mod_phase * TAU).sin() * index;
                        (voice.phase * TAU + mod_sig).sin()
                    }
                };

                voice.phase = (voice.phase + freq * dt).fract();
                voice.age_secs += dt;

                // Optional sample-and-hold decimation
                let sh = patch.sample_hold.max(1);
                let held = if sh > 1 {
                    if voice.hold_counter == 0 {
                        voice.hold_sample = raw;
                    }
                    voice.hold_counter = (voice.hold_counter + 1) % sh;
                    voice.hold_sample
                } else {
                    raw
                };

                // Optional bitcrusher quantization
                let crushed = if (2..=12).contains(&patch.bitcrush_bits) {
                    let levels = ((1u32 << patch.bitcrush_bits) as f32) * 0.5;
                    (held * levels).round() / levels
                } else {
                    held
                };

                let sample = crushed * voice.env_level;
                left[i] += sample * gain_l;
                right[i] += sample * gain_r;
            }
        }

        self.voices.retain(|v| v.env_stage != EnvStage::Off);
    }
}

#[inline]
fn pulse(phase: f32, duty: f32) -> f32 {
    if phase < duty {
        0.9
    } else {
        -0.9
    }
}

#[inline]
fn triangle(phase: f32) -> f32 {
    if phase < 0.25 {
        phase * 4.0
    } else if phase < 0.75 {
        2.0 - phase * 4.0
    } else {
        phase * 4.0 - 4.0
    }
}

/// Curated chiptune / retro instrument presets shipped with Sonatyr.
pub fn chiptune_presets() -> Vec<ChiptunePreset> {
    vec![
        ChiptunePreset {
            id: "nes_pulse_lead".into(),
            name: "NES Pulse Lead (25%)".into(),
            patch: ChiptunePatch::default(),
        },
        ChiptunePreset {
            id: "gb_arp_pulse".into(),
            name: "Game Boy Arp Chord".into(),
            patch: ChiptunePatch {
                waveform: ChipWaveform::Pulse12,
                attack_ms: 2.0,
                decay_ms: 60.0,
                sustain: 0.78,
                release_ms: 80.0,
                vibrato_rate_hz: 4.0,
                vibrato_depth_cents: 4.0,
                arp_semitones: vec![0, 3, 7],
                arp_rate_hz: 32.0,
                fm_ratio: 2.0,
                fm_index: 0.0,
                bitcrush_bits: 6,
                sample_hold: 1,
            },
        },
        ChiptunePreset {
            id: "nes_triangle_bass".into(),
            name: "NES Triangle Bass".into(),
            patch: ChiptunePatch {
                waveform: ChipWaveform::Triangle,
                attack_ms: 2.0,
                decay_ms: 40.0,
                sustain: 0.9,
                release_ms: 45.0,
                vibrato_rate_hz: 0.0,
                vibrato_depth_cents: 0.0,
                arp_semitones: Vec::new(),
                arp_rate_hz: 0.0,
                fm_ratio: 1.0,
                fm_index: 0.0,
                bitcrush_bits: 5,
                sample_hold: 1,
            },
        },
        ChiptunePreset {
            id: "genesis_fm_bass".into(),
            name: "Genesis FM Slap Bass".into(),
            patch: ChiptunePatch {
                waveform: ChipWaveform::Fm2Op,
                attack_ms: 2.0,
                decay_ms: 140.0,
                sustain: 0.35,
                release_ms: 90.0,
                vibrato_rate_hz: 0.0,
                vibrato_depth_cents: 0.0,
                arp_semitones: Vec::new(),
                arp_rate_hz: 0.0,
                fm_ratio: 2.0,
                fm_index: 3.4,
                bitcrush_bits: 0,
                sample_hold: 1,
            },
        },
        ChiptunePreset {
            id: "genesis_fm_bell".into(),
            name: "Retro FM Bell".into(),
            patch: ChiptunePatch {
                waveform: ChipWaveform::Fm2Op,
                attack_ms: 3.0,
                decay_ms: 320.0,
                sustain: 0.18,
                release_ms: 420.0,
                vibrato_rate_hz: 4.5,
                vibrato_depth_cents: 6.0,
                arp_semitones: Vec::new(),
                arp_rate_hz: 0.0,
                fm_ratio: 3.5,
                fm_index: 2.6,
                bitcrush_bits: 0,
                sample_hold: 1,
            },
        },
        ChiptunePreset {
            id: "chiptune_noise_drum".into(),
            name: "8-Bit Noise Snare".into(),
            patch: ChiptunePatch {
                waveform: ChipWaveform::Noise,
                attack_ms: 1.0,
                decay_ms: 90.0,
                sustain: 0.0,
                release_ms: 60.0,
                vibrato_rate_hz: 0.0,
                vibrato_depth_cents: 0.0,
                arp_semitones: Vec::new(),
                arp_rate_hz: 0.0,
                fm_ratio: 1.0,
                fm_index: 0.0,
                bitcrush_bits: 4,
                sample_hold: 3,
            },
        },
        ChiptunePreset {
            id: "lofi_bitcrush_pad".into(),
            name: "Lo-Fi Crushed Saw".into(),
            patch: ChiptunePatch {
                waveform: ChipWaveform::Sawtooth,
                attack_ms: 180.0,
                decay_ms: 200.0,
                sustain: 0.72,
                release_ms: 350.0,
                vibrato_rate_hz: 3.2,
                vibrato_depth_cents: 14.0,
                arp_semitones: Vec::new(),
                arp_rate_hz: 0.0,
                fm_ratio: 1.0,
                fm_index: 0.0,
                bitcrush_bits: 6,
                sample_hold: 4,
            },
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|v| v * v).sum::<f32>() / x.len().max(1) as f32).sqrt()
    }

    #[test]
    fn all_waveforms_produce_audible_finite_audio_and_release() {
        let waveforms = [
            ChipWaveform::Pulse12,
            ChipWaveform::Pulse25,
            ChipWaveform::Pulse50,
            ChipWaveform::Triangle,
            ChipWaveform::Sawtooth,
            ChipWaveform::Sine,
            ChipWaveform::Noise,
            ChipWaveform::Fm2Op,
        ];
        for wf in waveforms {
            let mut synth = ChiptuneSynth::new(44_100);
            synth.set_channel_patch(
                0,
                ChiptunePatch {
                    waveform: wf,
                    attack_ms: 2.0,
                    decay_ms: 30.0,
                    sustain: 0.7,
                    release_ms: 25.0,
                    ..ChiptunePatch::default()
                },
            );
            synth.process_midi_message(0, 0x90, 60, 100);
            let mut l = vec![0.0f32; 4_410];
            let mut r = vec![0.0f32; 4_410];
            synth.render_add(&mut l, &mut r);
            assert!(rms(&l) > 0.01, "waveform {wf:?} silent");
            assert!(l.iter().chain(r.iter()).all(|v| v.is_finite()));

            synth.process_midi_message(0, 0x80, 60, 0);
            let mut tail_l = vec![0.0f32; 4_410];
            let mut tail_r = vec![0.0f32; 4_410];
            synth.render_add(&mut tail_l, &mut tail_r);
            assert!(synth.voices.is_empty(), "waveform {wf:?} did not release");
        }
    }

    #[test]
    fn bitcrusher_and_arpeggiator_work_deterministically() {
        let preset = chiptune_presets()
            .into_iter()
            .find(|p| p.id == "gb_arp_pulse")
            .unwrap();
        let mut synth = ChiptuneSynth::new(44_100);
        synth.set_channel_patch(0, preset.patch);
        synth.process_midi_message(0, 0x90, 60, 110);
        let mut l = vec![0.0f32; 10_000];
        let mut r = vec![0.0f32; 10_000];
        synth.render_add(&mut l, &mut r);
        assert!(rms(&l) > 0.02);
        assert!(l.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
    }
}
