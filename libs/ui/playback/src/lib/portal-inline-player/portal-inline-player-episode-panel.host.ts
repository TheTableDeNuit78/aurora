import { computed, type Signal, signal, type TemplateRef } from '@angular/core';
import type {
    PlaybackPositionData,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type {
    FullscreenChannelPanelContext,
    FullscreenChannelPanelHost,
} from '../fullscreen-channel-panel/fullscreen-channel-panel.model';
import {
    buildFullscreenEpisodePanelSeasons,
    type FullscreenEpisodePanelSeason,
    type FullscreenPanelEpisodeLike,
    type FullscreenPanelSeasonLoadState,
    playingEpisodeOverview,
} from '../fullscreen-episode-panel/fullscreen-episode-panel.util';

const f4 = globalThis as { __f4e?: number; __f4t?: Record<string, number> };
function f4Temps<T>(quoi: string, faire: () => T): T {
    const debut = performance.now();
    const rendu = faire();
    const t = (f4.__f4t ??= {});
    t[quoi] = (t[quoi] ?? 0) + performance.now() - debut;
    return rendu;
}

export type SeasonLoadStates = Readonly<
    Record<string, Exclude<FullscreenPanelSeasonLoadState, 'loaded'>>
>;

export interface EpisodePanelHostInputs {
    /** The `#fullscreenEpisodePanel` template of the inline player. */
    template: Signal<TemplateRef<FullscreenChannelPanelContext> | undefined>;
    /** `Settings.fullscreenChannelPanel`, the one toggle for both lists. */
    panelEnabled: () => boolean;
    playback: Signal<ResolvedPortalPlayback | null>;
    seriesEpisodes: Signal<Record<
        string,
        readonly FullscreenPanelEpisodeLike[]
    > | null>;
    playbackPositions: Signal<ReadonlyMap<number, PlaybackPositionData> | null>;
    seasonLoadStates: Signal<SeasonLoadStates | null>;
    /** Per season key, the season's poster for the panel's season strip. */
    seasonPosters?: Signal<Readonly<Record<string, string>> | null>;
    seriesTitle: Signal<string | null>;
    /** The provider's own name for the series, when it is another. */
    seriesProviderName?: Signal<string | null>;
    /** Playback title, the header fallback when the host names no series. */
    fallbackTitle: Signal<string>;
}

export interface PortalInlinePlayerEpisodePanelHost extends FullscreenChannelPanelHost {
    /** Seasons handed to `app-fullscreen-episode-panel`. */
    readonly seasons: Signal<FullscreenEpisodePanelSeason[]>;
    /** The playing episode's id, or null while no episode plays inline. */
    readonly playingEpisodeId: Signal<number | null>;
    /** The playing episode's summary; a string, so a moving position does
     * not rebuild the player's title. */
    readonly playingOverview: Signal<string>;
}

/**
 * The `FULLSCREEN_CHANNEL_PANEL` host the inline player provides for its
 * nested `app-web-player-view` during series playback: the episode list
 * with season tabs, no search field. Kept out of the component so the
 * player's own responsibilities stay readable; the component only wires
 * its inputs in and stamps the panel body.
 *
 * `panelTemplate` is null — every affordance disappears — while no episode
 * plays inline (a movie never gets the panel), while the host supplied no
 * seasons, or when the user opted out of the fullscreen panel.
 *
 * `seasons` builds a row for every episode of the series: only the stamped
 * panel reads it. Read in the click that starts an episode, it kept the
 * video from being asked for (5-EPISODE-LANCE-PAGE-CALCULEE-AVANT-LA-VIDEO-F4).
 */
export function createEpisodePanelHost(
    inputs: EpisodePanelHostInputs
): PortalInlinePlayerEpisodePanelHost {
    const playingEpisodeId = computed<number | null>(() => {
        const playback = inputs.playback();
        const info = playback?.contentInfo;
        return info?.contentType === 'episode' && !playback?.isLive
            ? info.contentXtreamId
            : null;
    });
    const seasons = computed(() =>
        f4Temps('toutes les lignes', () => buildFullscreenEpisodePanelSeasons({
            episodesBySeason: inputs.seriesEpisodes(),
            currentEpisodeId: playingEpisodeId(),
            playbackPositions: inputs.playbackPositions(),
            seasonLoadStates: inputs.seasonLoadStates(),
            seasonPosters: inputs.seasonPosters?.() ?? null,
            seriesTitle: inputs.seriesTitle(),
            seriesProviderName: inputs.seriesProviderName?.() ?? null,
        }))
    );
    const hasSeasons = computed(
        () =>
            f4.__f4e === 0
                ? seasons().length > 0
                : Object.keys(inputs.seriesEpisodes() ?? {}).length > 0
    );

    return {
        seasons,
        playingEpisodeId,
        playingOverview: computed(() =>
            f4.__f4e === 0
                ? seasons().reduce(
                      (t, s) =>
                          t ||
                          (s.episodes.find((e) => e.isPlaying)?.overview ?? ''),
                      ''
                  )
                : playingEpisodeOverview(
                      inputs.seriesEpisodes(),
                      playingEpisodeId()
                  )
        ),
        panelTemplate: computed(() =>
            !inputs.panelEnabled() ||
            playingEpisodeId() === null ||
            !hasSeasons()
                ? null
                : (inputs.template() ?? null)
        ),
        panelTitle: computed(
            () => inputs.seriesTitle()?.trim() || inputs.fallbackTitle()
        ),
        // Season tabs are the panel's navigation; no search field.
        panelSearchEnabled: signal(false).asReadonly(),
        panelKind: 'episodes',
    };
}
