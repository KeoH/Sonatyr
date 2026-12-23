import { ChiptunePatch, ChiptunePreset, ChipWaveform } from './models';

export const CHIP_WAVEFORMS: readonly { id: ChipWaveform; label: string }[] = [
  { id: 'pulse12', label: 'Pulse 12.5%' },
  { id: 'pulse25', label: 'Pulse 25%' },
  { id: 'pulse50', label: 'Square 50%' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'sawtooth', label: 'Sawtooth' },
  { id: 'sine', label: 'Sine' },
  { id: 'noise', label: 'LFSR Noise' },
  { id: 'fm2_op', label: '2-Op FM' },
];

export const DEFAULT_CHIPTUNE_PATCH: ChiptunePatch = {
  waveform: 'pulse25',
  attack_ms: 4,
  decay_ms: 90,
  sustain: 0.65,
  release_ms: 110,
  vibrato_rate_hz: 5.5,
  vibrato_depth_cents: 10,
  arp_semitones: [],
  arp_rate_hz: 30,
  fm_ratio: 2.0,
  fm_index: 1.8,
  bitcrush_bits: 0,
  sample_hold: 1,
};

export const CHIPTUNE_PRESETS: readonly ChiptunePreset[] = [
  { id: 'nes_pulse_lead', name: 'NES Pulse Lead (25%)', patch: { ...DEFAULT_CHIPTUNE_PATCH } },
  {
    id: 'gb_arp_pulse',
    name: 'Game Boy Arp Chord',
    patch: {
      ...DEFAULT_CHIPTUNE_PATCH,
      waveform: 'pulse12',
      attack_ms: 2,
      decay_ms: 60,
      sustain: 0.78,
      release_ms: 80,
      arp_semitones: [0, 3, 7],
      arp_rate_hz: 32,
      bitcrush_bits: 6,
    },
  },
  {
    id: 'nes_triangle_bass',
    name: 'NES Triangle Bass',
    patch: {
      ...DEFAULT_CHIPTUNE_PATCH,
      waveform: 'triangle',
      attack_ms: 2,
      decay_ms: 40,
      sustain: 0.9,
      release_ms: 45,
      vibrato_depth_cents: 0,
      bitcrush_bits: 5,
    },
  },
  {
    id: 'genesis_fm_bass',
    name: 'Genesis FM Slap Bass',
    patch: {
      ...DEFAULT_CHIPTUNE_PATCH,
      waveform: 'fm2_op',
      attack_ms: 2,
      decay_ms: 140,
      sustain: 0.35,
      release_ms: 90,
      vibrato_depth_cents: 0,
      fm_ratio: 2.0,
      fm_index: 3.4,
    },
  },
  {
    id: 'genesis_fm_bell',
    name: 'Retro FM Bell',
    patch: {
      ...DEFAULT_CHIPTUNE_PATCH,
      waveform: 'fm2_op',
      attack_ms: 3,
      decay_ms: 320,
      sustain: 0.18,
      release_ms: 420,
      fm_ratio: 3.5,
      fm_index: 2.6,
    },
  },
  {
    id: 'chiptune_noise_drum',
    name: '8-Bit Noise Snare',
    patch: {
      ...DEFAULT_CHIPTUNE_PATCH,
      waveform: 'noise',
      attack_ms: 1,
      decay_ms: 90,
      sustain: 0.0,
      release_ms: 60,
      vibrato_depth_cents: 0,
      bitcrush_bits: 4,
      sample_hold: 3,
    },
  },
  {
    id: 'lofi_bitcrush_pad',
    name: 'Lo-Fi Crushed Saw',
    patch: {
      ...DEFAULT_CHIPTUNE_PATCH,
      waveform: 'sawtooth',
      attack_ms: 180,
      decay_ms: 200,
      sustain: 0.72,
      release_ms: 350,
      vibrato_rate_hz: 3.2,
      vibrato_depth_cents: 14,
      bitcrush_bits: 6,
      sample_hold: 4,
    },
  },
];

export function clonePatch(p?: ChiptunePatch | null): ChiptunePatch {
  const src = p ?? DEFAULT_CHIPTUNE_PATCH;
  return { ...src, arp_semitones: [...(src.arp_semitones ?? [])] };
}
