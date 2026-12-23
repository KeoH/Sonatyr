/** Curated General MIDI program labels for Phase 0 auditioning. */
export interface GmProgramEntry {
  program: number;
  name: string;
  family: string;
}

export const GM_PROGRAMS: readonly GmProgramEntry[] = [
  { program: 0, name: 'Acoustic Grand Piano', family: 'Piano' },
  { program: 4, name: 'Electric Piano 1', family: 'Piano' },
  { program: 6, name: 'Harpsichord', family: 'Piano' },
  { program: 11, name: 'Vibraphone', family: 'Chromatic' },
  { program: 14, name: 'Tubular Bells', family: 'Chromatic' },
  { program: 19, name: 'Church Organ', family: 'Organ' },
  { program: 24, name: 'Acoustic Guitar (nylon)', family: 'Guitar' },
  { program: 29, name: 'Overdriven Guitar', family: 'Guitar' },
  { program: 32, name: 'Acoustic Bass', family: 'Bass' },
  { program: 33, name: 'Electric Bass (finger)', family: 'Bass' },
  { program: 38, name: 'Synth Bass 1', family: 'Bass' },
  { program: 40, name: 'Violin', family: 'Strings' },
  { program: 42, name: 'Cello', family: 'Strings' },
  { program: 45, name: 'Pizzicato Strings', family: 'Strings' },
  { program: 46, name: 'Orchestral Harp', family: 'Strings' },
  { program: 48, name: 'String Ensemble 1', family: 'Ensemble' },
  { program: 52, name: 'Choir Aahs', family: 'Ensemble' },
  { program: 56, name: 'Trumpet', family: 'Brass' },
  { program: 60, name: 'French Horn', family: 'Brass' },
  { program: 68, name: 'Oboe', family: 'Reed' },
  { program: 73, name: 'Flute', family: 'Pipe' },
  { program: 80, name: 'Lead 1 (square)', family: 'Synth Lead' },
  { program: 81, name: 'Lead 2 (sawtooth)', family: 'Synth Lead' },
  { program: 89, name: 'Pad 2 (warm)', family: 'Synth Pad' },
];

export function gmProgramName(program: number): string {
  const found = GM_PROGRAMS.find((e) => e.program === program);
  return found ? `${program.toString().padStart(3, '0')} · ${found.name}` : `Program ${program}`;
}
