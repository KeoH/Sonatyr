import { TestBed } from '@angular/core/testing';
import { AudioStore } from './audio.store';
import { TauriApiService } from './tauri-api.service';

describe('AudioStore', () => {
  let store: AudioStore;

  const mockApi = {
    available: true,
    onPlaybackProgress: vi.fn().mockResolvedValue(() => {}),
    getAudioStatus: vi.fn().mockResolvedValue({
      soundfont_path: '/usr/share/sounds/sf2/FluidR3_GM.sf2',
      soundfont_name: 'FluidR3_GM.sf2',
      is_builtin: false,
      gm_programs: [0, 48],
      sample_rate: 44100,
      has_audio_device: true,
    }),
    listSoundfonts: vi.fn().mockResolvedValue([
      {
        path: '/usr/share/sounds/sf2/FluidR3_GM.sf2',
        name: 'FluidR3_GM.sf2',
        size_bytes: 1000,
        is_builtin: false,
      },
    ]),
    previewNote: vi.fn().mockResolvedValue(undefined),
    previewInstrument: vi.fn().mockResolvedValue(undefined),
    stopPlayback: vi.fn().mockResolvedValue(undefined),
    exportTestWav: vi.fn().mockResolvedValue('/games/rpg/assets/audio/sonatyr_test.wav'),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [{ provide: TauriApiService, useValue: mockApi }],
    });
    store = TestBed.inject(AudioStore);
  });

  it('loads audio status and forwards note/export actions', async () => {
    await store.init();
    expect(store.status()?.soundfont_name).toBe('FluidR3_GM.sf2');
    expect(store.soundfonts().length).toBe(1);

    store.setProgram(48);
    await store.previewNote(64);
    expect(mockApi.previewNote).toHaveBeenCalledWith(64, 48, 96);

    const out = await store.exportTestWav();
    expect(out).toBe('/games/rpg/assets/audio/sonatyr_test.wav');
    expect(store.lastExportedPath()).toBe(out);
  });
});
