import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { VodSourceDiscoveryService } from '@iptvnator/portal/shared/data-access';
import {
    RuntimeCapabilitiesService,
    ServerStorageStatusService,
} from '@iptvnator/services';
import { SETTINGS_SEARCH_ENTRIES } from './settings-search-entries';
import { SettingsSearchService } from './settings-search.service';
import type { SettingsSearchEntry } from './settings-search.types';

// Hugo, 6 Dec 2026 at 23:05: « le truc the movie db a sup » (choice C374 A,
// 23:11; its two texts removed, C380 A, 7 Dec at 02:59: « Oui, supprime ») —
// the TMDB badge and its disclaimer are gone from the TMDB page, so settings
// search no longer offers them; « tmdb » still finds the TMDB key.

const I18N_DIRECTORY = resolve(
    __dirname,
    '../../../../../../../apps/web/src/assets/i18n'
);

// fr.json, read once: the service asks for up to three texts per entry.
let frenchTexts: unknown;

/** The app's real French texts, looked up by key (`SETTINGS.TMDB`). */
function frenchText(key: string): string {
    frenchTexts ??= JSON.parse(
        readFileSync(join(I18N_DIRECTORY, 'fr.json'), 'utf8')
    );
    let node: unknown = frenchTexts;
    for (const part of key.split('.')) {
        node =
            node !== null && typeof node === 'object'
                ? (node as Record<string, unknown>)[part]
                : undefined;
    }
    return typeof node === 'string' ? node : key;
}

function searchSettings(query: string): SettingsSearchEntry[] {
    TestBed.configureTestingModule({
        providers: [
            {
                provide: ServerStorageStatusService,
                useValue: {
                    isActive: signal(false).asReadonly(),
                } satisfies Pick<ServerStorageStatusService, 'isActive'>,
            },
            {
                provide: RuntimeCapabilitiesService,
                useValue: {
                    isElectron: true,
                    supportsEpgImport: true,
                    supportsEpgDataManagement: true,
                    supportsEpg: true,
                    supportsProviderEpg: true,
                    supportsRemoteControl: true,
                    supportsStartupWindowMode: true,
                    supportsPortalConnectivityGuard: true,
                    supportsManagedExternalPlayers: true,
                    supportsExternalPlayerPathSettings: true,
                } satisfies Pick<
                    RuntimeCapabilitiesService,
                    | 'isElectron'
                    | 'supportsEpgImport'
                    | 'supportsEpgDataManagement'
                    | 'supportsEpg'
                    | 'supportsProviderEpg'
                    | 'supportsRemoteControl'
                    | 'supportsStartupWindowMode'
                    | 'supportsPortalConnectivityGuard'
                    | 'supportsManagedExternalPlayers'
                    | 'supportsExternalPlayerPathSettings'
                >,
            },
            {
                provide: VodSourceDiscoveryService,
                useValue: { isAvailable: false } satisfies Pick<
                    VodSourceDiscoveryService,
                    'isAvailable'
                >,
            },
            {
                provide: Router,
                useValue: {
                    navigate: jest
                        .fn<
                            ReturnType<Router['navigate']>,
                            Parameters<Router['navigate']>
                        >()
                        .mockResolvedValue(true),
                } satisfies Pick<Router, 'navigate'>,
            },
            {
                provide: TranslateService,
                useValue: {
                    instant: (key: string) => frenchText(key),
                } satisfies Pick<TranslateService, 'instant'>,
            },
        ],
    });
    return TestBed.inject(SettingsSearchService)
        .search(query)
        .map((result) => result.entry);
}

describe('Settings search without the TMDB mention (C374 A)', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('reads the French texts it searches', () => {
        expect(frenchText('SETTINGS.TMDB_API_KEY')).not.toBe(
            'SETTINGS.TMDB_API_KEY'
        );
    });

    it('no longer offers the TMDB credit, but still finds the TMDB key', () => {
        const found = searchSettings('tmdb');

        expect(
            found.some((entry) => /attribution|mention|credits/i.test(entry.id))
        ).toBe(false);
        expect(found.length).toBeGreaterThan(0);
        expect(found.map((entry) => entry.id)).toContain('tmdb-api-key');
        expect(found.map((entry) => entry.id)).toContain('tmdb-enable');
    });

    it('keeps no entry for the credit, by id or by its sentence', () => {
        expect(
            SETTINGS_SEARCH_ENTRIES.filter(
                (entry) =>
                    entry.id === 'tmdb-credits' ||
                    entry.labelKey === 'SETTINGS.TMDB_CREDITS' ||
                    entry.descriptionKey === 'SETTINGS.TMDB_ATTRIBUTION'
            )
        ).toEqual([]);
    });

    it('drops the two credit texts from the French and English files (C380 A)', () => {
        for (const language of ['fr', 'en']) {
            const settings = JSON.parse(
                readFileSync(join(I18N_DIRECTORY, `${language}.json`), 'utf8')
            ).SETTINGS;
            expect(settings).toHaveProperty('TMDB_API_KEY');
            expect(settings).not.toHaveProperty('TMDB_CREDITS');
            expect(settings).not.toHaveProperty('TMDB_ATTRIBUTION');
        }
    });
});
