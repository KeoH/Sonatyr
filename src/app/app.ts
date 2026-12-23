import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  HostListener,
  inject,
  OnInit,
  signal,
  untracked,
} from '@angular/core';
import { BottomTimelineComponent } from './components/bottom-timeline/bottom-timeline.component';
import { ExportModalComponent } from './components/export-modal/export-modal.component';
import { RightDockComponent } from './components/right-dock/right-dock.component';
import { SettingsModalComponent } from './components/settings-modal/settings-modal.component';
import { StudioToolbarComponent } from './components/studio-toolbar/studio-toolbar.component';
import { StudioViewportComponent } from './components/studio-viewport/studio-viewport.component';
import { TopbarComponent } from './components/topbar/topbar.component';
import { WelcomeScreenComponent } from './components/welcome-screen/welcome-screen.component';
import { AudioStore } from './core/audio.store';
import { I18nService } from './core/i18n/i18n.service';
import { MidiInputStore } from './core/midi-input.store';
import { ProjectStore } from './core/project.store';
import { SongStore } from './core/song.store';
import { UiLayoutStore } from './core/ui-layout.store';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    TopbarComponent,
    WelcomeScreenComponent,
    StudioToolbarComponent,
    StudioViewportComponent,
    RightDockComponent,
    BottomTimelineComponent,
    ExportModalComponent,
    SettingsModalComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class AppComponent implements OnInit {
  readonly i18n = inject(I18nService);
  readonly project = inject(ProjectStore);
  readonly audio = inject(AudioStore);
  readonly midi = inject(MidiInputStore);
  readonly layout = inject(UiLayoutStore);
  readonly songStore = inject(SongStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly resizingPanel = signal<'right-dock' | 'timeline' | null>(null);

  constructor() {
    effect(() => {
      const active = this.project.activeSong();
      untracked(() => {
        void this.songStore.loadForSong(active);
      });
    });
  }

  @HostListener('window:keydown', ['$event'])
  onGlobalKey(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    if ((event.ctrlKey || event.metaKey) && event.key === ',') {
      event.preventDefault();
      this.layout.openSettings('general');
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'e' && this.project.hasActiveProject()) {
      event.preventDefault();
      this.layout.exportOpen.set(true);
    } else if (event.code === 'Space' && this.project.hasActiveProject() && this.layout.activeMode() !== 'studio') {
      event.preventDefault();
      if (this.audio.isPlaying()) {
        void this.songStore.pause();
      } else {
        void this.songStore.playSong();
      }
    }
  }

  async ngOnInit(): Promise<void> {
    const savedLang = await this.project.loadMachineConfig();
    this.i18n.restoreSavedLanguage(savedLang);
    await this.audio.init();
    await this.midi.init();
    this.destroyRef.onDestroy(() => {
      this.audio.destroy();
      this.midi.dispose();
    });
  }

  startRightDockResize(event: PointerEvent): void {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = this.layout.rightDockWidth();
    this.resizingPanel.set('right-dock');

    const onMove = (e: PointerEvent) => {
      const delta = startX - e.clientX;
      this.layout.setRightDockWidth(startWidth + delta);
    };
    const onUp = () => {
      this.resizingPanel.set(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  startTimelineResize(event: PointerEvent): void {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = this.layout.timelineHeight();
    this.resizingPanel.set('timeline');

    const onMove = (e: PointerEvent) => {
      const delta = startY - e.clientY;
      this.layout.setTimelineHeight(startHeight + delta);
    };
    const onUp = () => {
      this.resizingPanel.set(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }
}
