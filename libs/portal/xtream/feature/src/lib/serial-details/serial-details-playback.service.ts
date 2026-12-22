import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    Signal,
    signal,
    untracked,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
    clearPlayOnArrival,
    createInlinePlaybackPositionWriter,
    createLogger,
    getSeriesQuickStartAction,
    readPlayOnArrival,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    PlaybackPositionRuntimeBridgeService,
    SettingsStore,
} from '@iptvnator/services';
import {
    ExternalPlayerName,
    ExternalPlayerSession,
    PlaybackPositionData,
    ResolvedPortalPlayback,
    XtreamSerieDetails,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import {
    SeasonContainerPlaybackToggleRequest,
    SeasonContainerSeriesPlaybackToggleRequest,
} from '@iptvnator/ui/components';
import {
    getSeriesEpisodeMetadata,
    getSeriesPlaybackNavigation,
    inlineSeriesEpisodeState,
    type PlaybackFallbackRequest,
    type SeriesPlaybackEpisodeState,
} from '@iptvnator/ui/playback';
import { AccountPlaceGate } from '../account-full/account-place-gate';
import {
    injectXtreamRecentHistory,
    xtreamPlayedDetail,
} from '../xtream-recent-history';
import { XTREAM_SERIES_RESUME_TARGET } from './serial-details-resume-target.token';
import {
    externalEpisodeSessionIds,
    isEpisodeLaunchPending,
    openEpisodeExternally,
    queueEpisodeChoice,
} from './serial-details-external-launch';
import { SerialDetailsPlaybackPositionState } from './serial-details-playback-position-state';
import {
    SerialDetailsSeasonWatchService,
    type SerialDetailsWatchScope,
} from './serial-details-season-watch.service';
import { SerialDetailsWatchToggles } from './serial-details-watch-toggles';
import { buildSerialEpisodePlayback } from './serial-episode-playback';

export type XtreamSerieDetailsView = XtreamSerieDetails & {
    readonly series_id: number;
};

interface SerialDetailsPlaybackBindings {
    readonly selectedItem: Signal<XtreamSerieDetailsView | null>;
}

/** Page instances created so far: a recreated page must not reuse a token. */
let pageInstances = 0;

/**
 * Component-provided service that owns the episode playback concern of the
 * serial details view: inline playback state, per-episode playback
 * positions, external-player session tracking, and playback orchestration.
 */
@Injectable()
export class SerialDetailsPlaybackService {
    private readonly route = inject(ActivatedRoute);
    private readonly xtreamStore = inject(XtreamStore);
    /**
     * « Compte plein » before an episode starts, for this visit of the page —
     * « Sur la télé » too (`SerialDetailsTvCastService`).
     */
    readonly place = new AccountPlaceGate(() => this.pageToken());
    private readonly settingsStore = inject(SettingsStore);
    private readonly playbackPositions = inject(PORTAL_PLAYBACK_POSITIONS);
    private readonly playbackPositionBridge = inject(
        PlaybackPositionRuntimeBridgeService
    );
    readonly portalPlayer = inject(PORTAL_PLAYER);
    readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK);
    private readonly recordRecentItem = injectXtreamRecentHistory();
    private readonly resumeTarget = inject(XTREAM_SERIES_RESUME_TARGET);
    /**
     * « ▶ Lire » on an actor's sheet (A2b), read once on arrival — from the
     * navigation under way, or the history entry it left: the series plays
     * its quick start (the episode in progress, else the first) once its
     * positions are known. Never for a series the page moves to afterwards.
     */
    private playOnArrival = readPlayOnArrival(
        inject(Router, { optional: true })?.currentNavigation?.()?.extras
            .state ?? window.history.state
    );
    private seriesOpened = 0;
    private readonly seasonWatch = inject(SerialDetailsSeasonWatchService);
    private readonly logger = createLogger('SerialDetailsPlayback');
    private readonly savePosition = (
        playlistId: string,
        position: PlaybackPositionData
    ) => this.playbackPositions.savePlaybackPosition(playlistId, position);

    private readonly bindings = signal<SerialDetailsPlaybackBindings | null>(
        null
    );
    private readonly currentPlaylistId = computed(
        () => this.xtreamStore.currentPlaylist()?.id ?? ''
    );
    private readonly playbackPositionState =
        new SerialDetailsPlaybackPositionState();
    private readonly watchToggles = new SerialDetailsWatchToggles({
        playbackPositions: this.playbackPositions,
        seasonWatch: this.seasonWatch,
        state: this.playbackPositionState,
        playlistId: () => this.currentPlaylistId(),
        seriesXtreamId: () => Number(this.selectedItem()?.series_id ?? 0),
        reloadStorePositions: (playlistId) =>
            this.xtreamStore.loadAllPositions(playlistId),
    });
    readonly inlinePlayback = signal<ResolvedPortalPlayback | null>(null);
    /**
     * The films' writer, so episodes get the same throttle, resume latch,
     * immediate seek write and flush — declared after `inlinePlayback`, which
     * it captures.
     */
    private readonly positionWriter = createInlinePlaybackPositionWriter({
        playback: this.inlinePlayback,
        save: (playlistId, position) =>
            void this.savePosition(playlistId, position),
        onSaved: (position) => this.playbackPositionState.update(position),
    });
    readonly inlinePlaybackSessionEpisodeState =
        signal<SeriesPlaybackEpisodeState<XtreamSerieEpisode> | null>(null);
    readonly episodePlaybackPositions = this.playbackPositionState.positions;
    readonly openingEpisodeId = signal<number | null>(null);
    readonly activeEpisodeId = signal<number | null>(null);
    readonly seasonWatchBatchRunning = this.seasonWatch.batchRunning;

    readonly quickStartAction = computed(() => {
        const item = this.selectedItem();
        if (!item) {
            return null;
        }

        return getSeriesQuickStartAction({
            seasons: item.episodes ?? {},
            playbackPositions: this.episodePlaybackPositions(),
        });
    });
    readonly inlineEpisodeState =
        computed<SeriesPlaybackEpisodeState<XtreamSerieEpisode> | null>(() =>
            inlineSeriesEpisodeState(
                this.inlinePlayback(),
                this.selectedItem()?.episodes
            )
        );
    readonly inlineEpisodeMetadata = computed(() =>
        getSeriesEpisodeMetadata(this.inlineEpisodeState())
    );
    readonly inlineSeriesNavigation = computed(() =>
        getSeriesPlaybackNavigation(
            this.inlineEpisodeState(),
            this.settingsStore.seriesAutoplay?.() !== false
        )
    );

    constructor() {
        inject(DestroyRef).onDestroy(
            observeActivityChanges(() => {
                const id = this.currentPlaylistId();
                const seriesId = Number(this.selectedItem()?.series_id);
                if (id && seriesId)
                    void this.loadSeriesPlaybackPositions(id, seriesId);
            })
        );
        // A launch still closing its predecessor must not outlive the page.
        inject(DestroyRef).onDestroy(() => this.bindings.set(null));
        effect(() => {
            const ids = externalEpisodeSessionIds(
                this.externalPlayback.activeSession(),
                this.selectedItem()?.series_id,
                this.currentPlaylistId()
            );
            this.openingEpisodeId.set(ids.opening);
            this.activeEpisodeId.set(ids.active);
        });

        effect(() => {
            const target = this.resumeTarget();
            const selectedItem = this.selectedItem();
            const playlistId = this.currentPlaylistId();

            if (!target || !selectedItem || !playlistId) {
                return;
            }

            const episode = this.playbackPositionState.takeResumeEpisode({
                playlistId,
                selectedItem,
                target,
            });
            if (!episode) {
                return;
            }

            untracked(() => this.playEpisode(episode));
        });

        effect(() => {
            const selectedItem = this.selectedItem();
            const playlistId = this.currentPlaylistId();
            const action = this.quickStartAction();
            if (
                !this.playOnArrival ||
                !selectedItem ||
                !playlistId ||
                !action ||
                action.disabled ||
                !this.playbackPositionState.isLoaded(
                    playlistId,
                    Number(selectedItem.series_id)
                )
            ) {
                return;
            }
            this.playOnArrival = false;
            clearPlayOnArrival();
            untracked(() => this.playEpisode(action.episode));
        });

        const unsubscribePositionUpdates =
            this.playbackPositionBridge.onPlaybackPositionUpdate((data) =>
                this.playbackPositionState.updateIfShown(data, {
                    playlistId: this.currentPlaylistId(),
                    seriesXtreamId: Number(this.selectedItem()?.series_id ?? 0),
                })
            ) ?? null;

        inject(DestroyRef).onDestroy(() => {
            unsubscribePositionUpdates?.();
        });
    }

    /** Connects the service to the owning component's reactive state. */
    bind(bindings: SerialDetailsPlaybackBindings): void {
        this.bindings.set(bindings);
    }

    /** Clears all playback state when switching to another series. */
    resetForNewSeries(): void {
        // The request was for the series the page opened on.
        if (this.seriesOpened++ > 0) this.playOnArrival = false;
        this.pageGeneration += 1;
        this.closeInlinePlayer();
        this.playbackPositionState.reset();
        this.openingEpisodeId.set(null);
        this.activeEpisodeId.set(null);
    }

    /**
     * `player` forces MPV/VLC (the "…" menu); history and the launch position
     * are recorded either way. `fromStart` starts at 0 despite the saved
     * position (the episode menu's "Play from beginning"); only its offset is
     * dropped, its measured length still goes to the inline player, whose
     * sound relay falls back on it — MPV and VLC never receive it
     * (3R-REPRISE-BANDEAU-ABSENT).
     */
    playEpisode(
        episode: XtreamSerieEpisode,
        player?: ExternalPlayerName,
        fromStart = false
    ): Promise<ExternalPlayerSession | void> | void {
        // A forced launch still settling owns the next start: the latest
        // choice made meanwhile replaces its player once it settled.
        const owner = this.launchOwner();
        if (!player && owner && this.forcedLaunchPending()) {
            queueEpisodeChoice(this, owner, episode, (queued) =>
                this.playEpisode(queued, undefined, fromStart)
            );
            return;
        }
        const playlist = this.xtreamStore.currentPlaylist();
        const selectedItem = this.selectedItem();
        if (!playlist || !selectedItem) {
            return;
        }

        const streamUrl = this.xtreamStore.constructEpisodeStreamUrl(episode);
        // « Compte plein » (the mock-up of 17 Nov 2026): the first start on
        // the account asks before the history or the player change, so
        // « Annuler » leaves both as they were; the next episode, while this
        // app reads from the account, starts in the same tick as before.
        const asking = this.place.ask(playlist, streamUrl, () =>
            this.playEpisode(episode, player, fromStart)
        );
        if (asking) return asking;
        this.recordView(streamUrl, selectedItem);
        const position = this.episodePlaybackPositions().get(
            Number(episode.id)
        );
        const { playback, episodeState } = buildSerialEpisodePlayback({
            playlist,
            selectedItem,
            episode,
            streamUrl,
            startTime: fromStart ? 0 : position?.positionSeconds,
            knownDurationSeconds: position?.durationSeconds,
        });
        return this.startPlayback(playback, episodeState, player);
    }

    /**
     * The series enters the history — once its player (or the TV) really
     * plays it (PlaybackHistoryGate).
     */
    recordView(streamUrl: string, selectedItem: XtreamSerieDetailsView): void {
        this.recordRecentItem(streamUrl, {
            xtreamId: this.route.snapshot.params['serialId'],
            contentType: 'series',
            backdropUrl: selectedItem.info?.backdrop_path?.[0],
            playedContent: xtreamPlayedDetail(selectedItem.info),
        });
    }

    /** Where the inline player is, written there and then (before the TV takes it). */
    flushInlinePosition(): void {
        this.positionWriter.flush();
    }

    playQuickStartEpisode(): void {
        const action = this.quickStartAction();
        if (action && !action.disabled) {
            this.playEpisode(action.episode);
        }
    }

    playPreviousEpisode(): void {
        const previous = this.inlineEpisodeState()?.previous;
        if (previous) {
            this.playEpisode(previous);
        }
    }

    playNextEpisode(): void {
        const next = this.inlineEpisodeState()?.next;
        if (next) {
            this.playEpisode(next);
        }
    }

    handleInlinePlaybackEnded(): void {
        // The end itself is written (Hugo, 30 Nov 2026 at 20:04: « au moment
        // où je quitte la série ou le film, ça doit bien enregistrer la
        // dernière position »): without a next episode nothing else would
        // until the player closes, up to 15 s (the throttle) behind.
        this.positionWriter.flush();
        const navigation = this.inlineSeriesNavigation();
        if (!navigation?.autoplayEnabled || !navigation.canNext) {
            return;
        }
        this.playNextEpisode();
    }

    closeInlinePlayer(): void {
        // Where the viewer left off, even within the throttle's 15s.
        this.positionWriter.flush();
        this.inlinePlayback.set(null);
        this.inlinePlaybackSessionEpisodeState.set(null);
        this.positionWriter.reset();
    }

    handleInlineTimeUpdate(event: {
        currentTime: number;
        duration: number;
    }): void {
        this.positionWriter.handleTimeUpdate(event);
    }

    handleExternalFallbackRequest(request: PlaybackFallbackRequest): void {
        const launch = this.portalPlayer.openExternalPlayback(
            request.playback,
            request.player
        );
        request.trackLaunch(launch);
        const token = this.pageToken();
        void this.playbackPositionState.recordExternalLaunch(
            request.playback,
            launch,
            this.savePosition,
            () => this.pageToken() === token
        );
    }

    handlePlaybackToggleRequested(
        request: SeasonContainerPlaybackToggleRequest
    ): Promise<void> {
        return this.watchToggles.toggleEpisode(request);
    }

    handleWatchToggleRequested(
        request: SeasonContainerSeriesPlaybackToggleRequest,
        scope: SerialDetailsWatchScope
    ): Promise<void> {
        return this.watchToggles.toggleBatch(request, scope);
    }

    async loadSeriesPlaybackPositions(
        playlistId: string,
        seriesXtreamId: number
    ): Promise<void> {
        return this.playbackPositionState.load(playlistId, seriesXtreamId, () =>
            this.playbackPositions.getSeriesPlaybackPositions(
                playlistId,
                seriesXtreamId
            )
        );
    }

    selectedItem(): XtreamSerieDetailsView | null {
        return this.bindings()?.selectedItem() ?? null;
    }

    /** A forced MPV/VLC launch of this series that has not settled yet. */
    readonly forcedLaunchPending = computed(() =>
        isEpisodeLaunchPending(this.launchOwner())
    );

    /** Distinguishes this page instance from one that replaced it. */
    private readonly pageInstance = ++pageInstances;
    /** Bumped for every series the page shows: a return to the same series is a new visit. */
    private pageGeneration = 0;

    /**
     * Identifies the series AND the visit: a launch's bookkeeping applies
     * only while the page still shows what it showed when the launch
     * started, not after leaving and coming back.
     */
    pageToken(): string {
        return `${this.launchOwner()}#${this.pageInstance}.${this.pageGeneration}`;
    }

    /** `playlist:series` of the page, null once it is gone or shows another series. */
    launchOwner(): string | null {
        const seriesId = this.selectedItem()?.series_id;
        return seriesId ? `${this.currentPlaylistId()}:${seriesId}` : null;
    }

    private startPlayback(
        playback: ResolvedPortalPlayback,
        episodeState: SeriesPlaybackEpisodeState<XtreamSerieEpisode> | null,
        player?: ExternalPlayerName
    ): Promise<ExternalPlayerSession | void> | void {
        // The episode being replaced keeps where it was left.
        this.positionWriter.flush();
        this.positionWriter.reset();
        if (!player && this.portalPlayer.isEmbeddedPlayer()) {
            this.inlinePlaybackSessionEpisodeState.set(episodeState);
            this.inlinePlayback.set(playback);
            return;
        }

        this.closeInlinePlayer();
        const launch = player
            ? openEpisodeExternally(this, playback, player)
            : this.portalPlayer.openResolvedPlayback(playback, true);
        // The bookkeeping never rejects; a forced launch's failure is the
        // menu's to report, which awaits the launch it asked for.
        const token = this.pageToken();
        const stillShown = () => this.pageToken() === token;
        const settled = launch.catch((error) => {
            this.logger.warn('External launch failed', error);
            return undefined;
        });
        void this.playbackPositionState.recordExternalLaunch(
            playback,
            settled.then((session) => (stillShown() ? session : undefined)),
            this.savePosition,
            stillShown
        );
        return launch;
    }
}
