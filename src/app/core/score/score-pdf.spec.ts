import { PatternDocument } from '../models';
import { buildPatternScorePdf, sanitizePdfText } from './score-pdf';

function makePattern(clef: 'treble' | 'bass' | 'grand', bars: number): PatternDocument {
  const notes = [];
  for (let b = 0; b < bars; b++) {
    notes.push({
      id: `n_${b}_a`,
      tick: b * 1920,
      duration: 480,
      key: clef === 'bass' ? 48 : 64,
      velocity: 92,
      voice: 0,
      accidental: null,
      tie_next: b === 0,
      arpeggio: false,
      staff: clef === 'bass' ? 'bass' : 'treble',
    });
    notes.push({
      id: `n_${b}_b`,
      tick: b * 1920 + 480,
      duration: 240,
      key: clef === 'bass' ? 43 : 67,
      velocity: 88,
      voice: 0,
      accidental: 'sharp',
      tie_next: false,
      arpeggio: false,
      staff: clef === 'bass' ? 'bass' : 'treble',
    });
    notes.push({
      id: `n_${b}_c`,
      tick: b * 1920 + 720,
      duration: 240,
      key: clef === 'bass' ? 45 : 69,
      velocity: 88,
      voice: 0,
      accidental: null,
      tie_next: false,
      arpeggio: false,
      staff: clef === 'bass' ? 'bass' : 'treble',
    });
  }
  return {
    schema_version: 1,
    id: `pat_${clef}`,
    name: `Test ${clef}`,
    bars,
    clef,
    notes,
  };
}

describe('score-pdf', () => {
  it('generates valid PDF 1.4 documents for treble, bass, and grand staff', () => {
    for (const clef of ['treble', 'bass', 'grand'] as const) {
      const bytes = buildPatternScorePdf({
        songTitle: 'Main Theme',
        bpm: 120,
        timeSigNum: 4,
        timeSigDen: 4,
        keyFifths: 1,
        pattern: makePattern(clef, 4),
      });
      const text = new TextDecoder('latin1').decode(bytes);
      expect(text.startsWith('%PDF-1.4')).toBe(true);
      expect(text).toContain('\nxref\n');
      expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
      expect(bytes.length).toBeGreaterThan(800);
    }
  });

  it('paginates long 16-bar grand staff patterns across multiple pages', () => {
    const bytes = buildPatternScorePdf({
      songTitle: 'Epic Overworld',
      bpm: 132,
      timeSigNum: 4,
      timeSigDen: 4,
      keyFifths: -2,
      pattern: makePattern('grand', 16),
    });
    const text = new TextDecoder('latin1').decode(bytes);
    const match = /\/Count\s+(\d+)/.exec(text);
    expect(match).not.toBeNull();
    expect(Number(match![1])).toBeGreaterThanOrEqual(2);
  });

  it('sanitizes non-WinAnsi glyphs cleanly', () => {
    expect(sanitizePdfText('F♯ minor — B♭ ♮ ★')).toBe('F# minor - Bb nat ?');
  });
});
