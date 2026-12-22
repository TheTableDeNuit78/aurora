import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    signal,
    untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActionsSubject } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { PlaylistRefreshActionService } from '@iptvnator/playlist/shared/ui';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    RuntimeCapabilitiesService,
    injectTranslationTick,
} from '@iptvnator/services';
import { filter } from 'rxjs';
import {
    AURORA_LOADING_SCREEN_DELAY_MS,
    AURORA_LOADING_SCREEN_MIN_VISIBLE_MS,
    AURORA_LOADING_SCREEN_READY_PAUSE_MS,
    auroraLoadingPercent,
    buildAuroraLoadingSteps,
    type AuroraLoadingScreenState,
} from './helpers/aurora-loading-screen';
import {
    XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS,
    type XtreamImportPhaseTone,
} from './helpers/workspace-shell-constants';
import {
    buildXtreamImportDetailLabel,
    buildXtreamImportPhaseLabel,
    buildXtreamImportPhaseTone,
    buildXtreamImportProgressLabel,
    buildXtreamImportSourceLabel,
    buildXtreamImportTypeLabel,
    buildXtreamRefreshPreparationPhaseLabel,
    buildXtreamRefreshPreparationProgressLabel,
    formatLocalizedNumber,
} from './helpers/workspace-shell-import-labels';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';

@Injectable()
export class WorkspaceShellXtreamImportService {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly playlistRefreshAction = inject(
        PlaylistRefreshActionService
    );
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly translate = inject(TranslateService);
    private readonly routeState = inject(WorkspaceShellRouteStateService);

    private readonly languageTick = injectTranslationTick();

    isSourceBusy(playlistId: string): boolean {
        return (
            this.refreshPreparation()?.playlistId === playlistId ||
            (this.xtreamStore.isImporting() &&
                this.xtreamStore.playlistId() === playlistId)
        );
    }

    private get isElectron(): boolean {
        return this.runtime.isElectron;
    }

    private readonly translateText = (
        key: string,
        params?: Record<string, string | number>
    ): string => this.translate.instant(key, params);

    readonly xtreamImportCount = this.xtreamStore.getImportCount;
    readonly xtreamItemsToImport = this.xtreamStore.itemsToImport;
    readonly refreshPreparation = this.playlistRefreshAction.refreshPreparation;
    readonly activeRefreshPreparation = computed(
        () => this.refreshPreparation() ?? null
    );
    readonly xtreamActiveImportCount = computed(() => {
        const preparation = this.activeRefreshPreparation();
        return preparation
            ? (preparation.current ?? 0)
            : this.xtreamStore.activeImportCurrentCount();
    });
    readonly xtreamActiveItemsToImport = computed(() => {
        const preparation = this.activeRefreshPreparation();
        return preparation
            ? (preparation.total ?? 0)
            : this.xtreamStore.activeImportTotalCount();
    });
    readonly xtreamImportPhase = this.xtreamStore.currentImportPhase;
    readonly isCancellingXtreamImport = this.xtreamStore.isCancellingImport;

    readonly canCancelXtreamImport = computed(
        () =>
            this.isElectron &&
            Boolean(this.xtreamStore.activeImportSessionId()) &&
            !this.xtreamStore.isCancellingImport()
    );
    /** Whether the current route is waiting on an import or refresh. */
    private readonly isOverlayWanted = computed(() => {
        const route = this.routeState.currentRoute();
        const context = this.routeState.currentContext();
        const section = this.routeState.currentSection();
        const hasRefreshPreparation = Boolean(this.refreshPreparation());

        if (route.kind === 'dashboard') {
            return hasRefreshPreparation;
        }

        if (context?.provider !== 'xtreams') {
            return false;
        }

        const isPreparingCurrentPlaylist =
            this.isRefreshPreparationRunningForPlaylist(context.playlistId);

        return (
            (this.isImportRunning() || isPreparingCurrentPlaylist) &&
            (section === 'vod' ||
                section === 'live' ||
                section === 'series' ||
                section === 'search')
        );
    });

    /**
     * New content from the provider: a remote import (the store flags
     * `isImporting` for every phase except `loading-cached`) or the refresh
     * preparation of the shown playlist (any on the dashboard). That wait
     * gets Aurora's full-screen loading screen, after
     * `AURORA_LOADING_SCREEN_DELAY_MS` (at once for an account added in this
     * session). A session that has only read the saved catalog so far keeps
     * IPTVnator's card after `XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS`, so a warm
     * open never flashes anything, even while another playlist prepares a
     * refresh.
     */
    private readonly isProviderWork = computed(() => {
        if (this.xtreamStore.isImporting()) {
            return true;
        }
        if (this.routeState.currentRoute().kind === 'dashboard') {
            return Boolean(this.refreshPreparation());
        }
        const playlistId = this.routeState.currentContext()?.playlistId;
        return (
            playlistId !== undefined &&
            this.isRefreshPreparationRunningForPlaylist(playlistId)
        );
    });
    /**
     * The page shown still waits for its own content (Films for `vod`,
     * Séries for `series`, Direct for `live`; any of them for the search).
     * An import that only brings the other types never puts the loading
     * screen over a page already filled: on the web the import publishes
     * no phase for what it already holds, so it "starts" once Films is up
     * (3R-CHARGEMENT-PAR-DESSUS-FILMS-F5).
     */
    private readonly isShownPageWaiting = computed(() => {
        const states = this.xtreamStore.contentLoadStateByType();
        const section = this.routeState.currentSection();
        const types =
            section === 'vod' || section === 'series' || section === 'live'
                ? [section]
                : (['live', 'vod', 'series'] as const);
        return types.some((type) => states[type] !== 'ready');
    });
    private readonly localLoadDelayElapsed = signal(false);
    private readonly auroraDelayElapsed = signal(false);
    /**
     * The card was already up for a saved-catalog read when provider work
     * began: it stays until the loading screen takes over, never a blank.
     */
    private readonly cardHeld = signal(false);

    /** Accounts added in this session, until their first loading ends. */
    private readonly addedPlaylistIds = signal<ReadonlySet<string>>(new Set());
    private readonly isShownPlaylistJustAdded = computed(() => {
        const playlistId = this.routeState.currentContext()?.playlistId;
        return (
            playlistId !== undefined && this.addedPlaylistIds().has(playlistId)
        );
    });

    private readonly auroraScreenState =
        signal<AuroraLoadingScreenState>('hidden');
    private readonly auroraDismissed = signal(false);
    private readonly auroraHadPreparation = signal(false);
    /** When the loading screen came up (`Date.now()`), for its timer. */
    readonly auroraLoadingShownAt = signal(0);

    /** Aurora's loading screen is on screen. */
    readonly showAuroraLoadingScreen = computed(
        () => this.auroraScreenState() !== 'hidden' && !this.auroraDismissed()
    );
    readonly isAuroraLoadingReady = computed(
        () => this.auroraScreenState() === 'ready'
    );

    /** IPTVnator's import card: saved-catalog reads that outlast its delay. */
    private readonly showXtreamImportCard = computed(
        () =>
            this.isOverlayWanted() &&
            this.localLoadDelayElapsed() &&
            (!this.isProviderWork() || this.cardHeld()) &&
            this.auroraScreenState() === 'hidden' &&
            !this.auroraDismissed()
    );

    readonly showXtreamImportOverlay = computed(
        () => this.showAuroraLoadingScreen() || this.showXtreamImportCard()
    );

    readonly auroraLoadingSteps = computed(() =>
        buildAuroraLoadingSteps({
            contentTypes:
                this.xtreamStore.currentPlaylist()?.xtreamContentTypes,
            loadStates: this.xtreamStore.contentLoadStateByType(),
            activeType: this.xtreamStore.activeImportContentType(),
            current: this.xtreamActiveImportCount(),
            total: this.xtreamActiveItemsToImport(),
            received: {
                live: this.xtreamStore.liveStreams().length,
                vod: this.xtreamStore.vodStreams().length,
                series: this.xtreamStore.serialStreams().length,
            },
            preparing: Boolean(this.activeRefreshPreparation()),
            hadPreparation: this.auroraHadPreparation(),
            ready: this.isAuroraLoadingReady(),
        })
    );
    readonly auroraLoadingPercent = computed(() =>
        auroraLoadingPercent(
            this.auroraLoadingSteps(),
            this.isAuroraLoadingReady()
        )
    );

    readonly xtreamImportTitleLabel = computed(() => {
        this.languageTick();
        if (this.activeRefreshPreparation()) {
            return this.translateText('WORKSPACE.SHELL.XTREAM_REFRESH_TITLE');
        }

        return this.translateText('WORKSPACE.SHELL.XTREAM_IMPORT_TITLE');
    });

    readonly xtreamImportTypeLabel = computed(() => {
        this.languageTick();
        return buildXtreamImportTypeLabel(
            this.xtreamStore.activeImportContentType(),
            this.translateText
        );
    });

    readonly xtreamImportProgressLabel = computed(() => {
        this.languageTick();
        const formatNumber = (value: number): string =>
            formatLocalizedNumber(
                value,
                this.translate.currentLang,
                this.translate.defaultLang
            );
        const preparation = this.activeRefreshPreparation();

        if (preparation) {
            return buildXtreamRefreshPreparationProgressLabel(
                this.xtreamActiveImportCount(),
                this.xtreamActiveItemsToImport(),
                this.translateText,
                formatNumber
            );
        }

        return buildXtreamImportProgressLabel(
            this.xtreamImportTypeLabel(),
            this.xtreamActiveImportCount(),
            this.xtreamActiveItemsToImport(),
            this.translateText,
            formatNumber
        );
    });

    readonly xtreamImportPhaseTone = computed<XtreamImportPhaseTone>(() => {
        if (this.activeRefreshPreparation()) {
            return 'local';
        }

        return buildXtreamImportPhaseTone(
            this.xtreamStore.currentImportPhase()
        );
    });

    readonly xtreamImportSourceLabel = computed(() => {
        this.languageTick();
        return buildXtreamImportSourceLabel(
            this.xtreamImportPhaseTone(),
            this.translateText
        );
    });

    readonly xtreamImportPhaseLabel = computed(() => {
        this.languageTick();
        const preparation = this.activeRefreshPreparation();

        if (preparation) {
            return buildXtreamRefreshPreparationPhaseLabel(
                preparation.phase,
                this.translateText
            );
        }

        return buildXtreamImportPhaseLabel(
            this.xtreamStore.currentImportPhase(),
            this.translateText
        );
    });

    readonly xtreamImportDetailLabel = computed(() => {
        this.languageTick();
        if (this.activeRefreshPreparation()) {
            return this.translateText(
                'WORKSPACE.SHELL.XTREAM_REFRESH_DETAIL_LOCAL'
            );
        }

        return buildXtreamImportDetailLabel(
            this.xtreamStore.currentImportPhase(),
            this.xtreamImportPhaseTone(),
            this.translateText
        );
    });

    constructor() {
        // Restart both delays for every wait: they run from the moment the
        // route starts waiting and reset as soon as the wait ends.
        effect((onCleanup) => {
            if (!this.isOverlayWanted()) {
                this.localLoadDelayElapsed.set(false);
                this.auroraDelayElapsed.set(false);
                this.cardHeld.set(false);
                return;
            }
            const cardTimer = setTimeout(() => {
                this.cardHeld.set(!this.isProviderWork());
                this.localLoadDelayElapsed.set(true);
            }, XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);
            const screenTimer = setTimeout(
                () => this.auroraDelayElapsed.set(true),
                AURORA_LOADING_SCREEN_DELAY_MS
            );
            onCleanup(() => {
                clearTimeout(cardTimer);
                clearTimeout(screenTimer);
            });
        });

        // The loading screen: up once provider work outlasts its delay (at
        // once for a new account), "ready" when the work ends, then gone.
        effect(() => {
            const providerWait =
                this.isOverlayWanted() && this.isProviderWork();
            const due =
                this.auroraDelayElapsed() || this.isShownPlaylistJustAdded();
            const preparing = Boolean(this.refreshPreparation());
            const workRunning = this.xtreamStore.isImporting() || preparing;
            // Up only over a page that waits (a refresh always counts);
            // once up, it stays for the whole wait.
            const mayCover = preparing || this.isShownPageWaiting();
            untracked(() => {
                const state = this.auroraScreenState();
                if (providerWait) {
                    if (preparing && state !== 'hidden') {
                        this.auroraHadPreparation.set(true);
                    }
                    if (state === 'hidden' && due && mayCover) {
                        this.auroraHadPreparation.set(preparing);
                        this.auroraLoadingShownAt.set(Date.now());
                        this.auroraScreenState.set('loading');
                    } else if (state === 'ready') {
                        // More work right after (a refresh prepares, then
                        // imports): the same screen carries on.
                        this.auroraScreenState.set('loading');
                    }
                    return;
                }
                if (state === 'loading') {
                    if (workRunning) {
                        // The route left the playlist while the work runs:
                        // nothing to announce. "Continuer sans attendre"
                        // still holds when it comes back.
                        this.auroraScreenState.set('hidden');
                        this.auroraHadPreparation.set(false);
                    } else {
                        this.auroraScreenState.set('ready');
                    }
                } else if (state === 'hidden' && !workRunning) {
                    // "Continuer sans attendre" lasts until the work ends:
                    // each screen then loads what it lacks on its own.
                    this.auroraDismissed.set(false);
                }
            });
        });

        // "Ready" stays `AURORA_LOADING_SCREEN_READY_PAUSE_MS`, and the
        // screen at least `AURORA_LOADING_SCREEN_MIN_VISIBLE_MS` in all.
        effect((onCleanup) => {
            if (this.auroraScreenState() !== 'ready') return;
            const shownFor = Date.now() - untracked(this.auroraLoadingShownAt);
            const timer = setTimeout(
                () => this.finishAuroraLoadingScreen(),
                Math.max(
                    AURORA_LOADING_SCREEN_READY_PAUSE_MS,
                    AURORA_LOADING_SCREEN_MIN_VISIBLE_MS - shownFor
                )
            );
            onCleanup(() => clearTimeout(timer));
        });

        // "Préparer un compte": the first loading of an account added now
        // always shows the screen, whatever it lasts.
        inject(ActionsSubject, { optional: true })
            ?.pipe(
                filter(
                    (
                        action
                    ): action is ReturnType<
                        typeof PlaylistActions.addPlaylist
                    > => action.type === PlaylistActions.addPlaylist.type
                ),
                takeUntilDestroyed(inject(DestroyRef))
            )
            .subscribe(({ playlist }) => {
                if (!playlist?._id) return;
                this.addedPlaylistIds.update(
                    (ids) => new Set([...ids, playlist._id])
                );
            });
    }

    /** "Continuer sans attendre" (and "Ouvrir Aurora" once ready). */
    continueWithoutWaiting(): void {
        if (this.auroraScreenState() === 'ready') {
            this.finishAuroraLoadingScreen();
            return;
        }
        this.auroraDismissed.set(true);
    }

    private finishAuroraLoadingScreen(): void {
        const playlistId = this.routeState.currentContext()?.playlistId;
        if (
            playlistId !== undefined &&
            this.addedPlaylistIds().has(playlistId)
        ) {
            this.addedPlaylistIds.update((ids) => {
                const next = new Set(ids);
                next.delete(playlistId);
                return next;
            });
        }
        this.auroraScreenState.set('hidden');
        this.auroraDismissed.set(false);
        this.auroraHadPreparation.set(false);
    }

    readonly isImportRunning = computed(
        () =>
            !this.xtreamStore.contentInitBlockReason() &&
            Boolean(this.xtreamStore.activeImportSessionId())
    );
    readonly isRefreshPreparationRunning = computed(() =>
        Boolean(this.activeRefreshPreparation())
    );

    isRefreshPreparationRunningForPlaylist(playlistId: string): boolean {
        return this.refreshPreparation()?.playlistId === playlistId;
    }

    cancelXtreamImport(): void {
        void this.xtreamStore.cancelImport();
    }
}
