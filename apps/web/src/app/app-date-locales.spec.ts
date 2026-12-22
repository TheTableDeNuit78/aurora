import { formatDate } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { Subject, throwError } from 'rxjs';
import { normalizeDateLocale } from '@iptvnator/pipes';
import { Language } from '@iptvnator/shared/interfaces';
import { PREFERRED_LANGUAGE_STORAGE_KEY } from './app-language-preference';
import {
    APP_DATE_LOCALE_LOADERS,
    AppDateLocaleService,
    registerAppDateLocale,
} from './app-date-locales';

const sampleDate = new Date(2024, 0, 15, 13, 5);

describe('registerAppDateLocale', () => {
    it('resolves for English without loading anything', async () => {
        const loader = jest.fn(() => import('@angular/common/locales/de'));

        await registerAppDateLocale('en', { en: loader });
        await registerAppDateLocale('', { en: loader });
        await registerAppDateLocale(undefined, { en: loader });

        expect(loader).not.toHaveBeenCalled();
    });

    it('loads the locale once and shares the in-flight import', async () => {
        const loader = jest.fn(() => import('@angular/common/locales/fr'));

        await Promise.all([
            registerAppDateLocale('fr', { fr: loader }),
            registerAppDateLocale('fr', { fr: loader }),
        ]);
        await registerAppDateLocale('fr', { fr: loader });

        expect(loader).toHaveBeenCalledTimes(1);
        expect(formatDate(sampleDate, 'MMMM', 'fr')).toBe('janvier');
    });

    it('maps app language aliases to Angular locale ids before loading', async () => {
        const loader = jest.fn(() => import('@angular/common/locales/be'));

        await registerAppDateLocale('by', { be: loader });

        expect(loader).toHaveBeenCalledTimes(1);
        expect(formatDate(sampleDate, 'MMMM', 'be')).toBe('студзеня');
    });

    it('falls back to English formatting on a failed import and retries on the next call', async () => {
        const failing = jest.fn(() => Promise.reject(new Error('offline')));
        const working = jest.fn(() => import('@angular/common/locales/pl'));

        await expect(
            registerAppDateLocale('pl', { pl: failing })
        ).resolves.toBeUndefined();
        expect(formatDate(sampleDate, 'MMMM', 'pl')).toBe('January');

        await registerAppDateLocale('pl', { pl: working });

        expect(working).toHaveBeenCalledTimes(1);
        expect(formatDate(sampleDate, 'MMMM', 'pl')).toBe('stycznia');
    });

    it('resolves for a language without bundled data instead of rejecting', async () => {
        await expect(registerAppDateLocale('xx', {})).resolves.toBeUndefined();
    });

    it('bundles a loader for every supported language except English', () => {
        const expectedLocales = Object.values(Language)
            .filter((language) => language !== Language.ENGLISH)
            .map((language) => normalizeDateLocale(language))
            .sort();

        expect(Object.keys(APP_DATE_LOCALE_LOADERS).sort()).toEqual(
            expectedLocales
        );
    });

    it('registers working data for every supported language', async () => {
        for (const language of Object.values(Language)) {
            await registerAppDateLocale(language);
            const locale = normalizeDateLocale(language);
            expect(formatDate(sampleDate, 'MMMM', locale)).not.toBe('');
        }
        expect(formatDate(sampleDate, 'MMMM', 'fr')).toBe('janvier');
        expect(formatDate(sampleDate, 'MMMM', 'en')).toBe('January');
    });

    it('bundles no date data for the languages Aurora no longer ships', () => {
        expect(Object.keys(APP_DATE_LOCALE_LOADERS)).toEqual(['fr']);
    });
});

describe('AppDateLocaleService', () => {
    let translate: { use: jest.Mock };
    let service: AppDateLocaleService;

    afterEach(() => localStorage.removeItem(PREFERRED_LANGUAGE_STORAGE_KEY));

    beforeEach(() => {
        translate = { use: jest.fn() };
        TestBed.configureTestingModule({
            providers: [{ provide: TranslateService, useValue: translate }],
        });
        service = TestBed.inject(AppDateLocaleService);
    });

    it('delegates register to registerAppDateLocale', async () => {
        await expect(
            service.register(Language.FRENCH)
        ).resolves.toBeUndefined();
        expect(formatDate(sampleDate, 'MMMM', 'fr')).toBe('janvier');
    });

    it('registers the locale data before switching the language', async () => {
        await service.use(Language.FRENCH);

        expect(translate.use).toHaveBeenCalledWith(Language.FRENCH);
        expect(formatDate(sampleDate, 'MMMM', 'fr')).toBe('janvier');
    });

    it('updates the normalized cold-start hint synchronously before switching the UI', async () => {
        const english = service.use(' EN ');
        expect(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)).toBe(
            'en'
        );
        expect(translate.use).not.toHaveBeenCalled();
        await english;
        expect(translate.use).toHaveBeenLastCalledWith('en');

        // A language Aurora no longer ships switches to French, the language
        // it opens in (choice C33 A, Hugo, 16 Nov 2026).
        const retired = service.use('pt');
        expect(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)).toBe(
            'fr'
        );
        await retired;
        expect(translate.use).toHaveBeenLastCalledWith('fr');
    });

    it('applies only the language requested last when switches overlap', async () => {
        const first = service.use(Language.FRENCH);
        expect(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)).toBe(
            Language.FRENCH
        );
        const last = service.use(Language.ENGLISH);
        expect(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)).toBe(
            Language.ENGLISH
        );
        await Promise.all([first, last]);

        expect(translate.use).toHaveBeenCalledTimes(1);
        expect(translate.use).toHaveBeenCalledWith(Language.ENGLISH);
        expect(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)).toBe(
            Language.ENGLISH
        );
    });
});

// Choice C81 A (Hugo, 19 Nov 2026): a text read right after a switch must be
// in the new language, so the switch resolves only once it has ended.
describe('AppDateLocaleService switch completion', () => {
    afterEach(() => localStorage.removeItem(PREFERRED_LANGUAGE_STORAGE_KEY));

    function serviceWith(use: jest.Mock): AppDateLocaleService {
        TestBed.configureTestingModule({
            providers: [{ provide: TranslateService, useValue: { use } }],
        });
        return TestBed.inject(AppDateLocaleService);
    }

    async function untilCalled(mock: jest.Mock): Promise<void> {
        for (let tick = 0; tick < 50 && !mock.mock.calls.length; tick++) {
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        expect(mock).toHaveBeenCalled();
    }

    it('resolves only once the translations of the new language are loaded', async () => {
        const translations = new Subject<object>();
        const use = jest.fn(() => translations);
        const service = serviceWith(use);
        let switched = false;

        const switching = service.use(Language.FRENCH).then(() => {
            switched = true;
        });
        await untilCalled(use);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(switched).toBe(false);

        translations.next({});
        await switching;
        expect(switched).toBe(true);
    });

    it('still resolves when the translation file fails to load', async () => {
        const use = jest.fn(() => throwError(() => new Error('404 fr.json')));
        const service = serviceWith(use);

        await expect(service.use(Language.FRENCH)).resolves.toBeUndefined();
        expect(use).toHaveBeenCalledWith(Language.FRENCH);
    });
});
