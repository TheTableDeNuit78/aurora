import { type DestroyableInjector, Injector } from '@angular/core';
import { StorageMap } from '@ngx-pwa/local-storage';
import { of } from 'rxjs';
import {
    Language,
    PLAYLIST_BACKUP_KIND,
    PLAYLIST_BACKUP_VERSION,
    Settings,
    StartupBehavior,
    StreamFormat,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { EpgPreferencesService } from './epg-preferences.service';
import { EpgSourceSettingsService } from './epg-source-settings.service';
import { createPlaylistBackupService } from './playlist-backup.service.test-helpers';
import { SettingsStore } from './settings-store.service';
import { DEFAULT_SETTINGS } from './settings-store.defaults';

/**
 * 3R-SAUVEGARDE-FICHIER-TOUT (Hugo, 7 Dec 2026 at 00:32: « Pour le fichier
 * sauvegarde, je veux tout ce qui est Firebase, clé, etc. »): the backup
 * file keeps and gives back every setting, the TMDB key included — not only
 * the EPG addresses. Real settings stores on both PCs.
 */

type Store = InstanceType<typeof SettingsStore>;
type FolderCheck = NonNullable<
    NonNullable<typeof window.electron>['downloadsFolderExists']
>;

const TMDB_KEY = 'tmdb-cle-de-l-essai';
/** 3R-LECTEURS-P18F-2-3: the MPV/VLC settings left with those players. */
const REMOVED_PLAYER_SETTINGS = [
    'mpvPlayerPath',
    'mpvPlayerArguments',
    'mpvReuseInstance',
    'vlcPlayerPath',
    'vlcPlayerArguments',
    'vlcReuseInstance',
];
const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/** Another value of the same type: a new boolean or number setting is covered. */
function otherValue(value: unknown): unknown {
    if (typeof value === 'boolean') return !value;
    if (typeof value === 'number') return value + 60;
    if (Array.isArray(value)) return [...value, 'https://source.example/a'];
    if (isRecord(value)) {
        const other: Record<string, unknown> = {};
        for (const key of Object.keys(value))
            other[key] = otherValue(value[key]);
        return other;
    }
    return value;
}

/** The texts and maps, which no rule can change into another valid value. */
const handPicked: Partial<Settings> = {
    preferredAudioLanguage: 'en',
    preferredSubtitleLanguage: 'fr',
    filmPictureFormat: 'cover',
    seriesPictureFormat: 'zoom',
    channelPictureFormat: 'cover',
    streamFormat: StreamFormat.M3u8StreamFormat,
    language: Language.ENGLISH,
    startupBehavior: StartupBehavior.RestoreLastView,
    startupWindowMode: 'maximized',
    xtreamUpdatePeriod: '6h',
    phoneUpdatePeriod: '12h',
    downloadFolder: 'D:\\Films',
    coverSize: 'large',
    epgViewMode: 'list',
    ageRatingCountry: 'gb',
    tmdb: { enabled: true, apiKey: TMDB_KEY },
    // 4-20: an order of the seven screens other than the one of origin.
    barOrder: [
        'live',
        'home',
        'movies',
        'series',
        'favorites',
        'downloads',
        'history',
    ],
    // Idea 195: the same for the rails of Home.
    dashboardRailOrder: [
        'liveFavorites',
        'continueWatching',
        'recentlyWatchedLive',
        'upcomingEpisodes',
        'favoriteMoviesAndSeries',
        'xtreamRecentlyAdded',
        'tmdbRecommendations',
        'tmdbTrending',
    ],
};

function sourcePcSettings(): Settings {
    const settings: Record<string, unknown> = {};
    const defaults: Record<string, unknown> = DEFAULT_SETTINGS;
    for (const key of Object.keys(defaults)) {
        settings[key] = otherValue(defaults[key]);
    }
    return { ...settings, ...handPicked } as Settings;
}

function backupJson(settings: unknown, extra: object = {}): string {
    return JSON.stringify({
        kind: PLAYLIST_BACKUP_KIND,
        version: PLAYLIST_BACKUP_VERSION,
        exportedAt: '2026-12-07T00:32:00.000Z',
        includeSecrets: true,
        settings,
        playlists: [],
        ...extra,
    });
}

describe('PlaylistBackupService — every setting in the backup file', () => {
    let originalBridge: typeof window.electron;
    let injectors: DestroyableInjector[];
    let mirror: jest.Mock;
    let checkPlayers: jest.Mock;
    let folderExists: jest.Mock<
        ReturnType<FolderCheck>,
        Parameters<FolderCheck>
    >;

    /**
     * `folder`: Electron's answer on the download folder; `null`: a bridge
     * without `downloadsFolderExists` (an older Electron).
     */
    function bridge(folder: FolderCheck | null = async () => true): void {
        // The MPV/VLC check, on an older bridge (P18f E2: the preload no
        // longer offers it, nor does the bridge type): a restore that asked
        // it would be seen (3R-LECTEURS-P18F-2-3: none may).
        checkPlayers = jest.fn(async () => ({ mpv: true, vlc: true }));
        // Never wired when `folder` is `null`: nothing can call it then.
        folderExists = jest.fn<
            ReturnType<FolderCheck>,
            Parameters<FolderCheck>
        >(folder ?? undefined);
        window.electron = {
            ...originalBridge,
            setEpgEnabled: jest.fn(() => Promise.resolve()),
            updateSettings: mirror,
            getExternalPlayerAvailability: checkPlayers,
            downloadsFolderExists: folder ? folderExists : undefined,
        } as typeof window.electron;
    }

    async function createStore(
        saved: Partial<Settings> | null
    ): Promise<Store> {
        const injector = Injector.create({
            providers: [
                EpgPreferencesService,
                SettingsStore,
                EpgSourceSettingsService,
                {
                    provide: StorageMap,
                    useValue: {
                        get: jest.fn(() => of(saved)),
                        set: jest.fn(() => of(undefined)),
                    },
                },
            ],
        });
        injectors.push(injector);
        jest.spyOn(
            injector.get(EpgSourceSettingsService),
            'synchronize'
        ).mockResolvedValue(undefined);
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        return store;
    }

    async function restoreInto(store: Store, json: string) {
        const updateSettings = jest.spyOn(store, 'updateSettings');
        const summary = await createPlaylistBackupService({
            settingsStore: store,
        }).importBackup(json);
        return { updateSettings, summary };
    }

    beforeEach(() => {
        injectors = [];
        originalBridge = window.electron;
        mirror = jest.fn(() => Promise.resolve());
        bridge();
    });

    afterEach(() => {
        for (const injector of injectors) injector.destroy();
        window.electron = originalBridge;
        jest.restoreAllMocks();
    });

    it('gives every setting back on a new PC, the TMDB key included, in one write', async () => {
        const source = await createStore(sourcePcSettings());
        const exportedSettings = source.getSettings();
        const exported: Record<string, unknown> = exportedSettings;
        const defaultValues: Record<string, unknown> = DEFAULT_SETTINGS;
        // Each setting differs from its default, or a forgotten one would pass;
        // but the player, HTML5 the only one (3R-LECTEURS-HTML5-SEUL-F5).
        for (const key of Object.keys(DEFAULT_SETTINGS)) {
            if (key === 'player') continue;
            expect({ [key]: exported[key] }).not.toEqual({
                [key]: defaultValues[key],
            });
        }
        const { json, manifest } = await createPlaylistBackupService({
            settingsStore: source,
        }).exportBackup();
        // Every setting in the file, the EPG addresses kept apart as before.
        expect(manifest.settings?.epgUrls).toEqual(exportedSettings.epgUrl);
        expect(Object.keys(manifest.settings?.values ?? {}).sort()).toEqual(
            Object.keys(DEFAULT_SETTINGS)
                .filter((key) => key !== 'epgUrl')
                .sort()
        );

        const restoredStore = await createStore(null);
        const defaults = restoredStore.getSettings();
        const { updateSettings, summary } = await restoreInto(
            restoredStore,
            json
        );

        expect(summary.errors).toEqual([]);
        // The download folder is checked, found here.
        expect(restoredStore.getSettings()).toEqual({
            ...defaults,
            ...exportedSettings,
        });
        expect(restoredStore.getSettings().tmdb?.apiKey).toBe(TMDB_KEY);
        expect(updateSettings).toHaveBeenCalledTimes(1);
        expect(checkPlayers).not.toHaveBeenCalled();
        expect(folderExists).toHaveBeenCalledTimes(1);
        expect(folderExists).toHaveBeenCalledWith(
            exportedSettings.downloadFolder
        );
        // Electron's own copy follows, as after a save in Settings.
        expect(mirror).toHaveBeenCalledTimes(1);
        expect(mirror).toHaveBeenCalledWith(restoredStore.getSettings());
    });

    it('restores an old file (EPG addresses only) as before: only the EPG changes', async () => {
        const restoredStore = await createStore({
            coverSize: 'small',
            epgUrl: ['https://ici.example/epg.xml'],
        });
        const before = restoredStore.getSettings();
        const { updateSettings } = await restoreInto(
            restoredStore,
            backupJson({ epgUrls: ['https://fichier.example/epg.xml'] })
        );

        const merged = [
            'https://fichier.example/epg.xml',
            'https://ici.example/epg.xml',
        ];
        expect(updateSettings).toHaveBeenCalledTimes(1);
        expect(updateSettings).toHaveBeenCalledWith({ epgUrl: merged });
        expect(restoredStore.getSettings()).toEqual({
            ...before,
            epgUrl: merged,
        });
        expect(checkPlayers).not.toHaveBeenCalled();
        expect(mirror).not.toHaveBeenCalled();
    });

    // « Tes touches » left the app (3R-ENLEVER-RACCOURCIS-ET-TOUCHES-F4).
    it('restores a file that holds chosen player keys, without them', async () => {
        const store = await createStore(null);

        await restoreInto(
            store,
            backupJson({
                epgUrls: [],
                values: {
                    playerKeyBindings: { 'mute-audio': 'N' },
                    coverSize: 'large',
                },
            })
        );

        expect(store.getSettings().coverSize).toBe('large');
        expect(store.getSettings()).not.toHaveProperty('playerKeyBindings');
    });

    it('ignores an unknown setting and a value of the wrong type, keeping the current one', async () => {
        const restoredStore = await createStore({
            coverSize: 'small',
            showCaptions: true,
            trustedInsecureTlsHosts: ['ici.example'],
            tmdb: { enabled: true, apiKey: 'cle-actuelle' },
        });
        const before = restoredStore.getSettings();
        const { updateSettings, summary } = await restoreInto(
            restoredStore,
            backupJson({
                epgUrls: [],
                values: {
                    aSettingFromANewerVersion: true,
                    // The theme, which left the settings
                    // (3R-THEMES-RESTE-MORT-F4), in an older backup.
                    theme: 'DARK_THEME',
                    showCaptions: 'yes',
                    // The remote control's port, which left Aurora
                    // (3R-TELECOMMANDE-SUPPRIMER-F5), in an older backup.
                    remoteControlPort: 9000,
                    trustedInsecureTlsHosts: [1, 2],
                    epgUrl: 'not-a-list',
                    coverSize: 'large',
                    dashboardRails: {
                        hero: 'no',
                        continueWatching: false,
                        aRailFromANewerVersion: false,
                    },
                    tmdb: { enabled: 'yes', apiKey: '' },
                },
            })
        );

        expect(summary.errors).toEqual([]);
        expect(updateSettings).toHaveBeenCalledTimes(1);
        expect(restoredStore.getSettings()).toEqual({
            ...before,
            coverSize: 'large',
            dashboardRails: {
                ...before.dashboardRails,
                continueWatching: false,
            },
        });
        expect(restoredStore.getSettings().tmdb?.apiKey).toBe('cle-actuelle');
        expect(restoredStore.getSettings()).not.toHaveProperty('theme');
        expect(
            Object.keys(restoredStore.getSettings()).includes(
                'aSettingFromANewerVersion'
            )
        ).toBe(false);
    });

    it('keeps the current TMDB key when the file holds an empty one', async () => {
        const restoredStore = await createStore({
            tmdb: { enabled: false, apiKey: 'cle-actuelle' },
        });
        await restoreInto(
            restoredStore,
            backupJson({
                epgUrls: [],
                values: { tmdb: { enabled: true, apiKey: '' } },
            })
        );

        expect(restoredStore.getSettings().tmdb).toEqual({
            enabled: true,
            apiKey: 'cle-actuelle',
        });
    });

    // 3R-LECTEURS-P18F-2-3: a file written before holds the MPV/VLC settings.
    it('sets none of the MPV/VLC settings an older file holds, asks Electron nothing about them, and restores the rest', async () => {
        const restoredStore = await createStore({
            downloadFolder: 'C:\\Ici\\Films',
        });
        const { updateSettings, summary } = await restoreInto(
            restoredStore,
            backupJson({
                epgUrls: [],
                values: {
                    mpvPlayerPath: 'C:\\Ailleurs\\mpv.exe',
                    mpvPlayerArguments: '--volume=80',
                    mpvReuseInstance: true,
                    vlcPlayerPath: 'C:\\Ailleurs\\vlc.exe',
                    vlcPlayerArguments: '--no-video-title-show',
                    vlcReuseInstance: true,
                    coverSize: 'large',
                },
            })
        );

        expect(summary.errors).toEqual([]);
        expect(checkPlayers).not.toHaveBeenCalled();
        expect(folderExists).not.toHaveBeenCalled();
        expect(updateSettings).toHaveBeenCalledTimes(1);
        const patch = updateSettings.mock.calls[0][0];
        const settings = restoredStore.getSettings();
        for (const key of REMOVED_PLAYER_SETTINGS) {
            expect(patch).not.toHaveProperty(key);
            expect(settings).not.toHaveProperty(key);
        }
        expect(settings.coverSize).toBe('large');
        expect(settings.downloadFolder).toBe('C:\\Ici\\Films');
    });

    // 3R-SAUVEGARDE-DOSSIER-TELECHARGEMENT (Hugo, 7 Dec 2026 at 03:14).
    it('restores the download folder of the file when it exists on this PC', async () => {
        const restoredStore = await createStore({
            downloadFolder: 'C:/Ici/Films',
        });
        const { updateSettings, summary } = await restoreInto(
            restoredStore,
            backupJson({ epgUrls: [], values: { downloadFolder: 'D:/Films' } })
        );

        expect(updateSettings).toHaveBeenCalledTimes(1);
        const patch = updateSettings.mock.calls[0][0];
        expect(folderExists.mock.calls).toEqual([['D:/Films']]);
        expect(summary.errors).toEqual([]);
        expect(patch.downloadFolder).toBe('D:/Films');
        expect(restoredStore.getSettings().downloadFolder).toBe('D:/Films');
    });

    it.each<[string, FolderCheck | null, string[][]]>([
        ['says it is missing', async () => false, [['D:/Films']]],
        ['fails', () => Promise.reject(new Error('IPC down')), [['D:/Films']]],
        // `[]` by construction: a `null` check is never wired (see `bridge`).
        ['has no folder check (an older Electron)', null, []],
    ])(
        'keeps the download folder of this PC when the bridge %s, and restores the rest',
        async (_case, folder, asked) => {
            bridge(folder);
            const restoredStore = await createStore({
                downloadFolder: 'C:/Ici/Films',
            });
            const { updateSettings, summary } = await restoreInto(
                restoredStore,
                backupJson({
                    epgUrls: [],
                    values: { downloadFolder: 'D:/Films', coverSize: 'large' },
                })
            );

            expect(updateSettings).toHaveBeenCalledTimes(1);
            const patch = updateSettings.mock.calls[0][0];
            expect(summary.errors).toEqual([]);
            expect(folderExists.mock.calls).toEqual(asked);
            expect(patch).not.toHaveProperty('downloadFolder');
            expect(restoredStore.getSettings().downloadFolder).toBe(
                'C:/Ici/Films'
            );
            expect(restoredStore.getSettings().coverSize).toBe('large');
        }
    );

    it('keeps the download folder of this PC without any bridge (web), and restores the rest', async () => {
        const restoredStore = await createStore({
            downloadFolder: 'C:/Ici/Films',
        });
        window.electron = undefined as unknown as typeof window.electron;
        const { updateSettings, summary } = await restoreInto(
            restoredStore,
            backupJson({
                epgUrls: [],
                values: { downloadFolder: 'D:/Films', coverSize: 'large' },
            })
        );
        expect(summary.errors).toEqual([]);
        expect(updateSettings).toHaveBeenCalledTimes(1);
        expect(updateSettings.mock.calls[0][0]).not.toHaveProperty(
            'downloadFolder'
        );
        expect(restoredStore.getSettings().downloadFolder).toBe('C:/Ici/Films');
        expect(restoredStore.getSettings().coverSize).toBe('large');
    });

    it.each<[string, Record<string, unknown>]>([
        ['absent', {}],
        ['empty', { downloadFolder: '' }],
        ['made of spaces', { downloadFolder: '   ' }],
        ['not a text', { downloadFolder: 42 }],
        ['the same as this PC', { downloadFolder: 'C:/Ici/Films' }],
    ])(
        'keeps the download folder of this PC, without asking Electron, when the folder in the file is %s',
        async (_case, values) => {
            const restoredStore = await createStore({
                downloadFolder: 'C:/Ici/Films',
            });
            const { updateSettings, summary } = await restoreInto(
                restoredStore,
                backupJson({
                    epgUrls: [],
                    values: { ...values, coverSize: 'large' },
                })
            );

            expect(summary.errors).toEqual([]);
            expect(folderExists).not.toHaveBeenCalled();
            expect(updateSettings).toHaveBeenCalledTimes(1);
            expect(updateSettings.mock.calls[0][0]).not.toHaveProperty(
                'downloadFolder'
            );
            expect(restoredStore.getSettings().downloadFolder).toBe(
                'C:/Ici/Films'
            );
            expect(restoredStore.getSettings().coverSize).toBe('large');
        }
    );

    it('takes the folder of the last restore when two run one after the other', async () => {
        const restoredStore = await createStore({
            downloadFolder: 'C:/Ici/Films',
        });
        const first = await restoreInto(
            restoredStore,
            backupJson({ epgUrls: [], values: { downloadFolder: 'D:/A' } })
        );
        expect(first.summary.errors).toEqual([]);
        expect(restoredStore.getSettings().downloadFolder).toBe('D:/A');

        const second = await restoreInto(
            restoredStore,
            backupJson({ epgUrls: [], values: { downloadFolder: 'D:/B' } })
        );

        expect(second.summary.errors).toEqual([]);
        expect(folderExists.mock.calls).toEqual([['D:/A'], ['D:/B']]);
        expect(restoredStore.getSettings().downloadFolder).toBe('D:/B');
    });

    it('writes nothing while the download folder is still checked, then everything at once', async () => {
        let answer: (found: boolean) => void = () => undefined;
        bridge(
            () =>
                new Promise<boolean>((resolve) => {
                    answer = resolve;
                })
        );
        const restoredStore = await createStore({
            downloadFolder: 'C:/Ici/Films',
        });
        const before = restoredStore.getSettings();
        const updateSettings = jest.spyOn(restoredStore, 'updateSettings');
        const importing = createPlaylistBackupService({
            settingsStore: restoredStore,
        }).importBackup(
            backupJson({
                epgUrls: ['https://fichier.example/epg.xml'],
                values: { downloadFolder: 'D:/Films', coverSize: 'large' },
            })
        );
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(folderExists).toHaveBeenCalledTimes(1);
        expect(updateSettings).not.toHaveBeenCalled();
        expect(restoredStore.getSettings()).toEqual(before);

        answer(true);
        const summary = await importing;
        expect(summary.errors).toEqual([]);
        // The EPG addresses come in the same single write.
        expect(updateSettings).toHaveBeenCalledTimes(1);
        expect(restoredStore.getSettings()).toEqual(
            expect.objectContaining({
                downloadFolder: 'D:/Films',
                coverSize: 'large',
                epgUrl: ['https://fichier.example/epg.xml'],
            })
        );
    });

    it('joins the trusted address lists, like the EPG addresses', async () => {
        const restoredStore = await createStore({
            trustedPrivateNetworkEpgUrls: ['http://192.168.1.5/epg.xml'],
        });
        await restoreInto(
            restoredStore,
            backupJson({
                epgUrls: [],
                values: {
                    trustedPrivateNetworkEpgUrls: ['http://10.0.0.2/epg.xml'],
                },
            })
        );

        expect(
            restoredStore.getSettings().trustedPrivateNetworkEpgUrls
        ).toEqual(['http://10.0.0.2/epg.xml', 'http://192.168.1.5/epg.xml']);
    });

    it('turns a removed player into the HTML5 one', async () => {
        const restoredStore = await createStore({
            player: 'vlc' as unknown as VideoPlayer,
        });
        await restoreInto(
            restoredStore,
            backupJson({ epgUrls: [], values: { player: 'embedded-mpv' } })
        );

        expect(restoredStore.getSettings().player).toBe(
            VideoPlayer.Html5Player
        );
    });

    // 3R-SAUVEGARDE-FICHIER-FIREBASE: Electron takes it or not
    // (playlist-backup.service.firebase-connection.spec.ts); here a bridge
    // without the port.
    it('restores the settings beside a Firebase connection, without error', async () => {
        const restoredStore = await createStore(null);
        const { summary } = await restoreInto(
            restoredStore,
            backupJson(
                { epgUrls: [], values: { coverSize: 'small' } },
                { firebase: { projectId: 'aurora-essai', apiKey: 'AIza' } }
            )
        );

        expect(summary.errors).toEqual([]);
        expect(restoredStore.getSettings().coverSize).toBe('small');
    });
});
