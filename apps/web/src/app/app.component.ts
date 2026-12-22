import { startAppMenuActions } from './services/app-menu-actions';
import { startHiddenToTrayPause } from './services/hidden-to-tray-pause';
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
    EpgProgressService,
    EpgRuntimeBridgeService,
    EpgService,
} from '@iptvnator/epg/data-access';
import { isTouchPhoneAnyWay } from '@iptvnator/workspace/shell/util';
// File-level entry: the @iptvnator/ui/components barrel would put the whole
// library (channel lists, EPG, forms, date-fns) on the initial path.
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { filter, take } from 'rxjs';
import {
    DataService,
    RuntimeCapabilitiesService,
    SettingsStore,
    EpgSourceSettingsService,
} from '@iptvnator/services';
import {
    AUTO_UPDATE_PLAYLISTS,
    Language,
    Settings,
    STORE_KEY,
    createDevLogger,
    normalizeAppLanguage,
} from '@iptvnator/shared/interfaces';
import { AppDateLocaleService } from './app-date-locales';
import { getInitialLanguage } from './app-language-preference';
import { SettingsService } from './services/settings.service';
import { PlaybackKeepAwakeService } from './services/playback-keep-awake.service';
import { PlaylistOpenRequestService } from './services/playlist-open-request.service';
import { HostedMirrorIncomingService } from './services/hosted-mirror-incoming.service';
import { AppStartupStatusComponent } from './app-startup-status.component';
import { PhoneTurnBackComponent } from './phone-turn-back.component';
import { syncDocumentLanguage } from './services/document-language';
import { startGuideAgeChecks } from './services/guide-age-checks';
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
        PhoneTurnBackComponent,
        RouterOutlet,
        SourceSyncStatusComponent,
        TvCastBarComponent,
    ],
})
export class AppComponent implements OnInit {
    readonly routeReady = signal(false);
    get isElectron() {
        return this.runtime.isElectron;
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

    /**
     * Fallback for a key not translated yet: English, the reference every
     * key is written in first. The language shown is set in `ngOnInit`.
     */
    private readonly DEFAULT_LANG = Language.ENGLISH;

    constructor() {
        startAppMenuActions();
        startHiddenToTrayPause();
        syncDocumentLanguage();
        startGuideAgeChecks(
            () =>
                void this.fetchStaleEpgData(
                    this.epgSources.getFetchableSourceUrls()
                )
        );

        // Playlist files the OS asked us to open (command line argument, file
        // association) are resolved in the main process and queued there until
        // the renderer subscribes. Start listening as early as possible so a
        // first-launch file is not delayed behind app init.
        this.playlistOpenRequests.start();

        // T3 (C245 b): accounts added or changed on the phone, through the
        // PC's own server (Electron only).
        this.hostedMirrorIncoming.start();

        // Listens to the guide's imports from the start: one that fails at
        // the launch is still written in Réglages ▸ EPG, opened later.
        inject(EpgProgressService);

        // Keep the display awake while a built-in player is playing video
        // (Electron powerSaveBlocker / PWA Screen Wake Lock, issue #1095).
        this.playbackKeepAwake.start();

        effect(() => {
            const size = this.settingsStore.coverSize?.() ?? 'medium';
            document.documentElement.dataset.coverSize = size;
        });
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
        this.settingsService.syncNativeTitleBar();
        this.settingsService
            .getValueFromLocalStorage<Settings>(STORE_KEY.Settings)
            .subscribe((settings: Settings) => {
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
                    void this.fetchStaleEpgData();
                }
            });
    }

    /**
     * Fetches EPG data only for URLs that have stale or missing data.
     * Data is considered fresh if updated within the last 12 hours.
     * The playlists' own guides are read at the launch by the M3U effects.
     */
    private async fetchStaleEpgData(
        playlistGuides: string[] = []
    ): Promise<void> {
        if (!this.epgBridge.supportsImport) return;
        await this.settingsStore.loadSettings();
        const urls = [
            ...new Set([...this.settingsStore.epgUrl(), ...playlistGuides]),
        ];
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
