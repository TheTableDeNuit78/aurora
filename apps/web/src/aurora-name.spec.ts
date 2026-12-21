import { readdirSync, readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * The app is called Aurora wherever it names itself (Hugo, 16 Nov 2026:
 * « Le nom icône d'IPTV, remplace-le par Aurora »). No translation names
 * IPTVnator any more: the last two (the support link of the menu and the
 * support text of the Settings) were read by no template and went with the
 * dead code of IPTVnator (3R-CODE-MORT-IPTVNATOR-SUPPRIMER-F5, la 1, 14 Dec
 * 2026; Hugo #1018 : « Le code mort, c'est vraiment du code mort, supprime-le
 * aussi. »). Aurora is built from it (MIT): LICENSE.md keeps its notice.
 */
describe('Aurora name', () => {
    // Anchor on the Nx workspace root (Jest runs from there), as
    // settings-options.spec.ts does under the ESM Jest preset.
    const src = resolve(process.cwd(), 'apps/web/src');
    const read = (path: string) => readFileSync(resolve(src, path), 'utf-8');
    const GONE_SUPPORT_KEYS = [
        'MENU.SUPPORT_ARIA',
        'SETTINGS.SUPPORT_DESCRIPTION',
    ];

    function flatten(
        value: unknown,
        prefix = '',
        out: Record<string, string> = {}
    ): Record<string, string> {
        for (const [key, child] of Object.entries(value as object)) {
            const path = prefix ? `${prefix}.${key}` : key;
            if (child && typeof child === 'object') flatten(child, path, out);
            else out[path] = String(child);
        }
        return out;
    }

    it('titles the window, the splash and the installed web app Aurora', () => {
        const html = read('index.html');
        expect(html).toContain('<title>Aurora</title>');
        expect(html).toContain('aria-label="Chargement d’Aurora"');
        expect(html).toContain('<span class="splash-mark">Aurora</span>');
        const manifest = JSON.parse(read('manifest.webmanifest'));
        expect(manifest.name).toBe('Aurora');
        expect(manifest.short_name).toBe('Aurora');
    });

    // The About card named Aurora too; the page is deleted (Hugo, 17 Nov 2026
    // at 02:56), and settings-search-registry.spec.ts keeps it gone.

    // IPTVnator's mascot (iptvnator-1-mascot.png) was shown nowhere and was
    // still copied into the app with assets/ (TRADEMARK.md: its name and logo
    // are not ours to use).
    it('ships no image named after IPTVnator', () => {
        const images = readdirSync(resolve(src, 'assets/images'));
        expect(images.length).toBeGreaterThan(0);
        expect(images.filter((file) => /iptvnator/i.test(file))).toEqual([]);
    });

    it('names IPTVnator in no translation, and keeps no support key of it', () => {
        const locales = readdirSync(resolve(src, 'assets/i18n')).filter(
            (file) => file.endsWith('.json')
        );
        expect(locales.length).toBeGreaterThan(1);
        for (const locale of locales) {
            const strings = flatten(JSON.parse(read(`assets/i18n/${locale}`)));
            const naming = Object.keys(strings)
                .filter((key) => strings[key].includes('IPTVnator'))
                .sort();
            const support = GONE_SUPPORT_KEYS.filter((key) => key in strings);
            expect({ locale, naming, support }).toEqual({
                locale,
                naming: [],
                support: [],
            });
        }
        const en = flatten(JSON.parse(read('assets/i18n/en.json')));
        expect(en['HOME.PLAYLISTS.SOURCES_WELCOME_RESTORE_QUESTION']).toBe(
            'Reinstalling Aurora?'
        );
    });

    // « Le reste d'à propos, tu supprimes » and « La version de l'app, je m'en
    // fous, tu supprimes » (Hugo, 17 Nov 2026 at 03:51): no translation of the
    // About page, its menu entry, the version message or the update channels
    // is left behind.
    it('keeps no translation of About or of the app version', () => {
        const gone = [
            'SETTINGS.NAV_ABOUT',
            'SETTINGS.ABOUT',
            'SETTINGS.ABOUT_SUBTITLE',
            'SETTINGS.NEW_VERSION_AVAILABLE',
            'SETTINGS.LATEST_VERSION',
            'SETTINGS.APP_UPDATE_CHANNEL',
            'SETTINGS.APP_UPDATE_CHANNEL_STABLE',
            'SETTINGS.APP_UPDATE_CHANNEL_NIGHTLY',
        ];
        for (const locale of ['en', 'fr']) {
            const strings = flatten(
                JSON.parse(read(`assets/i18n/${locale}.json`))
            );
            const left = Object.keys(strings).filter(
                (key) => key.startsWith('ABOUT.') || gone.includes(key)
            );
            expect({ locale, left }).toEqual({ locale, left: [] });
        }
    });

    // « Le code mort, c'est vraiment du code mort, supprime-le aussi » (Hugo,
    // 12 Dec 2026 at 16:09, C531 A): IPTVnator's updater left, its texts too.
    // Its title was kept for the browser build's notice, which left too:
    // « Le truc nouvelle version, tu peux la supprimer » (19 Dec 2026 at 01:19).
    it('keeps no translation of an update notice, IPTVnator’s or the browser’s', () => {
        for (const locale of ['en', 'fr']) {
            const strings = flatten(
                JSON.parse(read(`assets/i18n/${locale}.json`))
            );
            const left = Object.keys(strings).filter(
                (key) =>
                    key.startsWith('SETTINGS.APP_UPDATE_') ||
                    key.startsWith('PWA_') ||
                    key === 'STARTUP.CHECK_UPDATES'
            );
            expect({ locale, left }).toEqual({ locale, left: [] });
        }
    });
});
