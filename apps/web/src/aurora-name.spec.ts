import { readdirSync, readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * The app is called Aurora wherever it names itself (Hugo, 16 Nov 2026:
 * « Le nom icône d'IPTV, remplace-le par Aurora »). IPTVnator stays named only
 * where a text points to that project — its GitHub repository and the ways to
 * support it — since Aurora is built from it (MIT, LICENSE.md).
 */
describe('Aurora name', () => {
    // Anchor on the Nx workspace root (Jest runs from there), as
    // settings-options.spec.ts does under the ESM Jest preset.
    const src = resolve(process.cwd(), 'apps/web/src');
    const read = (path: string) => readFileSync(resolve(src, path), 'utf-8');
    const UPSTREAM_KEYS = ['MENU.SUPPORT_ARIA', 'SETTINGS.SUPPORT_DESCRIPTION'];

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
        expect(html).toContain('aria-label="Loading Aurora"');
        expect(html).toContain('<span class="splash-mark">Aurora</span>');
        const manifest = JSON.parse(read('manifest.webmanifest'));
        expect(manifest.name).toBe('Aurora');
        expect(manifest.short_name).toBe('Aurora');
    });

    // The About card named Aurora too; the page is deleted (Hugo, 17 Nov 2026
    // at 02:56), and settings-search-registry.spec.ts keeps it gone.

    it('names IPTVnator in no translation except the links to that project', () => {
        const locales = readdirSync(resolve(src, 'assets/i18n')).filter(
            (file) => file.endsWith('.json')
        );
        expect(locales.length).toBeGreaterThan(1);
        for (const locale of locales) {
            const strings = flatten(JSON.parse(read(`assets/i18n/${locale}`)));
            const naming = Object.keys(strings)
                .filter((key) => strings[key].includes('IPTVnator'))
                .sort();
            expect({ locale, naming }).toEqual({
                locale,
                naming: UPSTREAM_KEYS.filter((key) =>
                    strings[key]?.includes('IPTVnator')
                ),
            });
        }
        const en = flatten(JSON.parse(read('assets/i18n/en.json')));
        expect(en['HOME.TITLE']).toBe('Aurora');
        expect(en['HOME.PLAYLISTS.WELCOME_TITLE']).toBe('Welcome to Aurora');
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
});
