import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import {
    DestroyRef,
    Injectable,
    Signal,
    computed,
    inject,
    signal,
} from '@angular/core';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
    createExternalPlaybackButtonState,
    createInlinePlaybackPositionWriter,
    createLogger,
    createPendingPlaybackStart,
} from '@iptvnator/portal/shared/util';
import {
    XtreamPositionsAhead,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { PlaybackPositionRuntimeBridgeService } from '@iptvnator/services';
import {
    ExternalPlayerName,
    ExternalPlayerSession,
    PlaybackPositionData,
    PlayerContentInfo,
    ResolvedPortalPlayback,
    XtreamVodDetails,
    XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import type { PlaybackFallbackRequest } from '@iptvnator/ui/playback';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import {
    closeRunningExternalSession,
    runningExternalSession,
} from './vod-details-external-session';
import {
    createExternalLaunchOwner,
    startRouteOwnedPlayback,
} from './vod-details-external-launch-owner';
import {
    injectXtreamRecentHistory,
    xtreamPlayedDetail,
} from '../xtream-recent-history';
import {
    settleOwnedExternalLaunch,
    VodExternalLaunchClaim,
} from './vod-details-external-launch';
import { buildXtreamVodPlayback } from './vod-details-build-playback';
import { VodDetailsPositionState } from './vod-details-position-state';
import {
    hasVodResetTarget,
    type VodResetTarget,
} from './vod-details-reset-target';

export interface VodDetailsPlaybackBindings {
    /** Current vod id resolved from the route */
    vodId: Signal<number>;
    /** Usable metadata of the selected VOD, if any */
    vodInfo: Signal<XtreamVodInfo | null>;
    /**
     * The source playing when it is NOT the route's own. An external player
     * launched for an alternative carries that playlist's ids, so without
     * this the session belongs to no page and never offers Stop.
     */
    activeSource?: Signal<PlayerContentInfo | null>;
    /** Retires a source resolution that the accepted fallback now supersedes. */
    supersedePendingSwitch: () => void;
    /** An MPV/VLC launch failed while nothing superseded it; the page tells the user. */
    reportExternalLaunchFailure?: (error: unknown) => void;
    /** The copy the page's actions act on, for telling a pending reset's copy apart. */
    resetTarget?: Signal<VodResetTarget | null>;
    /**
     * 3R-LECTEUR-TITRE-ANGLAIS: the sheet's own name (its `h1`), which every
     * start of the film shows in its player — not the provider's detail name
     * (« The Man with the Bag » under « L'Homme à la Hotte », 5 Dec 2026).
     */
    sheetTitle?: Signal<string | undefined>;
}

/**
 * Component-provided service that owns the playback concern of the VOD
 * details route: inline playback state, playback positions, external
 * player sessions, and play/resume actions.
 */
@Injectable()
export class VodDetailsPlaybackService {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly positionsAhead = inject(XtreamPositionsAhead);
    private readonly accountFull = inject(AccountFullCheckService);
    private readonly playbackPositions = inject(PORTAL_PLAYBACK_POSITIONS);
    private readonly portalPlayer = inject(PORTAL_PLAYER);
    private readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK);
    private readonly recordRecentItem = injectXtreamRecentHistory();
    private readonly playbackPositionBridge = inject(
        PlaybackPositionRuntimeBridgeService
    );
    private readonly logger = createLogger('VodDetailsPlayback');

    /** Signals bound from the host component via `bind()` */
    private readonly bindings = signal<VodDetailsPlaybackBindings | null>(null);
    /** Read by « Sur la télé » too (`VodDetailsTvCastService`). */
    readonly externalLaunchOwner = createExternalLaunchOwner(
        () => this.xtreamStore.currentPlaylist()?.id,
        () => this.bindings()?.vodId()
    );
    /** What this page launched externally, see {@link VodExternalLaunchClaim}. */
    private readonly externalLaunch = new VodExternalLaunchClaim(
        this.externalLaunchOwner
    );

    /** Stored positions of the page, see {@link VodDetailsPositionState}. */
    private readonly positions = new VodDetailsPositionState({
        playlistId: () => this.xtreamStore.currentPlaylist()?.id,
        contentId: () => this.bindings()?.vodId(),
        alternative: () => this.bindings()?.activeSource?.() ?? null,
    });

    readonly inlinePlayback = signal<ResolvedPortalPlayback | null>(null);
    /** The LAST position seen, whichever copy produced it. */
    readonly vodPlaybackPosition = this.positions.last;
    /** The ROUTE copy's own row: what Resume, its label and its timecode read. */
    readonly routePlaybackPosition = this.positions.route;

    private readonly externalButton = createExternalPlaybackButtonState({
        session: this.externalPlayback.activeSession,
        playlistId: computed(() => this.xtreamStore.currentPlaylist()?.id),
        contentId: computed(() => this.bindings()?.vodId()),
        alsoOwns: computed(
            () =>
                this.externalLaunchOwner.current() ??
                this.bindings()?.activeSource?.() ??
                null
        ),
    });

    readonly matchedExternalPlayback = this.externalButton.matchedSession;
    readonly externalPrimaryLabel = this.externalButton.primaryLabel;
    readonly externalPrimaryIcon = this.externalButton.primaryIcon;
    readonly isExternalLaunchPending = computed(
        () =>
            this.externalLaunch.pendingGeneration() !== null ||
            this.externalButton.isLaunchPending()
    );
    readonly isExternalStopAction = this.externalButton.isStopAction;
    readonly externalPrimaryButtonState = this.externalButton.buttonState;

    /** Whether the ROUTE copy has somewhere to resume from. */
    readonly hasPlaybackPosition = this.positions.hasResumable;

    constructor() {
        const stopActivityUpdates = observeActivityChanges(() => {
            const id = this.xtreamStore.currentPlaylist()?.id;
            const contentId = this.bindings()?.vodId();
            if (id && contentId && !this.inlinePlayback())
                void this.loadPosition(id, contentId).catch(() => undefined);
        });
        const unsubscribePositionUpdates =
            this.playbackPositionBridge.onPlaybackPositionUpdate(
                (data: PlaybackPositionData) => this.positions.trackOwned(data)
            ) ?? null;

        inject(DestroyRef).onDestroy(() => {
            stopActivityUpdates();
            this.positions.destroy();
            unsubscribePositionUpdates?.();
        });
    }

    /** Wires the host component's context signals. Call once at construction. */
    bind(bindings: VodDetailsPlaybackBindings): void {
        this.bindings.set(bindings);
    }

    /**
     * The playback the route copy resolves to, with the saved resume point
     * when `resume` is set. Its saved length goes either way
     * (3R-REPRISE-BANDEAU-ABSENT). Null when the item carries no playable
     * source or no playlist is current.
     */
    buildVodPlayback(
        vodItem: XtreamVodDetails | null,
        resume: boolean
    ): ResolvedPortalPlayback | null {
        const playback = buildXtreamVodPlayback({
            vodItem,
            playlist: this.xtreamStore.currentPlaylist(),
            streamUrlOf: (item) => this.xtreamStore.constructVodStreamUrl(item),
            routeVodId: this.bindings()?.vodId(),
            // The ROUTE copy's row, not the last position seen: Resume starts
            // the route's stream, and an alternative's timecode belongs to a
            // different (playlist, stream) key.
            position: resume ? this.routePlaybackPosition() : null,
            savedLengthSeconds: this.routePlaybackPosition()?.durationSeconds,
        });
        const id = playback?.contentInfo?.contentXtreamId;
        if (playback)
            this.logger.debug('buildVodPlayback resolved ID', { id, resume });
        return playback;
    }

    /**
     * The film enters the history — once its player (or the TV) really
     * plays it (PlaybackHistoryGate). Another source of the same film is
     * still a view of it.
     */
    recordView(playback: ResolvedPortalPlayback): void {
        this.recordRecentItem(playback.streamUrl, {
            xtreamId: this.bindings()?.vodId() ?? NaN,
            contentType: 'movie',
            backdropUrl: this.bindings()?.vodInfo()?.backdrop_path?.[0],
            playedContent: xtreamPlayedDetail(
                this.bindings()?.vodInfo(),
                playback.title,
                playback.thumbnail
            ),
        });
    }

    /** `player` forces MPV/VLC (the "…" menu); the start is route-owned either way. */
    async playVod(
        vodItem: XtreamVodDetails | null,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        const playback = this.buildVodPlayback(vodItem, false);
        return playback ? await this.startPlayback(playback, player) : false;
    }

    async resumeVod(
        vodItem: XtreamVodDetails | null,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        const playback = this.buildVodPlayback(vodItem, true);
        return playback ? await this.startPlayback(playback, player) : false;
    }

    onPrimaryAction(vodItem: XtreamVodDetails | null): void {
        if (!vodItem) return;
        if (this.isExternalStopAction()) {
            void this.stopExternalPlayback().catch(() => undefined);
        } else if (this.hasPlaybackPosition()) {
            void this.resumeVod(vodItem);
        } else {
            void this.playVod(vodItem);
        }
    }

    stopExternalPlayback(): Promise<void> {
        return this.externalPlayback.closeSession(
            this.matchedExternalPlayback()
        );
    }

    closeInlinePlayer(): void {
        // Where the viewer left off, even within the throttle's 15s.
        this.positionWriter.flush();
        this.inlinePlayback.set(null);
        this.positionWriter.reset();
    }

    private readonly positionWriter = createInlinePlaybackPositionWriter({
        playback: this.inlinePlayback,
        save: (playlistId, position) =>
            void this.playbackPositions.savePlaybackPosition(
                playlistId,
                position
            ),
        onSaved: (position) => this.positions.track(position),
    });

    /**
     * @returns whether `currentTime` can be believed yet — see the writer's
     * resume latch. Multi-source reads the same answer before carrying a
     * timecode to another source.
     */
    handleInlineTimeUpdate(event: {
        currentTime: number;
        duration: number;
    }): boolean {
        return this.positionWriter.handleTimeUpdate(event);
    }

    /**
     * Where the inline player is, written there and then rather than up to
     * 15 s (the throttle) behind: at the end of the film (Hugo, 30 Nov 2026
     * at 20:04: « au moment où je quitte la série ou le film, ça doit bien
     * enregistrer la dernière position »), and before the TV takes it.
     */
    flushInlinePosition(): void {
        this.positionWriter.flush();
    }

    handleExternalFallbackRequest(request: PlaybackFallbackRequest): void {
        request.trackLaunch(
            this.launchExternal(request.playback, request.player)
        );
    }

    /**
     * Hands the playback to MPV or VLC regardless of the configured player
     * (the inline player's fallback), owned and settled like a regular
     * external start.
     */
    launchExternal(
        playback: ResolvedPortalPlayback,
        player: ExternalPlayerName
    ): Promise<ExternalPlayerSession | void> {
        const routeIdentity = this.externalLaunchOwner.captureRoute();
        this.bindings()?.supersedePendingSwitch();
        const generation = ++this.startGeneration;
        this.externalLaunch.claim(playback, generation);
        const launch = this.portalPlayer.openExternalPlayback(playback, player);
        void this.settleExternalLaunch(
            generation,
            () => this.externalLaunchOwner.ownsRoute(routeIdentity),
            launch
        );
        return launch;
    }

    /**
     * Retires every stored-position read still in flight. A row written
     * since (the manual watched toggle) must not be overwritten by the older
     * answer that read started from.
     */
    discardPendingPositionLoads(): void {
        this.positions.discardPendingLoads();
    }

    /** The route copy's row is in hand; fails closed while a read is in flight. */
    readonly positionLoaded = this.positions.loaded;

    loadPosition(playlistId: string, vodId: number): Promise<void> {
        return this.positions.load(
            playlistId,
            vodId,
            () =>
                this.playbackPositions.getPlaybackPosition(
                    playlistId,
                    vodId,
                    'vod'
                ),
            this.knownPosition(playlistId, vodId)
        );
    }

    /**
     * The row shown before the read lands. C145 d5: the film's row in the
     * catalog's positions — read when the portal starts and at each entry
     * into the catalog, then kept up to date by every saved position —, null
     * when it holds none. Unless they are this playlist's and fully read
     * ('ready') — a first read under way holds an empty map, which would say
     * « never started » of every film —, the row its card's hover read (H26
     * 4-R9: from the home page, the catalog's are not read for its playlist);
     * undefined when neither knows.
     */
    private knownPosition(
        playlistId: string,
        vodId: number
    ): PlaybackPositionData | null | undefined {
        const store = this.xtreamStore;
        if (
            store.positionsPlaylistId() !== playlistId ||
            store.positionsLoadState() !== 'ready'
        ) {
            return this.positionsAhead.peek(playlistId, vodId);
        }
        return store.playbackPositions().get(`vod_${vodId}`) ?? null;
    }

    /**
     * The single inline-vs-external fork. Public so multi-source can switch
     * the playing source through exactly the same path a normal Play takes —
     * a second, parallel start path is how the two drift apart.
     *
     * For an inline switch this is a single `.set()` on a signal the host
     * template already renders through `@if`, so the player component and its
     * engine survive and simply re-seek to `playback.startTime`.
     */
    /** Bumped by every start; only the newest may launch after its close. */
    private startGeneration = 0;

    /**
     * Starts still between the click and `inlinePlayback` / the external
     * launch (closing the previous player is a round-trip). The watched
     * toggle waits them out: a row written inside that window would be
     * overwritten by the new player's first position tick.
     */
    private readonly pendingStart = createPendingPlaybackStart<
        number | undefined
    >();
    readonly playbackStartPending = computed(() =>
        this.pendingStart.isPendingFor(this.bindings()?.vodId())
    );
    /** The copies whose rows resets are still clearing: the page can move on and come back. */
    readonly pendingResets = signal<readonly VodResetTarget[]>([]);
    /**
     * A reset still writing for the copy the page acts on: a start meanwhile
     * would resume from the row being cleared. Another movie shown on the
     * reused page meanwhile is not held up by it.
     */
    readonly resetPending = computed(() =>
        hasVodResetTarget(
            this.pendingResets(),
            this.bindings()?.resetTarget?.()
        )
    );
    /** No start may begin: a launch awaits the player or a reset is in flight. */
    readonly startBlocked = computed(
        () => this.isExternalLaunchPending() || this.resetPending()
    );

    async startResolvedPlayback(
        playback: ResolvedPortalPlayback,
        isCurrent: () => boolean = () => true,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        if (
            this.externalLaunch.pendingGeneration() !== null ||
            this.resetPending()
        ) {
            return false;
        }
        const runningSession = runningExternalSession(
            this.externalPlayback.activeSession(),
            this.externalLaunchOwner.retained(),
            this.matchedExternalPlayback()
        );
        // A still-opening process has no exact closer yet. Denying this
        // replacement must not supersede that launch generation, or its late
        // successful result would be closed even though nothing replaced it.
        if (runningSession && !runningSession.canClose) {
            return false;
        }

        const generation = ++this.startGeneration;
        const startId = this.pendingStart.begin(this.bindings()?.vodId());
        try {
            // « Compte plein » (the mock-up of 17 Nov 2026): the first start on
            // the account asks before anything playing is closed, so
            // « Annuler » leaves it as it was (a switch keeps its source).
            // Nothing is awaited while this app reads from the account.
            // 3R-ROND-ATTENTE-MOT-QUITTE: a wait for the provider ends as soon
            // as this start would be dropped below.
            const place = this.accountFull.beforeStart(
                this.xtreamStore.currentPlaylist(),
                playback.streamUrl,
                {
                    still: () =>
                        generation === this.startGeneration && isCurrent(),
                }
            );
            if (place !== true && !(await place)) {
                return false;
            }

            // A switch REPLACES what is playing. With MPV or VLC and instance
            // reuse off, the backend spawns a second detached player
            // otherwise — both sources keep running and Stop owns only the
            // newer one.
            const previousPlayerClosed = await closeRunningExternalSession(
                runningSession,
                (session) => this.externalPlayback.closeSession(session),
                (message, error) => this.logger.warn(message, error)
            );

            // Closing is a round-trip, and a second pick across it would
            // otherwise reach this line too: both would have seen the same
            // session, closed it once, and then launched independently — two
            // detached players again, the older one holding a source the user
            // has moved on from.
            if (
                !previousPlayerClosed ||
                generation !== this.startGeneration ||
                !isCurrent()
            ) {
                return false;
            }

            // Same movie, different source: still a view — under the sheet's
            // name, whichever copy plays.
            const shown = this.titled(playback);
            this.recordView(shown);
            return await this.applyPlayback(shown, isCurrent, player);
        } finally {
            this.pendingStart.settle(startId);
        }
    }

    /** The playback under the sheet's name, when the page gives one. */
    private titled(playback: ResolvedPortalPlayback): ResolvedPortalPlayback {
        const title = this.bindings()?.sheetTitle?.()?.trim();
        return title ? { ...playback, title } : playback;
    }

    private startPlayback(
        playback: ResolvedPortalPlayback,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        return startRouteOwnedPlayback(this.externalLaunchOwner, (isCurrent) =>
            this.startResolvedPlayback(playback, isCurrent, player)
        );
    }

    /** `player` forces MPV/VLC regardless of the configured player. */
    private async applyPlayback(
        playback: ResolvedPortalPlayback,
        isCurrent: () => boolean = () => true,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        // EVERY start claims the generation, not just the switch path. Play,
        // Resume and Restart reach here directly, and a switch still waiting
        // on its `closeSession` would otherwise pass the check afterwards and
        // launch on top of what the user just chose.
        const generation = ++this.startGeneration;
        // The playback being replaced keeps where it was left.
        this.positionWriter.flush();
        this.positionWriter.reset();
        if (!player && this.portalPlayer.isEmbeddedPlayer()) {
            this.inlinePlayback.set(playback);
            this.externalLaunch.release();
            return true;
        }

        this.closeInlinePlayer();
        this.externalLaunch.claim(playback, generation);
        const launch = player
            ? this.portalPlayer.openExternalPlayback(playback, player)
            : this.portalPlayer.openResolvedPlayback(playback, true);
        return await this.settleExternalLaunch(generation, isCurrent, launch);
    }

    private async settleExternalLaunch(
        generation: number,
        isCurrent: () => boolean,
        launch: Promise<ExternalPlayerSession | void>
    ): Promise<boolean> {
        return await settleOwnedExternalLaunch({
            launch,
            owns: () => generation === this.startGeneration && isCurrent(),
            close: (session) => this.externalPlayback.closeSession(session),
            warnCloseFailure: (error) =>
                this.logger.warn(
                    'Closing a superseded external player failed.',
                    error
                ),
            reportLaunchFailure: (error) =>
                this.bindings()?.reportExternalLaunchFailure?.(error),
            clearPending: () => this.externalLaunch.clearPending(generation),
            clearOwnership: () =>
                this.externalLaunch.clearOwnership(generation),
        });
    }
}
