import { TestBed } from '@angular/core/testing';
import { ProjectStore } from './project.store';
import { SfxStore } from './sfx.store';
import { TauriApiService } from './tauri-api.service';

describe('SfxStore', () => {
  const mockApi = {
    available: false,
    onPlaybackProgress: vi.fn().mockResolvedValue(null),
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{ provide: TauriApiService, useValue: mockApi }],
    });
  });

  it('creates preset SFX, adds layers, and exports batch soundbank in demo mode', async () => {
    const project = TestBed.inject(ProjectStore);
    const sfx = TestBed.inject(SfxStore);
    project.openDemoProject();

    await sfx.createFromPreset('explosion', 'Big Boom');
    expect(sfx.active()?.slug).toBe('big_boom');
    expect(sfx.active()?.layers.length).toBe(1);

    sfx.addLayer();
    expect(sfx.active()?.layers.length).toBe(2);

    await sfx.exportActive('wav', true, true, 'sfx');
    expect(sfx.exportResult()?.files.length).toBe(5);
    expect(sfx.exportResult()?.soundbank_path).toContain('soundbank.json');
  });
});
