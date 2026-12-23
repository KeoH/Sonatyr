import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { AudioStore } from '../../core/audio.store';
import { I18nService } from '../../core/i18n/i18n.service';
import { ProjectStore } from '../../core/project.store';
import { isTauriRuntime, TauriApiService } from '../../core/tauri-api.service';
import { UiLayoutStore } from '../../core/ui-layout.store';
import { IconComponent } from '../icon/icon.component';

@Component({
  selector: 'app-topbar',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="topbar-shell">
      <div
        class="title-bar"
        data-tauri-drag-region
        (mousedown)="onDragMouseDown($event)"
        (dblclick)="onTitlebarDoubleClick($event)"
      >
        <!-- Brand icon -->
        <button
          type="button"
          class="brand-btn"
          [title]="i18n.t('menu.welcome')"
          (click)="project.closeProject()"
        >
          <img src="icon.svg" width="22" height="22" alt="Sonatyr" />
        </button>

        <!-- Native popover menubar (Spritarium pattern) -->
        <nav class="menubar" role="menubar" aria-label="Main menu">
          <button
            id="menu-trigger-file"
            type="button"
            class="menu-trigger"
            role="menuitem"
            aria-haspopup="menu"
            popovertarget="menu-file"
            style="anchor-name: --menu-file"
          >
            {{ i18n.t('menu.file') }}
          </button>
          <div id="menu-file" popover="auto" class="app-menu-popover" style="position-anchor: --menu-file">
            <div class="menu-list">
              <button type="button" class="menu-item" (click)="run('menu-file', openFolder)">
                <span>{{ i18n.t('menu.openFolder') }}</span>
                <span class="shortcut">Ctrl+O</span>
              </button>
              <button type="button" class="menu-item" (click)="run('menu-file', openDemo)">
                <span>{{ i18n.t('menu.openDemo') }}</span>
              </button>
              <hr class="menu-sep" />
              <button
                type="button"
                class="menu-item"
                [disabled]="!project.hasActiveProject()"
                (click)="run('menu-file', exportTestWav)"
              >
                <span>{{ i18n.t('menu.exportTestWav') }}</span>
              </button>
              <button
                type="button"
                class="menu-item"
                [disabled]="!project.hasActiveProject()"
                (click)="run('menu-file', closeProject)"
              >
                <span>{{ i18n.t('menu.closeProject') }}</span>
              </button>
            </div>
          </div>

          <button
            id="menu-trigger-view"
            type="button"
            class="menu-trigger"
            role="menuitem"
            aria-haspopup="menu"
            popovertarget="menu-view"
            style="anchor-name: --menu-view"
          >
            {{ i18n.t('menu.view') }}
          </button>
          <div id="menu-view" popover="auto" class="app-menu-popover" style="position-anchor: --menu-view">
            <div class="menu-list">
              <button type="button" class="menu-item" (click)="run('menu-view', toggleDock)">
                <span>{{ i18n.t('menu.toggleRightDock') }}</span>
              </button>
              <button type="button" class="menu-item" (click)="run('menu-view', toggleTimeline)">
                <span>{{ i18n.t('menu.toggleTimeline') }}</span>
              </button>
            </div>
          </div>

          <button
            id="menu-trigger-audio"
            type="button"
            class="menu-trigger"
            role="menuitem"
            aria-haspopup="menu"
            popovertarget="menu-audio"
            style="anchor-name: --menu-audio"
          >
            {{ i18n.t('menu.audio') }}
          </button>
          <div id="menu-audio" popover="auto" class="app-menu-popover" style="position-anchor: --menu-audio">
            <div class="menu-list">
              <button type="button" class="menu-item" (click)="run('menu-audio', previewArp)">
                <span>{{ i18n.t('menu.previewArpeggio') }}</span>
              </button>
              <button type="button" class="menu-item" (click)="run('menu-audio', stopPlayback)">
                <span>{{ i18n.t('menu.stopPlayback') }}</span>
              </button>
              <hr class="menu-sep" />
              <button type="button" class="menu-item" (click)="run('menu-audio', reloadSf2)">
                <span>{{ i18n.t('menu.reloadSoundfonts') }}</span>
              </button>
            </div>
          </div>

          <button
            id="menu-trigger-help"
            type="button"
            class="menu-trigger"
            role="menuitem"
            aria-haspopup="menu"
            popovertarget="menu-help"
            style="anchor-name: --menu-help"
          >
            {{ i18n.t('menu.help') }}
          </button>
          <div id="menu-help" popover="auto" class="app-menu-popover" style="position-anchor: --menu-help">
            <div class="menu-list">
              <button type="button" class="menu-item" (click)="run('menu-help', openAbout)">
                <span>{{ i18n.t('menu.about') }}</span>
              </button>
            </div>
          </div>
        </nav>

        <!-- Center project / song context pill -->
        <div class="title-center" data-tauri-drag-region>
          @if (project.activeProject(); as p) {
            <span class="project-pill">
              <span class="dot" [class.demo]="project.isDemoMode()"></span>
              <span class="name">{{ p.config.name }}</span>
              @if (project.activeSong(); as s) {
                <span class="sep">/</span>
                <span class="song">{{ s.title }}</span>
              }
            </span>
          } @else {
            <span class="app-label">Sonatyr</span>
          }
        </div>

        <!-- Right utilities & window controls -->
        <div class="right-controls">
          <button
            type="button"
            class="lang-btn"
            [title]="i18n.language() === 'es' ? 'Switch to English' : 'Cambiar a Español'"
            (click)="toggleLanguage()"
          >
            <app-icon name="globe" [size]="13" />
            <span>{{ i18n.language().toUpperCase() }}</span>
          </button>

          @if (isTauri) {
            <div class="win-controls">
              <button type="button" class="win-btn" aria-label="Minimize" (click)="minimize()">
                <app-icon name="minimize" [size]="13" />
              </button>
              <button type="button" class="win-btn" aria-label="Maximize" (click)="toggleMaximize()">
                <app-icon name="maximize" [size]="11" />
              </button>
              <button type="button" class="win-btn close" aria-label="Close" (click)="close()">
                <app-icon name="close" [size]="13" />
              </button>
            </div>
          }
        </div>
      </div>
    </header>
  `,
  styles: `
    .topbar-shell {
      height: 36px;
      flex-shrink: 0;
      background: var(--bg-panel);
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      align-items: stretch;
      z-index: 20;
    }

    .title-bar {
      flex: 1;
      display: grid;
      grid-template-columns: auto auto 1fr auto;
      align-items: center;
      gap: 6px;
      padding-left: 8px;
    }

    .brand-btn {
      width: 28px;
      height: 28px;
      padding: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 0;
      border-radius: var(--radius-sm);
      background: transparent;
    }

    .brand-btn:hover {
      background: var(--bg-surface-hover);
    }

    .menubar {
      display: inline-flex;
      align-items: center;
      gap: 2px;
    }

    .menu-trigger {
      height: 26px;
      padding: 0 9px;
      border: 0;
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--text-secondary);
      font-size: 12px;
      font-weight: 500;
    }

    .menu-trigger:hover {
      background: var(--bg-surface-hover);
      color: var(--text-primary);
    }

    .menu-list {
      display: flex;
      flex-direction: column;
      gap: 1px;
    }

    .menu-item {
      height: 28px;
      padding: 0 10px;
      border: 0;
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--text-primary);
      font-size: 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 18px;
      text-align: left;
    }

    .menu-item:hover:not(:disabled) {
      background: var(--accent-dim);
      color: var(--accent-hover);
    }

    .menu-item:disabled {
      opacity: 0.4;
      cursor: default;
    }

    .menu-sep {
      border: 0;
      border-top: 1px solid var(--border-subtle);
      margin: 4px 2px;
    }

    .shortcut {
      font-family: var(--font-mono);
      font-size: 10.5px;
      color: var(--text-muted);
    }

    .title-center {
      display: flex;
      align-items: center;
      justify-content: center;
      min-width: 0;
      height: 100%;
    }

    .app-label {
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: var(--text-secondary);
    }

    .project-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 2px 10px;
      border-radius: 999px;
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      font-size: 11.5px;
      max-width: 420px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .project-pill .dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--emerald);
      flex-shrink: 0;
    }

    .project-pill .dot.demo {
      background: var(--amber);
    }

    .project-pill .name {
      font-weight: 600;
      color: var(--text-primary);
    }

    .project-pill .sep {
      color: var(--text-muted);
    }

    .project-pill .song {
      color: var(--cyan);
      font-weight: 500;
    }

    .right-controls {
      display: inline-flex;
      align-items: center;
      height: 100%;
      gap: 6px;
    }

    .lang-btn {
      height: 24px;
      padding: 0 8px;
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-sm);
      background: var(--bg-surface);
      color: var(--text-secondary);
      font-size: 10.5px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      margin-right: 4px;
    }

    .lang-btn:hover {
      border-color: var(--accent-border);
      color: var(--text-primary);
    }

    .win-controls {
      display: inline-flex;
      height: 100%;
    }

    .win-btn {
      width: 40px;
      height: 100%;
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--text-secondary);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .win-btn:hover {
      background: var(--bg-surface-hover);
      color: var(--text-primary);
    }

    .win-btn.close:hover {
      background: var(--danger);
      color: #fff;
    }
  `,
})
export class TopbarComponent {
  readonly i18n = inject(I18nService);
  readonly project = inject(ProjectStore);
  readonly audio = inject(AudioStore);
  readonly layout = inject(UiLayoutStore);
  private readonly api = inject(TauriApiService);

  readonly isTauri = isTauriRuntime();
  readonly maximized = signal(false);

  run(popoverId: string, action: () => void): void {
    const el = document.getElementById(popoverId) as (HTMLElement & { hidePopover?: () => void }) | null;
    try {
      el?.hidePopover?.();
    } catch {
      // ignore if already closed
    }
    action();
  }

  openFolder = (): void => {
    void this.project.browseAndOpenFolder();
  };

  openDemo = (): void => {
    this.project.openDemoProject();
  };

  exportTestWav = (): void => {
    this.layout.exportOpen.set(true);
  };

  closeProject = (): void => {
    void this.project.closeProject();
  };

  toggleDock = (): void => {
    this.layout.toggleRightDock();
  };

  toggleTimeline = (): void => {
    this.layout.toggleTimeline();
  };

  previewArp = (): void => {
    void this.audio.previewInstrument();
  };

  stopPlayback = (): void => {
    void this.audio.stop();
  };

  reloadSf2 = (): void => {
    void this.audio.refresh();
  };

  openAbout = (): void => {
    this.layout.aboutOpen.set(true);
  };

  toggleLanguage(): void {
    const next = this.i18n.toggleLanguage();
    if (this.api.available) {
      void this.api.setLanguage(next);
    }
  }

  onDragMouseDown(event: MouseEvent): void {
    if (!this.isTauri || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, input, select, [popover]')) return;
    void getCurrentWindow().startDragging();
  }

  onTitlebarDoubleClick(event: MouseEvent): void {
    if (!this.isTauri) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, input, select, [popover]')) return;
    void this.toggleMaximize();
  }

  async minimize(): Promise<void> {
    if (this.isTauri) await getCurrentWindow().minimize();
  }

  async toggleMaximize(): Promise<void> {
    if (!this.isTauri) return;
    const win = getCurrentWindow();
    await win.toggleMaximize();
    this.maximized.set(await win.isMaximized());
  }

  async close(): Promise<void> {
    if (this.isTauri) await getCurrentWindow().close();
  }
}
