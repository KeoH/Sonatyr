import { TestBed } from '@angular/core/testing';
import { AppComponent } from './app';
import { ProjectStore } from './core/project.store';
import { TauriApiService } from './core/tauri-api.service';

describe('AppComponent', () => {
  const mockApi = {
    available: false,
    onPlaybackProgress: vi.fn().mockResolvedValue(null),
  };

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [{ provide: TauriApiService, useValue: mockApi }],
    }).compileComponents();
  });

  it('renders welcome screen first, then enters studio when opening demo project', async () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-welcome-screen')).toBeTruthy();

    const project = TestBed.inject(ProjectStore);
    project.openDemoProject();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-studio-viewport')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('app-right-dock')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('app-bottom-timeline')).toBeTruthy();
  });
});
