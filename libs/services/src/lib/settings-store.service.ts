import {
    EpgSourceSettingsService,
    epgSourceUrlsChanged,
    normalizeEpgSourceUrls,
} from './epg-source-settings.service';
import { resolveDefaultOnSettings } from './settings-opt-out.util';
import { readPreferredLanguage } from './app-language-hint';
import { computed, DestroyRef, inject } from '@angular/core';
import { EpgPreferencesService } from './epg-preferences.service';
import {
    getState,
    patchState,
    signalStore,
    withComputed,
    withHooks,
    withMethods,
    withState,
} from '@ngrx/signals';
import { StorageMap } from '@ngx-pwa/local-storage';
import { firstValueFrom } from 'rxjs';
import {
    DEFAULT_TMDB_SETTINGS,
    ElectronBridgeTrustOptions,
    EpgViewMode,
    Settings,
    STORE_KEY,
    VideoPlayer,
    normalizeAppLanguage,
    normalizeTheme,
    normalizeEpgOffsetMinutes,
    normalizeDashboardRailsSettings,
} from '@iptvnator/shared/interfaces';

import {
    DEFAULT_SETTINGS,
    isRemovedPlayer,
    normalizePreferredTrackLanguages,
    normalizeSettingsPatch,
    notifyTmdbKeyChange,
    playerMoveSettled,
    settlePlayerMove,
    SettingsStorageState,
    snapshotSettings,
    TMDB_KEY_CHANGE,
} from './settings-store.defaults';

export type { SettingsStorageFailure } from './settings-store.defaults';

/** This PC's own paths: a backup from another PC never sets them here. */
const LOCAL_ONLY_SETTINGS = [
    'mpvPlayerPath',
    'vlcPlayerPath',
    'downloadFolder',
] as const;

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43: « en commençant par les
 * réglages »): each saved version handed to the backup, which keeps it in
 * the base (Electron only); never waited for, never fails a save.
 */
function keepForBackup(settings: Settings): void {
    try {
        void window.electron
            ?.firebaseBackupMirrorSettings?.(settings)
            ?.catch(() => undefined);
    } catch {
        // No bridge (the web build, the tests): nothing to keep.
    }
}

export const SettingsStore = signalStore(
    { providedIn: 'root' },
    // With nothing saved (a first start, or settings that failed to load)
    // the store holds the language already on screen, read from the
    // cold-start hint, so saving the form never switches it unasked.
    withState<Settings>(() => ({
        ...DEFAULT_SETTINGS,
        language: readPreferredLanguage(),
    })),
    withState<SettingsStorageState>({
        storageFailure: null,
        savedTmdbApiKey: undefined,
    }),
    withComputed((store) => ({
        /**
         * Live EPG panel layout with the `'timeline'` default applied — the
         * single source of truth for the four live hosts, so the fallback is
         * not duplicated per call-site.
         */
        resolvedEpgViewMode: computed<EpgViewMode>(
            () => store.epgViewMode?.() ?? 'timeline'
        ),
        resolvedEpgOffsetMinutes: computed(() =>
            normalizeEpgOffsetMinutes(store.epgOffsetMinutes?.())
        ),
    })),
    withMethods((store, storage = inject(StorageMap)) => {
        const epgSources = inject(EpgSourceSettingsService);
        const epgPreferences = inject(EpgPreferencesService);
        let settingsLoadPromise: Promise<void> | undefined;
        let tmdbKeyRevision = 0;
        let epgSaveRevision = 0;
        let committedEpgUrls: Settings['epgUrl'];
        /** Settings saved on this PC (loaded, or saved since): never replaced by a backup. */
        let hasOwnSettings = false;

        return {
            loadSettings() {
                if (settingsLoadPromise) {
                    return settingsLoadPromise;
                }

                epgPreferences.beginLoad();
                /** C316 b, C318 c: a retired player saved before, moved by this load. */
                let movedPlayer = false;
                settingsLoadPromise = (async () => {
                    const stored = await firstValueFrom(
                        storage.get(STORE_KEY.Settings)
                    );
                    patchState(store, { storageFailure: null });
                    const moveSettled = playerMoveSettled();
                    if (stored) {
                        const storedSettings = stored as Partial<Settings>;
                        // C318 c: a saved ArtPlayer, Video.js or embedded
                        // MPV, removed, at every load, the C316 b mark set
                        // or not.
                        const movePlayer = isRemovedPlayer(
                            storedSettings.player
                        );
                        patchState(store, {
                            ...DEFAULT_SETTINGS,
                            ...storedSettings,
                            epgUrl: normalizeEpgSourceUrls(
                                storedSettings.epgUrl
                            ),
                            language: normalizeAppLanguage(
                                storedSettings.language
                            ),
                            theme: normalizeTheme(storedSettings.theme),
                            epgOffsetMinutes: normalizeEpgOffsetMinutes(
                                storedSettings.epgOffsetMinutes
                            ),
                            ...resolveDefaultOnSettings(storedSettings),
                            ...normalizePreferredTrackLanguages(storedSettings),
                            dashboardRails: normalizeDashboardRailsSettings(
                                storedSettings.dashboardRails
                            ),
                            ...(movePlayer
                                ? { player: VideoPlayer.Html5Player }
                                : {}),
                        });
                        hasOwnSettings = true;
                        keepForBackup(this.getSettings());
                        movedPlayer = movePlayer;
                        if (!movePlayer && !moveSettled) settlePlayerMove();
                    } else {
                        // C316 b: nothing saved before, nothing to move.
                        if (!moveSettled) settlePlayerMove();
                        // A new PC: the settings a backup read back, if any.
                        void this.readRestoredSettings();
                    }
                    await epgSources
                        .synchronize(
                            this.getSettings().epgUrl,
                            this.getSettings().epgEnabled !== false
                        )
                        .catch((error) => {
                            console.warn(
                                'Could not reconcile cached EPG sources on startup.',
                                error
                            );
                        });
                })()
                    .catch((error) => {
                        settingsLoadPromise = undefined;
                        console.error('Failed to load settings:', error);
                        // Keep default settings if loading fails, but remember
                        // that they are defaults-by-failure rather than by choice
                        // so the settings UI can warn about it.
                        patchState(store, { storageFailure: 'load' });
                    })
                    .finally(() =>
                        epgPreferences.apply(store.epgEnabled?.() !== false)
                    );
                // C316 b: saved once the load is over, so the M3U player's own
                // read of the storage agrees; marked only once saved (a failed
                // save moves next time).
                void settingsLoadPromise
                    .then(async () => {
                        if (!movedPlayer) return;
                        await this.updateSettings({
                            player: VideoPlayer.Html5Player,
                        });
                        settlePlayerMove();
                    })
                    .catch((error: unknown) =>
                        console.warn('Could not save the HTML5 player.', error)
                    );

                return settingsLoadPromise;
            },

            async updateSettings(
                settings: Partial<Settings>,
                options: { retryEpgCleanup?: boolean } = {}
            ) {
                const previousEpgUrls = store.epgUrl();
                const previousEpgEnabled = store.epgEnabled?.();
                patchState(store, {
                    ...normalizeSettingsPatch(settings),
                    ...(settings.tmdb && {
                        tmdb: { ...store.tmdb?.(), ...settings.tmdb },
                    }),
                });
                // Save the complete settings object, not just the partial update
                const completeSettings = this.getSettings();
                try {
                    const preserveTmdbKey = settings.tmdb?.apiKey === undefined;
                    let apiKey = completeSettings.tmdb?.apiKey ?? '';
                    if (storage.backingEngine === 'indexedDB') {
                        const { writeSettings } =
                            await import('./settings-storage');
                        apiKey = await writeSettings(
                            storage,
                            completeSettings,
                            preserveTmdbKey
                        );
                    } else {
                        await firstValueFrom(
                            storage.set(STORE_KEY.Settings, completeSettings)
                        );
                    }
                    this.applySavedTmdbKey(apiKey);
                    if (!preserveTmdbKey) notifyTmdbKeyChange();
                    patchState(store, { storageFailure: null });
                    hasOwnSettings = true;
                    keepForBackup(this.getSettings());
                } catch (error) {
                    console.error('Failed to save settings:', error);
                    // The in-memory patch above already applied, so without
                    // this flag the change looks saved until the next restart.
                    patchState(store, {
                        storageFailure: 'save',
                        epgUrl: previousEpgUrls,
                        epgEnabled: previousEpgEnabled,
                    });
                    throw error;
                }
                // Failed writes cannot retire an earlier committed preference.
                const epgSave = ++epgSaveRevision;
                committedEpgUrls = completeSettings.epgUrl;
                const enableEpg = completeSettings.epgEnabled !== false;
                const wasEpgEnabled = epgPreferences.enabled();
                if (!enableEpg) await epgPreferences.apply(false);
                if (
                    epgSourceUrlsChanged(previousEpgUrls, settings.epgUrl) ||
                    options.retryEpgCleanup ||
                    (enableEpg && !wasEpgEnabled)
                ) {
                    // A native acknowledgement may arrive after a newer save.
                    await epgSources.synchronize(committedEpgUrls);
                }
                if (enableEpg && epgSave === epgSaveRevision)
                    await epgPreferences.apply(true);
            },

            applySavedTmdbKey(apiKey: string): void {
                tmdbKeyRevision++;
                patchState(store, {
                    savedTmdbApiKey: apiKey,
                    tmdb: {
                        ...(store.tmdb?.() ?? DEFAULT_TMDB_SETTINGS),
                        apiKey,
                    },
                });
            },

            async refreshSavedTmdbKey(): Promise<void> {
                const revision = ++tmdbKeyRevision;
                const saved = (await firstValueFrom(
                    storage.get(STORE_KEY.Settings)
                )) as Partial<Settings> | undefined;
                const key = saved?.tmdb?.apiKey;
                if (revision === tmdbKeyRevision)
                    this.applySavedTmdbKey(typeof key === 'string' ? key : '');
            },

            async saveTransferredTmdbKey(
                apiKey: string,
                expectedKey: string,
                isCurrent: () => boolean
            ): Promise<boolean> {
                const { writeTransferredTmdbKey } =
                    await import('./settings-storage');
                const saved = await writeTransferredTmdbKey(
                    storage,
                    apiKey,
                    expectedKey,
                    isCurrent
                );
                if (saved) this.applySavedTmdbKey(apiKey);
                else if (isCurrent())
                    await this.refreshSavedTmdbKey().catch(() => undefined);
                return saved;
            },

            getSettings() {
                return snapshotSettings(getState(store));
            },

            /**
             * The settings read back from the backup (T3: only on a PC that
             * has none of its own — never over what this PC saved), saved
             * here and handed to the main process like a form save; this
             * PC's own paths are never taken from another PC. True when
             * applied.
             */
            async applyRestoredSettings(restored: unknown): Promise<boolean> {
                await this.loadSettings();
                if (
                    hasOwnSettings ||
                    typeof restored !== 'object' ||
                    restored === null ||
                    Array.isArray(restored)
                ) {
                    return false;
                }
                const patch: Record<string, unknown> = { ...restored };
                for (const name of LOCAL_ONLY_SETTINGS) delete patch[name];
                if (Object.keys(patch).length === 0) return false;
                // C316 b, C318 c: a backup's Video.js, ArtPlayer or embedded
                // MPV comes back as HTML5.
                if (isRemovedPlayer(patch['player']))
                    patch['player'] = VideoPlayer.Html5Player;
                await this.updateSettings(patch as Partial<Settings>);
                await window.electron
                    ?.updateSettings?.(this.getSettings())
                    ?.catch(() => undefined);
                return true;
            },

            /** Those the base kept, asked once by a PC with none of its own. */
            async readRestoredSettings(): Promise<boolean> {
                let restored: unknown;
                try {
                    restored =
                        await window.electron?.firebaseBackupReadSettings?.();
                } catch {
                    return false;
                }
                return this.applyRestoredSettings(restored).catch(() => false);
            },

            getDownloadFolder() {
                return (
                    store.downloadFolder?.() ?? DEFAULT_SETTINGS.downloadFolder
                );
            },

            getTrustOptions(): ElectronBridgeTrustOptions {
                const settings = this.getSettings();
                return {
                    trustedPrivateNetworkEpgUrls:
                        settings.trustedPrivateNetworkEpgUrls ?? [],
                    trustedInsecureTlsHosts:
                        settings.trustedInsecureTlsHosts ?? [],
                };
            },

            getPlayer() {
                return store.player();
            },

            /** The in-app player: since C318 c, the HTML5 one only. */
            isEmbeddedPlayer() {
                return store.player() === VideoPlayer.Html5Player;
            },
        };
    }),
    withHooks({
        onInit(store) {
            store.loadSettings();
            const refresh = (event: StorageEvent) => {
                if (event.key === TMDB_KEY_CHANGE && event.newValue !== null)
                    void store.refreshSavedTmdbKey().catch(() => undefined);
            };
            globalThis.addEventListener?.('storage', refresh);
            // 3R-FIREBASE-TOUT-PETIT: the settings a new PC reads back.
            let stopRestored: (() => void) | undefined;
            try {
                stopRestored =
                    globalThis.window?.electron?.onFirebaseBackupSettingsRestored?.(
                        (restored) =>
                            void store
                                .applyRestoredSettings(restored)
                                .catch(() => undefined)
                    );
            } catch {
                stopRestored = undefined;
            }
            inject(DestroyRef).onDestroy(() => {
                globalThis.removeEventListener?.('storage', refresh);
                stopRestored?.();
            });
        },
    })
);
