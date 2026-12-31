import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { M3uPlaylistsShownService } from '@iptvnator/m3u-state';
import { VodSourceDiscoveryService } from '@iptvnator/portal/shared/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { SettingsRevealService } from '../settings-reveal.service';
import { FINGER_PHONE_MEDIA, TOUCH_PHONE_MEDIA } from '../touch-phone';
import { SETTINGS_SEARCH_ENTRIES } from './settings-search-entries';
import { SETTINGS_SECTION_DEFINITIONS } from './settings-search-sections';
import { SettingsSearchService } from './settings-search.service';

const TRANSLATIONS: Record<string, string> = {
    'SETTINGS.COVER_SIZE': 'Cover size',
    'SETTINGS.COVER_SIZE_DESCRIPTION': 'How big the posters are',
    'SETTINGS.VIDEO_PLAYER_LABEL': 'Video player',
    'SETTINGS.VIDEO_PLAYER_DESCRIPTION': 'Engine used for playback',
    'SETTINGS.EPG_VIEW_MODE': 'Programme guide layout',
    'SETTINGS.NAV_GENERAL': 'General',
    'SETTINGS.CARD_APPEARANCE': 'Appearance',
    'SETTINGS.NAV_PLAYBACK': 'Playback',
};

type RuntimeStub = Pick<
    RuntimeCapabilitiesService,
    | 'isElectron'
    | 'supportsEpgImport'
    | 'supportsEpgDataManagement'
    | 'supportsEpg'
    | 'supportsProviderEpg'
    | 'supportsStartupWindowMode'
    | 'supportsWaitDuringGames'
>;

function setup(
    runtime: Partial<RuntimeStub> = {},
    translations: Record<string, string> = {},
    m3uShown = signal(true)
) {
    const router = {
        navigate: jest
            .fn<
                ReturnType<Router['navigate']>,
                Parameters<Router['navigate']>
            >()
            .mockResolvedValue(true),
    } satisfies Pick<Router, 'navigate'>;
    TestBed.configureTestingModule({
        providers: [
            {
                provide: RuntimeCapabilitiesService,
                useValue: {
                    isElectron: false,
                    supportsEpgImport: false,
                    supportsEpgDataManagement: false,
                    supportsEpg: false,
                    supportsProviderEpg: false,
                    supportsStartupWindowMode: false,
                    supportsWaitDuringGames: false,
                    ...runtime,
                } satisfies RuntimeStub,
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
                useValue: { shown: m3uShown },
            },
            { provide: Router, useValue: router },
            {
                provide: TranslateService,
                useValue: {
                    instant: (key: string) =>
                        translations[key] ?? TRANSLATIONS[key] ?? key,
                } satisfies Pick<TranslateService, 'instant'>,
            },
        ],
    });
    return { service: TestBed.inject(SettingsSearchService), router };
}

const DESKTOP: Partial<RuntimeStub> = {
    isElectron: true,
    supportsEpgImport: true,
    supportsEpgDataManagement: true,
    supportsStartupWindowMode: true,
    supportsWaitDuringGames: true,
};

describe('SettingsSearchService', () => {
    it('gives every entry a unique id and a known section', () => {
        const ids = SETTINGS_SEARCH_ENTRIES.map((entry) => entry.id);
        const sectionIds = new Set(
            SETTINGS_SECTION_DEFINITIONS.map((section) => section.id)
        );

        expect(new Set(ids).size).toBe(ids.length);
        for (const entry of SETTINGS_SEARCH_ENTRIES) {
            expect(sectionIds.has(entry.section)).toBe(true);
        }
    });

    it("offers no row for IPTVnator's community links or donations (Hugo, 17 Nov 2026 at 02:25)", () => {
        const ids = SETTINGS_SEARCH_ENTRIES.map((entry) => entry.id);
        const keys = SETTINGS_SEARCH_ENTRIES.map((entry) => entry.labelKey);

        expect(ids).not.toContain('community');
        expect(ids).not.toContain('support');
        expect(keys).not.toContain('SETTINGS.COMMUNITY');
        expect(keys).not.toContain('SETTINGS.SUPPORT_TITLE');
    });

    // #3309: what M3U alone uses is not found while M3U is hidden; the
    // setting that brings it back always is.
    it('finds the M3U rows only while M3U shows, and its setting always', () => {
        const m3uShown = signal(false);
        const { service } = setup({}, {}, m3uShown);
        const found = () =>
            service.search('m3u', 50).map(({ entry }) => entry.id);

        expect(found()).toContain('show-m3u-playlists');
        expect(found()).not.toContain('tmdb-m3u-vod-details');
        m3uShown.set(true);
        expect(found()).toContain('show-m3u-playlists');
        expect(found()).toContain('tmdb-m3u-vod-details');
    });

    it('offers no About page (Hugo, 17 Nov 2026 at 02:42)', () => {
        expect(
            SETTINGS_SECTION_DEFINITIONS.map((section) => section.id)
        ).not.toContain('about');
        expect(
            SETTINGS_SEARCH_ENTRIES.filter((entry) => entry.section === 'about')
        ).toEqual([]);
        const ids = SETTINGS_SEARCH_ENTRIES.map((entry) => entry.id);
        expect(ids).not.toContain('version');
        expect(ids).not.toContain('app-update');
        expect(ids).not.toContain('app-update-channel');
    });

    // Only what changes something where it is shown (Hugo, 7 Dec 2026 at
    // 21:36, #2188: « les trucs utiles pour letel pour les reglages » ;
    // choice C395 c): « Nouveautés » in the app on the PC alone; on a phone
    // held upright, no Backup and « Serveur » named « Connexion au PC ».
    describe('what is useful where it is shown (C395 c)', () => {
        const FRENCH: Record<string, string> = {
            'SETTINGS.REMOVE_ALL': 'Supprimer tous les comptes',
            'SETTINGS.IMPORT_EXPORT_DATA': 'Importer ou exporter',
            'SETTINGS.XTREAM_UPDATE_PERIOD_LABEL': 'Nouveautés',
        };
        const hadMatchMedia = Object.prototype.hasOwnProperty.call(
            globalThis,
            'matchMedia'
        );
        const originalMatchMedia = globalThis.matchMedia;
        const listeners = new Set<() => void>();
        let phone = false;

        /**
         * The device answers the phone's query, and turns when asked; its
         * finger alone touches it, unless it has a stylus that hovers.
         */
        function fakeDevice(upright: boolean, stylus = false): void {
            phone = upright;
            Object.defineProperty(globalThis, 'matchMedia', {
                configurable: true,
                writable: true,
                value: (query: string) =>
                    ({
                        get matches() {
                            return (
                                phone &&
                                (query === TOUCH_PHONE_MEDIA ||
                                    (query === FINGER_PHONE_MEDIA && !stylus))
                            );
                        },
                        addEventListener: (
                            type: string,
                            listener: () => void
                        ) => type === 'change' && listeners.add(listener),
                        removeEventListener: (
                            type: string,
                            listener: () => void
                        ) => type === 'change' && listeners.delete(listener),
                    }) satisfies Pick<MediaQueryList, 'matches'> & {
                        addEventListener: (
                            type: string,
                            listener: () => void
                        ) => unknown;
                        removeEventListener: (
                            type: string,
                            listener: () => void
                        ) => unknown;
                    },
            });
        }

        function turn(upright: boolean): void {
            phone = upright;
            listeners.forEach((listener) => listener());
        }

        const ids = (results: { entry: { id: string } }[]) =>
            results.map(({ entry }) => entry.id);

        afterEach(() => {
            listeners.clear();
            phone = false;
            if (hadMatchMedia) {
                Object.defineProperty(globalThis, 'matchMedia', {
                    configurable: true,
                    writable: true,
                    value: originalMatchMedia,
                });
            } else {
                delete (globalThis as Partial<typeof globalThis>).matchMedia;
            }
        });

        it('offers « Nouveautés » in the app on the PC only', () => {
            const desktop = setup(DESKTOP, FRENCH).service;
            expect(desktop.capabilities().desktop).toBe(true);
            expect(ids(desktop.search('nouveautés'))).toContain(
                'xtream-update-period'
            );

            TestBed.resetTestingModule();
            const browser = setup({}, FRENCH).service;
            expect(browser.capabilities().desktop).toBe(false);
            expect(ids(browser.search('nouveautés'))).not.toContain(
                'xtream-update-period'
            );
            expect(ids(browser.search('update'))).not.toContain(
                'xtream-update-period'
            );
        });

        // The mobile app, 4.43 (Hugo, 23 Dec 2026 at 23:30: « je valide »).
        it('offers « Nouveautés » in the phone app too, with what it costs there', () => {
            fakeDevice(true);
            const app = globalThis as { AuroraPhone?: unknown };
            app.AuroraPhone = { tell: jest.fn() };
            try {
                const { service } = setup({}, FRENCH);
                expect(service.capabilities().desktop).toBe(false);
                expect(
                    service
                        .search('nouveautés')
                        .find(
                            ({ entry }) => entry.id === 'xtream-update-period'
                        )
                ).toMatchObject({
                    label: 'Nouveautés',
                    description:
                        'SETTINGS.XTREAM_UPDATE_PERIOD_DESCRIPTION_PHONE',
                });
            } finally {
                delete app.AuroraPhone;
            }
        });

        it('offers no Backup row on a phone held upright, and names « Serveur » « Connexion au PC »', () => {
            fakeDevice(true);
            const { service } = setup({ supportsProviderEpg: true }, FRENCH);

            expect(service.capabilities()['pc-layout']).toBe(false);
            expect(service.visibleSections().map(({ id }) => id)).toEqual(
                expect.arrayContaining(['general', 'server'])
            );
            expect(service.visibleSections().map(({ id }) => id)).not.toContain(
                'backup'
            );
            for (const words of ['supprimer', 'remove', 'export', 'backup']) {
                expect(ids(service.search(words))).not.toContain(
                    'remove-all-playlists'
                );
                expect(ids(service.search(words))).not.toContain(
                    'import-export-data'
                );
            }
            // Idea 16: no sound button in a phone's player.
            expect(ids(service.search('subtitles'))).toEqual(
                expect.arrayContaining([
                    'show-captions',
                    'subtitles-after-back',
                ])
            );
            expect(ids(service.search('mute'))).toEqual([]);
            // 4.54: neither the guide's view nor the episode rail.
            const shown = service.visibleEntries().map(({ id }) => id);
            expect(shown).toEqual(
                expect.arrayContaining(['epg-offset', 'player-up-next-card'])
            );
            for (const id of ['epg-view-mode', 'player-up-next-rail'])
                expect(shown).not.toContain(id);
            const server = service
                .search('server')
                .find(({ entry }) => entry.id === 'source-server');
            expect(server?.sectionLabel).toBe('SETTINGS.NAV_SERVER_PHONE');
            expect(server?.label).toBe('SETTINGS.NAV_SERVER_PHONE');
        });

        // The mobile app, 4.2 (Hugo, 23 Dec 2026 at 03:22, #367): the app
        // takes its Firebase backup itself; « Remove all » stays the PC's.
        it('offers the Firebase backup and « Import » in the phone app, never « Remove all »', () => {
            fakeDevice(true);
            const app = globalThis as { AuroraPhone?: unknown };
            app.AuroraPhone = { tell: jest.fn() };
            try {
                const { service } = setup(
                    {},
                    { ...FRENCH, 'SETTINGS.IMPORT_DATA': 'Importer' }
                );
                expect(service.visibleSections().map(({ id }) => id)).toContain(
                    'backup'
                );
                expect(
                    service
                        .visibleEntries()
                        .filter(({ section }) => section === 'backup')
                        .map(({ id }) => id)
                ).toEqual(['firebase-backup', 'import-export-data']);
                expect(ids(service.search('firebase'))).toContain(
                    'firebase-backup'
                );
                // It exports nothing yet: the row says « Importer » alone.
                expect(
                    service
                        .search('importer')
                        .find(({ entry }) => entry.id === 'import-export-data')
                        ?.label
                ).toBe('Importer');
            } finally {
                delete app.AuroraPhone;
            }
        });

        it('finds « Connexion au PC » by « serveur » on a phone, whatever its texts say', () => {
            fakeDevice(true);
            const { service } = setup(
                {},
                {
                    'SETTINGS.NAV_SERVER_PHONE': 'Connexion au PC',
                    'SOURCE_SYNC.DESCRIPTION': 'Tes comptes, gardés sur ton PC',
                }
            );

            expect(ids(service.search('serveur'))).toEqual(['source-server']);
        });

        it('keeps Backup and « Serveur » off the phone: on the PC, even narrow', () => {
            fakeDevice(false);
            const { service } = setup({}, FRENCH);

            expect(service.capabilities()['pc-layout']).toBe(true);
            expect(service.visibleSections().map(({ id }) => id)).toContain(
                'backup'
            );
            expect(ids(service.search('supprimer'))).toContain(
                'remove-all-playlists'
            );
            expect(ids(service.search('export'))).toContain(
                'import-export-data'
            );
            expect(ids(service.search('mute'))).toEqual([
                'subtitles-when-muted',
            ]);
            expect(service.visibleEntries().map(({ id }) => id)).toEqual(
                expect.arrayContaining(['player-up-next-rail'])
            );
            const server = service
                .search('server')
                .find(({ entry }) => entry.id === 'source-server');
            expect(server?.sectionLabel).toBe('SOURCE_SYNC.TITLE');
            expect(server?.label).toBe('SOURCE_SYNC.TITLE');
        });

        // 3R-TEL-REGLAGES-MOTS-SOURIS-F1: a phone has no mouse.
        it('says a row in the finger’s words on a phone, in the mouse’s on the PC', () => {
            const words = {
                'SETTINGS.HIDDEN_TITLES_DESCRIPTION': 'Clic droit',
                'SETTINGS.HIDDEN_TITLES_DESCRIPTION_PHONE': 'Doigt appuyé',
                'SETTINGS.FULLSCREEN_CHANNEL_PANEL_DESCRIPTION': 'La souris',
                'SETTINGS.FULLSCREEN_CHANNEL_PANEL_DESCRIPTION_PHONE':
                    'Touche le bord',
            };
            const said = (service: SettingsSearchService, query: string) =>
                service
                    .search(query)
                    .map(({ entry, description }) => [entry.id, description]);

            fakeDevice(true);
            const { service } = setup({}, words);
            expect(said(service, 'doigt')).toEqual([
                ['hidden-titles', 'Doigt appuyé'],
            ]);
            expect(said(service, 'touche')).toEqual([
                ['fullscreen-channel-panel', 'Touche le bord'],
            ]);
            expect(said(service, 'clic')).toEqual([]);
            expect(said(service, 'souris')).toEqual([]);

            turn(false);
            expect(said(service, 'clic')).toEqual([
                ['hidden-titles', 'Clic droit'],
            ]);
            expect(said(service, 'souris')).toEqual([
                ['fullscreen-channel-panel', 'La souris'],
            ]);
            expect(said(service, 'doigt')).toEqual([]);
        });

        it('offers the titles under the covers only where a pointer hovers', () => {
            const offered = () =>
                ids(setup().service.search('caption')).includes('cover-titles');

            fakeDevice(true);
            expect(offered()).toBe(false);

            TestBed.resetTestingModule();
            fakeDevice(true, true);
            expect(offered()).toBe(true);

            TestBed.resetTestingModule();
            fakeDevice(false);
            expect(offered()).toBe(true);
        });

        it('is the PC without matchMedia', () => {
            delete (globalThis as Partial<typeof globalThis>).matchMedia;
            const { service } = setup({}, FRENCH);

            expect(service.capabilities()['pc-layout']).toBe(true);
            expect(service.capabilities()['hover-pointer']).toBe(true);
            expect(ids(service.search('supprimer'))).toContain(
                'remove-all-playlists'
            );
        });

        it('follows the phone when it turns', () => {
            fakeDevice(true);
            const { service } = setup({}, FRENCH);
            expect(ids(service.search('supprimer'))).not.toContain(
                'remove-all-playlists'
            );

            turn(false);
            expect(service.capabilities()['pc-layout']).toBe(true);
            expect(ids(service.search('supprimer'))).toContain(
                'remove-all-playlists'
            );

            turn(true);
            expect(service.capabilities()['pc-layout']).toBe(false);
            expect(ids(service.search('supprimer'))).not.toContain(
                'remove-all-playlists'
            );
        });
    });

    // Hugo, 17 Nov 2026 at 03:51: « Français seul, coché d'office ».
    it('finds "Show French content only" on the General page, by its French words too', () => {
        const entry = SETTINGS_SEARCH_ENTRIES.find(
            (candidate) => candidate.id === 'show-french-content-only'
        );

        expect(entry?.section).toBe('general');
        expect(entry?.labelKey).toBe('SETTINGS.SHOW_FRENCH_CONTENT_ONLY');
        expect(entry?.keywords).toEqual(
            expect.arrayContaining(['langue', 'français'])
        );
    });

    // 3B-GENERIQUE-SUPPRIMER (Hugo, 3 Dec 2026 at 18:00: « supprime tout ce
    // qui fait là pour passage générique »): the search offers no intro skip.
    it('offers no intro skip setting any more', () => {
        expect(
            SETTINGS_SEARCH_ENTRIES.filter(
                (entry) =>
                    entry.id === 'auto-skip-intro' ||
                    entry.labelKey.indexOf('INTRO') !== -1
            )
        ).toEqual([]);
    });

    it('points every fallback at a row of the same section', () => {
        const byId = new Map(
            SETTINGS_SEARCH_ENTRIES.map((entry) => [entry.id, entry])
        );

        for (const entry of SETTINGS_SEARCH_ENTRIES) {
            if (entry.fallbackId) {
                expect(byId.get(entry.fallbackId)?.section).toBe(entry.section);
                // A fallback must itself always render, or it cannot help.
                expect(byId.get(entry.fallbackId)?.fallbackId).toBeUndefined();
            }
        }
    });

    // 3R-LECTEURS-HTML5-SEUL-F5 (Hugo, 3 Dec 2026 at 14:18: « garde HTML5
    // seul, par défaut, et supprime les autres »): the player choice and
    // every MPV/VLC row left Settings → Playback, even on the desktop.
    it('finds no playback row for « mpv », « vlc » or « video player »', () => {
        const { service } = setup(DESKTOP);
        const playbackIds = (query: string) =>
            service
                .search(query)
                .filter(({ entry }) => entry.section === 'playback')
                .map(({ entry }) => entry.id);

        expect(playbackIds('mpv')).toEqual([]);
        expect(playbackIds('vlc')).toEqual([]);
        expect(playbackIds('video player')).toEqual([]);
        expect(playbackIds('controls')).toContain('web-player-shared-controls');
    });

    it('hides sections and rows the runtime cannot render', () => {
        const { service } = setup();

        const sections = service.visibleSections().map(({ id }) => id);
        const entries = service.visibleEntries().map(({ id }) => id);

        expect(sections).not.toContain('epg');
        expect(entries).not.toContain('epg-view-mode');
        expect(entries).not.toContain('recording-folder');
        expect(entries).not.toContain('startup-window-mode');
        expect(entries).not.toContain('wait-during-games');
        expect(entries).toContain('cover-size');
        expect(service.search('guide')).toEqual([]);
    });

    it('offers only the EPG display rows where a portal guide exists without XMLTV', () => {
        const { service } = setup({ supportsProviderEpg: true });

        const sections = service.visibleSections().map(({ id }) => id);
        const entries = service.visibleEntries().map(({ id }) => id);

        expect(sections).toContain('epg');
        expect(entries).toEqual(
            expect.arrayContaining(['epg-view-mode', 'epg-offset'])
        );
        expect(entries).not.toContain('epg-sources');
        expect(entries).not.toContain('prefer-uploaded-epg');
        expect(entries).not.toContain('epg-clear-data');
    });

    it('offers the desktop rows that need no probe on a capable runtime', () => {
        const { service } = setup(DESKTOP);

        const entries = service.visibleEntries().map(({ id }) => id);

        expect(entries).toContain('epg-view-mode');
        expect(entries).toContain('startup-window-mode');
        expect(entries).toContain('wait-during-games');
        expect(entries).not.toContain('vod-auto-failover');
        // The PC shares its library, it never joins another server (C572 A).
        expect(entries).toContain('hosted-server');
        expect(entries).not.toContain('source-server');
        // « L’app », and the Firebase backup the phone app reads itself.
        const inPhoneApp = SETTINGS_SEARCH_ENTRIES.filter(({ requires }) =>
            requires?.includes('phone-app')
        );
        expect(inPhoneApp).toHaveLength(9);
        expect(entries.length).toBe(
            SETTINGS_SEARCH_ENTRIES.length - 2 - inPhoneApp.length
        );
    });

    // APK-MOBILE.md, 3.16: « L’app » is about the phone app alone.
    it('offers « L’app » in the phone app, never in a browser', () => {
        const app = globalThis as { AuroraPhone?: unknown };
        const offered = () => {
            TestBed.resetTestingModule();
            const { service } = setup();
            const sections = service.visibleSections().map(({ id }) => id);
            return {
                section: sections.includes('phone-app'),
                // « Connexion au PC »: the app goes by none (4.51).
                pc: sections.includes('server'),
                found: service.search('vlc').map(({ entry }) => entry.id),
            };
        };
        expect(offered()).toEqual({ section: false, pc: true, found: [] });
        app.AuroraPhone = { tell: jest.fn() };
        try {
            expect(offered()).toEqual({
                section: true,
                pc: false,
                found: ['phone-other-player', 'phone-player'],
            });
        } finally {
            delete app.AuroraPhone;
        }
    });

    // C318 c (Hugo: the HTML5 player is the only built-in player): the
    // embedded MPV left the app, so no search row leads to its settings.
    it('offers no embedded MPV row, whatever the words', () => {
        const { service } = setup(DESKTOP);

        expect(
            SETTINGS_SEARCH_ENTRIES.filter(({ id }) =>
                id.startsWith('embedded-mpv')
            )
        ).toEqual([]);
        for (const words of ['embedded', 'frame copy', 'reconnect']) {
            expect(
                service
                    .search(words)
                    .filter(({ entry }) => entry.id.startsWith('embedded-mpv'))
            ).toEqual([]);
        }
    });

    it('finds the PC’s own server under « server », never an address to join (C572 A)', () => {
        const { service } = setup(DESKTOP);

        const found = service.search('server').map(({ entry }) => entry);

        expect(found.filter(({ section }) => section === 'server')).toEqual([
            expect.objectContaining({ id: 'hosted-server' }),
        ]);
        expect(service.search('qr')[0]?.entry.id).toBe('hosted-server');
    });

    it('keeps the PC’s own server off the phone’s page', () => {
        const { service } = setup();

        expect(service.visibleEntries().map(({ id }) => id)).not.toContain(
            'hosted-server'
        );
    });

    it('offers the server section and its row on the phone’s page', () => {
        const { service } = setup();

        expect(service.visibleSections().map(({ id }) => id)).toContain(
            'server'
        );
        expect(service.visibleEntries().map(({ id }) => id)).toEqual(
            expect.arrayContaining(['source-server'])
        );
    });

    it('returns translated, ranked results with their section', () => {
        const { service } = setup();

        const [first] = service.search('cover size');

        expect(first.entry.id).toBe('cover-size');
        expect(first.label).toBe('Cover size');
        expect(first.description).toBe('How big the posters are');
        expect(first.sectionLabel).toBe('Appearance');
        expect(first.section.icon).toBe('palette');
    });

    it('matches untranslated keywords and caps results', () => {
        const { service } = setup(DESKTOP);

        expect(service.search('poster')[0].entry.id).toBe('cover-size');
        expect(
            service.search('caption').map(({ entry }) => entry.id)
        ).toContain('cover-titles');
        expect(service.search('epg').length).toBeGreaterThan(3);
        expect(service.search('epg', 2)).toHaveLength(2);
        expect(service.search('   ')).toEqual([]);
    });

    // C99 A (Hugo, 20 Nov 2026 at 20:49: « c99 A »): Aurora is the only
    // theme, so no search leads to a theme row any more.
    it('offers no theme row, whatever the words', () => {
        const { service } = setup(DESKTOP);

        expect(SETTINGS_SEARCH_ENTRIES.map(({ id }) => id)).not.toContain(
            'theme'
        );
        for (const words of ['theme', 'dark', 'light', 'night owl', 'mocha']) {
            expect(
                service.search(words).map(({ entry }) => entry.id)
            ).not.toContain('theme');
        }
    });

    // C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la
    // supprimer »): the recordings left Aurora. The page search reads
    // `visibleEntries` and `search` of this service, so neither leads to a
    // recording row.
    it('offers no recording row on the desktop, whatever the words', () => {
        const { service } = setup(DESKTOP);
        // Every desktop row is offered: the check below covers them all.
        expect(service.visibleEntries().map(({ id }) => id)).toContain(
            'startup-window-mode'
        );

        const recordingRow = (entry: {
            id: string;
            labelKey: string;
            descriptionKey?: string;
            keywords?: readonly string[];
        }) =>
            /record|enregistr|dvr/i.test(
                [
                    entry.id,
                    entry.labelKey,
                    entry.descriptionKey ?? '',
                    ...(entry.keywords ?? []),
                ].join(' ')
            );
        expect(SETTINGS_SEARCH_ENTRIES.filter(recordingRow)).toEqual([]);
        expect(service.visibleEntries().filter(recordingRow)).toEqual([]);
        for (const words of [
            'recording',
            'record',
            'dvr',
            'enregistrement',
            'enregistrer',
        ]) {
            expect(
                service.search(words).map(({ entry }) => entry.id)
            ).not.toContain('recording-folder');
            expect(
                service.search(words).filter(({ entry }) => recordingRow(entry))
            ).toEqual([]);
        }
    });

    // C73 B 3/3: the list of the titles hidden one by one, found in French
    // too, on the web as on the desktop (it lives in this device's storage).
    it('finds the hidden titles list in General, by its French words too', () => {
        const { service } = setup();

        for (const words of ['masqué', 'réafficher', 'hidden titles']) {
            const [first] = service.search(words);
            expect(first.entry.id).toBe('hidden-titles');
            expect(first.entry.section).toBe('general');
        }
        // The hidden channels are there too (C704 A).
        expect(service.search('chaîne').map(({ entry }) => entry.id)).toContain(
            'hidden-titles'
        );
    });

    // Idea 44: by the words he says for it.
    it('finds one line per channel by its doubles and its versions', () => {
        const { service } = setup();
        for (const words of ['doublon', 'version', 'hevc']) {
            expect(
                service.search(words).map(({ entry }) => entry.id)
            ).toContain('one-line-per-channel');
        }
    });

    it('keeps settings page order for equal scores', () => {
        const { service } = setup(DESKTOP);

        const ids = service.search('up next').map(({ entry }) => entry.id);
        const pageOrder = SETTINGS_SEARCH_ENTRIES.map(({ id }) => id).filter(
            (id) => ids.includes(id)
        );

        expect(ids.slice().sort()).toEqual(pageOrder.slice().sort());
        expect(ids.indexOf('player-up-next-rail')).toBeGreaterThan(-1);
        expect(ids.indexOf('player-up-next-rail')).toBeLessThan(
            ids.indexOf('player-up-next-card')
        );
    });

    it('navigates to the section and records a reveal request', () => {
        const { service, router } = setup();
        const entry = SETTINGS_SEARCH_ENTRIES.find(
            ({ id }) => id === 'tmdb-api-key'
        );
        if (!entry) {
            throw new Error('missing tmdb-api-key entry');
        }

        service.reveal(entry);

        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace/settings',
            'tmdb',
        ]);
        expect(service.pendingReveal()).toEqual(
            expect.objectContaining({
                id: 'tmdb-api-key',
                section: 'tmdb',
                fallbackId: 'tmdb-enable',
            })
        );
    });

    it('opens its best match for the shell, which does not load this list', () => {
        const { router } = setup();
        const shell = TestBed.inject(SettingsRevealService);

        expect(shell.revealBest('zzzz')).toBe(false);
        expect(router.navigate).not.toHaveBeenCalled();
        expect(shell.revealBest('cover size')).toBe(true);
        expect(shell.pending()?.id).toBe('cover-size');
    });

    it('notifies reveal listeners before navigating, until unsubscribed', () => {
        const { service, router } = setup();
        const calls: string[] = [];
        router.navigate.mockImplementation(() => {
            calls.push('navigate');
            return Promise.resolve(true);
        });
        const stop = TestBed.inject(SettingsRevealService).onReveal(() =>
            calls.push('listener')
        );

        service.reveal(SETTINGS_SEARCH_ENTRIES[0]);
        stop();
        service.reveal(SETTINGS_SEARCH_ENTRIES[1]);

        expect(calls).toEqual(['listener', 'navigate', 'navigate']);
    });

    it('completes only the reveal request that is still pending', () => {
        const { service } = setup();
        const [first, second] = SETTINGS_SEARCH_ENTRIES;

        service.reveal(first);
        const stale = service.pendingReveal();
        service.reveal(second);
        if (!stale) {
            throw new Error('expected a pending reveal');
        }

        service.completeReveal(stale);
        expect(service.pendingReveal()?.id).toBe(second.id);

        const current = service.pendingReveal();
        if (!current) {
            throw new Error('expected a pending reveal');
        }
        service.completeReveal(current);
        expect(service.pendingReveal()).toBeNull();
    });
});
