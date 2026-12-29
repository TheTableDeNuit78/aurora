import { EpgPreferencesService } from './epg-preferences.service';
import { EpgSourceSettingsService } from './epg-source-settings.service';
import { type DestroyableInjector, Injector } from '@angular/core';
import { StorageMap } from '@ngx-pwa/local-storage';
import { of, Subject } from 'rxjs';
import {
    DashboardRailsSettings,
    Language,
    Settings,
    StartupBehavior,
    STORE_KEY,
    StreamFormat,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { SettingsStore } from './settings-store.service';
import {
    HTML5_PLAYER_MOVE_MARK,
    TMDB_KEY_CHANGE,
} from './settings-store.defaults';
import { PREFERRED_LANGUAGE_STORAGE_KEY } from './app-language-hint';

const expectedDashboardRails = (
    overrides: Partial<DashboardRailsSettings> = {}
): DashboardRailsSettings => ({
    hero: true,
    continueWatching: true,
    liveFavorites: true,
    recentlyWatchedLive: true,
    upcomingEpisodes: true,
    favoriteMoviesAndSeries: true,
    xtreamRecentlyAdded: true,
    tmdbTrending: true,
    tmdbRecommendations: true,
    ...overrides,
});

describe('SettingsStore dashboard rail settings', () => {
    let storedSettings: Partial<Settings> | null;
    let injector: DestroyableInjector;
    let storage: {
        get: jest.Mock;
        set: jest.Mock;
    };

    beforeEach(() => {
        storedSettings = null;
        storage = {
            get: jest.fn(() => of(storedSettings)),
            set: jest.fn(() => of(undefined)),
        };

        injector = Injector.create({
            providers: [
                EpgPreferencesService,
                SettingsStore,
                EpgSourceSettingsService,
                {
                    provide: StorageMap,
                    useValue: storage,
                },
            ],
        });
    });

    afterEach(() => injector.destroy());

    it('reflects a committed TMDB key without writing settings again', async () => {
        storedSettings = {
            tmdb: { enabled: true, apiKey: 'synthetic-old-key' },
        };
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        store.applySavedTmdbKey('synthetic-new-key');
        expect(store.tmdb?.()).toEqual({
            enabled: true,
            apiKey: 'synthetic-new-key',
        });
        expect(storage.set).not.toHaveBeenCalled();
    });

    it('rereads the key after another tab commits without touching unrelated settings', async () => {
        storedSettings = {
            tmdb: { enabled: true, apiKey: 'synthetic-old-key' },
        };
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        storedSettings = {
            tmdb: { enabled: false, apiKey: 'synthetic-new-key' },
            showCaptions: true,
        };
        window.dispatchEvent(
            new StorageEvent('storage', {
                key: TMDB_KEY_CHANGE,
                newValue: 'synthetic-change-notification',
            })
        );
        await Promise.resolve();
        expect(store.tmdb?.()).toEqual({
            enabled: true,
            apiKey: 'synthetic-new-key',
        });
        expect(store.getSettings().showCaptions).toBe(false);
        expect(storage.set).not.toHaveBeenCalled();
    });

    it('defaults EPG on for old settings and preserves sources on opt-out', async () => {
        storedSettings = { epgUrl: ['https://example.org/guide.xml'] };
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        const preferences = injector.get(EpgPreferencesService);
        expect(store.getSettings().epgEnabled).toBe(true);
        expect(preferences.enabled()).toBe(true);
        await store.updateSettings({ epgEnabled: false });
        expect(preferences.enabled()).toBe(false);
        expect(store.epgUrl()).toEqual(['https://example.org/guide.xml']);
        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({
                epgEnabled: false,
                epgUrl: ['https://example.org/guide.xml'],
            })
        );
        const reconcile = jest
            .spyOn(injector.get(EpgSourceSettingsService), 'synchronize')
            .mockImplementation(async () => {
                expect(preferences.enabled()).toBe(false);
            });
        await store.updateSettings({ epgEnabled: true });
        expect(reconcile).toHaveBeenCalledWith([
            'https://example.org/guide.xml',
        ]);
        expect(preferences.enabled()).toBe(true);
    });

    it.each([
        {
            saved: [null, 'https://example.test/guide.xml', '/tmp/guide.xml'],
            expected: ['https://example.test/guide.xml', '/tmp/guide.xml'],
        },
        {
            saved: 'https://example.test/legacy-guide.xml',
            expected: ['https://example.test/legacy-guide.xml'],
        },
    ])(
        'loads usable EPG sources from saved settings: $saved',
        async ({ saved, expected }) => {
            storage.get.mockReturnValue(of({ epgUrl: saved }));
            const store = injector.get(SettingsStore);
            await store.loadSettings();

            expect(store.getSettings().epgUrl).toEqual(expected);
        }
    );

    it.each([false, true])(
        'uses the latest committed EPG save after an earlier enable finishes (later write fails: %s)',
        async (failNewWrite) => {
            storedSettings = { epgEnabled: false };
            const store = injector.get(SettingsStore);
            await store.loadSettings();
            const preferences = injector.get(EpgPreferencesService);
            let releaseReconciliation!: () => void;
            let reconciliationStarted!: () => void;
            const started = new Promise<void>((resolve) => {
                reconciliationStarted = resolve;
            });
            const barrier = new Promise<void>((resolve) => {
                releaseReconciliation = resolve;
            });
            jest.spyOn(
                injector.get(EpgSourceSettingsService),
                'synchronize'
            ).mockImplementation(() => {
                reconciliationStarted();
                return barrier;
            });
            const enabling = store.updateSettings({ epgEnabled: true });
            await started;
            expect(preferences.enabled()).toBe(false);
            if (failNewWrite) {
                const failedWrite = new Subject<void>();
                storage.set.mockReturnValueOnce(failedWrite);
                const disabling = store.updateSettings({ epgEnabled: false });
                failedWrite.error(new Error('Synthetic write failure'));
                await expect(disabling).rejects.toThrow(
                    'Synthetic write failure'
                );
            } else {
                await store.updateSettings({ epgEnabled: false });
            }
            releaseReconciliation();
            await enabling;
            expect(store.getSettings().epgEnabled).toBe(failNewWrite);
            expect(preferences.enabled()).toBe(failNewWrite);
            const load = jest.fn().mockResolvedValue(['synthetic programme']);
            await preferences.run(load, []);
            expect(load).toHaveBeenCalledTimes(failNewWrite ? 1 : 0);
        }
    );

    it('reconciles the latest committed sources after an older native opt-out acknowledgement', async () => {
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        const originalBridge = window.electron;
        let releaseDisable!: () => void;
        let disableStarted!: () => void;
        const started = new Promise<void>((resolve) => {
            disableStarted = resolve;
        });
        const barrier = new Promise<void>((resolve) => {
            releaseDisable = resolve;
        });
        window.electron = {
            ...originalBridge,
            setEpgEnabled: jest.fn((enabled: boolean) => {
                if (enabled) return Promise.resolve();
                disableStarted();
                return barrier;
            }),
        } as typeof window.electron;
        const reconcile = jest
            .spyOn(injector.get(EpgSourceSettingsService), 'synchronize')
            .mockResolvedValue(undefined);
        try {
            const disabling = store.updateSettings({
                epgEnabled: false,
                epgUrl: ['https://example.org/earlier-guide.xml'],
            });
            await started;
            await store.updateSettings({
                epgEnabled: true,
                epgUrl: ['https://example.org/latest-guide.xml'],
            });
            releaseDisable();
            await disabling;
            expect(reconcile).toHaveBeenLastCalledWith([
                'https://example.org/latest-guide.xml',
            ]);
            expect(store.epgUrl()).toEqual([
                'https://example.org/latest-guide.xml',
            ]);
            expect(injector.get(EpgPreferencesService).enabled()).toBe(true);
        } finally {
            releaseDisable();
            window.electron = originalBridge;
        }
    });

    it('keeps the committed EPG preference when persistence fails', async () => {
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        storage.set.mockReturnValue(new Subject<void>());
        const pending = store.updateSettings({ epgEnabled: false });
        expect(injector.get(EpgPreferencesService).enabled()).toBe(true);
        const writing = storage.set.mock.results[0].value as Subject<void>;
        writing.error(new Error('storage failed'));
        await expect(pending).rejects.toThrow('storage failed');
        expect(injector.get(EpgPreferencesService).enabled()).toBe(true);
        expect(store.getSettings().epgEnabled).toBe(true);
    });

    it('preserves an explicit age-rating country across saved settings reloads', async () => {
        storedSettings = { ageRatingCountry: 'DE' };
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        expect(store.getSettings().ageRatingCountry).toBe('DE');
        await store.updateSettings({ coverSize: 'large' });
        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({ ageRatingCountry: 'DE' })
        );
    });

    // Idea 36 (C105; Hugo, 22 Nov 2026 at 14:56): the players read these two
    // codes, so the store only ever holds one of the list, or '' for none.
    it('keeps the preferred track languages, none by default and only from the list', async () => {
        storedSettings = {
            preferredAudioLanguage: 'EN',
            preferredSubtitleLanguage: 'klingon',
        };
        const store = injector.get(SettingsStore);
        expect(store.getSettings().preferredAudioLanguage).toBe('');
        expect(store.getSettings().preferredSubtitleLanguage).toBe('');
        await store.loadSettings();
        expect(store.getSettings().preferredAudioLanguage).toBe('en');
        expect(store.getSettings().preferredSubtitleLanguage).toBe('');

        await store.updateSettings({
            preferredAudioLanguage: ' xx ',
            preferredSubtitleLanguage: 'FR',
        });
        expect(store.getSettings().preferredAudioLanguage).toBe('');
        expect(store.getSettings().preferredSubtitleLanguage).toBe('fr');
        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({
                preferredAudioLanguage: '',
                preferredSubtitleLanguage: 'fr',
            })
        );
    });

    // Idea 4: the format a film, a series or a channel starts in.
    it('keeps the start picture formats, whole by default and only from the list', async () => {
        storedSettings = {
            filmPictureFormat: 'cover',
            seriesPictureFormat: '4:3',
        } as unknown as Partial<Settings>;
        const store = injector.get(SettingsStore);
        const formats = () => {
            const settings = store.getSettings();
            return [
                settings.filmPictureFormat,
                settings.seriesPictureFormat,
                settings.channelPictureFormat,
            ];
        };
        expect(formats()).toEqual(['no', 'no', 'no']);
        await store.loadSettings();
        // The one that distorts is not a start; the one never saved is whole.
        expect(formats()).toEqual(['cover', 'no', 'no']);

        // One changed alone leaves the others.
        await store.updateSettings({ channelPictureFormat: 'zoom' });
        expect(formats()).toEqual(['cover', 'no', 'zoom']);
        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({
                filmPictureFormat: 'cover',
                seriesPictureFormat: 'no',
                channelPictureFormat: 'zoom',
            })
        );
    });

    // Aurora ships English and French only (Hugo, 16 nov. 2026): a language an
    // older version saved falls back without touching the other settings.
    it('replaces a language Aurora no longer ships without losing unrelated settings', async () => {
        storedSettings = {
            language: 'pt' as Language,
            coverSize: 'large',
            epgUrl: ['saved-guide'],
        };
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        // Choice C33 A: a retired language becomes French.
        expect(store.language()).toBe(Language.FRENCH);
        expect(store.getSettings().coverSize).toBe('large');
        expect(store.epgUrl()).toEqual(['saved-guide']);
        await store.updateSettings({ showDashboard: false });
        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({
                language: Language.FRENCH,
                coverSize: 'large',
                epgUrl: ['saved-guide'],
            })
        );
        await store.updateSettings({ language: Language.ENGLISH });
        expect(store.language()).toBe(Language.ENGLISH);
        await store.updateSettings({ language: 'de' as Language });
        expect(store.language()).toBe(Language.FRENCH);
    });

    // 3R-THEMES-RESTE-MORT-F4 (Hugo, 18 Dec 2026 at 02:09: « le code mort, on
    // supprime »): Aurora is the only theme (C99 A) and nothing is drawn
    // behind the player (C181 a), so neither is a setting any more. What an
    // older version saved goes at load, and the next save writes without it.
    it.each([
        'SYSTEM_THEME',
        'LIGHT_THEME',
        'AURORA_THEME',
        'UNKNOWN_THEME',
        null,
    ])('drops a saved theme %p and a saved ambient fill', async (theme) => {
        storedSettings = {
            theme,
            playerAmbientMode: true,
            coverSize: 'large',
        } as Partial<Settings>;
        const store = injector.get(SettingsStore);
        await store.loadSettings();

        expect(store.getSettings().coverSize).toBe('large');
        for (const name of ['theme', 'playerAmbientMode'])
            expect(store.getSettings()).not.toHaveProperty(name);

        await store.updateSettings({ showCaptions: true });

        const written = storage.set.mock.lastCall?.[1];
        expect(written).toMatchObject({
            coverSize: 'large',
            showCaptions: true,
        });
        for (const name of ['theme', 'playerAmbientMode'])
            expect(written).not.toHaveProperty(name);
    });

    it('reconciles only after persistence and restores the previous EPG list on a failed save', async () => {
        storedSettings = { epgUrl: ['https://old.example/guide.xml'] };
        const sources = injector.get(EpgSourceSettingsService);
        const reconcile = jest
            .spyOn(sources, 'synchronize')
            .mockResolvedValue(undefined);
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        reconcile.mockClear();
        const write = new Subject<void>();
        storage.set.mockReturnValue(write);
        const saving = store.updateSettings({ epgUrl: [] });
        expect(reconcile).not.toHaveBeenCalled();
        write.error(new Error('storage unavailable'));
        await expect(saving).rejects.toThrow('storage unavailable');
        expect(reconcile).not.toHaveBeenCalled();
        expect(store.epgUrl()).toEqual(['https://old.example/guide.xml']);
        storage.set.mockReturnValue(of(undefined));
        await store.updateSettings({ epgUrl: [] });
        expect(reconcile).toHaveBeenCalledWith([]);
    });

    it('never reconciles empty defaults after settings storage fails to load', async () => {
        const pending = new Subject<unknown>();
        storage.get.mockReturnValue(pending);
        const reconcile = jest.spyOn(
            injector.get(EpgSourceSettingsService),
            'synchronize'
        );
        const store = injector.get(SettingsStore);
        pending.error(new Error('cannot read settings'));
        await store.loadSettings();
        expect(reconcile).not.toHaveBeenCalled();
    });

    it('keeps persisted URLs authoritative when subsequent EPG cleanup fails', async () => {
        const sources = injector.get(EpgSourceSettingsService);
        const reconcile = jest
            .spyOn(sources, 'synchronize')
            .mockResolvedValue(undefined);
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        reconcile.mockRejectedValue(new Error('cleanup failed'));
        await expect(
            store.updateSettings({ epgUrl: ['new-source'] })
        ).rejects.toThrow('cleanup failed');
        expect(store.epgUrl()).toEqual(['new-source']);
        expect(store.storageFailure()).toBeNull();
        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({ epgUrl: ['new-source'] })
        );
    });

    it.each([
        { epgUrl: ['second', 'first'] },
        { epgUrl: [' first ', 'second', 'first', ''] },
    ])(
        'persists unrelated settings without reconciling an unchanged normalized source set: %j',
        async ({ epgUrl }) => {
            storedSettings = { epgUrl: ['first', 'second'] };
            const reconcile = jest
                .spyOn(injector.get(EpgSourceSettingsService), 'synchronize')
                .mockResolvedValue(undefined);
            const store = injector.get(SettingsStore);
            await store.loadSettings();
            reconcile
                .mockClear()
                .mockRejectedValue(new Error('migration unavailable'));
            await expect(
                store.updateSettings({
                    ...store.getSettings(),
                    language: Language.FRENCH,
                    epgUrl,
                })
            ).resolves.toBeUndefined();
            expect(reconcile).not.toHaveBeenCalled();
            expect(store.storageFailure()).toBeNull();
            expect(storage.set).toHaveBeenLastCalledWith(
                STORE_KEY.Settings,
                expect.objectContaining({ language: Language.FRENCH })
            );
        }
    );

    it('keeps failed cleanup retryable only when an EPG save explicitly requests it', async () => {
        storedSettings = { epgUrl: ['removed'] };
        const reconcile = jest
            .spyOn(injector.get(EpgSourceSettingsService), 'synchronize')
            .mockResolvedValue(undefined);
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        reconcile.mockClear().mockRejectedValue(new Error('cleanup failed'));
        await expect(store.updateSettings({ epgUrl: [] })).rejects.toThrow(
            'cleanup failed'
        );
        reconcile.mockClear();
        await expect(
            store.updateSettings({
                ...store.getSettings(),
                language: Language.FRENCH,
            })
        ).resolves.toBeUndefined();
        expect(reconcile).not.toHaveBeenCalled();
        await expect(
            store.updateSettings({ epgUrl: [] }, { retryEpgCleanup: true })
        ).rejects.toThrow('cleanup failed');
        reconcile.mockResolvedValue(undefined);
        await store.updateSettings({ epgUrl: [] }, { retryEpgCleanup: true });
        expect(reconcile).toHaveBeenCalledTimes(2);
    });

    it('defaults portal request pauses on and persists an explicit opt-out', async () => {
        const store = injector.get(SettingsStore);
        expect(store.getSettings().portalConnectivityGuard).toBe(true);
        await store.updateSettings({ portalConnectivityGuard: false });
        expect(store.getSettings().portalConnectivityGuard).toBe(false);
    });

    it('restores a portal pause opt-out and keeps it through partial updates', async () => {
        storedSettings = { portalConnectivityGuard: false };
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        await store.updateSettings({ showCaptions: true });
        expect(store.getSettings().portalConnectivityGuard).toBe(false);
        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({ portalConnectivityGuard: false })
        );
    });

    // Hugo, 17 Nov 2026: « Français seul, coché d'office ».
    it('defaults French-only content on', () => {
        expect(
            injector.get(SettingsStore).getSettings().showFrenchContentOnly
        ).toBe(true);
    });

    it('restores a French-only opt-out and keeps it through partial updates', async () => {
        storedSettings = { showFrenchContentOnly: false };
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        await store.updateSettings({ showCaptions: true });
        expect(store.getSettings().showFrenchContentOnly).toBe(false);
        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({ showFrenchContentOnly: false })
        );
    });

    // 3B-GENERIQUE-SUPPRIMER (Hugo, 3 Dec 2026 at 18:00: « supprime tout ce
    // qui fait là pour passage générique »): « Passer le générique tout
    // seul » is gone. Settings saved with it still load, and it is never
    // written back.
    it('loads settings saved with the removed intro skip, and drops it', async () => {
        storedSettings = {
            autoSkipIntro: false,
            seriesAutoplay: false,
        } as unknown as Partial<Settings>;
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        expect(store.storageFailure()).toBeNull();
        expect(store.getSettings().seriesAutoplay).toBe(false);
        expect('autoSkipIntro' in store.getSettings()).toBe(false);
        await store.updateSettings({ showCaptions: true });
        const calls = storage.set.mock.calls;
        const saved = calls[calls.length - 1][1] as Record<string, unknown>;
        expect(saved['seriesAutoplay']).toBe(false);
        expect(saved['showCaptions']).toBe(true);
        expect('autoSkipIntro' in saved).toBe(false);
    });

    // C316 b (Hugo, 3 Dec 2026 at 14:18: « garde HTML5 seul, par défaut »).
    describe('C316 b: the HTML5 player', () => {
        const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
        const mark = () => localStorage.getItem(HTML5_PLAYER_MOVE_MARK);
        const reload = async () => {
            const next = Injector.create({
                providers: [
                    EpgPreferencesService,
                    SettingsStore,
                    EpgSourceSettingsService,
                    { provide: StorageMap, useValue: storage },
                ],
            });
            const store = next.get(SettingsStore);
            await store.loadSettings();
            await settle();
            return { store, destroy: () => next.destroy() };
        };

        beforeEach(() => localStorage.removeItem(HTML5_PLAYER_MOVE_MARK));
        afterEach(() => localStorage.removeItem(HTML5_PLAYER_MOVE_MARK));

        it('a PC or phone never set plays in it, and never moves later', async () => {
            const store = injector.get(SettingsStore);
            await store.loadSettings();
            expect(store.player()).toBe(VideoPlayer.Html5Player);
            expect(store.getSettings().player).toBe(VideoPlayer.Html5Player);
            expect(storage.set).not.toHaveBeenCalled();
            expect(mark()).toBe('1');

            // The HTML5 player saved afterwards stays, nothing written.
            storedSettings = { player: VideoPlayer.Html5Player };
            const next = await reload();
            expect(next.store.player()).toBe(VideoPlayer.Html5Player);
            expect(storage.set).not.toHaveBeenCalled();
            next.destroy();
        });

        // C318 c (Hugo, 3 Dec 2026 at 14:18: « supprime les autres »):
        // ArtPlayer, Video.js, the embedded MPV, MPV and VLC are gone from
        // the app. A saved one, before the C316 b move or after it, plays in
        // the HTML5 player at every load, saved back.
        it.each([
            ['ArtPlayer', 'artplayer', null],
            ['ArtPlayer', 'artplayer', '1'],
            ['Video.js', 'videojs', null],
            ['Video.js', 'videojs', '1'],
            ['the embedded MPV', 'embedded-mpv', null],
            ['the embedded MPV', 'embedded-mpv', '1'],
            ['MPV', 'mpv', null],
            ['MPV', 'mpv', '1'],
            ['VLC', 'vlc', null],
            ['VLC', 'vlc', '1'],
        ] as const)(
            'a saved %s, removed, moves to it at every load, the rest kept (mark %s)',
            async (_label, saved, markBefore) => {
                const removed = saved as unknown as VideoPlayer;
                if (markBefore)
                    localStorage.setItem(HTML5_PLAYER_MOVE_MARK, markBefore);
                storedSettings = { player: removed, seriesAutoplay: false };
                const store = injector.get(SettingsStore);
                await store.loadSettings();
                expect(store.player()).toBe(VideoPlayer.Html5Player);
                await settle();
                expect(storage.set).toHaveBeenCalledTimes(1);
                expect(storage.set).toHaveBeenLastCalledWith(
                    STORE_KEY.Settings,
                    expect.objectContaining({
                        player: VideoPlayer.Html5Player,
                        seriesAutoplay: false,
                    })
                );

                expect(mark()).toBe('1');

                // Saved again elsewhere (an old backup, another app): moves again.
                storedSettings = { player: removed, seriesAutoplay: false };
                const next = await reload();
                expect(next.store.player()).toBe(VideoPlayer.Html5Player);
                expect(storage.set).toHaveBeenCalledTimes(2);
                next.destroy();
            }
        );

        it('a failed save leaves no mark: it moves again next time', async () => {
            storedSettings = { player: 'videojs' as unknown as VideoPlayer };
            storage.set.mockImplementationOnce(() => {
                throw new Error('disk full');
            });
            const warn = jest
                .spyOn(console, 'warn')
                .mockImplementation(() => undefined);
            const error = jest
                .spyOn(console, 'error')
                .mockImplementation(() => undefined);
            try {
                const store = injector.get(SettingsStore);
                await store.loadSettings();
                await settle();
                expect(store.player()).toBe(VideoPlayer.Html5Player);
                expect(mark()).toBeNull();

                const next = await reload();
                expect(next.store.player()).toBe(VideoPlayer.Html5Player);
                expect(mark()).toBe('1');
                next.destroy();
            } finally {
                warn.mockRestore();
                error.mockRestore();
            }
        });

        it.each([VideoPlayer.Html5Player])(
            'a saved %s stays, nothing written',
            async (player) => {
                storedSettings = { player };
                const store = injector.get(SettingsStore);
                await store.loadSettings();
                await settle();
                expect(store.player()).toBe(player);
                expect(storage.set).not.toHaveBeenCalled();
                expect(mark()).toBe('1');
            }
        );
    });

    it('C316 b: a backup that kept Video.js comes back as HTML5, MPV as HTML5', async () => {
        const store = injector.get(SettingsStore);
        await expect(
            store.applyRestoredSettings({
                player: 'videojs' as unknown as VideoPlayer,
                seriesAutoplay: false,
            })
        ).resolves.toBe(true);
        expect(store.player()).toBe(VideoPlayer.Html5Player);
        expect(store.getSettings().seriesAutoplay).toBe(false);

        // Each on a PC with no settings of its own (one restore per PC): the
        // removed MPV (3R-LECTEURS-HTML5-SEUL-F5), ArtPlayer and embedded MPV
        // (C318 c) come back as HTML5 too.
        const restoredOnANewPc = async (
            player: VideoPlayer
        ): Promise<VideoPlayer> => {
            const other = Injector.create({
                providers: [
                    EpgPreferencesService,
                    SettingsStore,
                    EpgSourceSettingsService,
                    { provide: StorageMap, useValue: storage },
                ],
            });
            try {
                const second = other.get(SettingsStore);
                await expect(
                    second.applyRestoredSettings({ player })
                ).resolves.toBe(true);
                return second.player();
            } finally {
                other.destroy();
            }
        };
        expect(await restoredOnANewPc('mpv' as unknown as VideoPlayer)).toBe(
            VideoPlayer.Html5Player
        );
        expect(
            await restoredOnANewPc('artplayer' as unknown as VideoPlayer)
        ).toBe(VideoPlayer.Html5Player);
        expect(
            await restoredOnANewPc('embedded-mpv' as unknown as VideoPlayer)
        ).toBe(VideoPlayer.Html5Player);
    });

    it('shares the pending initial settings load across startup waiters', async () => {
        const pendingSettings = new Subject<Partial<Settings> | null>();
        storage.get.mockReturnValue(pendingSettings.asObservable());
        const store = injector.get(SettingsStore);

        const firstWaiter = store.loadSettings();
        const secondWaiter = store.loadSettings();
        const allWaiters = Promise.all([firstWaiter, secondWaiter]);
        let waitersResolved = false;
        void allWaiters.then(() => {
            waitersResolved = true;
        });

        await Promise.resolve();

        expect(waitersResolved).toBe(false);
        expect(store.getSettings().webPlayerSharedControls).toBe(true);

        pendingSettings.next({ webPlayerSharedControls: false });
        pendingSettings.complete();
        await allWaiters;

        expect(storage.get).toHaveBeenCalledTimes(1);
        expect(firstWaiter).toBe(secondWaiter);
        expect(waitersResolved).toBe(true);
        expect(store.getSettings().webPlayerSharedControls).toBe(false);
    });

    it('retries the initial settings load after a storage error', async () => {
        const failingSettings = new Subject<Partial<Settings> | null>();
        storage.get
            .mockReturnValueOnce(failingSettings.asObservable())
            .mockReturnValueOnce(of({ webPlayerSharedControls: false }));
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        try {
            const store = injector.get(SettingsStore);
            const initialLoad = store.loadSettings();

            failingSettings.error(new Error('storage unavailable'));
            await initialLoad;
            await store.loadSettings();

            expect(storage.get).toHaveBeenCalledTimes(2);
            expect(store.getSettings().webPlayerSharedControls).toBe(false);
        } finally {
            consoleError.mockRestore();
        }
    });

    it('uses enabled dashboard rail defaults when no settings are stored', async () => {
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().streamFormat).toBe('auto');
        expect(store.getSettings().dashboardRails).toEqual(
            expectedDashboardRails()
        );
    });

    it('defaults shared web controls to true when the stored field is missing', async () => {
        storedSettings = {};
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().webPlayerSharedControls).toBe(true);
    });

    it('restores a persisted false shared web controls opt-out', async () => {
        storedSettings = {
            webPlayerSharedControls: false,
        };
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().webPlayerSharedControls).toBe(false);
    });

    it('defaults cover titles to shown when the stored field is missing', async () => {
        storedSettings = {};
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().showCoverTitles).toBe(true);
    });

    it('restores a persisted posters-only opt-out, shows a change at the click and persists it', async () => {
        storedSettings = { showCoverTitles: false };
        const store = injector.get(SettingsStore);

        await store.loadSettings();
        expect(store.getSettings().showCoverTitles).toBe(false);

        const saving = store.updateSettings({
            showCoverTitles: true,
            coverSize: 'large',
        });
        // The posters answer the click, their save still under way (5-FILMS-F3).
        expect(store.showCoverTitles?.()).toBe(true);
        expect(store.coverSize?.()).toBe('large');
        await saving;
        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({
                showCoverTitles: true,
                coverSize: 'large',
            })
        );

        await store.updateSettings({
            showCoverTitles: 'false' as unknown as boolean,
        });
        // Junk never opts out: only an explicit boolean false does.
        expect(store.showCoverTitles?.()).toBe(true);
    });

    it('defaults strip country prefix to false when the stored field is missing', async () => {
        storedSettings = {};
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().stripCountryPrefix).toBe(false);
    });

    it('defaults the startup window mode to normal when the stored field is missing', async () => {
        storedSettings = {};
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().startupWindowMode).toBe('normal');
    });

    it('restores a persisted fullscreen startup window mode', async () => {
        storedSettings = { startupWindowMode: 'fullscreen' };
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().startupWindowMode).toBe('fullscreen');
    });

    it('normalizes a persisted unknown startup window mode to normal', async () => {
        storedSettings = {
            startupWindowMode:
                'kiosk' as unknown as Settings['startupWindowMode'],
        };
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().startupWindowMode).toBe('normal');
    });

    it('defaults the EPG display offset to zero when the stored field is missing', async () => {
        storedSettings = {};
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().epgOffsetMinutes).toBe(0);
        expect(store.resolvedEpgOffsetMinutes()).toBe(0);
    });

    it('restores a persisted EPG display offset', async () => {
        storedSettings = { epgOffsetMinutes: -90 };
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().epgOffsetMinutes).toBe(-90);
        expect(store.resolvedEpgOffsetMinutes()).toBe(-90);
    });

    it('clamps a persisted out-of-range EPG display offset', async () => {
        storedSettings = { epgOffsetMinutes: 5000 };
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.resolvedEpgOffsetMinutes()).toBe(720);
    });

    it('drops a persisted non-numeric EPG display offset', async () => {
        storedSettings = { epgOffsetMinutes: 'soon' as unknown as number };
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.resolvedEpgOffsetMinutes()).toBe(0);
    });

    it('normalizes an updated EPG display offset before persisting it', async () => {
        storedSettings = {};
        const store = injector.get(SettingsStore);
        await store.loadSettings();

        await store.updateSettings({ epgOffsetMinutes: 61.7 });

        expect(store.resolvedEpgOffsetMinutes()).toBe(61);
        expect(storage.set).toHaveBeenLastCalledWith(
            expect.any(String),
            expect.objectContaining({ epgOffsetMinutes: 61 })
        );
    });

    it('defaults the up next rail to true when the stored field is missing', async () => {
        storedSettings = {};
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().playerUpNextRail).toBe(true);
    });

    it('restores a persisted false up next rail preference', async () => {
        storedSettings = { playerUpNextRail: false };
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().playerUpNextRail).toBe(false);
    });

    it('defaults the up next card to true when the stored field is missing', async () => {
        storedSettings = {};
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().playerUpNextCard).toBe(true);
    });

    it('restores a persisted false up next card preference', async () => {
        storedSettings = { playerUpNextCard: false };
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().playerUpNextCard).toBe(false);
    });

    // Idea 16: on until turned off, each on its own.
    it('keeps the help subtitles on until they are turned off', async () => {
        storedSettings = { subtitlesAfterBack: false };
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings()).toMatchObject({
            subtitlesWhenMuted: true,
            subtitlesAfterBack: false,
        });
    });

    it('defaults the fullscreen channel panel to true when the stored field is missing', async () => {
        storedSettings = {};
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().fullscreenChannelPanel).toBe(true);
    });

    it('restores a persisted false fullscreen channel panel preference', async () => {
        storedSettings = { fullscreenChannelPanel: false };
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().fullscreenChannelPanel).toBe(false);
    });

    it('restores a persisted true strip country prefix preference', async () => {
        storedSettings = {
            stripCountryPrefix: true,
        };
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        expect(store.getSettings().stripCountryPrefix).toBe(true);
    });

    it('normalizes a persisted non-boolean shared web controls value to the default', async () => {
        storedSettings = {
            webPlayerSharedControls: 'false' as unknown as boolean,
        };
        const store = injector.get(SettingsStore);

        await store.loadSettings();

        // Only an explicit boolean false opts out; junk falls to the default.
        expect(store.webPlayerSharedControls?.()).toBe(true);
        expect(store.getSettings().webPlayerSharedControls).toBe(true);
    });

    it('persists an updated false shared web controls opt-out', async () => {
        const store = injector.get(SettingsStore);

        await store.updateSettings({
            webPlayerSharedControls: false,
        });

        expect(store.webPlayerSharedControls?.()).toBe(false);
        expect(storage.set).toHaveBeenCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({
                webPlayerSharedControls: false,
            })
        );
    });

    it('serializes a malformed string shared web controls update as the default', async () => {
        const store = injector.get(SettingsStore);

        await store.updateSettings({
            webPlayerSharedControls: 'false' as unknown as boolean,
        });

        expect(store.webPlayerSharedControls?.()).toBe(true);
        expect(storage.set).toHaveBeenCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({
                webPlayerSharedControls: true,
            })
        );
    });

    it('deep-merges partial stored dashboard rail settings with enabled defaults', async () => {
        storedSettings = {
            player: VideoPlayer.Html5Player,
            streamFormat: StreamFormat.M3u8StreamFormat,
            openStreamOnDoubleClick: false,
            language: Language.ENGLISH,
            showCaptions: false,
            showDashboard: true,
            startupBehavior: StartupBehavior.FirstView,
            epgUrl: [],
            dashboardRails: {
                tmdbTrending: false,
            },
        } as unknown as Partial<Settings>;

        const store = injector.get(SettingsStore);

        await store.loadSettings();
        await store.updateSettings({
            dashboardRails: {
                ...store.getSettings().dashboardRails,
                liveFavorites: false,
            },
        });

        expect(store.getSettings().dashboardRails).toEqual(
            expectedDashboardRails({
                liveFavorites: false,
                tmdbTrending: false,
            })
        );
        expect(storage.set).toHaveBeenCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({
                dashboardRails: expectedDashboardRails({
                    liveFavorites: false,
                    tmdbTrending: false,
                }),
            })
        );
    });

    // The Home page's « Recently used sources » row left the app; its setting
    // is still in the settings saved before, on this PC and in the backup.
    it.each([true, false])(
        'reads settings that still carry the sources row (%s) without keeping it',
        async (recentSources) => {
            storedSettings = {
                dashboardRails: {
                    ...expectedDashboardRails({ continueWatching: false }),
                    recentSources,
                },
            } as unknown as Partial<Settings>;

            const store = injector.get(SettingsStore);
            await store.loadSettings();

            expect(store.getSettings().dashboardRails).toEqual(
                expectedDashboardRails({ continueWatching: false })
            );
        }
    );
});

describe('SettingsStore storage failure reporting', () => {
    let injector: Injector;
    let storage: {
        get: jest.Mock;
        set: jest.Mock;
    };
    let consoleError: jest.SpyInstance;

    beforeEach(() => {
        storage = {
            get: jest.fn(() => of(null)),
            set: jest.fn(() => of(undefined)),
        };
        consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        injector = Injector.create({
            providers: [
                EpgPreferencesService,
                SettingsStore,
                EpgSourceSettingsService,
                {
                    provide: StorageMap,
                    useValue: storage,
                },
            ],
        });
    });

    afterEach(() => {
        consoleError.mockRestore();
    });

    it('reports no failure while storage works', async () => {
        const store = injector.get(SettingsStore);

        await store.loadSettings();
        await store.updateSettings({ language: Language.FRENCH });

        expect(store.storageFailure()).toBeNull();
    });

    it('flags a failed initial load so defaults are not mistaken for saved values', async () => {
        const failingSettings = new Subject<Partial<Settings> | null>();
        storage.get.mockReturnValueOnce(failingSettings.asObservable());
        const store = injector.get(SettingsStore);

        const initialLoad = store.loadSettings();
        failingSettings.error(new Error('storage unavailable'));
        await initialLoad;

        expect(store.storageFailure()).toBe('load');
        // The defaults: French, the language Aurora opens in (C33 A).
        expect(store.getSettings().language).toBe(Language.FRENCH);
    });

    it('flags a failed save, rethrows, and puts back the saved language', async () => {
        storage.get.mockReturnValueOnce(of({ language: Language.ENGLISH }));
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        expect(store.language()).toBe(Language.ENGLISH);
        // 5-GESTES-F1: a setting applies before its write, never after it.
        let duringWrite: Language | undefined;
        storage.set.mockImplementationOnce(() => {
            duringWrite = store.language();
            throw new Error('quota exceeded');
        });
        await expect(
            store.updateSettings({ language: Language.FRENCH })
        ).rejects.toThrow('quota exceeded');

        expect(duringWrite).toBe(Language.FRENCH);
        expect(store.storageFailure()).toBe('save');
        // Nothing reached disk and the screen kept English: so does the store.
        expect(store.language()).toBe(Language.ENGLISH);
        expect(store.getSettings().language).toBe(Language.ENGLISH);
    });

    it('clears the failure once a later save succeeds', async () => {
        storage.set.mockImplementationOnce(() => {
            throw new Error('quota exceeded');
        });
        const store = injector.get(SettingsStore);
        await store.loadSettings();

        await expect(
            store.updateSettings({ language: Language.FRENCH })
        ).rejects.toThrow('quota exceeded');
        expect(store.storageFailure()).toBe('save');

        await store.updateSettings({ language: Language.ENGLISH });

        expect(store.storageFailure()).toBeNull();
    });

    it('clears a load failure once the retried load succeeds', async () => {
        const failingSettings = new Subject<Partial<Settings> | null>();
        storage.get
            .mockReturnValueOnce(failingSettings.asObservable())
            .mockReturnValueOnce(of({ language: Language.FRENCH }));
        const store = injector.get(SettingsStore);

        const initialLoad = store.loadSettings();
        failingSettings.error(new Error('storage unavailable'));
        await initialLoad;
        expect(store.storageFailure()).toBe('load');

        await store.loadSettings();

        expect(store.storageFailure()).toBeNull();
        expect(store.getSettings().language).toBe(Language.FRENCH);
    });
});

// The settings form must show the language already on screen: with nothing
// saved, the store starts from the cold-start hint instead of a fixed
// default, so saving the form never switches the language unasked.
describe('SettingsStore language before anything is saved', () => {
    const newStore = (stored: Partial<Settings> | null = null) => {
        const injector = Injector.create({
            providers: [
                EpgPreferencesService,
                SettingsStore,
                EpgSourceSettingsService,
                {
                    provide: StorageMap,
                    useValue: {
                        get: jest.fn(() => of(stored)),
                        set: jest.fn(() => of(undefined)),
                    },
                },
            ],
        });
        return injector.get(SettingsStore);
    };

    afterEach(() => localStorage.removeItem(PREFERRED_LANGUAGE_STORAGE_KEY));

    it('starts in the remembered language when nothing is saved', async () => {
        localStorage.setItem(PREFERRED_LANGUAGE_STORAGE_KEY, Language.ENGLISH);
        const store = newStore();

        expect(store.language()).toBe(Language.ENGLISH);
        await store.loadSettings();
        expect(store.getSettings().language).toBe(Language.ENGLISH);
    });

    it('starts in French with no hint (choice C33 A)', async () => {
        const store = newStore();

        await store.loadSettings();
        expect(store.getSettings().language).toBe(Language.FRENCH);
    });

    it('lets the saved language win over the hint', async () => {
        localStorage.setItem(PREFERRED_LANGUAGE_STORAGE_KEY, Language.ENGLISH);
        const store = newStore({ language: Language.FRENCH });

        await store.loadSettings();
        expect(store.getSettings().language).toBe(Language.FRENCH);
    });

    it('treats a retired language hint as French', async () => {
        localStorage.setItem(PREFERRED_LANGUAGE_STORAGE_KEY, 'de');
        expect(newStore().language()).toBe(Language.FRENCH);
    });
});
