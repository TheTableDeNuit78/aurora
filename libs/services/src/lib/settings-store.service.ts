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
    dropRetiredSettings,
    normalizePreferredTrackLanguages,
    normalizeSettingsPatch,
    notifyTmdbKeyChange,
    playerMoveSettled,
    retireRemovedPlayer,
    settlePlayerMove,
    SettingsStorageState,
    snapshotSettings,
    TMDB_KEY_CHANGE,
} from './settings-store.defaults';
import { SettingsSaveRuns } from './settings-save-runs';

export type { SettingsStorageFailure } from './settings-store.defaults';

/**
 * This PC's own paths: a backup from another PC never sets them here. The
 * MPV/VLC paths left with those players (3R-LECTEURS-P18F-2-3).
 */
const LOCAL_ONLY_SETTINGS = ['downloadFolder'] as const;

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43: « en commençant par les
 * réglages »): each saved version handed to the backup, which keeps it in
 * the base (Electron only); never fails a save. At the window's start (C426
 * B), what it must take back: the shared settings changed on the other PC.
 */
function keepForBackup(settings: Settings, atStart?: boolean) {
    try {
        return window.electron
            ?.firebaseBackupMirrorSettings?.(settings, atStart)
            ?.catch(() => undefined);
    } catch {
        // No bridge (the web build, the tests): nothing to keep.
        return undefined;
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
        /** Saves that set a language and are still running. */
        let languageSavesRunning = 0;
        /** The language last read from or written to the base. */
        let savedLanguage: Settings['language'] | undefined;
        /**
         * The language the app opened in: the target while nothing was read
         * from or written to the base.
         */
        const openingLanguage = store.language();
        /** Settings saved on this PC (loaded, or saved since): never replaced by a backup. */
        let hasOwnSettings = false;
        /**
         * Overlapping saves: the store's EPG ends as the base's, and « not
         * saved » stays while the base lacks a save's change (failed, or
         * written over by an older save).
         */
        const saveRuns = new SettingsSaveRuns();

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
                        const storedSettings: Partial<Settings> = {
                            ...(stored as Partial<Settings>),
                        };
                        // C318 c, 3R-LECTEURS-HTML5-SEUL-F5: a removed
                        // player (MPV, VLC too) at every load, the C316 b
                        // mark set or not.
                        const movePlayer = retireRemovedPlayer(storedSettings);
                        // C514 A: a retired setting saved before is dropped
                        // (patchState ignores it anyway, but warns about it
                        // in development at every start).
                        dropRetiredSettings(storedSettings);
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
                        });
                        hasOwnSettings = true;
                        savedLanguage = store.language();
                        void keepForBackup(this.getSettings(), true)?.then(
                            (taken) => (taken ? this.takeShared(taken) : false)
                        );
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
                const languageSave = settings.language === undefined ? 0 : 1;
                languageSavesRunning += languageSave;
                const saveRun = saveRuns.start({
                    epgUrl: previousEpgUrls,
                    epgEnabled: previousEpgEnabled,
                });
                let baseEpgUrlsChanged = false;
                // Once no language save is running, the store's language is the base's
                // (the one the app opened in while nothing was read from or written to
                // the base): the screen switches only after a save, while TMDB, the age
                // ratings and the downloads read the store's language at once. Saves
                // have no queue.
                let languageSettled = false;
                const settleLanguage = () => {
                    if (languageSettled) return;
                    languageSettled = true;
                    languageSavesRunning -= languageSave;
                    if (languageSavesRunning === 0)
                        patchState(store, {
                            language: savedLanguage ?? openingLanguage,
                        });
                };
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
                    const written = saveRun.written(completeSettings);
                    baseEpgUrlsChanged = written.epgUrlsChanged;
                    patchState(store, {
                        storageFailure: written.clearsFailure ? null : 'save',
                    });
                    if (written.putBack) patchState(store, written.putBack);
                    this.applySavedTmdbKey(apiKey);
                    if (!preserveTmdbKey) notifyTmdbKeyChange();
                    hasOwnSettings = true;
                    savedLanguage = completeSettings.language;
                    settleLanguage();
                    // The backup gets what this save wrote (the language,
                    // the EPG, the TMDB switch), never what another save
                    // is still writing; the TMDB key is the one the base
                    // kept (apiKey, above).
                    void keepForBackup({
                        ...completeSettings,
                        tmdb: { ...completeSettings.tmdb, apiKey },
                    });
                } catch (error) {
                    console.error('Failed to save settings:', error);
                    settleLanguage();
                    // The in-memory patch above already applied, so without
                    // this flag the change looks saved until the next restart.
                    // No flag when the base holds the write of a save started
                    // after this one: that write holds this change. The EPG
                    // goes back to the base's once no save is running (another
                    // save's end may do it), the language once no language
                    // save is running (settleLanguage, above). An error after
                    // written() (only a settings object whose getter throws:
                    // nothing after the write throws in the app) keeps the EPG
                    // it wrote, and the EPG sources follow it at the next
                    // start only; a getter on epgUrl or epgEnabled throws
                    // inside written(), before it notes the write: the EPG of
                    // before comes back, as for a failed save; when this was
                    // an older save writing over a newer one, that loss then
                    // goes unflagged.
                    const failed = saveRun.failed();
                    if (failed.flagged)
                        patchState(store, { storageFailure: 'save' });
                    if (failed.putBack) patchState(store, failed.putBack);
                    throw error;
                }
                // Failed writes cannot retire an earlier committed preference.
                const epgSave = ++epgSaveRevision;
                committedEpgUrls = completeSettings.epgUrl;
                const enableEpg = completeSettings.epgEnabled !== false;
                const wasEpgEnabled = epgPreferences.enabled();
                if (!enableEpg) await epgPreferences.apply(false);
                if (
                    baseEpgUrlsChanged ||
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
                // C426 B: this PC's own stay, but those both PCs share.
                if (hasOwnSettings) return this.takeShared(restored);
                if (
                    typeof restored !== 'object' ||
                    restored === null ||
                    Array.isArray(restored)
                ) {
                    return false;
                }
                const patch: Record<string, unknown> = { ...restored };
                for (const name of LOCAL_ONLY_SETTINGS) delete patch[name];
                // C316 b, C318 c, 3R-LECTEURS-HTML5-SEUL-F5: a backup's
                // removed player comes back as HTML5; C514 A: its retired
                // settings stay behind, and nothing left, nothing written.
                retireRemovedPlayer(patch);
                dropRetiredSettings(patch);
                if (Object.keys(patch).length === 0) return false;
                await this.updateSettings(patch as Partial<Settings>);
                await window.electron
                    ?.updateSettings?.(this.getSettings())
                    ?.catch(() => undefined);
                return true;
            },

            /** C426 B: the shared settings read back, taken (`settings-shared.ts`). */
            takeShared(restored: unknown): Promise<boolean> {
                return this.loadSettings()
                    .then(() => import('./settings-shared'))
                    .then((m) => m.takeSharedSettings(this, restored))
                    .catch(() => false);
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
