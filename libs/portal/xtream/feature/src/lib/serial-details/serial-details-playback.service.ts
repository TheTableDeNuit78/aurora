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
    type InlinePlaybackTime,
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    clearPlayOnArrival,
    createInlinePlaybackPositionWriter,
    getSeriesQuickStartAction,
    portalStartSeconds,
    readPlayOnArrival,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    PlaybackPositionRuntimeBridgeService,
    SettingsStore,
} from '@iptvnator/services';
import {
    type LocalFilmCopy,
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
    injectFilmAhead,
    inlineSeriesEpisodeState,
    type SeriesPlaybackEpisodeState,
} from '@iptvnator/ui/playback';
import { AccountPlaceGate } from '../account-full/account-place-gate';
import {
    injectXtreamRecentHistory,
    xtreamPlayedDetail,
} from '../xtream-recent-history';
import { SerialDetailsLocalEpisodes } from './serial-details-local-episodes';
import { XTREAM_SERIES_RESUME_TARGET } from './serial-details-resume-target.token';
import { injectKnownSeriesRows } from './serial-details-known-rows';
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
 * positions, and playback orchestration — every episode plays in the app's
 * own player (3R-LECTEURS-HTML5-SEUL-F5: no MPV or VLC any more).
 */
@Injectable()
export class SerialDetailsPlaybackService {
    /** Idea 130: the episodes on the disk, in this same player. */
    private readonly local = new SerialDetailsLocalEpisodes({
        playlistId: () => this.currentPlaylistId(),
        visit: () => this.pageToken(),
        readsDisk: () => !!this.inlinePlayback()?.localFile,
        positionOf: (id) => this.episodePlaybackPositions().get(id) ?? null,
        showStarting: (episode) => void this.showStarting(episode, {}),
        start: (episode, fromStart, copy) =>
            this.startEpisode(episode, fromStart, null, copy),
    });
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
    /**
     * An MPV/VLC session of this series opened elsewhere, which « Sur la
     * télé » (EN PAUSE, `SerialDetailsTvCastService`) closes before the TV
     * takes the account — this page never opens one.
     */
    readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK);
    private readonly recordRecentItem = injectXtreamRecentHistory();
    private readonly filmAhead = injectFilmAhead();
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
        new SerialDetailsPlaybackPositionState(
            () => this.selectedItem(),
            injectKnownSeriesRows()
        );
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
        save: this.savePosition,
        onSaved: (position) => {
            this.playbackPositionState.update(position);
            // The next sheet of this series opens on it.
            this.xtreamStore.showEpisodePosition(position);
        },
    });
    readonly inlinePlaybackSessionEpisodeState =
        signal<SeriesPlaybackEpisodeState<XtreamSerieEpisode> | null>(null);
    /**
     * 3R-EPISODE-ROND-DEMARRAGE-F4 (C507 B): the episode whose start waits —
     * on « Compte plein »'s answer, then on its first picture, or on the end
     * of its file while it downloads (idea 131) — spinning on
     * its row, as a channel does in Direct (3R-CASE-ROND-SONDE). A start that
     * asks nothing (this app already reads from the account) shows none, as
     * a zap in Direct: its player takes it in the same tick.
     */
    readonly startingEpisodeId = signal<number | null>(null);
    /** The start that owns the mark: a newer one, « Annuler » or leaving drop it. */
    private startingFor: object | null = null;
    /** Its playback, once « Compte plein » let it through: its first picture ends the mark. */
    private startingPlayback: ResolvedPortalPlayback | null = null;
    readonly episodePlaybackPositions = this.playbackPositionState.positions;
    readonly episodePositionsRead = this.playbackPositionState.answered;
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
        // A start still waiting on « Compte plein » must not outlive the
        // page: its visit token changes, the sheet's answer is dropped.
        inject(DestroyRef).onDestroy(() => this.bindings.set(null));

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

        inject(DestroyRef).onDestroy(() => unsubscribePositionUpdates?.());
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
    }

    /**
     * `fromStart` starts at 0 despite the saved position (the episode menu's
     * "Play from beginning"), as a watched episode does
     * (`portalStartSeconds`); only its offset is dropped, its measured length
     * still goes to the inline player, whose sound relay falls back on it
     * (3R-REPRISE-BANDEAU-ABSENT).
     */
    playEpisode(
        episode: XtreamSerieEpisode,
        fromStart = false
    ): Promise<void> | void {
        return this.local.play(episode, fromStart);
    }

    /** Idea 130: « Lire localement »; false leaves it to the system. */
    playDownloaded(
        episode: XtreamSerieEpisode,
        localFile: string
    ): Promise<boolean> {
        return this.local.playFile(episode, localFile);
    }

    /**
     * `answered`: the mark of the start « Compte plein » just let through
     * (its own call again, from the sheet's answer) — it keeps its row's
     * spinner until the first picture; any other start drops the mark.
     */
    private startEpisode(
        episode: XtreamSerieEpisode,
        fromStart: boolean,
        answered: object | null,
        copy: LocalFilmCopy | null = null
    ): Promise<void> | void {
        this.local.started();
        const playlist = this.xtreamStore.currentPlaylist();
        const selectedItem = this.selectedItem();
        if (!playlist || !selectedItem) {
            return;
        }

        const streamUrl =
            copy?.streamUrl ??
            this.xtreamStore.constructEpisodeStreamUrl(episode);
        // « Compte plein » (the mock-up of 17 Nov 2026): the first start on
        // the account asks before the history or the player change, so
        // « Annuler » leaves both as they were; the next episode, while this
        // app reads from the account, starts in the same tick as before.
        const mark = {};
        const asking = this.place.ask(playlist, streamUrl, () =>
            this.startEpisode(episode, fromStart, mark, copy)
        );
        if (asking) {
            // « Annuler », a newer start or another visit: nothing started,
            // so its mark goes — a newer start's own stays.
            return asking.then(
                this.showStarting(episode, mark),
                (error: unknown) => {
                    if (this.startingFor === mark) this.dropStarting();
                    throw error;
                }
            );
        }
        const keepsMark = answered !== null && answered === this.startingFor;
        if (!keepsMark) this.dropStarting();
        this.recordView(streamUrl, selectedItem);
        const position = this.episodePlaybackPositions().get(
            Number(episode.id)
        );
        const { playback: built, episodeState } = buildSerialEpisodePlayback({
            playlist,
            selectedItem,
            episode,
            streamUrl,
            startTime: fromStart ? 0 : portalStartSeconds(position),
            knownDurationSeconds: position?.durationSeconds,
        });
        const playback = copy ? { ...built, ...copy } : built;
        this.startPlayback(playback, episodeState);
        if (keepsMark) this.startingPlayback = playback;
    }

    /** Its first picture: the start shown on its row ends (3R-EPISODE-ROND-DEMARRAGE-F4). */
    handleInlinePlaybackStarted(playback: ResolvedPortalPlayback): void {
        if (playback === this.startingPlayback) this.dropStarting();
    }

    /** A failure before the first picture: nothing more starts, the mark goes. */
    handleInlinePlaybackFailed(): void {
        if (this.startingPlayback === this.inlinePlayback())
            this.dropStarting();
    }

    /** Its row spins until what this returns — its own mark, not a newer one's. */
    private showStarting(episode: XtreamSerieEpisode, mark: object) {
        this.dropStarting();
        this.startingFor = mark;
        this.startingEpisodeId.set(Number(episode.id));
        return () => {
            if (this.startingFor === mark && !this.startingPlayback)
                this.dropStarting();
        };
    }

    private dropStarting(): void {
        this.startingFor = null;
        this.startingPlayback = null;
        this.startingEpisodeId.set(null);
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
        const goesOn = navigation?.autoplayEnabled && navigation.canNext;
        // A provider's refusal in its place ended, not the episode.
        if (goesOn && !this.positionWriter.playsRefusalClip())
            this.playNextEpisode();
    }

    closeInlinePlayer(): void {
        // Where the viewer left off, even within the throttle's 15s.
        this.positionWriter.flush();
        this.dropStarting();
        this.inlinePlayback.set(null);
        this.inlinePlaybackSessionEpisodeState.set(null);
        this.positionWriter.reset();
    }

    handleInlineTimeUpdate(event: InlinePlaybackTime): void {
        this.positionWriter.handleTimeUpdate(event);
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

    /** Distinguishes this page instance from one that replaced it. */
    private readonly pageInstance = ++pageInstances;
    /** Bumped for every series the page shows: a return to the same series is a new visit. */
    private pageGeneration = 0;

    /**
     * Identifies the series AND the visit: « Compte plein »'s answer starts
     * an episode only while the page still shows what it showed when the
     * start asked, not after leaving and coming back.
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
        episodeState: SeriesPlaybackEpisodeState<XtreamSerieEpisode> | null
    ): void {
        // The episode being replaced keeps where it was left.
        this.positionWriter.flush();
        this.positionWriter.reset();
        // Before the player is drawn, which takes it on its way.
        this.filmAhead.ask(playback);
        this.inlinePlaybackSessionEpisodeState.set(episodeState);
        this.inlinePlayback.set(playback);
    }
}
