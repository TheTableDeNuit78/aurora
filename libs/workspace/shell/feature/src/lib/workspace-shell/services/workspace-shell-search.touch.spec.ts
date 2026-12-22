import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, of } from 'rxjs';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { parseWorkspaceShellRoute } from '@iptvnator/workspace/shell/util';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';
import {
    SEARCH_PLAYLIST_PLACEHOLDER,
    SEARCH_PLAYLIST_PLACEHOLDER_TOUCH,
    SEARCH_SETTINGS_PLACEHOLDER,
    TOUCH_ONLY_MEDIA,
} from './helpers/workspace-shell-constants';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchSyncService } from './workspace-shell-search-sync.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';

// 3R-T3-tel-raccourcis: Hugo's phone (T3, served by the PC) showed
// « Rechercher (Ctrl+F)… » in the bar — a key a phone does not have.

const host = globalThis as unknown as { matchMedia?: unknown };

function serviceOn(path: string, touchOnly: boolean) {
    host.matchMedia = jest.fn((query: string) => ({
        matches: touchOnly && query === TOUCH_ONLY_MEDIA,
        media: query,
    }));
    TestBed.configureTestingModule({
        providers: [
            WorkspaceShellSearchService,
            { provide: Router, useValue: { navigate: jest.fn() } },
            {
                provide: XtreamStore,
                useValue: {
                    getSelectedCategory: () => null,
                    selectedCategoryId: () => null,
                },
            },
            {
                provide: StalkerStore,
                useValue: {
                    getSelectedCategoryLabel: () => ({
                        name: '',
                        labelKey: null,
                    }),
                },
            },
            {
                provide: TranslateService,
                useValue: {
                    instant: (key: string) => key,
                    onLangChange: of(null),
                    onDefaultLangChange: EMPTY,
                    onTranslationChange: EMPTY,
                },
            },
            {
                provide: RuntimeCapabilitiesService,
                useValue: { isElectron: false },
            },
            {
                provide: WorkspaceShellRouteStateService,
                useValue: {
                    currentRoute: signal(parseWorkspaceShellRoute(path)),
                    playlists: signal([]),
                    dashboardXtreamContext: signal(null),
                    currentContext: signal(null),
                    railContext: signal(null),
                },
            },
            {
                provide: WorkspaceShellSearchSyncService,
                useValue: {
                    searchQuery: signal(''),
                    appliedSearchQuery: signal(''),
                    applySearchQuery: jest.fn(),
                },
            },
            {
                provide: SettingsSearchService,
                useValue: { search: jest.fn(() => []), reveal: jest.fn() },
            },
        ],
    });
    return TestBed.inject(WorkspaceShellSearchService);
}

describe('WorkspaceShellSearchService — the bar on a phone (3R-T3)', () => {
    const original = host.matchMedia;
    afterEach(() => {
        host.matchMedia = original;
        TestBed.resetTestingModule();
    });

    it('keeps « (Ctrl+F) » where there is a keyboard and a mouse', () => {
        const service = serviceOn('/workspace/dashboard', false);
        expect(service.searchCapability().placeholderKey).toBe(
            SEARCH_PLAYLIST_PLACEHOLDER
        );
        expect(service.searchPlaceholder()).toBe(SEARCH_PLAYLIST_PLACEHOLDER);
    });

    it('says « Rechercher… » without the key on a finger-only device', () => {
        const service = serviceOn('/workspace/dashboard', true);
        expect(service.searchPlaceholder()).toBe(
            SEARCH_PLAYLIST_PLACEHOLDER_TOUCH
        );
    });

    it('leaves the other placeholders as they are on a phone', () => {
        const service = serviceOn('/workspace/settings/general', true);
        expect(service.searchPlaceholder()).toBe(SEARCH_SETTINGS_PLACEHOLDER);
    });

    it('has the touch text in French and in English, with no shortcut', () => {
        const i18n = (lang: string) =>
            JSON.parse(
                readFileSync(
                    resolve(
                        __dirname,
                        '../../../../../../../../apps/web/src/assets/i18n',
                        `${lang}.json`
                    ),
                    'utf8'
                )
            ) as Record<string, unknown>;
        const fr = i18n('fr');
        const en = i18n('en');
        const key = SEARCH_PLAYLIST_PLACEHOLDER_TOUCH.split('.');
        const read = (file: Record<string, unknown>) =>
            key.reduce<unknown>(
                (node, part) => (node as Record<string, unknown>)?.[part],
                file
            );
        expect(read(fr)).toBe('Rechercher…');
        expect(read(en)).toBe('Search…');
    });
});
