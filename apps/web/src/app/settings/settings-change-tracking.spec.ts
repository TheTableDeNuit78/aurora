import { createSettingsForm } from './settings-form.utils';
import { FormBuilder } from '@angular/forms';
import { SETTINGS_SEARCH_ENTRIES } from '@iptvnator/workspace/shell/util/settings-search';
import {
    changedSettingRows,
    diffSettingsValues,
    sectionOfSettingsPath,
    settingRowOfPath,
    SETTINGS_CONTROL_SECTIONS,
    SETTINGS_RESTART_CONTROLS,
} from './settings-change-tracking';

/** Dotted paths of every leaf value, nested groups per leaf. */
function leafPaths(value: unknown, path = ''): string[] {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        return Object.entries(value).flatMap(([key, child]) =>
            leafPaths(child, path ? `${path}.${key}` : key)
        );
    }
    return [path];
}

describe('settings change tracking', () => {
    it('lists the leaf values that differ, nested groups per leaf', () => {
        const saved = {
            coverSize: 'small',
            dashboardRails: { hero: true, continueWatching: true },
            epgUrl: ['a'],
            tmdb: { enabled: false, apiKey: '' },
        };
        const current = {
            coverSize: 'large',
            dashboardRails: { hero: false, continueWatching: false },
            epgUrl: ['a', 'b'],
            tmdb: { enabled: false, apiKey: '' },
        };

        expect(diffSettingsValues(current, saved)).toEqual([
            'coverSize',
            'dashboardRails.hero',
            'dashboardRails.continueWatching',
            'epgUrl',
        ]);
        expect(diffSettingsValues(saved, saved)).toEqual([]);
    });

    it('treats a missing value and null alike, and arrays as one value', () => {
        expect(diffSettingsValues({ a: null }, { a: undefined })).toEqual([]);
        expect(diffSettingsValues({ a: [1, 2] }, { a: [2, 1] })).toEqual(['a']);
        expect(diffSettingsValues({ a: 1 }, {})).toEqual(['a']);
    });

    it('maps a changed path to the page it is edited on', () => {
        expect(sectionOfSettingsPath('dashboardRails.hero')).toBe('dashboard');
        expect(sectionOfSettingsPath('dashboardRailOrder')).toBe('dashboard');
        expect(sectionOfSettingsPath('tmdb.apiKey')).toBe('tmdb');
        for (const control of [
            'showCaptions',
            'subtitlesWhenMuted',
            'subtitlesAfterBack',
        ]) {
            expect(sectionOfSettingsPath(control)).toBe('playback');
        }
        for (const control of ['coverSize', 'showCoverTitles', 'barOrder']) {
            expect(sectionOfSettingsPath(control)).toBe('appearance');
        }
        expect(sectionOfSettingsPath('language')).toBe('general');
        expect(sectionOfSettingsPath('unknownControl')).toBeNull();
        // About left Aurora: no page is marked for the update channel.
        expect(sectionOfSettingsPath('updateChannel')).toBeNull();
        expect(Object.values(SETTINGS_CONTROL_SECTIONS)).not.toContain('about');
    });

    // 4-20: a new order of the top bar is one change, on its own card.
    it('counts a new top bar order once, on « Ordre des écrans en haut »', () => {
        const order = [
            'home',
            'movies',
            'series',
            'live',
            'favorites',
            'downloads',
            'history',
        ];
        const moved = ['movies', 'home', ...order.slice(2)];
        expect(
            diffSettingsValues({ barOrder: moved }, { barOrder: order })
        ).toEqual(['barOrder']);
        expect(
            diffSettingsValues({ barOrder: order }, { barOrder: [...order] })
        ).toEqual([]);
        expect(settingRowOfPath('barOrder')).toBe('bar-order');
        // Idea 195: the rails of Home, on their own card too.
        expect(settingRowOfPath('dashboardRailOrder')).toBe(
            'dashboard-rail-order'
        );
    });

    it('maps every control of the settings form to a page', () => {
        // The update channel, edited on no page since About left Aurora
        // (Hugo, 17 Nov 2026 at 02:56 and 03:51), left the form with
        // IPTVnator's updater (C531 A): every control has its page.
        const form = createSettingsForm(new FormBuilder(), true);
        const unmapped = Object.keys(form.controls).filter(
            (control) => !(control in SETTINGS_CONTROL_SECTIONS)
        );

        expect(unmapped).toEqual([]);
    });

    // 3R-LECTEURS-P18F-2-3: the MPV/VLC settings left with those players.
    it('has no MPV/VLC control, page or row any more', () => {
        const removed = [
            'mpvPlayerPath',
            'mpvPlayerArguments',
            'mpvReuseInstance',
            'vlcPlayerPath',
            'vlcPlayerArguments',
            'vlcReuseInstance',
        ];
        const form = createSettingsForm(new FormBuilder(), true, true);
        for (const control of removed) {
            expect(form.get(control)).toBeNull();
            expect(control in SETTINGS_CONTROL_SECTIONS).toBe(false);
            expect(sectionOfSettingsPath(control)).toBeNull();
        }
    });

    it('leads every value of the settings form to the row that edits it (T20 R2c)', () => {
        // Stored, but shown by no row: the player choice
        // (3R-LECTEURS-HTML5-SEUL-F5, Hugo, 3 Dec 2026 at 14:18: « garde HTML5
        // seul, par défaut, et supprime les autres »).
        const withoutRow = ['player'];
        const rowIds = new Set(SETTINGS_SEARCH_ENTRIES.map((e) => e.id));
        const form = createSettingsForm(new FormBuilder(), true, true);
        const paths = leafPaths(form.getRawValue());
        // C514 A: the hidden double-click left the form, not only its row.
        expect(paths).not.toContain('openStreamOnDoubleClick');
        // C531 A: the update channel left with IPTVnator's updater.
        expect(paths).not.toContain('updateChannel');
        // 3R-THEMES-RESTE-MORT-F4: nor the theme (Aurora alone, C99 A, 20 Nov
        // 2026 at 20:49) and the ambient fill behind the player (C181 a,
        // Hugo, 29 Nov 2026 at 00:35 and 02:27: « je ne veux plus du réglage
        // mode ambiant »).
        expect(paths).not.toContain('theme');
        expect(paths).not.toContain('playerAmbientMode');
        expect(paths).toContain('dashboardRails.hero');
        expect(paths).toContain('tmdb.apiKey');

        const unmatched = paths.filter((path) => {
            const row = settingRowOfPath(path);
            return row === null ? !withoutRow.includes(path) : !rowIds.has(row);
        });
        expect(unmatched).toEqual([]);
        expect(withoutRow.map((path) => settingRowOfPath(path))).toEqual(
            withoutRow.map(() => null)
        );
        // Each one is still a value of the form (else the list lies).
        expect(withoutRow.filter((path) => !paths.includes(path))).toEqual([]);
    });

    it('names the rows of the mock-up and of the nested groups', () => {
        expect(settingRowOfPath('coverSize')).toBe('cover-size');
        expect(settingRowOfPath('showCoverTitles')).toBe('cover-titles');
        expect(settingRowOfPath('player')).toBeNull();
        expect(settingRowOfPath('startupWindowMode')).toBe(
            'startup-window-mode'
        );
        expect(settingRowOfPath('dashboardRails.favoriteMoviesAndSeries')).toBe(
            'dashboard-rail-favorite-vod'
        );
        expect(settingRowOfPath('tmdb.enabled')).toBe('tmdb-enable');
        expect(settingRowOfPath('unknownControl')).toBeNull();
        expect([
            ...changedSettingRows([
                'coverSize',
                'tmdb.apiKey',
                'tmdb.enabled',
                'player',
                'updateChannel',
            ]),
        ]).toEqual(['cover-size', 'tmdb-api-key', 'tmdb-enable']);
    });

    it('names the row label for every restart control', () => {
        for (const control of Object.keys(SETTINGS_RESTART_CONTROLS)) {
            expect(control in SETTINGS_CONTROL_SECTIONS).toBe(true);
            expect(SETTINGS_RESTART_CONTROLS[control]).toMatch(/^SETTINGS\./);
        }
    });
});
