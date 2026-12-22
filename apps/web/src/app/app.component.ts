import { startAppMenuActions } from './services/app-menu-actions';
import { startHiddenToTrayPause } from './services/hidden-to-tray-pause';
import { startLiveChannelCheck } from './services/live-channel-check';
import {
    Component,
    effect,
    inject,
    OnInit,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { Actions, ofType } from '@ngrx/effects';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import {
    EpgRuntimeBridgeService,
    EpgService,
} from '@iptvnator/epg/data-access';
import {
    isTouchPhoneAnyWay,
    WorkspaceModalCoverService,
    WORKSPACE_SHELL_ACTIONS,
} from '@iptvnator/workspace/shell/util';
import { EpgProgressPanelComponent } from '@iptvnator/ui/epg/progress-panel';
// File-level entry: the @iptvnator/ui/components barrel would put the whole
// library (channel lists, EPG, forms, date-fns) on the initial path.
import { WindowControlsComponent } from '@iptvnator/ui/components/window-controls';
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { filter, take } from 'rxjs';
import {
    DataService,
    RuntimeCapabilitiesService,
    SettingsStore,
    EpgSourceSettingsService,
} from '@iptvnator/services';
import {
    AURORA_THEME_ADOPTED_KEY,
    AUTO_UPDATE_PLAYLISTS,
    DEFAULT_THEME,
    Language,
    Settings,
    STORE_KEY,
    adoptAuroraTheme,
    createDevLogger,
    normalizeAppLanguage,
} from '@iptvnator/shared/interfaces';
import { AppDateLocaleService } from './app-date-locales';
import { getInitialLanguage } from './app-language-preference';
import { SettingsService } from './services/settings.service';
import { PlaybackKeepAwakeService } from './services/playback-keep-awake.service';
import { PlaylistOpenRequestService } from './services/playlist-open-request.service';
import { HostedMirrorIncomingService } from './services/hosted-mirror-incoming.service';
import { AppUpdateNotificationPanelComponent } from './app-update-notification-panel.component';
import { AppStartupStatusComponent } from './app-startup-status.component';
import { PhoneTurnBackComponent } from './phone-turn-back.component';
import { syncDocumentLanguage } from './services/document-language';
import { SourceSyncStatusComponent } from './source-sync-status.component';
import { TvCastBarComponent } from './tv-cast-bar.component';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';

const debugAppComponent = createDevLogger('AppComponent');

@Component({
    selector: 'app-root',
    templateUrl: './app.component.html',
    styles: `
        :host {
            display: flex;
            flex-direction: column;
            height: 100%;
        }
        .app-viewport {
            flex: 1;
            min-height: 0;
            overflow: auto;
        }
        .app-route {
            height: 100%;
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        AppStartupStatusComponent,
        AppUpdateNotificationPanelComponent,
        EpgProgressPanelComponent,
        PhoneTurnBackComponent,
        RouterOutlet,
        WindowControlsComponent,
        SourceSyncStatusComponent,
        TvCastBarComponent,
    ],
})
export class AppComponent implements OnInit {
    readonly routeReady = signal(false);
    get isElectron() {
        return this.runtime.isElectron;
    }
    get usesCustomWindowControls() {
        return this.runtime.usesCustomWindowControls;
    }
    /**
     * The TV's bar: in the desktop app, and on the phone joined to the PC,
     * which reaches the TV through the PC (C249 b). Known before the start.
     */
    get showsTvBar() {
        return this.runtime.isElectron || !!sourceConnection()?.instanceId;
    }
    /**
     * 3R-TEL-VERTICAL-F5: a phone, upright or on its side, read once: only a
     * phone fetches the veil that asks to stand it up again.
     */
    readonly isPhone = isTouchPhoneAnyWay();
    private actions$ = inject(Actions);
    private dataService = inject(DataService);
    private readonly dateLocales = inject(AppDateLocaleService);
    private epgBridge = inject(EpgRuntimeBridgeService);
    private epgService = inject(EpgService);
    private router = inject(Router);
    private store = inject(Store);
    private translate = inject(TranslateService);
    private settingsService = inject(SettingsService);
    private settingsStore = inject(SettingsStore);
    private readonly epgSources = inject(EpgSourceSettingsService);
    private playbackKeepAwake = inject(PlaybackKeepAwakeService);
    private playlistOpenRequests = inject(PlaylistOpenRequestService);
    private hostedMirrorIncoming = inject(HostedMirrorIncomingService);
    private runtime = inject(RuntimeCapabilitiesService);
    private readonly workspaceShellActions = inject(WORKSPACE_SHELL_ACTIONS);
    private readonly modalCover = inject(WorkspaceModalCoverService);

    /**
     * Fallback for a key not translated yet: English, the reference every
     * key is written in first. The language shown is set in `ngOnInit`.
     */
    private readonly DEFAULT_LANG = Language.ENGLISH;

    constructor() {
        startAppMenuActions();
        startHiddenToTrayPause();
        startLiveChannelCheck();
        syncDocumentLanguage();

        // Body-level class (like 'dark-theme') so layout adjustments also
        // reach content rendered outside app-root, e.g. cdk-overlay content.
        if (this.runtime.usesCustomWindowControls) {
            document.body.classList.add('frameless-platform');
        }

        // Playlist files the OS asked us to open (command line argument, file
        // association, macOS `open-file`) are resolved in the main process and
        // queued there until the renderer subscribes. Start listening as early
        // as possible so a first-launch file is not delayed behind app init.
        this.playlistOpenRequests.start();

        // T3 (C245 b): accounts added or changed on the phone, through the
        // PC's own server (Electron only).
        this.hostedMirrorIncoming.start();

        // Keep the display awake while a built-in player is playing video
        // (Electron powerSaveBlocker / PWA Screen Wake Lock, issue #1095).
        this.playbackKeepAwake.start();

        effect(() => {
            const size = this.settingsStore.coverSize?.() ?? 'medium';
            document.documentElement.dataset.coverSize = size;
        });

        if (this.runtime.isElectron) {
            document.addEventListener('keydown', (event) => {
                if (event.ctrlKey || event.metaKey) {
                    // While the phone context drawer or the loading screen is
                    // modal, workspace shortcuts must not navigate away behind
                    // it — same gate as Ctrl/Cmd+F, Ctrl/Cmd+K, and the
                    // shortcuts dialog (`WorkspaceModalCoverService`).
                    if (this.modalCover.covered()) {
                        return;
                    }
                    if (event.key === 'r') {
                        event.preventDefault();
                        this.workspaceShellActions.openGlobalRecent();
                    }
                }
            });
        }
    }

    ngOnInit() {
        this.store.dispatch(PlaylistActions.loadPlaylists());
        this.translate.setDefaultLang(this.DEFAULT_LANG);
        // Show the remembered language (French on a first start, choice
        // C33 A) right away instead of the English fallback while the saved
        // settings load; their language, read next, wins if it differs.
        void this.dateLocales.use(getInitialLanguage());

        this.initSettings();
        this.triggerAutoUpdatePlaylists();
    }

    /**
     * Reads the settings object from local storage and initializes the
     * application based on them
     */
    initSettings(): void {
        this.settingsService
            .getValueFromLocalStorage<Settings>(STORE_KEY.Settings)
            .subscribe((settings: Settings) => {
                const auroraThemeAdopted = this.markAuroraThemeAdopted();
                if (settings && Object.keys(settings).length > 0) {
                    // No need to send settings to Electron on init
                    // Settings are stored in IndexedDB and loaded by the settings store
                    // Electron's own copy follows each save in the settings component

                    const resolvedLang = normalizeAppLanguage(
                        settings.language
                    );
                    // The switch re-renders every date with the new locale;
                    // its data is a lazy chunk that must be registered first.
                    void this.dateLocales.use(resolvedLang);
                    if (this.epgBridge.supportsImport)
                        void this.fetchStaleEpgData();

                    if (settings.theme) {
                        const theme = adoptAuroraTheme(
                            settings.theme,
                            auroraThemeAdopted
                        );
                        this.settingsService.changeTheme(theme);
                        if (theme !== settings.theme) {
                            // Saved, so the settings page and the next start agree.
                            void this.settingsStore
                                .loadSettings()
                                .then(() =>
                                    this.settingsStore.updateSettings({ theme })
                                )
                                .catch((error) =>
                                    console.warn(
                                        'Could not save the Aurora theme.',
                                        error
                                    )
                                );
                        }
                    } else {
                        this.detectDarkMode();
                    }
                } else {
                    this.detectDarkMode();
                }
            });
    }

    /**
     * Applies the default theme (Aurora, `DEFAULT_THEME`) when no explicit
     * theme is set
     */
    detectDarkMode(): void {
        this.settingsService.changeTheme(DEFAULT_THEME);
    }

    /**
     * Whether an earlier start already offered the Aurora preset, recorded for
     * the next one. Until then a saved System is IPTVnator's former default,
     * not a choice (`adoptAuroraTheme`). Without storage nothing is switched.
     */
    private markAuroraThemeAdopted(): boolean {
        try {
            const adopted =
                localStorage.getItem(AURORA_THEME_ADOPTED_KEY) === '1';
            localStorage.setItem(AURORA_THEME_ADOPTED_KEY, '1');
            return adopted;
        } catch {
            return true;
        }
    }

    /**
     * Navigate to the specified route
     * @param route route to navigate to
     */
    navigateToRoute(route: string) {
        this.router.navigateByUrl(route);
    }

    /**
     * Fetches EPG data only for URLs that have stale or missing data.
     * Data is considered fresh if updated within the last 12 hours.
     */
    private async fetchStaleEpgData(): Promise<void> {
        await this.settingsStore.loadSettings();
        const urls = this.settingsStore.epgUrl();
        if (urls.length === 0) return;

        const revision = this.epgSources.revision();
        const fetchCurrentSources = async (sources: string[]) => {
            await this.epgSources.waitForReconciliation();
            this.epgService.fetchEpg(
                this.epgSources.retainCurrentSources(sources, revision)
            );
        };
        if (!this.epgBridge.supportsSourceFreshness) {
            await fetchCurrentSources(urls);
            return;
        }

        try {
            const result = await this.epgBridge.checkFreshness(urls, 12);

            if (!result) {
                await fetchCurrentSources(urls);
                return;
            }

            // Fresh sources are skipped in silence: a launch with nothing to
            // fetch says nothing (C387 A, Hugo, 7 Dec 2026 at 16:32: « je veux
            // pas la notif à chaque fois »).
            if (result.freshUrls.length > 0) {
                debugAppComponent(
                    `EPG: ${result.freshUrls.length} source(s) already fresh, skipping fetch`
                );
            }

            if (result.staleUrls.length > 0) {
                debugAppComponent(
                    `EPG: Fetching ${result.staleUrls.length} stale source(s)`
                );
                await fetchCurrentSources(result.staleUrls);
            }
        } catch (error) {
            console.error('Error checking EPG freshness, fetching all:', error);
            // Fallback: fetch all URLs if freshness check fails
            await fetchCurrentSources(urls);
        }
    }

    /**
     * Triggers auto-update for playlists that have autoRefresh enabled
     */
    private triggerAutoUpdatePlaylists(): void {
        // Wait for playlists to be loaded successfully
        this.actions$
            .pipe(
                ofType(PlaylistActions.loadPlaylistsSuccess),
                take(1) // Only trigger once on app startup
            )
            .subscribe(() => {
                // Get all playlists from store
                this.store
                    .select(selectAllPlaylistsMeta)
                    .pipe(
                        take(1),
                        filter((playlists) => playlists.length > 0)
                    )
                    .subscribe((playlists) => {
                        // Filter playlists with autoRefresh enabled
                        const playlistsToUpdate = playlists.filter(
                            (playlist) => playlist.autoRefresh === true
                        );

                        // Trigger auto-update if there are playlists to update
                        if (playlistsToUpdate.length > 0) {
                            debugAppComponent(
                                `Auto-updating ${playlistsToUpdate.length} playlist(s) on startup`
                            );
                            this.dataService.sendIpcEvent(
                                AUTO_UPDATE_PLAYLISTS,
                                playlistsToUpdate
                            );
                        }
                    });
            });
    }
}
