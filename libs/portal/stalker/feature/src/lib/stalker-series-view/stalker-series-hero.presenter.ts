import { computed, inject, Injectable, Signal, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
    formatSeriesEpisodeCode,
    ratingChipLabel,
    sheetHeading,
} from '@iptvnator/portal/shared/util';
import {
    StalkerStore,
    type StalkerSelectedVodItem,
} from '@iptvnator/portal/stalker/data-access';
import {
    SettingsStore,
    type CrossPortalSimilarItem,
    injectTranslationTick,
} from '@iptvnator/services';
import {
    youtubeEmbedUrl,
    type XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import {
    createSeriesHeroState,
    DETAIL_SIMILAR_SOURCE,
    mergeSimilarRailItems,
    type TrailerDialogData,
    TrailerDialogService,
    type SeriesHeroQuickStart,
    type SimilarRailItem,
} from '@iptvnator/ui/components';
import type { StalkerQuickStartButton } from './stalker-series-quick-start';

interface StalkerSeriesHeroBindings {
    readonly displayItem: Signal<StalkerSelectedVodItem | null>;
    readonly quickStart: Signal<StalkerQuickStartButton | null>;
    readonly yearLabel: (releaseDate: string) => string | null;
    readonly episodesBySeason: Signal<
        Readonly<Record<string, readonly XtreamSerieEpisode[]>>
    >;
    /** A lazy VOD series' seasons whose episodes are still to load. */
    readonly unloadedSeasonKeys: Signal<readonly string[]>;
    readonly similarInPortals: Signal<readonly CrossPortalSimilarItem[]>;
    readonly openSimilarInPortals: (item: CrossPortalSimilarItem) => void;
}

/** Hero presentation of the Stalker series page, see `createSeriesHeroState`. */
@Injectable()
export class StalkerSeriesHeroPresenter {
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly stalkerStore = inject(StalkerStore);
    private readonly trailerDialog = inject(TrailerDialogService);
    private readonly localSimilar = inject(DETAIL_SIMILAR_SOURCE, {
        optional: true,
    });
    private readonly settingsStore = inject(SettingsStore);
    private readonly bindings = signal<StalkerSeriesHeroBindings | null>(null);
    private readonly info = computed(
        () => this.bindings()?.displayItem()?.info ?? null
    );

    bind(bindings: StalkerSeriesHeroBindings): void {
        this.bindings.set(bindings);
    }

    readonly quickStart = computed<SeriesHeroQuickStart | null>(() => {
        const button = this.bindings()?.quickStart() ?? null;
        if (!button) {
            return null;
        }
        const action = button.action;
        return {
            labelKey: button.labelKey,
            labelParams: button.labelParams,
            episodeLabel: button.episodeLabel,
            icon: button.icon,
            disabled: button.disabled,
            kind: action?.kind ?? null,
            position: action?.position ?? null,
            episodeCode: action
                ? formatSeriesEpisodeCode(
                      action.episode.season,
                      action.episode.episode_num,
                      action.episode.seasonUnknown
                  )
                : // A lazy season still to load: its label is the code alone.
                  button.lazySeason && button.episodeLabel,
        };
    });

    /**
     * The title without « FR - », the language apart, as on the Xtream sheet.
     * A portal's cards compare no countries and name no category: neither
     * does its sheet.
     */
    private readonly heading = computed(() =>
        sheetHeading(this.info()?.name, this.info()?.releasedate)
    );

    /** The old sheet's first chip: the provider's language, or null. */
    readonly languageChip = computed(() => this.heading().language);

    /** The old sheet's « ★ 8.5 »: one decimal; a zero is no rating. */
    readonly ratingChip = computed(() =>
        ratingChipLabel(this.info()?.rating_imdb)
    );

    /** Kinopoisk's own, written as the « ★ » is: never « 7.455 ». */
    readonly kinopoiskRating = computed(() =>
        ratingChipLabel(this.info()?.rating_kinopoisk)
    );

    /**
     * The old sheet's « 3 saison(s) »: the seasons that have episodes, a lazy
     * series' seasons still to load included. Null while the list is on its
     * way, and for a portal that does not say the season.
     */
    readonly seasonCount = computed(() => {
        const bindings = this.bindings();
        const unloaded = bindings?.unloadedSeasonKeys() ?? [];
        const seasons = Object.entries(bindings?.episodesBySeason() ?? {});
        if (
            seasons.some(([, episodes]) =>
                episodes.some((episode) => episode.seasonUnknown)
            )
        ) {
            return null;
        }
        const count = seasons.filter(
            ([key, episodes]) => episodes.length > 0 || unloaded.includes(key)
        ).length;
        return count > 0 ? count : null;
    });

    readonly hero = createSeriesHeroState({
        // « (2026) » shows once, beside the title, as on the Xtream sheet.
        title: computed(() => this.heading().title),
        sourceLabel: computed(() => this.stalkerStore.currentPlaylist()?.title),
        status: computed(() => this.info()?.tmdb_status),
        year: computed(() => {
            const releaseDate = this.info()?.releasedate;
            return releaseDate
                ? (this.bindings()?.yearLabel(releaseDate) ?? releaseDate)
                : null;
        }),
        tmdbGenres: computed(() => this.info()?.tmdb_genres),
        genre: computed(() => this.info()?.genre),
        tmdbCountries: computed(() => this.info()?.tmdb_countries),
        tmdbCast: computed(() => this.info()?.tmdb_cast),
        cast: computed(() => this.info()?.actors),
        tmdbDirectors: computed(() => this.info()?.tmdb_directors),
        director: computed(() => this.info()?.director),
        quickStart: this.quickStart,
        translate: this.translate,
        language: this.languageTick,
    });

    readonly similarRailItems = computed(() =>
        mergeSimilarRailItems(
            this.localSimilar?.items() ?? [],
            (this.bindings()?.similarInPortals() ?? []).map((item) => ({
                key: `x${item.match.playlistId}-${item.match.xtreamId}`,
                title: item.title,
                posterUrl: item.posterUrl,
                year: item.year,
                tooltip: `${item.title} — ${item.match.playlistName}`,
            }))
        )
    );

    /** TMDB enrichment supplies the trailer; Stalker portals send none. */
    readonly trailerEmbedUrl = computed(() =>
        youtubeEmbedUrl(this.info()?.tmdb_trailer)
    );
    /** Settings → Playback → Play trailers in details background. */
    readonly trailerBackdropUrl = computed(() =>
        this.settingsStore.detailTrailerBackdrop?.() === true
            ? this.trailerEmbedUrl()
            : null
    );

    /**
     * The pointer rests on the trailer's button (5-BANDE-ANNONCE-DES-LE-SURVOL-F3).
     * Pressed at once, nothing is prepared: the modal's own player starts by itself.
     */
    prepareTrailer(): void {
        const trailer = this.trailer();
        if (trailer) this.trailerDialog.prepare(trailer);
    }

    openTrailer(): void {
        const trailer = this.trailer();
        if (trailer) this.trailerDialog.open(trailer);
    }

    private trailer(): TrailerDialogData | null {
        const embedUrl = this.trailerEmbedUrl();
        if (!embedUrl) return null;
        return { embedUrl, title: this.hero.title() };
    }

    openSimilarRailItem(item: SimilarRailItem): void {
        const bindings = this.bindings();
        const match = bindings
            ?.similarInPortals()
            .find(
                (candidate) =>
                    `x${candidate.match.playlistId}-${candidate.match.xtreamId}` ===
                    item.key
            );
        if (match) {
            this.localSimilar?.rememberOrigin();
            bindings?.openSimilarInPortals(match);
        } else {
            this.localSimilar?.open(item);
        }
    }
}
