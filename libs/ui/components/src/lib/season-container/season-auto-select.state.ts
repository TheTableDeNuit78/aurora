import {
    type Signal,
    type WritableSignal,
    computed,
    effect,
    untracked,
} from '@angular/core';
import { resolveAutoSelectedSeason } from '@iptvnator/portal/shared/util';
import {
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';

/** What the auto-selection reads from `SeasonContainerComponent`. */
export interface SeasonAutoSelectSources {
    /**
     * The container's selection (see `SeasonContainerComponent.selectedSeason`).
     * Auto-select writes to it; user tab clicks write to it too and stick
     * until the series or its season set changes.
     */
    readonly selectedSeason: WritableSignal<string | undefined>;
    readonly seriesId: Signal<number>;
    readonly seasons: Signal<Record<string, XtreamSerieEpisode[]>>;
    /** Season keys in display order. */
    readonly sortedSeasonKeys: Signal<readonly string[]>;
    /** Season key of the inline-playing episode, if it is in the loaded set. */
    readonly playingSeasonKey: Signal<string | null>;
    readonly playbackPositions: Signal<
        ReadonlyMap<number, PlaybackPositionData>
    >;
    /** False while the positions are those known before storage answered. */
    readonly positionsRead: Signal<boolean>;
    getEpisodePosition(
        episode: XtreamSerieEpisode
    ): PlaybackPositionData | undefined;
    /** Stalker lazy-VOD: some seasons' episode lists are not loaded yet. */
    readonly hasUnloadedSeasons: Signal<boolean>;
    /** Stalker lazy-VOD: the seasons whose lists are not loaded yet. */
    readonly unloadedSeasonKeys: Signal<readonly string[]>;
    readonly episodeCounts: Signal<Record<string, number>>;
    readonly watchedCounts: Signal<Record<string, number>>;
    readonly seasonSelected: { emit(seasonKey: string): void };
}

export interface SeasonAutoSelectState {
    /**
     * Record that this session toggled watched state itself: the positions
     * flip that follows is then not treated as an initial load.
     */
    markLocalWatchedMutation(): void;
}

type SeasonEpisodes = Record<string, XtreamSerieEpisode[]>;
/** Always the same one: a new object would redo every season's work. */
const NO_SEASONS: SeasonEpisodes = {};

/** A provider can send no list at all for a series without an episode. */
export function seasonsOrNone(
    sent: SeasonEpisodes | null | undefined
): SeasonEpisodes {
    return sent ?? NO_SEASONS;
}

/** Key of the loaded season that holds the episode with this content id. */
export function findSeasonOfEpisode(
    seasons: Record<string, XtreamSerieEpisode[]>,
    episodeId: number
): string | null {
    for (const [key, episodes] of Object.entries(seasons)) {
        if (episodes?.some((episode) => Number(episode.id) === episodeId)) {
            return key;
        }
    }
    return null;
}

/**
 * Season auto-selection and `seasonSelected` emission of
 * `SeasonContainerComponent`. The selection re-resolves when the season key
 * set changes or when playback positions first arrive; ongoing position
 * saves do not reset it — only the empty→loaded transition of the positions
 * map does, and storage's answer after rows known before it
 * (5-FICHE-SERIE-PROGRESSION-DES-LA-1RE-IMAGE-F4: they may be late by an
 * episode); even those are ignored once this session toggled watched state
 * itself, or chose a season. All of it belongs to its series, as the episode
 * search: the component is reused across detail navigations, and another
 * series with the very same seasons starts anew.
 *
 * Registers two effects, so it must be called in an injection context (the
 * container's constructor).
 */
export function createSeasonAutoSelectState(
    sources: SeasonAutoSelectSources
): SeasonAutoSelectState {
    const autoSelectKey = computed(
        () =>
            `${sources.seriesId()}::${sources.sortedSeasonKeys().join('|')}::${
                sources.playbackPositions().size > 0 ? '1' : '0'
            }::${sources.positionsRead() ? '1' : '0'}`
    );
    let lastAutoSelectKey: string | null = null;
    let lastAutoSelectSeasonSet: string | null = null;
    let lastSeries: number | null = null;
    /** The season put here last: another one shown is the viewer's choice. */
    let autoSelected: string | undefined;
    /**
     * True once this session toggled watched state itself. From then on an
     * empty↔loaded flip of the positions map is the echo of that action, not
     * an async initial load — re-resolving on it would yank the user off the
     * season they just marked (e.g. all-watched season 1 → jump to season 2).
     */
    let hasLocalWatchedMutation = false;
    let lastEmittedSeason: string | undefined;

    /** Auto-select rules live in portal/shared/util (season-auto-select.util.ts). */
    const resolveAutoSeason = (): string | undefined =>
        resolveAutoSelectedSeason({
            keys: sources.sortedSeasonKeys(),
            playingSeasonKey: sources.playingSeasonKey(),
            seasons: sources.seasons(),
            positionOf: (episode) => sources.getEpisodePosition(episode),
            hasUnloadedSeasons:
                sources.hasUnloadedSeasons() ||
                sources.unloadedSeasonKeys().length > 0,
            unloadedSeasonKeys: sources.unloadedSeasonKeys(),
            episodeCounts: sources.episodeCounts(),
            watchedCounts: sources.watchedCounts(),
        });

    effect(() => {
        const key = autoSelectKey();
        if (key === lastAutoSelectKey) {
            return;
        }
        const series = untracked(sources.seriesId);
        if (series !== lastSeries) {
            lastSeries = series;
            lastAutoSelectSeasonSet = null;
            hasLocalWatchedMutation = false;
        }
        const seasonSet = untracked(() => sources.sortedSeasonKeys().join('|'));
        const seasonSetUnchanged = seasonSet === lastAutoSelectSeasonSet;
        lastAutoSelectKey = key;
        lastAutoSelectSeasonSet = seasonSet;
        // A positions-emptiness flip after a local watched toggle keeps
        // the current selection; only the async initial positions load
        // (or a season-set change) re-resolves the season — never over the
        // one the viewer clicked meanwhile.
        const chosen = untracked(sources.selectedSeason) !== autoSelected;
        if (seasonSetUnchanged && (hasLocalWatchedMutation || chosen)) {
            return;
        }
        autoSelected = untracked(() => resolveAutoSeason());
        sources.selectedSeason.set(autoSelected);
    });

    // Fire the lazy-load/enrichment hooks for auto-selected seasons too —
    // with tabs there is no initial "pick a season" click anymore.
    effect(() => {
        const selected = sources.selectedSeason();
        if (selected && selected !== lastEmittedSeason) {
            lastEmittedSeason = selected;
            sources.seasonSelected.emit(selected);
        }
    });

    return {
        markLocalWatchedMutation: () => {
            hasLocalWatchedMutation = true;
        },
    };
}
