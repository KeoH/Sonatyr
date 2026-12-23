/**
 * Pure notation model, layout, drawing data, and edit helpers for Sonatyr's
 * PatternDocument (480 TPQ), adapted from piano-tracker to support single treble,
 * single bass, and grand staff layouts over the same pattern JSON.
 */

import { PatternClef, PatternDocument, PatternNote } from '../models';
import { barTicks, uid } from '../music-theory';

export type StaffName = 'treble' | 'bass';
export type NoteKind = 'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth';
export type Spelling = 'sharp' | 'flat' | 'natural' | null;

export const TICKS_PER_QUARTER = 480;
export const TICKS_PER_WHOLE = 1920;
export const LINE_SPACING = 10;
export const STEP_PX = LINE_SPACING / 2;
export const RULER_H = 24;
export const PAD_V = 42;
export const STAFF_GAP = 72;
export const HEAD_W = 80;
export const HEAD_W_NEXT = 54;
export const KEY_SIGN_W = 9;
export const NOTE_X = 18;
export const END_PAD = 24;
export const MAX_STRETCH = 1.6;
export const MIN_KEY = 28;
export const MAX_KEY = 96;

export const NOTE_TICKS: Readonly<Record<NoteKind, number>> = {
  whole: 1920,
  half: 960,
  quarter: 480,
  eighth: 240,
  sixteenth: 120,
};

export const PALETTE_KINDS: readonly NoteKind[] = ['whole', 'half', 'quarter', 'eighth', 'sixteenth'];

const NATURAL_PC = [0, 2, 4, 5, 7, 9, 11] as const;
const CAN_SHARP = [true, true, false, true, true, true, false] as const;
const CAN_FLAT = [false, true, true, false, true, true, true] as const;
const BOTTOM_LINE: Readonly<Record<StaffName, number>> = {
  treble: 4 * 7 + 2, // E4
  bass: 2 * 7 + 4, // G2
};
const SHARP_ORDER = [3, 0, 4, 1, 5] as const; // F C G D A
const FLAT_ORDER = [6, 2, 5, 1, 4] as const; // B E A D G
const TREBLE_SHARP_STEPS = [8, 5, 9, 6, 3] as const;
const TREBLE_FLAT_STEPS = [4, 7, 3, 6, 2] as const;
const BASS_SHARP_STEPS = [6, 3, 7, 4, 1] as const;
const BASS_FLAT_STEPS = [2, 5, 1, 4, 0] as const;

const mod = (a: number, n: number) => ((a % n) + n) % n;

export function durationTicks(kind: NoteKind, dotted: boolean): number {
  const base = NOTE_TICKS[kind];
  return dotted && kind !== 'whole' ? Math.round((base * 3) / 2) : base;
}

export function classifyDuration(ticks: number): { kind: NoteKind; dotted: boolean } {
  if (ticks >= 1440) return ticks >= 1800 ? { kind: 'whole', dotted: false } : { kind: 'half', dotted: true };
  if (ticks >= 720) return ticks >= 900 ? { kind: 'half', dotted: false } : { kind: 'quarter', dotted: true };
  if (ticks >= 360) return ticks >= 450 ? { kind: 'quarter', dotted: false } : { kind: 'eighth', dotted: true };
  if (ticks >= 180) return ticks >= 220 ? { kind: 'eighth', dotted: false } : { kind: 'sixteenth', dotted: true };
  return { kind: 'sixteenth', dotted: false };
}

export function activeStaves(clef: PatternClef): StaffName[] {
  if (clef === 'bass') return ['bass'];
  if (clef === 'grand') return ['treble', 'bass'];
  return ['treble'];
}

export function noteStaff(note: PatternNote, clef: PatternClef): StaffName {
  if (clef === 'treble') return 'treble';
  if (clef === 'bass') return 'bass';
  if (note.staff === 'treble' || note.staff === 'bass') return note.staff;
  return note.key >= 60 ? 'treble' : 'bass';
}

export function keyAlter(fifths: number, letter: number): -1 | 0 | 1 {
  if (fifths > 0 && SHARP_ORDER.slice(0, fifths).some((l) => l === letter)) return 1;
  if (fifths < 0 && FLAT_ORDER.slice(0, -fifths).some((l) => l === letter)) return -1;
  return 0;
}

export function letterAt(staff: StaffName, step: number): number {
  return mod(BOTTOM_LINE[staff] + Math.round(step), 7);
}

export function pitchAt(
  staff: StaffName,
  step: number,
  spelling: Spelling,
  fifths: number,
): { key: number; accidental: 'sharp' | 'flat' | null } {
  const diatonic = BOTTOM_LINE[staff] + Math.round(step);
  const octave = Math.floor(diatonic / 7);
  const letter = mod(diatonic, 7);
  const baseKey = (octave + 1) * 12 + NATURAL_PC[letter];

  let alter: -1 | 0 | 1 = 0;
  let accidental: 'sharp' | 'flat' | null = null;
  if (spelling === 'sharp' && CAN_SHARP[letter]) {
    alter = 1;
    accidental = 'sharp';
  } else if (spelling === 'flat' && CAN_FLAT[letter]) {
    alter = -1;
    accidental = 'flat';
  } else if (spelling === 'natural') {
    alter = 0;
    accidental = null;
  } else {
    alter = keyAlter(fifths, letter);
    accidental = alter === 1 ? 'sharp' : alter === -1 ? 'flat' : null;
  }

  const key = Math.max(MIN_KEY, Math.min(MAX_KEY, baseKey + alter));
  return { key, accidental };
}

export function staffStep(staff: StaffName, key: number, accidental: string | null | undefined): number {
  const pc = mod(key, 12);
  const octave = Math.floor(key / 12) - 1;
  const natIdx = NATURAL_PC.indexOf(pc as (typeof NATURAL_PC)[number]);
  let letter = natIdx;
  let octShift = 0;

  if (natIdx === -1) {
    if (accidental === 'flat') {
      const above = NATURAL_PC.indexOf(((pc + 1) % 12) as (typeof NATURAL_PC)[number]);
      letter = above === -1 ? 0 : above;
      if (pc === 11) octShift = 1;
    } else {
      const below = NATURAL_PC.indexOf(mod(pc - 1, 12) as (typeof NATURAL_PC)[number]);
      letter = below === -1 ? 0 : below;
    }
  }
  const diatonic = (octave + octShift) * 7 + letter;
  return diatonic - BOTTOM_LINE[staff];
}

export function ledgerSteps(step: number): number[] {
  const out: number[] = [];
  if (step < -1) {
    for (let s = -2; s >= step; s -= 2) out.push(s);
  } else if (step > 9) {
    for (let s = 10; s <= step; s += 2) out.push(s);
  }
  return out;
}

export interface StaffBox {
  top: number;
  bottom: number;
}

export interface SystemBox {
  index: number;
  firstBar: number;
  lastBar: number;
  startTick: number;
  endTick: number;
  top: number;
  x0: number;
  ppt: number;
  right: number;
  staves: Partial<Record<StaffName, StaffBox>>;
  midY: number;
}

export interface ScoreLayout {
  clef: PatternClef;
  ppq: number;
  barTicks: number;
  totalTicks: number;
  width: number;
  height: number;
  systemH: number;
  systems: SystemBox[];
}

export function keySignatureWidth(fifths: number): number {
  return fifths ? Math.abs(fifths) * KEY_SIGN_W + 4 : 0;
}

export function layoutPattern(
  pattern: PatternDocument,
  timeSigNum: number,
  timeSigDen: number,
  keyFifths: number,
  ppq: number,
  viewWidth: number,
): ScoreLayout {
  const bt = barTicks(timeSigNum, timeSigDen);
  const bars = Math.max(1, pattern.bars);
  const totalTicks = bars * bt;
  const staves = activeStaves(pattern.clef);
  const isGrand = staves.length === 2;
  const systemH = RULER_H + PAD_V + 4 * LINE_SPACING + (isGrand ? STAFF_GAP + 4 * LINE_SPACING : 0) + PAD_V;

  const base = ppq / TICKS_PER_QUARTER;
  const safeView = Number.isFinite(viewWidth) && viewWidth > 220 ? viewWidth : 900;
  const systems: SystemBox[] = [];
  let widest = 0;

  for (let i = 0; i < bars; ) {
    const index = systems.length;
    const x0 = (index === 0 ? HEAD_W : HEAD_W_NEXT) + keySignatureWidth(keyFifths);
    let j = i;
    while (j < bars) {
      const nextTicks = (j - i + 1) * bt;
      if (j > i && x0 + nextTicks * base + END_PAD > safeView) break;
      j++;
    }
    const ticks = (j - i) * bt;
    const isLast = j >= bars;
    const ppt = isLast ? base : Math.min(base * MAX_STRETCH, Math.max(base, (safeView - x0 - END_PAD) / ticks));
    const top = index * systemH;
    const trebleTop = top + RULER_H + PAD_V;
    const trebleBottom = trebleTop + 4 * LINE_SPACING;
    const staffBoxes: Partial<Record<StaffName, StaffBox>> = {};

    if (isGrand) {
      staffBoxes.treble = { top: trebleTop, bottom: trebleBottom };
      const bassTop = trebleBottom + STAFF_GAP;
      staffBoxes.bass = { top: bassTop, bottom: bassTop + 4 * LINE_SPACING };
    } else if (staves[0] === 'bass') {
      staffBoxes.bass = { top: trebleTop, bottom: trebleBottom };
    } else {
      staffBoxes.treble = { top: trebleTop, bottom: trebleBottom };
    }

    const right = x0 + ticks * ppt;
    widest = Math.max(widest, right + END_PAD);
    systems.push({
      index,
      firstBar: i,
      lastBar: j - 1,
      startTick: i * bt,
      endTick: j * bt,
      top,
      x0,
      ppt,
      right,
      staves: staffBoxes,
      midY: isGrand ? trebleBottom + STAFF_GAP / 2 : trebleBottom + PAD_V,
    });
    i = j;
  }

  return {
    clef: pattern.clef,
    ppq,
    barTicks: bt,
    totalTicks,
    width: Math.max(widest, 360),
    height: Math.max(systemH, systems.length * systemH),
    systemH,
    systems,
  };
}

export function systemAtTick(layout: ScoreLayout, tick: number): SystemBox {
  return (
    layout.systems.find((s) => tick >= s.startTick && tick < s.endTick) ??
    layout.systems[layout.systems.length - 1]
  );
}

export function xOfTick(sys: SystemBox, tick: number): number {
  return sys.x0 + (tick - sys.startTick) * sys.ppt;
}

export function noteXOf(sys: SystemBox, tick: number): number {
  return xOfTick(sys, tick) + NOTE_X;
}

export function yOfStep(sys: SystemBox, staff: StaffName, step: number): number {
  const box = sys.staves[staff] ?? sys.staves.treble ?? sys.staves.bass!;
  return box.bottom - step * STEP_PX;
}

export interface KeySignGlyph {
  staff: StaffName;
  x: number;
  y: number;
  glyph: string;
}

export function drawKeySignature(sys: SystemBox, fifths: number): KeySignGlyph[] {
  if (!fifths) return [];
  const out: KeySignGlyph[] = [];
  const count = Math.abs(fifths);
  const glyph = fifths > 0 ? '♯' : '♭';
  const baseStart = (sys.index === 0 ? HEAD_W : HEAD_W_NEXT) - 24;
  for (const staff of ['treble', 'bass'] as StaffName[]) {
    if (!sys.staves[staff]) continue;
    const steps =
      staff === 'treble'
        ? fifths > 0
          ? TREBLE_SHARP_STEPS
          : TREBLE_FLAT_STEPS
        : fifths > 0
          ? BASS_SHARP_STEPS
          : BASS_FLAT_STEPS;
    for (let i = 0; i < count; i++) {
      out.push({
        staff,
        x: baseStart + i * KEY_SIGN_W,
        y: yOfStep(sys, staff, steps[i]) + 4,
        glyph,
      });
    }
  }
  return out;
}

export interface NoteDraw {
  id: string;
  staff: StaffName;
  x: number;
  y: number;
  step: number;
  tick: number;
  duration: number;
  kind: NoteKind;
  dotted: boolean;
  hollow: boolean;
  up: boolean;
  stemX: number;
  stemEnd: number;
  hasStem: boolean;
  flags: number;
  ledgers: number[];
  accidental: string | null;
  tieNext: boolean;
}

export interface TieDraw {
  key: string;
  d: string;
}

export interface RestDraw {
  key: string;
  staff: StaffName;
  x: number;
  y: number;
  kind: 'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth';
}

export interface BeamDraw {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function buildScoreDraw(
  pattern: PatternDocument,
  layout: ScoreLayout,
  fifths: number,
): { notes: NoteDraw[]; beams: BeamDraw[]; ties: TieDraw[]; rests: RestDraw[] } {
  const staves = activeStaves(pattern.clef);
  const notes: NoteDraw[] = [];
  const beams: BeamDraw[] = [];
  const ties: TieDraw[] = [];
  const rests: RestDraw[] = [];

  for (const staff of staves) {
    const staffNotes = pattern.notes
      .filter((n) => noteStaff(n, pattern.clef) === staff)
      .sort((a, b) => a.tick - b.tick || a.key - b.key);

    // Track accidental state per bar
    const barAlter = new Map<string, number>();

    for (const n of staffNotes) {
      const sys = systemAtTick(layout, n.tick);
      const step = staffStep(staff, n.key, n.accidental);
      const x = noteXOf(sys, n.tick);
      const y = yOfStep(sys, staff, step);
      const { kind, dotted } = classifyDuration(n.duration);
      const hollow = kind === 'whole' || kind === 'half';
      const hasStem = kind !== 'whole';
      const up = step < 4;
      const stemX = up ? x + 5.5 : x - 5.5;
      const stemEnd = up ? y - 32 : y + 32;
      const flags = kind === 'eighth' ? 1 : kind === 'sixteenth' ? 2 : 0;

      // Determine displayed accidental relative to key signature and earlier bar notes
      const barIdx = Math.floor(n.tick / layout.barTicks);
      const letter = letterAt(staff, step);
      const actualAlter = mod(n.key, 12) === NATURAL_PC[letter] ? 0 : n.accidental === 'flat' ? -1 : 1;
      const stateKey = `${barIdx}:${letter}`;
      const expected = barAlter.get(stateKey) ?? keyAlter(fifths, letter);
      let drawnAcc: string | null = null;
      if (actualAlter !== expected) {
        drawnAcc = actualAlter === 1 ? '♯' : actualAlter === -1 ? '♭' : '♮';
        barAlter.set(stateKey, actualAlter);
      }

      notes.push({
        id: n.id,
        staff,
        x,
        y,
        step,
        tick: n.tick,
        duration: n.duration,
        kind,
        dotted,
        hollow,
        up,
        stemX,
        stemEnd,
        hasStem,
        flags,
        ledgers: ledgerSteps(step).map((s) => yOfStep(sys, staff, s)),
        accidental: drawnAcc,
        tieNext: n.tie_next,
      });
    }

    // Simple eighth/sixteenth beaming per beat
    const drawForStaff = notes.filter((n) => n.staff === staff);
    for (let i = 0; i < drawForStaff.length; i++) {
      const a = drawForStaff[i];
      if (a.flags === 0) continue;
      const next = drawForStaff[i + 1];
      if (
        next &&
        next.flags > 0 &&
        Math.floor(a.tick / TICKS_PER_QUARTER) === Math.floor(next.tick / TICKS_PER_QUARTER) &&
        next.tick === a.tick + a.duration
      ) {
        beams.push({
          key: `bm_${a.id}_${next.id}`,
          x1: a.stemX,
          y1: a.stemEnd,
          x2: next.stemX,
          y2: next.stemEnd,
        });
        a.flags = 0;
        next.flags = 0;
        i++;
      }
    }

    // Ties
    for (const a of drawForStaff) {
      if (!a.tieNext) continue;
      const target = drawForStaff.find(
        (b) => b.tick === a.tick + a.duration && b.step === a.step && b.id !== a.id,
      );
      if (target && Math.abs(target.y - a.y) < 1) {
        const dir = a.up ? 1 : -1;
        const cx = (a.x + target.x) / 2;
        const cy = a.y + dir * 16;
        ties.push({
          key: `tie_${a.id}`,
          d: `M ${a.x + 5} ${a.y + dir * 4} Q ${cx} ${cy} ${target.x - 5} ${target.y + dir * 4}`,
        });
      }
    }

    // Whole-bar rest markers for empty bars
    const totalBars = Math.max(1, pattern.bars);
    for (let bar = 0; bar < totalBars; bar++) {
      const start = bar * layout.barTicks;
      const end = start + layout.barTicks;
      const hasNotes = staffNotes.some((n) => n.tick >= start && n.tick < end);
      if (!hasNotes) {
        const sys = systemAtTick(layout, start);
        const box = sys.staves[staff]!;
        rests.push({
          key: `rest_${staff}_${bar}`,
          staff,
          x: xOfTick(sys, start + layout.barTicks / 2),
          y: box.top + LINE_SPACING + 2,
          kind: 'whole',
        });
      }
    }
  }

  return { notes, beams, ties, rests };
}

export interface ScoreHit {
  staff: StaffName;
  tick: number;
  step: number;
  system: SystemBox;
}

export function hitTestScore(
  layout: ScoreLayout,
  x: number,
  y: number,
  gridTicks: number,
): ScoreHit | null {
  const sysIdx = Math.floor(y / layout.systemH);
  const sys = layout.systems[sysIdx];
  if (!sys) return null;
  const rawTick = sys.startTick + (x - sys.x0 - NOTE_X) / sys.ppt;
  const snapped = Math.round(rawTick / gridTicks) * gridTicks;
  const tick = Math.max(0, Math.min(layout.totalTicks - gridTicks, snapped));

  const staves = activeStaves(layout.clef);
  const staff: StaffName =
    staves.length === 2 ? (y >= sys.midY ? 'bass' : 'treble') : staves[0];
  const box = sys.staves[staff]!;
  const step = Math.round((box.bottom - y) / STEP_PX);
  return { staff, tick, step: Math.max(-6, Math.min(15, step)), system: sys };
}

export function placeScoreNote(
  pattern: PatternDocument,
  staff: StaffName,
  tick: number,
  step: number,
  kind: NoteKind,
  dotted: boolean,
  spelling: Spelling,
  fifths: number,
): { pattern: PatternDocument; note: PatternNote } {
  const { key, accidental } = pitchAt(staff, step, spelling, fifths);
  const note: PatternNote = {
    id: uid('sn'),
    tick: Math.max(0, tick),
    duration: durationTicks(kind, dotted),
    key,
    velocity: 90,
    voice: 0,
    accidental,
    tie_next: false,
    arpeggio: false,
    staff,
  };
  return {
    pattern: { ...pattern, notes: [...pattern.notes, note] },
    note,
  };
}

export function nudgeScoreNote(
  pattern: PatternDocument,
  noteId: string,
  deltaStep: number,
  fifths: number,
): PatternDocument {
  return {
    ...pattern,
    notes: pattern.notes.map((n) => {
      if (n.id !== noteId) return n;
      const staff = noteStaff(n, pattern.clef);
      const curStep = staffStep(staff, n.key, n.accidental);
      const { key, accidental } = pitchAt(staff, curStep + deltaStep, null, fifths);
      return { ...n, key, accidental };
    }),
  };
}
