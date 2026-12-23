import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { I18nService } from '../../core/i18n/i18n.service';
import { ProjectStore } from '../../core/project.store';
import { IconComponent } from '../icon/icon.component';

@Component({
  selector: 'app-welcome-screen',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="welcome-host studio-scroll">
      <div class="welcome-container">
        <header class="welcome-header">
          <img src="icon.svg" class="welcome-logo" width="44" height="44" alt="" aria-hidden="true" />
          <div class="welcome-heading">
            <h1 class="welcome-title">{{ i18n.t('app.name') }}</h1>
            <p class="welcome-subtitle">{{ i18n.t('app.subtitle') }}</p>
          </div>
        </header>

        @if (project.error(); as err) {
          <div class="error-banner" role="alert">{{ err }}</div>
        }

        <div class="welcome-grid">
          <!-- Left column: Start actions (Spritarium-style) -->
          <section class="welcome-col">
            <h2 class="section-heading">{{ i18n.t('welcome.start') }}</h2>
            <ul class="action-list">
              <li>
                <button
                  type="button"
                  class="start-action primary"
                  [disabled]="project.busy()"
                  (click)="project.browseAndOpenFolder()"
                >
                  <app-icon name="folderPlus" [size]="17" class="action-icon" />
                  <span>{{ i18n.t('welcome.openFolder') }}</span>
                </button>
              </li>
              <li>
                <button
                  type="button"
                  class="start-action secondary"
                  (click)="project.openDemoProject()"
                >
                  <app-icon name="sparkles" [size]="17" class="action-icon cyan" />
                  <span>{{ i18n.t('welcome.openDemo') }}</span>
                </button>
              </li>
            </ul>

            <!-- Folder init form shown when user picks a game directory without .sonatyr/ -->
            @if (project.pendingInitFolder(); as pending) {
              <section class="init-card" role="region" [attr.aria-label]="i18n.t('welcome.initTitle')">
                <h3>{{ i18n.t('welcome.initTitle') }}</h3>
                <p class="init-path mono">{{ pending.path }}</p>
                <p class="init-desc">{{ i18n.t('welcome.initDesc') }}</p>

                <label class="field">
                  <span>{{ i18n.t('welcome.projectName') }}</span>
                  <input type="text" [(ngModel)]="initName" />
                </label>

                <label class="field">
                  <span>{{ i18n.t('welcome.exportDir') }}</span>
                  <input type="text" class="mono" [(ngModel)]="initExportDir" />
                </label>

                <label class="checkbox-field">
                  <input type="checkbox" [(ngModel)]="initStarterSong" />
                  <span>{{ i18n.t('welcome.createStarter') }}</span>
                </label>

                <div class="init-actions">
                  <button type="button" class="btn-ghost" (click)="project.cancelPendingInit()">
                    {{ i18n.t('welcome.cancel') }}
                  </button>
                  <button
                    type="button"
                    class="btn-primary"
                    [disabled]="project.busy()"
                    (click)="confirmInit()"
                  >
                    {{ i18n.t('welcome.initialize') }}
                  </button>
                </div>
              </section>
            }
          </section>

          <!-- Right column: Recent game projects -->
          <section class="welcome-col">
            <h2 class="section-heading">{{ i18n.t('welcome.recent') }}</h2>
            @if (project.recentProjects().length === 0) {
              <div class="empty-recents">
                <app-icon name="folder" [size]="22" class="empty-icon" />
                <p>{{ i18n.t('welcome.noRecents') }}</p>
              </div>
            } @else {
              <ul class="recent-list">
                @for (item of project.recentProjects(); track item.path) {
                  <li class="recent-row">
                    <button
                      type="button"
                      class="recent-open"
                      (click)="project.openOrPromptInit(item.path)"
                    >
                      <span class="recent-name">{{ item.name }}</span>
                      <span class="recent-path mono">{{ item.path }}</span>
                    </button>
                    <button
                      type="button"
                      class="recent-remove"
                      [title]="i18n.t('welcome.removeRecent')"
                      (click)="project.removeRecent(item.path)"
                    >
                      <app-icon name="close" [size]="13" />
                    </button>
                  </li>
                }
              </ul>
            }
          </section>
        </div>
      </div>
    </main>
  `,
  styles: `
    :host {
      flex: 1;
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
    }

    .welcome-host {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 40px 28px;
      background:
        radial-gradient(640px 360px at 22% 18%, rgba(139, 92, 246, 0.1), transparent 70%),
        radial-gradient(560px 320px at 80% 78%, rgba(34, 211, 238, 0.08), transparent 70%),
        var(--bg-app);
    }

    .welcome-container {
      width: 100%;
      max-width: 860px;
      display: flex;
      flex-direction: column;
      gap: 28px;
    }

    .welcome-header {
      display: flex;
      align-items: center;
      gap: 16px;
    }

    .welcome-logo {
      border-radius: 12px;
      box-shadow: 0 8px 28px rgba(139, 92, 246, 0.25);
    }

    .welcome-title {
      margin: 0;
      font-size: 28px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--text-primary);
    }

    .welcome-subtitle {
      margin: 2px 0 0;
      color: var(--text-secondary);
      font-size: 13.5px;
    }

    .error-banner {
      padding: 10px 14px;
      border-radius: var(--radius-md);
      background: var(--danger-dim);
      border: 1px solid rgba(239, 68, 68, 0.4);
      color: #fecaca;
      font-size: 12.5px;
    }

    .welcome-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 36px;
      align-items: start;
    }

    @media (max-width: 720px) {
      .welcome-grid {
        grid-template-columns: 1fr;
      }
    }

    .section-heading {
      margin: 0 0 12px;
      font-size: 11.5px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--text-muted);
    }

    .action-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .start-action {
      width: 100%;
      padding: 11px 14px;
      border-radius: var(--radius-md);
      border: 1px solid var(--border-subtle);
      background: var(--bg-panel);
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 13.5px;
      font-weight: 500;
      text-align: left;
      transition: background 120ms ease, border-color 120ms ease;
    }

    .start-action:hover:not(:disabled) {
      background: var(--bg-surface);
      border-color: var(--accent-border);
    }

    .start-action.primary .action-icon {
      color: var(--accent-hover);
    }

    .action-icon.cyan {
      color: var(--cyan);
    }

    .init-card {
      margin-top: 16px;
      padding: 16px;
      border-radius: var(--radius-lg);
      background: var(--bg-panel);
      border: 1px solid var(--accent-border);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .init-card h3 {
      margin: 0;
      font-size: 14px;
      color: var(--text-primary);
    }

    .init-path {
      margin: 0;
      padding: 6px 8px;
      border-radius: var(--radius-sm);
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      color: var(--cyan);
      font-size: 11.5px;
      word-break: break-all;
    }

    .init-desc {
      margin: 0;
      color: var(--text-secondary);
      font-size: 12px;
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 11.5px;
      color: var(--text-secondary);
    }

    .field input {
      height: 32px;
      padding: 0 10px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--bg-input);
      font-size: 12.5px;
    }

    .checkbox-field {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .init-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 4px;
    }

    .btn-ghost,
    .btn-primary {
      height: 30px;
      padding: 0 14px;
      border-radius: var(--radius-sm);
      font-size: 12px;
      font-weight: 600;
    }

    .btn-ghost {
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text-secondary);
    }

    .btn-primary {
      border: 1px solid var(--accent);
      background: var(--accent);
      color: var(--accent-text);
    }

    .btn-primary:hover:not(:disabled) {
      background: var(--accent-hover);
    }

    .empty-recents {
      padding: 28px 20px;
      border-radius: var(--radius-lg);
      border: 1px dashed var(--border-strong);
      background: rgba(19, 23, 34, 0.55);
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 10px;
      color: var(--text-muted);
      font-size: 12.5px;
    }

    .empty-recents p {
      margin: 0;
      max-width: 280px;
    }

    .recent-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .recent-row {
      display: flex;
      align-items: stretch;
      border-radius: var(--radius-md);
      border: 1px solid var(--border-subtle);
      background: var(--bg-panel);
      overflow: hidden;
    }

    .recent-row:hover {
      border-color: var(--border-strong);
      background: var(--bg-surface);
    }

    .recent-open {
      flex: 1;
      min-width: 0;
      padding: 9px 12px;
      border: 0;
      background: transparent;
      display: flex;
      flex-direction: column;
      gap: 2px;
      text-align: left;
    }

    .recent-name {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .recent-path {
      font-size: 11px;
      color: var(--text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .recent-remove {
      width: 32px;
      border: 0;
      background: transparent;
      color: var(--text-muted);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .recent-remove:hover {
      background: var(--danger-dim);
      color: #fca5a5;
    }
  `,
})
export class WelcomeScreenComponent {
  readonly i18n = inject(I18nService);
  readonly project = inject(ProjectStore);

  initName = '';
  initExportDir = 'assets/audio';
  initStarterSong = true;

  private readonly _lastSuggested = signal('');

  constructor() {
    effect(() => {
      const pending = this.project.pendingInitFolder();
      if (pending && pending.path !== this._lastSuggested()) {
        this._lastSuggested.set(pending.path);
        this.initName = pending.suggested_name;
        this.initExportDir = 'assets/audio';
        this.initStarterSong = true;
      }
    });
  }

  confirmInit(): void {
    void this.project.initProject(this.initName, this.initExportDir, this.initStarterSong);
  }
}
