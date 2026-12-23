import { Injectable, signal } from '@angular/core';

export type StudioMode = 'studio' | 'stems' | 'pianoroll' | 'score' | 'sfx';
export type SettingsTab = 'general' | 'audio' | 'midi' | 'project';

const STORAGE_KEY_DOCK = 'sonatyr.rightDockWidth';
const STORAGE_KEY_TIMELINE = 'sonatyr.timelineHeight';

function readNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  } catch {
    return fallback;
  }
}

@Injectable({ providedIn: 'root' })
export class UiLayoutStore {
  readonly activeMode = signal<StudioMode>('stems');
  readonly rightDockWidth = signal<number>(readNumber(STORAGE_KEY_DOCK, 304, 240, 460));
  readonly rightDockCollapsed = signal<boolean>(false);
  readonly timelineHeight = signal<number>(readNumber(STORAGE_KEY_TIMELINE, 140, 96, 320));
  readonly timelineCollapsed = signal<boolean>(false);
  readonly aboutOpen = signal<boolean>(false);
  readonly exportOpen = signal<boolean>(false);
  readonly settingsOpen = signal<boolean>(false);
  readonly settingsTab = signal<SettingsTab>('general');

  openSettings(tab: SettingsTab = 'general'): void {
    this.settingsTab.set(tab);
    this.settingsOpen.set(true);
  }

  setMode(mode: StudioMode): void {
    this.activeMode.set(mode);
  }

  toggleRightDock(): void {
    this.rightDockCollapsed.update((v) => !v);
  }

  toggleTimeline(): void {
    this.timelineCollapsed.update((v) => !v);
  }

  setRightDockWidth(width: number): void {
    const clamped = Math.min(460, Math.max(240, Math.round(width)));
    this.rightDockWidth.set(clamped);
    try {
      localStorage.setItem(STORAGE_KEY_DOCK, String(clamped));
    } catch {
      // ignore
    }
  }

  setTimelineHeight(height: number): void {
    const clamped = Math.min(320, Math.max(96, Math.round(height)));
    this.timelineHeight.set(clamped);
    try {
      localStorage.setItem(STORAGE_KEY_TIMELINE, String(clamped));
    } catch {
      // ignore
    }
  }
}
