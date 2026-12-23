import { TestBed } from '@angular/core/testing';
import { MidiInputStore, SIMULATOR_PORT_ID } from './midi-input.store';
import { ProjectStore } from './project.store';
import { SongStore } from './song.store';

describe('MidiInputStore (demo/simulator mode)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({});
  });

  it('lists simulator port, connects, records, and commits quantized notes with undo', async () => {
    const project = TestBed.inject(ProjectStore);
    const songStore = TestBed.inject(SongStore);
    const midi = TestBed.inject(MidiInputStore);

    project.openDemoProject();
    const firstSong = project.activeSong();
    expect(firstSong).toBeTruthy();
    await songStore.loadForSong(firstSong);

    await midi.init();
    expect(midi.ports().some((p) => p.id === SIMULATOR_PORT_ID)).toBe(true);

    const patBefore = songStore.selectedPattern();
    expect(patBefore).toBeTruthy();
    const initialCount = patBefore!.notes.length;

    const started = await midi.startRecording();
    expect(started).toBe(true);
    expect(midi.isConnected()).toBe(true);
    expect(midi.recording()).toBe(true);

    const added = await midi.stopAndCommitToPattern(120);
    expect(added).toBe(4);
    expect(midi.recording()).toBe(false);
    expect(songStore.selectedPattern()!.notes.length).toBe(initialCount + 4);
    expect(songStore.canUndo()).toBe(true);

    songStore.undo();
    expect(songStore.selectedPattern()!.notes.length).toBe(initialCount);
  });
});
