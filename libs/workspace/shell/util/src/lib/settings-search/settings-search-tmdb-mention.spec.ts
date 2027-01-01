import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { M3uPlaylistsShownService } from '@iptvnator/m3u-state';
import { VodSourceDiscoveryService } from '@iptvnator/portal/shared/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { TOUCH_PHONE_MEDIA } from '../touch-phone';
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

function searchSettings(query: string, pc = true): SettingsSearchEntry[] {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
        providers: [
            {
                provide: RuntimeCapabilitiesService,
                useValue: {
                    isElectron: pc,
                    supportsEpgImport: pc,
                    supportsEpgDataManagement: pc,
                    supportsEpg: true,
                    supportsProviderEpg: true,
                    supportsStartupWindowMode: pc,
                    supportsWaitDuringGames: pc,
                } satisfies Pick<
                    RuntimeCapabilitiesService,
                    | 'isElectron'
                    | 'supportsEpgImport'
                    | 'supportsEpgDataManagement'
                    | 'supportsEpg'
                    | 'supportsProviderEpg'
                    | 'supportsStartupWindowMode'
                    | 'supportsWaitDuringGames'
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
                provide: M3uPlaylistsShownService,
                useValue: { shown: signal(true) },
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

// Hugo, 29 Dec 2026 (#3214): « quand j'ecris "Serveur" il ne trouve rien […]
// voir si d'autre reglage n'arrive pas a trouve en ecritvant certain mot ».
describe('Settings search by the words people type', () => {
    const phone = globalThis as {
        AuroraPhone?: unknown;
        matchMedia?: unknown;
    };
    const matchMedia = phone.matchMedia;

    afterEach(() => {
        delete phone.AuroraPhone;
        phone.matchMedia = matchMedia;
        TestBed.resetTestingModule();
    });

    /** What is asked and not found among the first three. */
    const missed = (asked: Record<string, string>, pc: boolean) =>
        Object.entries(asked).flatMap(([query, id]) => {
            const found = searchSettings(query, pc)
                .slice(0, 3)
                .map((entry) => entry.id);
            return found.includes(id) ? [] : [`${query}: ${found.join(', ')}`];
        });

    it('finds each on the PC', () => {
        expect(
            missed(
                {
                    serveur: 'hosted-server',
                    téléphone: 'hosted-server',
                    firebase: 'firebase-backup-pc',
                    'mot de passe oublié': 'firebase-backup-pc',
                    sauvegarde: 'firebase-backup-pc',
                    sauvgarde: 'firebase-backup-pc',
                    'taille des affiches': 'cover-size',
                    menu: 'bar-order',
                    m3u: 'show-m3u-playlists',
                    'sous-titres': 'show-captions',
                    'couper le son': 'subtitles-when-muted',
                    'épisode suivant': 'series-autoplay',
                    doublage: 'preferred-audio-language',
                    'bandes noires': 'film-picture-format',
                    'programme télé': 'epg-enabled',
                    'heure d’été': 'epg-offset',
                    téléchargements: 'wait-during-games',
                    'jeux vidéo': 'wait-during-games',
                    démarrage: 'startup-behavior',
                    'vider le cache': 'tmdb-cache',
                    bug: 'error-report',
                    'téléphone volé': 'lost-phone',
                    verrouiller: 'lost-phone',
                    'tout supprimer': 'remove-all-playlists',
                },
                true
            )
        ).toEqual([]);
    });

    it('finds each in the phone app, « serveur » and « pc » at its backup', () => {
        phone.AuroraPhone = { tell: jest.fn() };
        phone.matchMedia = (query: string) => ({
            matches: query === TOUCH_PHONE_MEDIA,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        });

        // The phone app goes by no PC (4.51): its backup took its place.
        for (const query of ['serveur', 'Serveur', 'pc', 'connexion au pc'])
            expect([query, searchSettings(query, false)[0]?.id]).toEqual([
                query,
                'firebase-backup',
            ]);
        expect(
            missed(
                {
                    ordinateur: 'firebase-backup',
                    'mot de passe': 'firebase-backup',
                    wifi: 'phone-wifi-only',
                    'données mobiles': 'phone-wifi-only',
                    téléchargements: 'phone-wifi-only',
                    'petite fenêtre': 'phone-small-window',
                    'lecteur externe': 'phone-player',
                    'vider les images': 'phone-space',
                    stockage: 'phone-space',
                    'numéro de version': 'phone-log',
                    panne: 'phone-trouble',
                    réinitialiser: 'phone-clear-data',
                    'taille des affiches': 'cover-size',
                    favoris: 'dashboard-rail-live-favorites',
                },
                false
            )
        ).toEqual([]);
    });
});
