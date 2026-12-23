import { TestBed } from '@angular/core/testing';
import { ProjectStore } from './project.store';
import { SongStore } from './song.store';
import { TauriApiService } from './tauri-api.service';

describe('SongStore', () => {
  let project: ProjectStore;
  let songStore: SongStore;

  const mockApi = {
    available: false,
    onPlaybackProgress: vi.fn().mockResolvedValue(null),
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{ provide: TauriApiService, useValue: mockApi }],
    });
    project = TestBed.inject(ProjectStore);
    songStore = TestBed.inject(SongStore);
  });

  it('loads demo bundle, supports track/clip CRUD, undo/redo, and scene switching', async () => {
    project.openDemoProject();
    await songStore.loadForSong(project.activeSong());

    expect(songStore.song()?.tracks.length).toBe(3);
    expect(songStore.totalBars()).toBe(4);

    songStore.addTrack(false);
    expect(songStore.song()?.tracks.length).toBe(4);
    expect(songStore.canUndo()).toBe(true);

    songStore.undo();
    expect(songStore.song()?.tracks.length).toBe(3);
    expect(songStore.canRedo()).toBe(true);

    songStore.redo();
    expect(songStore.song()?.tracks.length).toBe(4);

    songStore.selectScene('combat', 0);
    expect(songStore.activeSceneId()).toBe('combat');
    expect(songStore.stemVolumes()['combat']).toBe(1.0);
  });
});
