import { registerLocaleData } from '@angular/common';
import localeEn from '@angular/common/locales/en';
import { inject, Injectable } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { normalizeDateLocale } from '@iptvnator/pipes/date-format';
import {
    createDevLogger,
    Language,
    normalizeAppLanguage,
} from '@iptvnator/shared/interfaces';
import { rememberLanguage } from './app-language-preference';

type LocaleDataModule = { default: unknown };
export type AppDateLocaleLoader = () => Promise<LocaleDataModule>;

const debug = createDevLogger('AppDateLocales');

/**
 * Angular ships only English locale data; every other UI language needs its
 * data registered before `DatePipe` can format with it. Each entry is a
 * separate lazy chunk, keyed by the Angular locale id that
 * `normalizeDateLocale()` produces for an app language. Importing them
 * eagerly put all non-English locale data into the initial bundle of every
 * user. Aurora's interface keeps French and English only.
 */
export const APP_DATE_LOCALE_LOADERS: Readonly<
    Record<string, AppDateLocaleLoader>
> = {
    fr: () => import('@angular/common/locales/fr'),
};

const registeredLocales = new Set<string>(['en']);
const pendingLocales = new Map<string, Promise<void>>();

/**
 * Registers the Angular locale data for an app language, loading it on first
 * use. Resolves once `DatePipe` can format with that locale, so call it before
 * `TranslateService.use()`: the language switch re-renders every date with the
 * new locale, and a locale whose data has not arrived throws. English resolves
 * immediately, as does a locale that is already registered or in flight.
 *
 * A failed load resolves rather than rejects, but never leaves the locale
 * without data: English formatting is registered under the requested id so
 * `DatePipe` keeps rendering instead of throwing in every template that passes
 * the locale. The locale is not marked registered, so the next call retries
 * the import and a success replaces the fallback.
 */
export function registerAppDateLocale(
    language: string | null | undefined,
    loaders: Readonly<
        Record<string, AppDateLocaleLoader>
    > = APP_DATE_LOCALE_LOADERS
): Promise<void> {
    const locale = normalizeDateLocale(language);
    if (registeredLocales.has(locale)) {
        return Promise.resolve();
    }
    const inFlight = pendingLocales.get(locale);
    if (inFlight) {
        return inFlight;
    }
    const loader = loaders[locale];
    if (!loader) {
        debug('No bundled Angular locale data for', locale);
        return Promise.resolve();
    }

    const load = loader()
        .then((module) => {
            registerLocaleData(module.default, locale);
            registeredLocales.add(locale);
        })
        .catch((error: unknown) => {
            debug(
                'Loading Angular locale data failed; using English formatting for',
                locale,
                error
            );
            registerLocaleData(localeEn, locale);
        })
        .finally(() => {
            pendingLocales.delete(locale);
        });
    pendingLocales.set(locale, load);
    return load;
}

/** Gates UI language switches on the locale data they render with. */
@Injectable({ providedIn: 'root' })
export class AppDateLocaleService {
    private readonly translate = inject(TranslateService);
    private latestRequest = 0;

    /**
     * Persists the startup hint synchronously, registers the locale data,
     * then switches the UI language. Switches are
     * ordered by request, not by completion: a switch whose data arrives
     * after a newer request was made is dropped, so the language chosen last
     * is the one that ends up active. Resolves once the switch has ended:
     * its translations are loaded and active, so a text read right after
     * (`instant`) is in that language.
     */
    async use(language: string): Promise<void> {
        const request = ++this.latestRequest;
        const normalizedLanguage = normalizeAppLanguage(language);
        rememberLanguage(normalizedLanguage);
        await registerAppDateLocale(normalizedLanguage);
        if (request !== this.latestRequest) return;
        try {
            await firstValueFrom(this.translate.use(normalizedLanguage));
        } catch (error) {
            // A translation file that fails to load keeps the previous
            // language; callers only wait for the attempt to end. At the
            // launch there is none: English shows then, never raw keys. It
            // is read here only, not at each launch.
            debug('Could not load the translations', error);
            if (normalizedLanguage !== Language.ENGLISH) {
                this.translate.setDefaultLang(Language.ENGLISH);
            }
        }
    }
}
