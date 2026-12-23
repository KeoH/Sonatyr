/** Shared musical constants, scales, chord stamps, and GM drum definitions (480 TPQ). */

export const TICKS_PER_QUARTER = 480;

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export type ScaleId =
  | 'chromatic'
  | 'major'
  | 'minor'
  | 'harmonic_minor'
  | 'dorian'
  | 'phrygian'
  | 'lydian'
  | 'mixolydian'
  | 'pentatonic_major'
  | 'pentatonic_minor'
  | 'blues';

export interface ScaleDef {
  id: ScaleId;
  label: string;
  intervals: readonly number[];
}

export const SCALES: readonly ScaleDef[] = [
  { id: 'chromatic', label: 'Chromatic', intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  { id: 'major', label: 'Major (Ionian)', intervals: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'minor', label: 'Natural Minor (Aeolian)', intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'harmonic_minor', label: 'Harmonic Minor', intervals: [0, 2, 3, 5, 7, 8, 11] },
  { id: 'dorian', label: 'Dorian', intervals: [0, 2, 3, 5, 7, 9, 10] },
  { id: 'phrygian', label: 'Phrygian', intervals: [0, 1, 3, 5, 7, 8, 10] },
  { id: 'lydian', label: 'Lydian', intervals: [0, 2, 4, 6, 7, 9, 11] },
  { id: 'mixolydian', label: 'Mixolydian', intervals: [0, 2, 4, 5, 7, 9, 10] },
  { id: 'pentatonic_major', label: 'Pentatonic Major', intervals: [0, 2, 4, 7, 9] },
  { id: 'pentatonic_minor', label: 'Pentatonic Minor', intervals: [0, 3, 5, 7, 10] },
  { id: 'blues', label: 'Blues', intervals: [0, 3, 5, 6, 7, 10] },
];

export type ChordStamp = 'single' | 'power' | 'triad' | 'seventh';

export const TIME_SIGNATURES: readonly { num: number; den: number; label: string }[] = [
  { num: 4, den: 4, label: '4/4' },
  { num: 3, den: 4, label: '3/4' },
  { num: 2, den: 4, label: '2/4' },
  { num: 6, den: 8, label: '6/8' },
];

export const KEY_SIGNATURES: readonly { fifths: number; label: string }[] = [
  { fifths: -5, label: 'D♭ / B♭m (5♭)' },
  { fifths: -4, label: 'A♭ / Fm (4♭)' },
  { fifths: -3, label: 'E♭ / Cm (3♭)' },
  { fifths: -2, label: 'B♭ / Gm (2♭)' },
  { fifths: -1, label: 'F / Dm (1♭)' },
  { fifths: 0, label: 'C / Am' },
  { fifths: 1, label: 'G / Em (1♯)' },
  { fifths: 2, label: 'D / Bm (2♯)' },
  { fifths: 3, label: 'A / F♯m (3♯)' },
  { fifths: 4, label: 'E / C♯m (4♯)' },
  { fifths: 5, label: 'B / G♯m (5♯)' },
];

export interface DrumRow {
  key: number;
  label: string;
  short: string;
}

export const GM_DRUM_ROWS: readonly DrumRow[] = [
  { key: 51, label: 'Ride Cymbal', short: 'RD' },
  { key: 49, label: 'Crash Cymbal', short: 'CR' },
  { key: 50, label: 'High Tom', short: 'HT' },
  { key: 46, label: 'Open Hi-Hat', short: 'OH' },
  { key: 45, label: 'Low Tom', short: 'LT' },
  { key: 42, label: 'Closed Hi-Hat', short: 'HH' },
  { key: 39, label: 'Hand Clap', short: 'CP' },
  { key: 38, label: 'Acoustic Snare', short: 'SD' },
  { key: 37, label: 'Side Stick', short: 'RM' },
  { key: 36, label: 'Kick Drum', short: 'KD' },
];

export const STEM_PALETTE = ['#8b5cf6', '#22d3ee', '#38d9a9', '#f59e0b', '#f472b6', '#60a5fa'] as const;

export function midiNoteName(midi: number): string {
  const pitch = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${pitch}${octave}`;
}

export function isBlackKey(midi: number): boolean {
  const pc = ((midi % 12) + 12) % 12;
  return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
}

export function barTicks(num: number, den: number): number {
  return Math.max(120, Math.round((TICKS_PER_QUARTER * 4 * Math.max(1, num)) / Math.max(1, den)));
}

export function ticksToMs(ticks: number, bpm: number): number {
  const clamped = Math.max(20, Math.min(400, bpm));
  return (ticks * 60_000) / (clamped * TICKS_PER_QUARTER);
}

export function msToTicks(ms: number, bpm: number): number {
  const clamped = Math.max(20, Math.min(400, bpm));
  return (ms * clamped * TICKS_PER_QUARTER) / 60_000;
}

export function formatTimeMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, '0')}`;
}

export function isInScale(midi: number, root: number, scaleId: ScaleId): boolean {
  const scale = SCALES.find((s) => s.id === scaleId);
  if (!scale) return true;
  const pc = ((midi - root) % 12 + 12) % 12;
  return scale.intervals.includes(pc);
}

export function snapToScale(midi: number, root: number, scaleId: ScaleId): number {
  if (scaleId === 'chromatic' || isInScale(midi, root, scaleId)) return midi;
  for (let d = 1; d <= 3; d++) {
    if (midi - d >= 0 && isInScale(midi - d, root, scaleId)) return midi - d;
    if (midi + d <= 127 && isInScale(midi + d, root, scaleId)) return midi + d;
  }
  return midi;
}

/** Returns MIDI keys for a chord stamp anchored on `rootMidi`. */
export function buildChordKeys(
  rootMidi: number,
  scaleRoot: number,
  scaleId: ScaleId,
  stamp: ChordStamp,
): number[] {
  const base = snapToScale(rootMidi, scaleRoot, scaleId);
  if (stamp === 'single') return [base];
  if (stamp === 'power') return [base, Math.min(127, base + 7)];

  const count = stamp === 'seventh' ? 4 : 3;
  if (scaleId === 'chromatic') {
    const offsets = stamp === 'seventh' ? [0, 4, 7, 11] : [0, 4, 7];
    return offsets.map((o) => base + o).filter((k) => k <= 127);
  }

  const scale = SCALES.find((s) => s.id === scaleId);
  if (!scale || scale.intervals.length < 3) return [base];
  const pcs = scale.intervals;
  const baseRel = ((base - scaleRoot) % 12 + 12) % 12;
  const deg = pcs.indexOf(baseRel);
  if (deg === -1) return [base];

  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const step = deg + i * 2;
    const octShift = Math.floor(step / pcs.length) * 12;
    const interval = pcs[step % pcs.length] + octShift - baseRel;
    const key = base + interval;
    if (key >= 0 && key <= 127) out.push(key);
  }
  return out;
}

export function uid(prefix = 'id'): string {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rnd}`;
}
