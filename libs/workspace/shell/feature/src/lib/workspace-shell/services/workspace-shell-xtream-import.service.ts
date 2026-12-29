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
    OpenPlayerService,
    RuntimeCapabilitiesService,
    injectTranslationTick,
} from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { filter } from 'rxjs';
import {
    AURORA_LOADING_SCREEN_DELAY_MS,
    AURORA_LOADING_SCREEN_MIN_VISIBLE_MS,
    AURORA_LOADING_SCREEN_READY_PAUSE_MS,
    auroraLoadingPercent,
    buildAuroraLoadingSteps,
    type AuroraLoadingScreenState,
    type AuroraWorkRing,
} from './helpers/aurora-loading-screen';
import {
    buildXtreamImportPhaseLabel,
    buildXtreamRefreshPreparationPhaseLabel,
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
    private readonly openPlayer = inject(OpenPlayerService);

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

    readonly refreshPreparation = this.playlistRefreshAction.refreshPreparation;
    readonly activeRefreshPreparation = computed(
        () => this.refreshPreparation() ?? null
    );
    private readonly xtreamActiveImportCount = computed(() => {
        const preparation = this.activeRefreshPreparation();
        return preparation
            ? (preparation.current ?? 0)
            : this.xtreamStore.activeImportCurrentCount();
    });
    private readonly xtreamActiveItemsToImport = computed(() => {
        const preparation = this.activeRefreshPreparation();
        return preparation
            ? (preparation.total ?? 0)
            : this.xtreamStore.activeImportTotalCount();
    });
    readonly isCancellingXtreamImport = this.xtreamStore.isCancellingImport;

    /**
     * In the phone app too (4.18): a first load there is the provider's 83 MB,
     * perhaps on mobile data. A page that asks the PC has little to stop.
     */
    readonly canCancelXtreamImport = computed(
        () =>
            (this.isElectron || phoneApp() !== null) &&
            Boolean(this.xtreamStore.activeImportSessionId()) &&
            !this.xtreamStore.isCancellingImport()
    );
    /** Whether the current route is waiting on an import. */
    private readonly isOverlayWanted = computed(() => {
        const section = this.routeState.currentSection();
        return (
            this.routeState.currentContext()?.provider === 'xtreams' &&
            this.isImportRunning() &&
            (section === 'vod' ||
                section === 'live' ||
                section === 'series' ||
                section === 'search')
        );
    });

    /**
     * The bar's ring (idea 111): due once some work outlasts the loading
     * screen's own delay, and as long after its end — a refresh prepares,
     * then its import starts: one ring for both.
     */
    private readonly isRingDue = signal(false);
    /** The import's percentage; null for an update in place. */
    private readonly ringPercent = signal<number | null>(null);
    private ringShownAt = 0;

    /**
     * An import from the provider, or the refresh that prepares one. Between
     * the two the provider is asked for the account: the session runs, with
     * no phase yet, and the ring already up stays.
     */
    private readonly isAccountWork = computed(
        () =>
            Boolean(this.refreshPreparation()) ||
            (this.isImportRunning() &&
                (this.xtreamStore.isImporting() ||
                    (this.isRingDue() && this.ringPercent() !== null)))
    );
    private readonly isBarWorking = computed(
        () => this.isAccountWork() || this.playlistRefreshAction.isWorking()
    );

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
    private readonly auroraDelayElapsed = signal(false);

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
    /** Opened from the ring: over any page, until the work ends. */
    private readonly auroraAsked = signal(false);
    private readonly auroraHadPreparation = signal(false);
    /**
     * When the loading screen came up (`Date.now()`), for its timer; opened
     * from the ring, when the ring did.
     */
    readonly auroraLoadingShownAt = signal(0);

    /** Aurora's loading screen is on screen. */
    readonly showAuroraLoadingScreen = computed(
        () => this.auroraScreenState() !== 'hidden' && !this.auroraDismissed()
    );
    readonly isAuroraLoadingReady = computed(
        () => this.auroraScreenState() === 'ready'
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
            inOrder: this.xtreamStore.isFirstImport(),
        })
    );
    readonly auroraLoadingPercent = computed(() =>
        auroraLoadingPercent(
            this.auroraLoadingSteps(),
            this.isAuroraLoadingReady()
        )
    );

    /** What the import or the refresh does now, for the loading screen. */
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

    /** The bar's ring, while the loading screen is away. */
    readonly workRing = computed<AuroraWorkRing | null>(() => {
        this.languageTick();
        if (!this.isRingDue() || this.showAuroraLoadingScreen()) return null;
        const percent = this.ringPercent();
        return {
            percent,
            label:
                (percent !== null && this.xtreamImportPhaseLabel()) ||
                this.translateText('WORKSPACE.SHELL.UPDATING'),
        };
    });

    constructor() {
        // Restart the delay for every wait: it runs from the moment the
        // route starts waiting and resets as soon as the wait ends.
        effect((onCleanup) => {
            if (!this.isOverlayWanted()) {
                this.auroraDelayElapsed.set(false);
                return;
            }
            const timer = setTimeout(
                () => this.auroraDelayElapsed.set(true),
                AURORA_LOADING_SCREEN_DELAY_MS
            );
            onCleanup(() => clearTimeout(timer));
        });

        // The ring comes and goes `AURORA_LOADING_SCREEN_DELAY_MS` after
        // the work does.
        effect((onCleanup) => {
            const working = this.isBarWorking();
            if (working === this.isRingDue()) return;
            const timer = setTimeout(() => {
                this.ringShownAt = Date.now();
                this.isRingDue.set(working);
            }, AURORA_LOADING_SCREEN_DELAY_MS);
            onCleanup(() => clearTimeout(timer));
        });

        // Its number follows the import and stays as it was once that ends,
        // or until the import a refresh prepared starts: it never goes back.
        effect(() => {
            if (this.isAccountWork()) {
                if (this.refreshPreparation())
                    this.auroraHadPreparation.set(true);
                this.ringPercent.set(this.auroraLoadingPercent());
            } else if (this.isBarWorking()) {
                this.ringPercent.set(null);
            }
        });

        // The loading screen: up once a first import outlasts its delay (at
        // once for a new account), or asked from the ring; "ready" when the
        // work ends, then gone. An account imported again leaves its pages
        // free (idea 111): each shows its own wait, the ring says the rest.
        effect(() => {
            const asked = this.auroraAsked();
            const isImporting = this.xtreamStore.isImporting();
            const providerWait = asked
                ? this.isAccountWork()
                : this.isOverlayWanted() && isImporting;
            const isJustAdded = this.isShownPlaylistJustAdded();
            const due = asked || this.auroraDelayElapsed() || isJustAdded;
            const workRunning =
                isImporting || Boolean(this.refreshPreparation());
            // Up only over a page that waits, unless asked; once up, it
            // stays for the whole wait.
            const mayCover =
                asked ||
                ((isJustAdded || this.xtreamStore.isFirstImport()) &&
                    this.isShownPageWaiting());
            const isOver = !this.isBarWorking() && !this.isRingDue();
            const isPlayerOpen = this.openPlayer.isOpen();
            untracked(() => {
                const state = this.auroraScreenState();
                // Never over a player, whole or small: opening one is
                // « Continuer sans attendre » for this work.
                if (
                    isPlayerOpen &&
                    !asked &&
                    (providerWait || state !== 'hidden')
                ) {
                    this.auroraDismissed.set(true);
                }
                if (providerWait) {
                    if (state === 'hidden' && due && mayCover) {
                        this.auroraLoadingShownAt.set(
                            asked ? this.ringShownAt : Date.now()
                        );
                        this.auroraScreenState.set('loading');
                    } else if (state === 'ready') {
                        // More work right after (a refresh prepares, then
                        // imports): the same screen carries on.
                        this.auroraScreenState.set('loading');
                    }
                    return;
                }
                if (state === 'loading') {
                    // The route left the playlist while the work runs:
                    // nothing to announce. "Continuer sans attendre" still
                    // holds when it comes back.
                    this.auroraScreenState.set(
                        workRunning ? 'hidden' : 'ready'
                    );
                } else if (state === 'hidden' && isOver) {
                    // "Continuer sans attendre" lasts until the work ends:
                    // each screen then loads what it lacks on its own.
                    this.auroraDismissed.set(false);
                    this.auroraAsked.set(false);
                    this.auroraHadPreparation.set(false);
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
        this.auroraAsked.set(false);
    }

    /** The ring's click: the loading screen, whatever page is open. */
    openLoadingScreen(): void {
        this.auroraDismissed.set(false);
        this.auroraAsked.set(true);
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
        this.auroraAsked.set(false);
        this.auroraHadPreparation.set(false);
        this.isRingDue.set(false);
    }

    readonly isImportRunning = computed(
        () =>
            !this.xtreamStore.contentInitBlockReason() &&
            Boolean(this.xtreamStore.activeImportSessionId())
    );

    cancelXtreamImport(): void {
        this.auroraAsked.set(false);
        this.isRingDue.set(false);
        void this.xtreamStore.cancelImport();
    }
}
