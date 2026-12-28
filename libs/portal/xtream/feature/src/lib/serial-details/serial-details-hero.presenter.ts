import { computed, inject, Injectable, Signal, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
    formatSeriesEpisodeCode,
    PORTAL_SHEET_PREFETCH,
    ratingChipLabel,
    sheetHeading,
    type SeriesQuickStartAction,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { SettingsStore, injectTranslationTick } from '@iptvnator/services';
import type { CrossPortalSimilarItem } from '@iptvnator/services';
import { youtubeEmbedUrl } from '@iptvnator/shared/interfaces';
import {
    createSeriesHeroState,
    type TrailerDialogData,
    TrailerDialogService,
    type SeriesHeroQuickStart,
    type SimilarRailItem,
} from '@iptvnator/ui/components';
import { injectSheetCategoryName } from '../sheet-category-names.service';
import type { SimilarCatalogItem } from '../tmdb-similar.util';
import { sheetRowExtras } from '../vod-details/sheet-row-extras';
import { injectXtreamSheetCountries } from '../xtream-sheet-countries';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';
import { seriesCatalogPreview } from './serial-details-preview';

interface SerialDetailsHeroBindings {
    readonly selectedItem: Signal<XtreamSerieDetailsView | null>;
    readonly quickStart: Signal<SeriesQuickStartAction | null>;
    readonly yearLabel: (releaseDate: string) => string | null;
    readonly similarItems: Signal<readonly SimilarCatalogItem[]>;
    readonly similarInPortals: Signal<readonly CrossPortalSimilarItem[]>;
    readonly openSimilar: (item: SimilarCatalogItem) => void;
    readonly openSimilarInPortals: (item: CrossPortalSimilarItem) => void;
    /**
     * D1202: the name of the category the sheet opened from (the
     * address's) — only the fallback for the language of a title without
     * a tag, when its own category (`selectedItem`'s `info.category_id`)
     * names nothing (3R-FICHE-PUCE-LANGUE-CATEGORIE).
     */
    readonly categoryName?: Signal<string | null>;
    /** The route's series id: the catalog row the head previews (C141 a). */
    readonly serialId?: () => unknown;
}

/** Hero presentation of the Xtream series page, see `createSeriesHeroState`. */
@Injectable()
export class SerialDetailsHeroPresenter {
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly xtreamStore = inject(XtreamStore);
    private readonly trailerDialog = inject(TrailerDialogService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });
    private readonly bindings = signal<SerialDetailsHeroBindings | null>(null);

    /**
     * H26 4-8: the series' own row (Electron), read only while its detail is
     * not there — on its way, or failed (C487 C) —: the backdrop its list
     * sent, the year a detail kept.
     */
    private readonly rowExtras = sheetRowExtras(() => {
        const bindings = this.bindings();
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        const xtreamId = Number(bindings?.serialId?.());
        return playlistId &&
            Number.isSafeInteger(xtreamId) &&
            xtreamId > 0 &&
            !bindings?.selectedItem()?.info
            ? { playlistId, xtreamId, type: 'series' }
            : null;
    });

    /**
     * C141 a (Hugo, 25 Nov 2026): while the provider's detail is on its way,
     * the head drawn from the series' catalog row (`seriesCatalogPreview`) —
     * only a row of the open playlist. C487 C (3R-FICHE-HORS-LIGNE-F5;
     * Hugo, 10 Dec 2026 at 20:54: « impossible de charger cette fiche. C'est
     * quand je n'ai pas de connexion »): kept once the detail has failed.
     */
    readonly preview = computed(() => {
        const store = this.xtreamStore;
        const playlistId = store.currentPlaylist()?.id;
        return playlistId && store.serialStreamsPlaylistId() === playlistId
            ? seriesCatalogPreview(
                  store.serialStreams(),
                  this.bindings()?.serialId?.(),
                  this.rowExtras()
              )
            : null;
    });
    /** The head's series: the loaded one, else its catalog preview. */
    readonly shownItem = computed(() => {
        const item = this.bindings()?.selectedItem() ?? null;
        return item?.info ? item : this.preview();
    });
    private readonly info = computed(() => this.shownItem()?.info ?? null);

    bind(bindings: SerialDetailsHeroBindings): void {
        this.bindings.set(bindings);
    }

    readonly quickStart = computed<SeriesHeroQuickStart | null>(() => {
        const action = this.bindings()?.quickStart() ?? null;
        return action
            ? {
                  labelKey: action.labelKey,
                  labelParams: action.labelParams,
                  episodeLabel: action.episodeLabel,
                  icon: action.icon,
                  disabled: action.disabled,
                  kind: action.kind,
                  position: action.position,
                  episodeCode: formatSeriesEpisodeCode(
                      action.episode.season,
                      action.episode.episode_num
                  ),
              }
            : null;
    });

    /** D798: the account's series, as the cards on Series compare them. */
    private readonly countries = injectXtreamSheetCountries(
        'series',
        this.xtreamStore
    );

    /**
     * 3R-FICHE-PUCE-LANGUE-CATEGORIE (Hugo, 7 Dec 2026, 03:14): the series'
     * OWN category's name, the one its category line shows — wherever the
     * sheet opened from; null while no list names it (`heading` then takes
     * the address's).
     */
    private readonly titleCategoryName = injectSheetCategoryName(
        () => 'series',
        () => this.bindings()?.selectedItem()?.info?.category_id
    );

    /**
     * The title without « FR - », the language apart (`sheetHeading`);
     * without a tag, its category's language (D1202): the title's OWN category
     * once its name is known (a name without a language gives no chip, never
     * the address's); the address's category only while no name is found.
     * TMDB's title, once enrichment brought it, in the name's place (the old
     * sheet's `tmdb?.title ?? series.name`, SeriesDetailPage.tsx:729).
     */
    private readonly heading = computed(() =>
        sheetHeading(
            this.info()?.name,
            this.info()?.releaseDate,
            this.countries(),
            this.titleCategoryName() ?? this.bindings()?.categoryName?.(),
            this.info()?.tmdb_title
        )
    );

    /** The old sheet's first chip: the provider's language, or null. */
    readonly languageChip = computed(() => this.heading().language);

    /** The provider's name under TMDB's title: the `h1`'s hint, or null. */
    readonly titleHint = computed(() => this.heading().providerTitle ?? null);

    readonly hero = createSeriesHeroState({
        // « (2026) » shows once, beside the title, as on a movie's sheet.
        title: computed(() => this.heading().title),
        sourceLabel: computed(() => this.xtreamStore.currentPlaylist()?.name),
        status: computed(() => this.info()?.tmdb_status),
        year: computed(() => {
            const releaseDate = this.info()?.releaseDate;
            return releaseDate
                ? (this.bindings()?.yearLabel(releaseDate) ??
                      releaseDate.slice(0, 4))
                : null;
        }),
        tmdbGenres: computed(() => this.info()?.tmdb_genres),
        genre: computed(() => this.info()?.genre),
        tmdbCountries: computed(() => this.info()?.tmdb_countries),
        tmdbCast: computed(() => this.info()?.tmdb_cast),
        cast: computed(() => this.info()?.cast),
        tmdbDirectors: computed(() => this.info()?.tmdb_directors),
        director: computed(() => this.info()?.director),
        quickStart: this.quickStart,
        translate: this.translate,
        language: this.languageTick,
    });

    /** The old sheet's « ★ 8.5 »: one decimal, as on a movie's sheet; a
     * zero or a provider stand-in is no rating. */
    readonly ratingChip = computed(() => ratingChipLabel(this.info()?.rating));

    /** The old sheet's « 3 saison(s) »: the seasons that have episodes;
     * null while they are on their way. */
    readonly seasonCount = computed(() => {
        const episodes = this.bindings()?.selectedItem()?.episodes ?? {};
        const count = Object.values(episodes).filter(
            (season) => (season?.length ?? 0) > 0
        ).length;
        return count > 0 ? count : null;
    });

    /** The old sheet's « 45 min/ép. »: whole minutes above zero; a
     * provider's « 0 », blank or stand-in is no chip. */
    readonly episodeRunTime = computed(() => {
        const minutes = Number(this.info()?.episode_run_time);
        return Number.isFinite(minutes) && minutes > 0
            ? Math.round(minutes)
            : null;
    });

    readonly similarRailItems = computed<SimilarRailItem[]>(() => [
        ...(this.bindings()?.similarItems() ?? []).map((item) => ({
            key: `c${item.id}`,
            title: item.title,
            posterUrl: item.posterUrl,
            year: item.year,
        })),
        ...(this.bindings()?.similarInPortals() ?? []).map((item) => ({
            key: `x${item.match.playlistId}-${item.match.xtreamId}`,
            title: item.title,
            posterUrl: item.posterUrl,
            year: item.year,
            tooltip: `${item.title} — ${item.match.playlistName}`,
        })),
    ]);

    readonly trailerEmbedUrl = computed(() =>
        youtubeEmbedUrl(this.info()?.youtube_trailer)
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
        const local = this.localSimilar(item);
        if (local) {
            bindings?.openSimilar(local);
            return;
        }
        const crossPortal = bindings
            ?.similarInPortals()
            .find(
                (candidate) =>
                    `x${candidate.match.playlistId}-${candidate.match.xtreamId}` ===
                    item.key
            );
        if (crossPortal) {
            bindings?.openSimilarInPortals(crossPortal);
        }
    }

    /**
     * C145 d2: a poster of the row rested on for 0.15 s, or pressed
     * (`urgent`): the series it opens is asked ahead. One from another portal
     * asks nothing — its sheet opens in that portal.
     */
    prefetchSimilarRailItem(item: SimilarRailItem, urgent: boolean): void {
        const local = this.localSimilar(item);
        if (local) {
            this.sheetPrefetch?.prefetch(
                { kind: 'series', id: local.id, categoryId: local.categoryId },
                urgent
            );
        }
    }

    private localSimilar(
        item: SimilarRailItem
    ): SimilarCatalogItem | undefined {
        return this.bindings()
            ?.similarItems()
            .find((candidate) => `c${candidate.id}` === item.key);
    }
}
