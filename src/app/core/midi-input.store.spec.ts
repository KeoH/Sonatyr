import { TestBed } from '@angular/core/testing';
import { MidiInputStore, SIMULATOR_PORT_ID } from './midi-input.store';
import { ProjectStore } from './project.store';
import { SongStore } from './song.store';

describe('MidiInputStore (demo/simulator mode)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({});
  });

  it('lists simulator port, connects, records, highlights committed notes, and supports undo', async () => {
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

    const started = await midi.startRecording(120);
    expect(started).toBe(true);
    expect(midi.isConnected()).toBe(true);
    expect(midi.recording()).toBe(true);
    expect(midi.recordingTargetPatternName()).toBe(patBefore!.name);

    const added = await midi.stopAndCommitToPattern(120);
    expect(added).toBe(4);
    expect(midi.recording()).toBe(false);
    expect(songStore.selectedPattern()!.notes.length).toBe(initialCount + 4);
    expect(midi.recentlyCommittedIds().size).toBe(4);
    expect(songStore.canUndo()).toBe(true);

    songStore.undo();
    expect(songStore.selectedPattern()!.notes.length).toBe(initialCount);
  });

  it('cancels recording cleanly without modifying the pattern', async () => {
    const project = TestBed.inject(ProjectStore);
    const songStore = TestBed.inject(SongStore);
    const midi = TestBed.inject(MidiInputStore);

    project.openDemoProject();
    await songStore.loadForSong(project.activeSong());
    await midi.init();

    const initialCount = songStore.selectedPattern()!.notes.length;
    await midi.startRecording(120);
    await midi.cancelRecording();

    expect(midi.recording()).toBe(false);
    expect(midi.livePreviewNotes().length).toBe(0);
    expect(songStore.selectedPattern()!.notes.length).toBe(initialCount);
  });
});
