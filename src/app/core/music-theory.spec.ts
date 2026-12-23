import {
  barTicks,
  buildChordKeys,
  formatTimeMs,
  isInScale,
  midiNoteName,
  snapToScale,
  ticksToMs,
} from './music-theory';

describe('music-theory', () => {
  it('computes bar ticks and millisecond conversion accurately', () => {
    expect(barTicks(4, 4)).toBe(1920);
    expect(barTicks(3, 4)).toBe(1440);
    expect(barTicks(6, 8)).toBe(1440);
    expect(ticksToMs(480, 120)).toBe(500);
    expect(formatTimeMs(65_000)).toBe('1:05');
    expect(midiNoteName(60)).toBe('C4');
  });

  it('locks notes and builds diatonic chords in scale', () => {
    expect(isInScale(60, 0, 'major')).toBe(true);
    expect(isInScale(61, 0, 'major')).toBe(false);
    expect(snapToScale(61, 0, 'major')).toBe(60);
    expect(buildChordKeys(60, 0, 'major', 'triad')).toEqual([60, 64, 67]);
    expect(buildChordKeys(62, 0, 'major', 'triad')).toEqual([62, 65, 69]); // Dm
    expect(buildChordKeys(60, 0, 'minor', 'power')).toEqual([60, 67]);
  });
});
