import { Signal, computed, signal } from '@angular/core';
import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { EpisodeSearchMatch, searchEpisodes } from './episode-search';

/** What the search reads from `SeasonContainerComponent`. */
export interface EpisodeSearchSources {
    readonly seasons: Signal<Record<string, XtreamSerieEpisode[]>>;
    readonly sortedSeasonKeys: Signal<string[]>;
    readonly seriesId: Signal<number>;
    /** What each row takes off its title: a word is looked for in the rest. */
    readonly seriesTitle: Signal<string>;
    readonly selectedSeason: Signal<string | undefined>;
}

export type EpisodeSearchState = ReturnType<typeof createEpisodeSearchState>;

/**
 * Idea 23 (CHOISIES.md:108): the sheet's episode search, kept out of
 * `SeasonContainerComponent` (at the max-lines cap) as its auto-select
 * state is. `matches` is `null` while the query names nothing: the seasons
 * show as before. What was typed belongs to its series: another series
 * opens with the field empty.
 */
export function createEpisodeSearchState(sources: EpisodeSearchSources) {
    const typed = signal<{ seriesId: number; text: string } | null>(null);

    const query = computed(() => {
        const current = typed();
        return current && current.seriesId === sources.seriesId()
            ? current.text
            : '';
    });

    const matches = computed<EpisodeSearchMatch[] | null>(() =>
        searchEpisodes(
            sources.seasons(),
            sources.sortedSeasonKeys(),
            query(),
            sources.seriesTitle()
        )
    );

    const episodes = computed(
        () => matches()?.map(({ episode }) => episode) ?? []
    );

    const matchByEpisode = computed(
        () => new Map((matches() ?? []).map((match) => [match.episode, match]))
    );

    return {
        query,
        matches,
        episodes,
        /** The season written before « E04 » while a search shows: « S02E04 ». */
        seasonOf: (episode: XtreamSerieEpisode): number | null =>
            matchByEpisode().get(episode)?.season ?? null,
        /**
         * The season an episode's info and watched mark go by: a found
         * episode's own, else the selected one (rows of other seasons show
         * while a search lists them).
         */
        seasonKeyOf: (episode: XtreamSerieEpisode): string | undefined =>
            matchByEpisode().get(episode)?.seasonKey ??
            sources.selectedSeason(),
        search: (text: string): void =>
            typed.set({ seriesId: sources.seriesId(), text }),
        clear: (): void => typed.set(null),
    };
}
