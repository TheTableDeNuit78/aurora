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
    Theme,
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
type PlayerCheck = { mpv: boolean | null; vlc: boolean | null };
type FolderCheck = NonNullable<
    NonNullable<typeof window.electron>['downloadsFolderExists']
>;
type PlayersCheck = NonNullable<
    NonNullable<typeof window.electron>['getExternalPlayerAvailability']
>;

const TMDB_KEY = 'tmdb-cle-de-l-essai';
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
    streamFormat: StreamFormat.M3u8StreamFormat,
    language: Language.ENGLISH,
    startupBehavior: StartupBehavior.RestoreLastView,
    startupWindowMode: 'maximized',
    xtreamUpdatePeriod: '6h',
    updateChannel: 'nightly',
    theme: Theme.DarkTheme,
    mpvPlayerPath: 'C:\\Outils\\mpv\\mpv.exe',
    mpvPlayerArguments: '--volume=80',
    vlcPlayerPath: 'C:\\Outils\\VLC\\vlc.exe',
    vlcPlayerArguments: '--no-video-title-show',
    downloadFolder: 'D:\\Films',
    coverSize: 'large',
    epgViewMode: 'list',
    ageRatingCountry: 'gb',
    tmdb: { enabled: true, apiKey: TMDB_KEY },
    playerKeyBindings: { 'play-pause': 'KeyK' },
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
    let checkPlayers: jest.Mock<
        ReturnType<PlayersCheck>,
        Parameters<PlayersCheck>
    >;
    let folderExists: jest.Mock<
        ReturnType<FolderCheck>,
        Parameters<FolderCheck>
    >;

    /**
     * `folder`: Electron's answer on the download folder; `null`: a bridge
     * without `downloadsFolderExists` (an older Electron).
     */
    function bridge(
        check: PlayersCheck,
        folder: FolderCheck | null = async () => true
    ): void {
        checkPlayers = jest.fn<
            ReturnType<PlayersCheck>,
            Parameters<PlayersCheck>
        >(check);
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
        };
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
        bridge(async () => ({ mpv: true, vlc: true }));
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
        // but the theme, which always opens in Aurora (C99 A, `normalizeTheme`),
        // and the player, HTML5 the only one (3R-LECTEURS-HTML5-SEUL-F5).
        for (const key of Object.keys(DEFAULT_SETTINGS)) {
            if (key === 'theme' || key === 'player') continue;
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
        // The player paths and the download folder are checked, found here.
        expect(restoredStore.getSettings()).toEqual({
            ...defaults,
            ...exportedSettings,
        });
        expect(restoredStore.getSettings().tmdb?.apiKey).toBe(TMDB_KEY);
        expect(updateSettings).toHaveBeenCalledTimes(1);
        expect(checkPlayers).toHaveBeenCalledTimes(1);
        expect(checkPlayers).toHaveBeenCalledWith({
            mpv: exportedSettings.mpvPlayerPath,
            vlc: exportedSettings.vlcPlayerPath,
        });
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
            theme: Theme.LightTheme,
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

    it('ignores an unknown setting and a value of the wrong type, keeping the current one', async () => {
        const restoredStore = await createStore({
            theme: Theme.LightTheme,
            showCaptions: true,
            remoteControlPort: 9000,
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
                    theme: 42,
                    showCaptions: 'yes',
                    remoteControlPort: null,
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

    it('keeps the paths of this PC that the file names but this PC lacks', async () => {
        bridge(
            async () => ({ mpv: false, vlc: null }),
            async () => false
        );
        const here = {
            mpvPlayerPath: 'C:\\Ici\\mpv.exe',
            vlcPlayerPath: 'C:\\Ici\\vlc.exe',
            downloadFolder: 'C:\\Ici\\Films',
        };
        const restoredStore = await createStore(here);
        await restoreInto(
            restoredStore,
            backupJson({
                epgUrls: [],
                values: {
                    mpvPlayerPath: 'C:\\Ailleurs\\mpv.exe',
                    vlcPlayerPath: 'C:\\Ailleurs\\vlc.exe',
                    downloadFolder: 'D:\\Ailleurs',
                    showCaptions: true,
                },
            })
        );

        expect(checkPlayers.mock.calls).toEqual([
            [{ mpv: 'C:\\Ailleurs\\mpv.exe', vlc: 'C:\\Ailleurs\\vlc.exe' }],
        ]);
        expect(folderExists.mock.calls).toEqual([['D:\\Ailleurs']]);
        expect(restoredStore.getSettings()).toEqual(
            expect.objectContaining({ ...here, showCaptions: true })
        );
    });

    it('keeps the player paths, and restores the rest (the found download folder too), when the player check fails', async () => {
        bridge(() => Promise.reject(new Error('IPC down')));
        const restoredStore = await createStore({
            mpvPlayerPath: 'C:\\Ici\\mpv.exe',
            downloadFolder: 'C:\\Ici\\Films',
        });
        const { summary } = await restoreInto(
            restoredStore,
            backupJson({
                epgUrls: [],
                values: {
                    mpvPlayerPath: 'C:\\Ailleurs\\mpv.exe',
                    downloadFolder: 'D:\\Ailleurs',
                    coverSize: 'small',
                },
            })
        );

        expect(summary.errors).toEqual([]);
        // The player check did run, and its failure kept this PC's path.
        expect(checkPlayers.mock.calls).toEqual([
            [{ mpv: 'C:\\Ailleurs\\mpv.exe' }],
        ]);
        // The download folder has its own check: found, it is restored.
        expect(folderExists.mock.calls).toEqual([['D:\\Ailleurs']]);
        expect(restoredStore.getSettings()).toEqual(
            expect.objectContaining({
                mpvPlayerPath: 'C:\\Ici\\mpv.exe',
                downloadFolder: 'D:\\Ailleurs',
                coverSize: 'small',
            })
        );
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
        // No player path in the file: Electron is not asked about players.
        expect(checkPlayers).not.toHaveBeenCalled();
    });

    it.each<[string, FolderCheck | null, string[][]]>([
        ['says it is missing', async () => false, [['D:/Films']]],
        ['fails', () => Promise.reject(new Error('IPC down')), [['D:/Films']]],
        // `[]` by construction: a `null` check is never wired (see `bridge`).
        ['has no folder check (an older Electron)', null, []],
    ])(
        'keeps the download folder of this PC when the bridge %s, and restores the rest',
        async (_case, folder, asked) => {
            bridge(async () => ({ mpv: true, vlc: true }), folder);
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
            async () => ({ mpv: true, vlc: true }),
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
                epgUrls: [],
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
        expect(updateSettings).toHaveBeenCalledTimes(1);
        expect(restoredStore.getSettings()).toEqual(
            expect.objectContaining({
                downloadFolder: 'D:/Films',
                coverSize: 'large',
            })
        );
    });

    it('asks for the download folder and the players at the same time', async () => {
        let answerFolder: (found: boolean) => void = () => undefined;
        let answerPlayers: (found: PlayerCheck) => void = () => undefined;
        bridge(
            () =>
                new Promise<PlayerCheck>((resolve) => {
                    answerPlayers = resolve;
                }),
            () =>
                new Promise<boolean>((resolve) => {
                    answerFolder = resolve;
                })
        );
        const restoredStore = await createStore({
            downloadFolder: 'C:/Ici/Films',
        });
        const importing = createPlaylistBackupService({
            settingsStore: restoredStore,
        }).importBackup(
            backupJson({
                epgUrls: [],
                values: {
                    downloadFolder: 'D:/Films',
                    mpvPlayerPath: 'C:\\Ailleurs\\mpv.exe',
                },
            })
        );
        await new Promise((resolve) => setTimeout(resolve, 0));

        // Neither has answered yet: both were asked at once.
        expect(folderExists).toHaveBeenCalledTimes(1);
        expect(checkPlayers).toHaveBeenCalledTimes(1);
        expect(folderExists).toHaveBeenCalledWith('D:/Films');
        expect(checkPlayers).toHaveBeenCalledWith({
            mpv: 'C:\\Ailleurs\\mpv.exe',
        });

        answerPlayers({ mpv: true, vlc: true });
        answerFolder(true);
        const summary = await importing;
        expect(summary.errors).toEqual([]);
        expect(restoredStore.getSettings()).toEqual(
            expect.objectContaining({
                downloadFolder: 'D:/Films',
                mpvPlayerPath: 'C:\\Ailleurs\\mpv.exe',
            })
        );
    });

    it('writes nothing while the restore is still checking, then everything at once', async () => {
        let answer: (found: PlayerCheck) => void = () => undefined;
        bridge(
            () =>
                new Promise<PlayerCheck>((resolve) => {
                    answer = resolve;
                })
        );
        const restoredStore = await createStore(null);
        const before = restoredStore.getSettings();
        const updateSettings = jest.spyOn(restoredStore, 'updateSettings');
        const importing = createPlaylistBackupService({
            settingsStore: restoredStore,
        }).importBackup(
            backupJson({
                epgUrls: ['https://fichier.example/epg.xml'],
                values: {
                    coverSize: 'large',
                    mpvPlayerPath: 'C:\\Ailleurs\\mpv.exe',
                },
            })
        );
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(checkPlayers).toHaveBeenCalledTimes(1);
        expect(updateSettings).not.toHaveBeenCalled();
        expect(restoredStore.getSettings()).toEqual(before);

        answer({ mpv: true, vlc: null });
        await importing;
        expect(updateSettings).toHaveBeenCalledTimes(1);
        expect(restoredStore.getSettings()).toEqual(
            expect.objectContaining({
                coverSize: 'large',
                mpvPlayerPath: 'C:\\Ailleurs\\mpv.exe',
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
        const restoredStore = await createStore({ player: VideoPlayer.VLC });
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
