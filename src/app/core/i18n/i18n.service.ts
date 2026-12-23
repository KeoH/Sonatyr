import { Injectable, signal } from '@angular/core';
import en from '../../../locales/en.json';
import es from '../../../locales/es.json';

export type Language = 'en' | 'es';

const DICTIONARIES: Record<Language, Record<string, unknown>> = {
  en: en as Record<string, unknown>,
  es: es as Record<string, unknown>,
};

function detectSystemLanguage(): Language {
  if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('es')) {
    return 'es';
  }
  return 'en';
}

function lookup(dict: Record<string, unknown>, path: string): string | undefined {
  const parts = path.split('.');
  let current: unknown = dict;
  for (const p of parts) {
    if (current && typeof current === 'object' && p in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return typeof current === 'string' ? current : undefined;
}

@Injectable({ providedIn: 'root' })
export class I18nService {
  readonly language = signal<Language>(detectSystemLanguage());

  setLanguage(lang: Language): void {
    this.language.set(lang);
    try {
      localStorage.setItem('sonatyr.lang', lang);
    } catch {
      // ignore storage failures
    }
  }

  restoreSavedLanguage(saved?: string | null): void {
    if (saved === 'en' || saved === 'es') {
      this.language.set(saved);
      return;
    }
    try {
      const local = localStorage.getItem('sonatyr.lang');
      if (local === 'en' || local === 'es') {
        this.language.set(local);
      }
    } catch {
      // ignore
    }
  }

  toggleLanguage(): Language {
    const next: Language = this.language() === 'es' ? 'en' : 'es';
    this.setLanguage(next);
    return next;
  }

  t(key: string, params?: Record<string, string | number>): string {
    const lang = this.language();
    const raw = lookup(DICTIONARIES[lang], key) ?? lookup(DICTIONARIES.en, key) ?? key;
    if (!params) {
      return raw;
    }
    return raw.replace(/\{(\w+)\}/g, (_, k: string) =>
      k in params ? String(params[k]) : `{${k}}`,
    );
  }
}
