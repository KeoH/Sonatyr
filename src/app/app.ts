import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { BottomTimelineComponent } from './components/bottom-timeline/bottom-timeline.component';
import { RightDockComponent } from './components/right-dock/right-dock.component';
import { StudioToolbarComponent } from './components/studio-toolbar/studio-toolbar.component';
import { StudioViewportComponent } from './components/studio-viewport/studio-viewport.component';
import { TopbarComponent } from './components/topbar/topbar.component';
import { WelcomeScreenComponent } from './components/welcome-screen/welcome-screen.component';
import { AudioStore } from './core/audio.store';
import { I18nService } from './core/i18n/i18n.service';
import { ProjectStore } from './core/project.store';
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
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class AppComponent implements OnInit {
  readonly i18n = inject(I18nService);
  readonly project = inject(ProjectStore);
  readonly audio = inject(AudioStore);
  readonly layout = inject(UiLayoutStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly resizingPanel = signal<'right-dock' | 'timeline' | null>(null);

  async ngOnInit(): Promise<void> {
    const savedLang = await this.project.loadMachineConfig();
    this.i18n.restoreSavedLanguage(savedLang);
    await this.audio.init();
    this.destroyRef.onDestroy(() => this.audio.destroy());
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
