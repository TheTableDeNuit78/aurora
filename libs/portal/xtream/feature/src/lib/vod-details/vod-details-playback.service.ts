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
    type InlinePlaybackTime,
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    createInlinePlaybackPositionWriter,
    createLogger,
    createPendingPlaybackStart,
    stampPlaybackPositionNow,
} from '@iptvnator/portal/shared/util';
import {
    XtreamPositionsAhead,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { PlaybackPositionRuntimeBridgeService } from '@iptvnator/services';
import {
    PlaybackPositionData,
    PlayerContentInfo,
    LocalFilmCopy,
    ResolvedPortalPlayback,
    XtreamVodDetails,
    XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import { injectFilmAhead } from '@iptvnator/ui/playback';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import { OtherPlayerService } from '../other-player/other-player.service';
import {
    createExternalLaunchOwner,
    startRouteOwnedPlayback,
} from './vod-details-external-launch-owner';
import { ownedExternalSession } from './vod-details-external-session';
import {
    injectXtreamRecentHistory,
    xtreamSeen,
} from '../xtream-recent-history';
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
     * The source playing when it is NOT the route's own: its stored
     * positions (and {@link VodDetailsPlaybackService.matchedExternalPlayback})
     * are keyed by that playlist's ids.
     */
    activeSource?: Signal<PlayerContentInfo | null>;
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
 * details route: inline playback state, playback positions, and
 * play/resume actions. The film only plays in the app's own (HTML5) player
 * (3R-LECTEURS-HTML5-SEUL-F5): MPV and VLC are gone.
 */
@Injectable()
export class VodDetailsPlaybackService {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly positionsAhead = inject(XtreamPositionsAhead);
    private readonly accountFull = inject(AccountFullCheckService);
    private readonly otherPlayer = inject(OtherPlayerService);
    private readonly playbackPositions = inject(PORTAL_PLAYBACK_POSITIONS);
    /**
     * Read only for {@link matchedExternalPlayback}, which « Sur la télé »
     * still reads (`VodDetailsTvCastService`, untouched while the TV is on
     * hold). No page opens an external player any more, so it stays empty.
     */
    private readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK);
    private readonly recordRecentItem = injectXtreamRecentHistory();
    private readonly filmAhead = injectFilmAhead();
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

    /** Read by « Sur la télé » (`VodDetailsTvCastService`); always null now. */
    readonly matchedExternalPlayback = computed(() =>
        ownedExternalSession(this.externalPlayback.activeSession(), {
            routePlaylistId: this.xtreamStore.currentPlaylist()?.id,
            routeContentId: this.bindings()?.vodId(),
            alternative: this.bindings()?.activeSource?.() ?? null,
        })
    );

    /** Whether the ROUTE copy has somewhere to resume from. */
    readonly hasPlaybackPosition = this.positions.hasResumable;

    constructor() {
        const stopActivityUpdates = observeActivityChanges(() => {
            if (this.inlinePlayback()) this.changedMeanwhile = true;
            else this.readPositionAgain();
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
        resume: boolean,
        localUrl?: string
    ): ResolvedPortalPlayback | null {
        const playback = buildXtreamVodPlayback({
            vodItem,
            playlist: this.xtreamStore.currentPlaylist(),
            streamUrlOf: (item) =>
                localUrl ?? this.xtreamStore.constructVodStreamUrl(item),
            routeVodId: this.bindings()?.vodId(),
            // The ROUTE copy's row, not the last position seen: Resume starts
            // the route's stream, and an alternative's timecode belongs to a
            // different (playlist, stream) key.
            position: resume ? this.routePlaybackPosition() : null,
            savedLengthSeconds: this.routePlaybackPosition()?.durationSeconds,
            savedAudioCodec: this.routePlaybackPosition()?.audioCodec,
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
            ...this.seen(playback),
        });
    }

    private seen({ title, thumbnail }: ResolvedPortalPlayback) {
        return xtreamSeen(this.bindings()?.vodInfo(), title, thumbnail);
    }

    /** The start is route-owned: the page moving on drops it. */
    async playVod(vodItem: XtreamVodDetails | null): Promise<boolean> {
        const playback = this.buildVodPlayback(vodItem, false);
        return playback ? await this.startPlayback(playback) : false;
    }

    async resumeVod(vodItem: XtreamVodDetails | null): Promise<boolean> {
        const playback = this.buildVodPlayback(vodItem, true);
        return playback ? await this.startPlayback(playback) : false;
    }

    /**
     * « Lire dans un autre lecteur »: the route copy, from where it was left,
     * under the sheet's name. Held like any start while a reset is writing.
     */
    async openInOtherPlayer(
        vodItem: XtreamVodDetails | null
    ): Promise<boolean> {
        if (this.startBlocked()) return false;
        const playback = this.buildVodPlayback(
            vodItem,
            this.hasPlaybackPosition()
        );
        if (!playback) return false;
        return startRouteOwnedPlayback(this.externalLaunchOwner, (isCurrent) =>
            this.otherPlayer.open(
                this.xtreamStore.currentPlaylist(),
                this.titled(playback),
                this.seen(playback),
                isCurrent
            )
        );
    }

    /** The start is under way from here, until `playLocalCopy` takes it over. */
    async openCopy(
        open: () => Promise<LocalFilmCopy | null>
    ): Promise<LocalFilmCopy | null> {
        const opening = this.pendingCopy.begin(this.bindings()?.vodId());
        try {
            return await open();
        } finally {
            this.pendingCopy.settle(opening);
        }
    }

    /**
     * Idea 130: the downloaded copy, through the same start as the
     * provider's — the same position, « seen » and history. Its address is
     * no account's: « Compte plein » asks nothing for it.
     */
    async playLocalCopy(
        vodItem: XtreamVodDetails | null,
        copy: LocalFilmCopy,
        resume: boolean
    ): Promise<boolean> {
        const { localFile, streamUrl } = copy;
        const playback = this.buildVodPlayback(vodItem, resume, streamUrl);
        return playback
            ? await this.startPlayback({ ...playback, localFile })
            : false;
    }

    closeInlinePlayer(): void {
        // Where the viewer left off, even within the throttle's 15s.
        this.positionWriter.flush();
        this.inlinePlayback.set(null);
        this.positionWriter.reset();
        if (this.changedMeanwhile) this.readPositionAgain();
    }

    /**
     * The film's place moved while its player was open: VLC, opened from its
     * error screen, was closed further on. Read once the player is gone.
     */
    private changedMeanwhile = false;

    private readPositionAgain(): void {
        this.changedMeanwhile = false;
        const id = this.xtreamStore.currentPlaylist()?.id;
        const contentId = this.bindings()?.vodId();
        if (id && contentId)
            void this.loadPosition(id, contentId).catch(() => undefined);
    }

    private readonly positionWriter = createInlinePlaybackPositionWriter({
        playback: this.inlinePlayback,
        save: (playlistId, position) =>
            void this.playbackPositions.savePlaybackPosition(
                playlistId,
                position
            ),
        onSaved: (position) => {
            this.positions.track(position);
            this.keepWhereLeft(position);
        },
    });

    /**
     * 5-FICHE-FILM-JOUE-ICI-REPRENDRE-TARD-F3: the film's row, where its
     * sheet looks before its own read lands ({@link knownPosition}). Both
     * places held the row from before this playback: opened again, the sheet
     * drew the old timecode (or no bar at all), then jumped to the new one.
     * Under the ids of the copy played: another account's leaves the row of
     * the page's own alone.
     */
    private keepWhereLeft(position: PlaybackPositionData): void {
        const { playlistId, contentXtreamId } = position;
        if (!playlistId) return;
        const row = stampPlaybackPositionNow(position);
        this.xtreamStore.showFilmPosition(playlistId, contentXtreamId, row);
        this.positionsAhead.keep(playlistId, contentXtreamId, row);
    }

    /**
     * @returns whether `currentTime` can be believed yet — see the writer's
     * resume latch. Multi-source reads the same answer before carrying a
     * timecode to another source.
     */
    handleInlineTimeUpdate(event: InlinePlaybackTime): boolean {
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

    /** Bumped by every start; only the newest may play once « Compte plein » answers. */
    private startGeneration = 0;

    /**
     * Starts still between the click and `inlinePlayback` (« Compte plein »
     * can ask first). The watched toggle waits them out: a row written
     * inside that window would be overwritten by the new player's first
     * position tick.
     */
    private readonly pendingStart = createPendingPlaybackStart<
        number | undefined
    >();
    /** Idea 131: the end of a film still coming is asked for first, 2 to 3 s. */
    private readonly pendingCopy = createPendingPlaybackStart<
        number | undefined
    >();
    readonly copyOpening = computed(() =>
        this.pendingCopy.isPendingFor(this.bindings()?.vodId())
    );
    readonly playbackStartPending = computed(
        () =>
            this.copyOpening() ||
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
    /**
     * No start may begin: a reset is in flight. Read by the page and by
     * « Sur la télé » (`VodDetailsTvCastService`).
     */
    readonly startBlocked: Signal<boolean> = this.resetPending;

    /**
     * The single start path. Public so multi-source can switch the playing
     * source through exactly the same path a normal Play takes — a second,
     * parallel start path is how the two drift apart.
     *
     * A switch is a single `.set()` on a signal the host template already
     * renders through `@if`, so the player component and its engine survive
     * and simply re-seek to `playback.startTime`.
     */
    async startResolvedPlayback(
        playback: ResolvedPortalPlayback,
        isCurrent: () => boolean = () => true
    ): Promise<boolean> {
        if (this.resetPending()) {
            return false;
        }

        const generation = ++this.startGeneration;
        const stands = (): boolean =>
            generation === this.startGeneration && isCurrent();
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
                { still: stands }
            );
            if (place !== true && !(await place)) {
                return false;
            }

            // « Compte plein » is a round-trip: a newer pick made meanwhile,
            // or the page moving on to another film, wins over this one.
            if (!stands()) {
                return false;
            }

            // Same movie, different source: still a view — under the sheet's
            // name, whichever copy plays.
            const shown = this.titled(playback);
            let drawn = false;
            // 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4: asked before its
            // player is drawn, which takes the film on its way.
            await this.filmAhead.start(
                shown,
                stands,
                () => {
                    this.recordView(shown);
                    this.applyPlayback(shown);
                    drawn = true;
                },
                this.inlinePlayback()?.streamUrl
            );
            return drawn;
        } finally {
            this.pendingStart.settle(startId);
        }
    }

    /** The playback under the sheet's name, when the page gives one. */
    private titled(playback: ResolvedPortalPlayback): ResolvedPortalPlayback {
        const title = this.bindings()?.sheetTitle?.()?.trim();
        return title ? { ...playback, title } : playback;
    }

    private startPlayback(playback: ResolvedPortalPlayback): Promise<boolean> {
        return startRouteOwnedPlayback(this.externalLaunchOwner, (isCurrent) =>
            this.startResolvedPlayback(playback, isCurrent)
        );
    }

    private applyPlayback(playback: ResolvedPortalPlayback): void {
        // The playback being replaced keeps where it was left.
        this.positionWriter.flush();
        this.positionWriter.reset();
        this.inlinePlayback.set(playback);
    }
}
