import { TestBed } from '@angular/core/testing';
import { I18nService } from './i18n.service';

describe('I18nService', () => {
  let service: I18nService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(I18nService);
  });

  it('translates keys and interpolates parameters in EN and ES', () => {
    service.setLanguage('en');
    expect(service.t('welcome.start')).toBe('Start');
    expect(service.t('studio.comingSoonTitle', { phase: 'Phase 1' })).toBe('Coming in Phase 1');

    service.setLanguage('es');
    expect(service.t('welcome.start')).toBe('Iniciar');
    expect(service.t('studio.comingSoonTitle', { phase: 'Fase 1' })).toBe('Próximamente en Fase 1');
  });

  it('toggles language and falls back to key name when missing', () => {
    service.setLanguage('en');
    expect(service.toggleLanguage()).toBe('es');
    expect(service.language()).toBe('es');
    expect(service.t('does.not.exist')).toBe('does.not.exist');
  });
});
