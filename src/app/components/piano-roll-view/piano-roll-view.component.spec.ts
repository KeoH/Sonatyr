import { TestBed } from '@angular/core/testing';
import { ProjectStore } from '../../core/project.store';
import { SongStore } from '../../core/song.store';
import { TauriApiService } from '../../core/tauri-api.service';
import { PianoRollViewComponent } from './piano-roll-view.component';

describe('PianoRollViewComponent', () => {
  const mockApi = {
    available: false,
    onPlaybackProgress: vi.fn().mockResolvedValue(null),
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PianoRollViewComponent],
      providers: [{ provide: TauriApiService, useValue: mockApi }],
    }).compileComponents();
  });

  it('toggles drum step notes in percussion mode', async () => {
    const project = TestBed.inject(ProjectStore);
    const songStore = TestBed.inject(SongStore);
    project.openDemoProject();
    await songStore.loadForSong(project.activeSong());
    songStore.selectedTrackId.set('trk_drums');
    songStore.selectedPatternId.set('pat_combat_drums');

    const fixture = TestBed.createComponent(PianoRollViewComponent);
    fixture.detectChanges();
    const cmp = fixture.componentInstance;

    const before = songStore.selectedPattern()!.notes.length;
    cmp.toggleDrumStep(39, 120); // Hand Clap at step 1
    expect(songStore.selectedPattern()!.notes.length).toBe(before + 1);
    cmp.toggleDrumStep(39, 120);
    expect(songStore.selectedPattern()!.notes.length).toBe(before);
  });
});
