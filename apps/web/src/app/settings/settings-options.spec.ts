import { readFileSync } from 'fs';
import { resolve } from 'path';

import {
    buildSettingsSectionNavItems,
    SETTINGS_COVER_SIZE_OPTIONS,
} from './settings-options';

// C61 2 B: the Films and Series toolbar sets « très petites » too; Settings
// shows the same four sizes, smallest first, so the two never disagree.
describe('SETTINGS_COVER_SIZE_OPTIONS', () => {
    it('offers the four sizes, the old « très petites » first', () => {
        expect(
            SETTINGS_COVER_SIZE_OPTIONS.map(({ value, labelKey }) => [
                value,
                labelKey,
            ])
        ).toEqual([
            ['xsmall', 'SETTINGS.COVER_SIZE_XSMALL'],
            ['small', 'SETTINGS.COVER_SIZE_SMALL'],
            ['medium', 'SETTINGS.COVER_SIZE_MEDIUM'],
            ['large', 'SETTINGS.COVER_SIZE_LARGE'],
        ]);
    });
});

/**
 * Every nav-item id must match a `@case ('...')` label in the settings page
 * template (or the `@default` general section), otherwise clicking the nav
 * link routes to `/workspace/settings/:id` and renders the fallback general
 * page instead of the intended section.
 *
 * The id coupling bit a section once already in the scroll-anchor era — its
 * nav id was set to an Nx library name instead of the section's. The guard
 * below catches future rename/copy-paste regressions before they ship.
 */
describe('buildSettingsSectionNavItems', () => {
    // Anchor on the Nx workspace root (Jest runs from there); avoids
    // depending on __dirname which isn't defined under the project's
    // ESM Jest preset.
    const settingsDir = resolve(process.cwd(), 'apps/web/src/app/settings');

    /** Section ids the page template can render: @case labels + @default. */
    function collectRenderableSectionIds(): Set<string> {
        const html = readFileSync(
            resolve(settingsDir, 'settings.component.html'),
            'utf-8'
        );
        const ids = new Set<string>(
            Array.from(
                html.matchAll(/@case \('([a-z-]+)'\)/g),
                (match) => match[1]
            )
        );
        if (/@default\s*\{\s*<app-settings-general-section/.test(html)) {
            ids.add('general');
        }
        return ids;
    }

    it('exposes feature-specific items only when their runtime capabilities are supported', () => {
        const supportedItems = buildSettingsSectionNavItems({
            supportsEpg: true,
            supportsPcLayout: true,
        });
        const unsupportedItems = buildSettingsSectionNavItems({
            supportsEpg: false,
            supportsPcLayout: true,
        });

        expect(supportedItems.map((item) => item.id)).toEqual(
            expect.arrayContaining(['dashboard', 'epg'])
        );
        expect(
            unsupportedItems.find((item) => item.id === 'epg')?.visible
        ).toBe(false);
    });

    it('offers « L’app » in the phone app only (APK-MOBILE.md, 3.16)', () => {
        const app = globalThis as { AuroraPhone?: unknown };
        const offered = (id = 'phone-app') =>
            buildSettingsSectionNavItems({
                supportsEpg: true,
                supportsPcLayout: false,
            }).find((item) => item.id === id)?.visible;
        expect(offered()).toBe(false);
        expect(offered('server')).toBe(true);
        app.AuroraPhone = { tell: jest.fn() };
        try {
            expect(offered()).toBe(true);
            // « Connexion au PC »: the app goes by none (4.51).
            expect(offered('server')).toBe(false);
        } finally {
            delete app.AuroraPhone;
        }
    });

    // The phone app reads the Firebase backup itself (the mobile app, 4.2);
    // a phone's browser still has no Backup (C395 c).
    it('offers Backup in the phone app, held upright too, never in a phone’s browser', () => {
        const app = globalThis as { AuroraPhone?: unknown };
        const offered = () =>
            buildSettingsSectionNavItems({
                supportsEpg: true,
                supportsPcLayout: false,
            }).find((item) => item.id === 'backup')?.visible;
        expect(offered()).toBe(false);
        app.AuroraPhone = { tell: jest.fn() };
        try {
            expect(offered()).toBe(true);
        } finally {
            delete app.AuroraPhone;
        }
    });

    it('every nav id renders a section page in the settings template', () => {
        const navIds = new Set(
            buildSettingsSectionNavItems({
                supportsEpg: true,
                supportsPcLayout: true,
            }).map((item) => item.id)
        );
        const renderableIds = collectRenderableSectionIds();

        // A nav id without a template case silently falls back to the
        // general page.
        const orphans = [...navIds].filter((id) => !renderableIds.has(id));
        expect(orphans).toEqual([]);

        // And every template case must be reachable from the nav (catches
        // the opposite drift — a new section page added without a nav entry
        // could never be opened).
        const unreachable = [...renderableIds].filter((id) => !navIds.has(id));
        expect(unreachable).toEqual([]);
    });

    it('keeps the settings rail in the expected order', () => {
        expect(
            buildSettingsSectionNavItems({
                supportsEpg: true,
                supportsPcLayout: true,
            }).map((item) => item.id)
        ).toEqual([
            'general',
            'appearance',
            'playback',
            'epg',
            'dashboard',
            'tmdb',
            'phone-app',
            'server',
            'backup',
        ]);
    });

    // The remote control left Aurora (3R-TELECOMMANDE-SUPPRIMER-F5; Hugo,
    // 12 Dec 2026 at 16:09: « La télécommande, supprime-la. »): no page, on
    // the PC or the phone, and no case for it in the page's template.
    it('offers no remote-control page anywhere', () => {
        for (const supportsPcLayout of [true, false]) {
            const ids = buildSettingsSectionNavItems({
                supportsEpg: true,
                supportsPcLayout,
            }).map((item) => item.id);
            expect(ids).not.toContain('remote-control');
        }
        expect(collectRenderableSectionIds()).not.toContain('remote-control');
    });

    it('groups every section and offers no About page (Hugo, 17 Nov 2026 at 02:42)', () => {
        const items = buildSettingsSectionNavItems({
            supportsEpg: true,
            supportsPcLayout: true,
        });
        const groupOf = (id: string) =>
            items.find((item) => item.id === id)?.group;

        expect(groupOf('general')).toBe('app');
        expect(groupOf('appearance')).toBe('app');
        expect(groupOf('tmdb')).toBe('library');
        expect(groupOf('server')).toBe('data');
        expect(groupOf('backup')).toBe('data');
        // Nothing is left for the navigation footer: About was its only page.
        expect(items.filter((item) => !item.group)).toEqual([]);
        expect(items.map((item) => item.id)).not.toContain('about');
    });

    it('offers the server page, EPG or not', () => {
        for (const supportsEpg of [true, false]) {
            expect(
                buildSettingsSectionNavItems({
                    supportsEpg,
                    supportsPcLayout: true,
                }).find((item) => item.id === 'server')
            ).toMatchObject({ visible: true, group: 'data', icon: 'dns' });
        }
    });

    // On a phone held upright, only what changes something there (Hugo,
    // 7 Dec 2026 at 21:36, #2188; choice C395 c): no Backup — in server mode
    // its « remove all » would wipe the PC's accounts — and « Serveur » is
    // « Connexion au PC ». The PC keeps both, even in a narrow window.
    it('hides Backup and names « Serveur » « Connexion au PC » on a phone held upright', () => {
        const phone = buildSettingsSectionNavItems({
            supportsEpg: true,
            supportsPcLayout: false,
        });
        const pc = buildSettingsSectionNavItems({
            supportsEpg: true,
            supportsPcLayout: true,
        });

        expect(phone.find((s) => s.id === 'backup')?.visible).toBe(false);
        expect(phone.find((s) => s.id === 'server')?.label).toBe(
            'SETTINGS.NAV_SERVER_PHONE'
        );
        expect(phone.find((s) => s.id === 'server')?.visible).toBe(true);
        expect(pc.find((s) => s.id === 'backup')?.visible).toBe(true);
        expect(pc.find((s) => s.id === 'server')?.label).toBe(
            'SOURCE_SYNC.TITLE'
        );
        // Every other section keeps its name and its place.
        const others = (items: typeof pc) =>
            items
                .filter(({ id }) => id !== 'backup' && id !== 'server')
                .map(({ id, label, visible }) => ({ id, label, visible }));
        expect(others(phone)).toEqual(others(pc));
    });
});
