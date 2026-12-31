import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    Signal,
    signal,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
    type InlinePlaybackTime,
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    createInlinePlaybackPositionWriter,
    getSeriesQuickStartAction,
    portalStartSeconds,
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
import type { StartWanted } from '../account-full/account-full-check.service';
import { AccountPlaceGate } from '../account-full/account-place-gate';
import {
    injectXtreamRecentHistory,
    xtreamSeen,
} from '../xtream-recent-history';
import { SerialDetailsArrival } from './serial-details-arrival';
import { SerialDetailsEpisodeStart } from './serial-details-episode-start';
import { SerialDetailsLocalEpisodes } from './serial-details-local-episodes';
import {
    type EpisodeOfCopy,
    SerialDetailsOtherCopy,
} from './serial-details-other-copy';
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

/** Where an episode starts, and from which file. */
interface EpisodeStart {
    readonly fromStart: boolean;
    /** The mark « Compte plein » just let through. */
    readonly answered?: object | null;
    /** Its file on a disk. */
    readonly local?: LocalFilmCopy | null;
    /** Another copy of the series, and the second it goes on from. */
    readonly copy?: EpisodeOfCopy | null;
    readonly at?: number;
    readonly wanted?: StartWanted;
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
        showStarting: (episode) =>
            void this.episodeStart.show(Number(episode.id), {}),
        start: (episode, fromStart, local) =>
            this.startEpisode(episode, {
                fromStart,
                local,
                copy: local ? null : this.otherCopy.kept(episode),
            }),
    });
    /** « Changer de source tout seul »: the other copies of this series. */
    private readonly otherCopy = new SerialDetailsOtherCopy({
        playlist: () => this.xtreamStore.currentPlaylist(),
        series: () => this.selectedItem(),
        visit: () => this.pageToken(),
        start: (episode, copy, at, wanted) =>
            this.startEpisode(episode, { fromStart: false, copy, at, wanted }),
    });
    /** Whether another copy would follow the episode that plays. */
    readonly anotherCopyFollows = this.otherCopy.follows;
    readonly askNextCopyAhead = this.otherCopy.askNextAhead;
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
    /** The episode on its way: its row's spinner, and what waits for its picture. */
    private readonly episodeStart = new SerialDetailsEpisodeStart(() =>
        this.arrival.asked()
    );
    readonly startingEpisodeId = this.episodeStart.episodeId.asReadonly();
    readonly pictureAwaited = this.episodeStart.pictureAwaited;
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
    /** The page opened to play an episode: « Reprendre », « ▶ Lire ». */
    private readonly arrival = new SerialDetailsArrival({
        playlistId: () => this.currentPlaylistId(),
        series: () => this.selectedItem(),
        quickStart: () => this.quickStartAction(),
        positions: this.playbackPositionState,
        play: (episode) => void this.playEpisode(episode),
    });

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
        if (this.pageGeneration++ > 0) this.arrival.movedOn();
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
        this.otherCopy.leave();
        return this.local.play(episode, fromStart);
    }

    /** Idea 130: « Lire localement »; false leaves it to the system. */
    playDownloaded(
        episode: XtreamSerieEpisode,
        localFile: string
    ): Promise<boolean> {
        this.otherCopy.leave();
        return this.local.playFile(episode, localFile);
    }

    /**
     * `answered`: the mark of the start « Compte plein » just let through
     * (its own call again, from the sheet's answer) — it keeps its row's
     * spinner until the first picture; any other start drops the mark.
     */
    private startEpisode(
        episode: XtreamSerieEpisode,
        start: EpisodeStart
    ): Promise<void> | void {
        this.local.started();
        const { copy = null, local = null } = start;
        const playlist = this.xtreamStore.currentPlaylist();
        const selectedItem = this.selectedItem();
        if (!playlist || !selectedItem) {
            return;
        }

        const streamUrl =
            local?.streamUrl ??
            copy?.streamUrl ??
            this.xtreamStore.constructEpisodeStreamUrl(episode);
        // « Compte plein » (the mock-up of 17 Nov 2026): the first start on
        // the account asks before the history or the player change, so
        // « Annuler » leaves both as they were; the next episode, while this
        // app reads from the account, starts in the same tick as before.
        const mark = {};
        const account = copy?.playlist ?? playlist;
        const asking = this.place.ask(
            account,
            streamUrl,
            () => this.startEpisode(episode, { ...start, answered: mark }),
            start.wanted
        );
        if (asking) {
            // « Annuler », a newer start or another visit: nothing started,
            // so its mark goes — a newer start's own stays.
            return asking.then(
                this.episodeStart.show(Number(episode.id), mark),
                (error: unknown) => {
                    this.episodeStart.dropOwn(mark);
                    throw error;
                }
            );
        }
        const keepsMark = this.episodeStart.keeps(start.answered ?? null);
        this.recordView(streamUrl, selectedItem);
        const position = this.episodePlaybackPositions().get(
            Number(episode.id)
        );
        const { playback: built, episodeState } = buildSerialEpisodePlayback({
            playlist,
            selectedItem,
            episode,
            streamUrl,
            startTime:
                start.at ??
                (start.fromStart ? 0 : portalStartSeconds(position)),
            knownDurationSeconds: position?.durationSeconds,
            copy,
        });
        const playback = local ? { ...built, ...local } : built;
        this.otherCopy.plays(playback, episode, copy);
        return this.startPlayback(playback, episodeState, keepsMark);
    }

    /** Its first picture: the start shown on its row ends (3R-EPISODE-ROND-DEMARRAGE-F4). */
    handleInlinePlaybackStarted(playback: ResolvedPortalPlayback): void {
        this.episodeStart.pictureCame(playback);
        this.otherCopy.pictureCame(playback);
    }

    handleInlinePlaybackFailed(): void {
        const failed = this.inlinePlayback();
        this.episodeStart.failed(failed);
        void this.otherCopy.failed(failed);
    }

    /**
     * The series enters the history — once its player (or the TV) really
     * plays it (PlaybackHistoryGate).
     */
    recordView(streamUrl: string, selectedItem: XtreamSerieDetailsView): void {
        this.recordRecentItem(streamUrl, {
            xtreamId: this.route.snapshot.params['serialId'],
            contentType: 'series',
            ...xtreamSeen(selectedItem.info),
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
        this.otherCopy.closed();
        // Where the viewer left off, even within the throttle's 15s.
        this.positionWriter.flush();
        this.episodeStart.end();
        this.inlinePlayback.set(null);
        this.inlinePlaybackSessionEpisodeState.set(null);
        this.positionWriter.reset();
    }

    handleInlineTimeUpdate(event: InlinePlaybackTime): void {
        if (this.positionWriter.handleTimeUpdate(event))
            this.otherCopy.reached(event.currentTime);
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
        episodeState: SeriesPlaybackEpisodeState<XtreamSerieEpisode> | null,
        keepsMark: boolean
    ): Promise<void> | void {
        // The episode being replaced keeps where it was left.
        this.positionWriter.flush();
        this.positionWriter.reset();
        // From the click on, the rows under the window wait for its picture.
        this.episodeStart.plays(playback, keepsMark);
        // Asked before the player is drawn, which takes it on its way; no
        // player once the page is gone, or for a start that is not the newest.
        return this.filmAhead.start(
            playback,
            () => !!this.selectedItem() && this.episodeStart.awaits(playback),
            () => {
                this.inlinePlaybackSessionEpisodeState.set(episodeState);
                this.inlinePlayback.set(playback);
            }
        );
    }
}
