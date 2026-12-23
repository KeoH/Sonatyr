import { TestBed } from '@angular/core/testing';
import { ProjectStore } from './project.store';
import { TauriApiService } from './tauri-api.service';

describe('ProjectStore', () => {
  let store: ProjectStore;

  const mockApi = {
    available: true,
    getMachineConfig: vi.fn().mockResolvedValue({
      recent_projects: [],
      soundfont_path: null,
      language: 'en',
    }),
    checkGameFolder: vi.fn(),
    initGameProject: vi.fn(),
    openGameProject: vi.fn(),
    closeGameProject: vi.fn().mockResolvedValue(undefined),
    updateProjectConfig: vi.fn(),
    listSongs: vi.fn(),
    createSong: vi.fn(),
    getSong: vi.fn(),
    deleteSong: vi.fn(),
    removeRecentProject: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [{ provide: TauriApiService, useValue: mockApi }],
    });
    store = TestBed.inject(ProjectStore);
  });

  it('prompts initialization when folder has no .sonatyr/ directory', async () => {
    mockApi.checkGameFolder.mockResolvedValue({
      path: '/games/new_rpg',
      exists: true,
      has_project: false,
      project_name: null,
      suggested_name: 'new_rpg',
    });

    await store.openOrPromptInit('/games/new_rpg');
    expect(store.pendingInitFolder()?.suggested_name).toBe('new_rpg');
    expect(store.hasActiveProject()).toBe(false);
  });

  it('opens demo studio and supports creating and deleting songs', async () => {
    store.openDemoProject();
    expect(store.hasActiveProject()).toBe(true);
    expect(store.isDemoMode()).toBe(true);
    expect(store.activeSong()?.slug).toBe('main_theme');

    await store.createSong('Forest Theme', 105);
    expect(store.activeProject()?.songs.length).toBe(2);
    expect(store.activeSong()?.slug).toBe('forest_theme');

    await store.deleteSong('forest_theme');
    expect(store.activeProject()?.songs.length).toBe(1);
    expect(store.activeSong()?.slug).toBe('main_theme');
  });
});
