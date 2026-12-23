import { PatternDocument } from '../models';
import {
  activeStaves,
  buildScoreDraw,
  layoutPattern,
  nudgeScoreNote,
  pitchAt,
  placeScoreNote,
  staffStep,
} from './pattern-score';

describe('pattern-score', () => {
  const basePattern: PatternDocument = {
    schema_version: 1,
    id: 'p1',
    name: 'Melody',
    bars: 4,
    clef: 'treble',
    notes: [],
  };

  it('maps staff steps accurately for treble and bass clefs', () => {
    expect(activeStaves('treble')).toEqual(['treble']);
    expect(activeStaves('bass')).toEqual(['bass']);
    expect(activeStaves('grand')).toEqual(['treble', 'bass']);

    // Bottom line of treble is E4 (64), bottom line of bass is G2 (43)
    expect(pitchAt('treble', 0, null, 0).key).toBe(64);
    expect(pitchAt('bass', 0, null, 0).key).toBe(43);
    expect(staffStep('treble', 60, null)).toBe(-2); // Middle C ledger line below treble
    // With 1 sharp (G major), F line (step 1 in treble) becomes F#4 (66)
    expect(pitchAt('treble', 1, null, 1)).toEqual({ key: 66, accidental: 'sharp' });
  });

  it('places, nudges, layouts, and draws notes across systems', () => {
    const { pattern: p1, note } = placeScoreNote(
      basePattern,
      'treble',
      0,
      2,
      'quarter',
      false,
      null,
      0,
    );
    expect(p1.notes.length).toBe(1);
    expect(note.key).toBe(67); // G4

    const p2 = nudgeScoreNote(p1, note.id, 1, 0);
    expect(p2.notes[0].key).toBe(69); // A4

    const layout = layoutPattern(p2, 4, 4, 0, 180, 620);
    expect(layout.systems.length).toBeGreaterThanOrEqual(2);

    const draw = buildScoreDraw(p2, layout, 0);
    expect(draw.notes.length).toBe(1);
    expect(draw.rests.length).toBe(3); // bars 2, 3, 4 are empty
  });
});
