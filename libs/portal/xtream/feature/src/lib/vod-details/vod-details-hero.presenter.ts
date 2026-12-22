import { computed, inject, Injectable, Signal, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
    durationChipLabel,
    formatRemainingLabel,
    playbackProgressPercent,
    PORTAL_PLAYER,
    PORTAL_SHEET_PREFETCH,
    ratingChipLabel,
    sheetGenreName,
    sheetGenreNames,
    sheetHeading,
    sheetName,
    shortCountryList,
    shortCountryName,
    type ChipLabel,
    type ExternalPlaybackButtonLabel,
    type RemainingTimeLabel,
    type SheetHeading,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    readProviderRating,
    youtubeEmbedUrl,
    type PlaybackPositionData,
    type TmdbCountryFacet,
    type TmdbEnrichedCastMember,
    type TmdbGenreFacet,
    type XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import { SettingsStore, injectTranslationTick } from '@iptvnator/services';
import type { CrossPortalSimilarItem } from '@iptvnator/services';
import {
    castMembersFromNames,
    splitPeopleNames,
    TrailerDialogService,
    type DetailActionButtonState,
    type SimilarRailItem,
} from '@iptvnator/ui/components';
import {
    injectSheetCategoryName,
    sheetMovieCategoryId,
} from '../sheet-category-names.service';
import type { SimilarCatalogItem } from '../tmdb-similar.util';
import { fileExtensionChipLabel, vodLengthSeconds } from './vod-chips.util';
import { vodMediaFacts } from './vod-media-facts.util';
import { vodSubtitleLanguages } from './vod-subtitles.util';
import { injectXtreamSheetCountries } from '../xtream-sheet-countries';

export interface VodHeroGenreChip {
    readonly label: string;
    readonly facet: TmdbGenreFacet | null;
}

export interface VodHeroCountryChip {
    readonly label: string;
    readonly facet: TmdbCountryFacet | null;
}

export interface VodHeroPrimaryAction {
    readonly label: string;
    readonly meta: string | null;
    readonly icon: string;
    readonly state: DetailActionButtonState;
    /**
     * The old sheet's hint on « Reprendre » (fiche-film.md:411-412,
     * MovieDetailPage.tsx:511-515): where it resumes, in the duration chip's
     * words (« 1 h 02 », « 42 min »), and how to start over instead — here
     * « ⋯ » › « Recommencer », the player offering no restart of its own.
     */
    readonly tooltip: string | null;
}

interface VodDetailsHeroBindings {
    readonly info: Signal<XtreamVodInfo | null>;
    readonly position: Signal<PlaybackPositionData | null>;
    readonly hasPlaybackPosition: Signal<boolean>;
    readonly isOfflinePrimary: Signal<boolean>;
    readonly externalLabel: Signal<ExternalPlaybackButtonLabel | null>;
    readonly externalIcon: Signal<string>;
    readonly externalState: Signal<DetailActionButtonState>;
    readonly formatPosition: () => string;
    readonly similarItems: Signal<readonly SimilarCatalogItem[]>;
    readonly similarInPortals: Signal<readonly CrossPortalSimilarItem[]>;
    readonly openSimilar: (item: SimilarCatalogItem) => void;
    readonly openSimilarInPortals: (item: CrossPortalSimilarItem) => void;
    /**
     * D1202: the name of the category the sheet opened from (the
     * address's) — only the fallback for the language of a title without
     * a tag, when its own category (`details`' `movie_data.category_id`)
     * names nothing (3R-FICHE-PUCE-LANGUE-CATEGORIE).
     */
    readonly categoryName?: Signal<string | null>;
    /**
     * Idea 6: the provider's whole answer for the film (`info` and
     * `movie_data`), where it lists its subtitles and its own category
     * (`movie_data.category_id`, the language chip's:
     * 3R-FICHE-PUCE-LANGUE-CATEGORIE).
     */
    readonly details?: Signal<unknown>;
}

/** Idea 6: « Sous-titres : français, anglais », its hint the whole list. */
export interface VodHeroSubtitlesChip {
    readonly label: string;
    readonly tooltip: string;
}

/** Languages named on the subtitles chip; the others make its « +N ». */
const SUBTITLES_ON_CHIP = 3;

/**
 * Presentation of the Xtream movie hero: the kind label, the chips, the
 * primary button's two lines, the resume bar, the credits, the trailer and
 * the Similar rail, all derived from the route's selected movie.
 */
@Injectable()
export class VodDetailsHeroPresenter {
    private readonly translate = inject(TranslateService);
    /**
     * Read by every computed that words a label, so a UI language switch
     * (or translations landing after the first render) re-words the hero.
     */
    private readonly languageTick = injectTranslationTick();
    private readonly xtreamStore = inject(XtreamStore);
    private readonly settingsStore = inject(SettingsStore);
    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });
    /**
     * Where « Reprendre » plays: the same question the playback service asks
     * (`vod-details-playback.service.ts`), so the hint says what the click
     * will do — no player set yet means HTML5, an embedded one.
     */
    private readonly portalPlayer = inject(PORTAL_PLAYER);
    private readonly trailerDialog = inject(TrailerDialogService);
    private readonly bindings = signal<VodDetailsHeroBindings | null>(null);

    bind(bindings: VodDetailsHeroBindings): void {
        this.bindings.set(bindings);
    }

    private readonly info = computed(() => this.bindings()?.info() ?? null);

    /**
     * 3R-FICHE-PUCE-LANGUE-CATEGORIE (Hugo, 7 Dec 2026, 03:14): the film's
     * OWN category's name, the one its category line shows — wherever the
     * sheet opened from.
     */
    private readonly titleCategoryName = injectSheetCategoryName(
        () => 'movie',
        () => sheetMovieCategoryId(this.bindings()?.details?.())
    );

    /**
     * The heading beside « (2015) »: the provider's same-year tag and its
     * « FR - » go, the language becomes the first chip (`sheetHeading`);
     * without a tag, its category's language (D1202): the title's OWN category
     * once its name is known (a name without a language gives no chip, never
     * the address's); the address's category only while no name is found.
     * TMDB's title, once enrichment brought it, in the name's place; the name
     * as the hint. `listName`, the list's name (the card's): taken when
     * `name`, the detail's, states another year (`sheetName`).
     */
    heading(
        name: string | null | undefined,
        listName?: string | null
    ): SheetHeading {
        return sheetHeading(
            sheetName(name, listName),
            this.info()?.releasedate,
            this.countries(),
            this.titleCategoryName() ?? this.bindings()?.categoryName?.(),
            this.info()?.tmdb_title,
            listName
        );
    }

    /** D798: the account's films, as the cards on Films compare them. */
    private readonly countries = injectXtreamSheetCountries(
        'vod',
        this.xtreamStore
    );

    readonly kindLabel = computed(() => {
        this.languageTick();
        const kind = this.translate.instant('WORKSPACE.DASHBOARD.TYPE_MOVIE');
        const source = this.xtreamStore.currentPlaylist()?.name?.trim();
        return source ? `${kind} · ${source}` : kind;
    });

    // The provider's `duration_secs` comes as text (« 5040 »), which the chip
    // refused: no sheet of Hugo's provider showed a length (22 Nov 2026).
    readonly durationSeconds = computed(() => vodLengthSeconds(this.info()));

    /** The old sheet's « 1 h 52 » chip. */
    readonly durationChip = computed(() => {
        this.languageTick();
        return this.label(durationChipLabel(this.durationSeconds()));
    });

    /**
     * The old sheet's « ★ 7.4 » chip: one decimal, none for a zero.
     * `rating_imdb` first, as IPTVnator (TMDB's merge fills it when the
     * provider left it empty); else the provider's `rating`, which Hugo's
     * provider sends alone (S1-11, read in the exe on 25 Nov 2026): without
     * it the chip went blank when the detail came, and stayed so where TMDB
     * knows no match. The old sheet's `m.rating` (MovieDetailPage.tsx:266).
     */
    readonly ratingChip = computed(() => {
        const info = this.info();
        return ratingChipLabel(
            readProviderRating(info?.rating_imdb) ?? info?.rating
        );
    });

    /**
     * Idea 5: the file's real quality, from the provider's scan — « 4K »,
     * « H.265 », « 8.2 Mb/s », « 23.98 i/s » — or null when it scanned
     * nothing (vod-media-facts.util.ts).
     */
    readonly mediaFacts = computed(() => vodMediaFacts(this.info()));

    /**
     * Idea 6: the subtitles the provider lists for the film — each language
     * named in the app's language (vod-subtitles.util.ts), three on the chip
     * then « +N », the whole list in its hint; « Sous-titres » alone when no
     * track names its language; null when it lists none. It says only what
     * is listed: the player is not handed these files.
     */
    readonly subtitlesChip = computed<VodHeroSubtitlesChip | null>(() => {
        this.languageTick();
        const listed = vodSubtitleLanguages(
            this.bindings()?.details?.() ?? null,
            this.translate.currentLang || this.translate.defaultLang || 'fr'
        );
        if (!listed) {
            return null;
        }
        const { names } = listed;
        if (!names.length) {
            return {
                label: this.translate.instant(
                    'PORTALS.DETAIL.SUBTITLES_CHIP_UNNAMED'
                ),
                tooltip: this.translate.instant(
                    'PORTALS.DETAIL.SUBTITLES_HINT'
                ),
            };
        }
        const more = names.length - SUBTITLES_ON_CHIP;
        const shown = names.slice(0, SUBTITLES_ON_CHIP).join(', ');
        return {
            label:
                more > 0
                    ? this.translate.instant(
                          'PORTALS.DETAIL.SUBTITLES_CHIP_MORE',
                          { languages: shown, count: more }
                      )
                    : this.translate.instant('PORTALS.DETAIL.SUBTITLES_CHIP', {
                          languages: shown,
                      }),
            tooltip: this.translate.instant(
                'PORTALS.DETAIL.SUBTITLES_HINT_LANGUAGES',
                { languages: names.join(', ') }
            ),
        };
    });

    /** « .mkv », the file's format at the provider. */
    fileExtensionChip(extension: string | null | undefined): string | null {
        return fileExtensionChipLabel(extension);
    }

    /**
     * One chip per TMDB genre facet, else the provider's list split up —
     * named in the app's language (S2-16: « Reality » in a French app).
     */
    readonly genreChips = computed<VodHeroGenreChip[]>(() => {
        this.languageTick();
        const language =
            this.translate.currentLang || this.translate.defaultLang;
        const info = this.info();
        if (info?.tmdb_genres?.length) {
            return info.tmdb_genres.map((facet) => ({
                label: sheetGenreName(facet.name, language),
                facet,
            }));
        }
        return sheetGenreNames(info?.genre, language).map((label) => ({
            label,
            facet: null,
        }));
    });

    /** Named in the app's language: TMDB's names are English (#16). */
    readonly countryChips = computed<VodHeroCountryChip[]>(() => {
        this.languageTick();
        const language =
            this.translate.currentLang || this.translate.defaultLang;
        const info = this.info();
        if (info?.tmdb_countries?.length) {
            return info.tmdb_countries.map((facet) => ({
                label: shortCountryName(facet.name, facet.code, language),
                facet,
            }));
        }
        return shortCountryList(info?.country, language).map((label) => ({
            label,
            facet: null,
        }));
    });

    readonly progress = computed(() => {
        const bindings = this.bindings();
        return bindings?.hasPlaybackPosition()
            ? playbackProgressPercent(bindings.position())
            : null;
    });

    readonly primaryAction = computed<VodHeroPrimaryAction>(() => {
        this.languageTick();
        const bindings = this.bindings();
        const state = bindings?.externalState() ?? 'idle';
        const icon = bindings?.isOfflinePrimary()
            ? 'play_circle'
            : (bindings?.externalIcon() ?? 'play_arrow');
        const externalLabel = bindings?.externalLabel();
        if (externalLabel) {
            return {
                label: this.translate.instant(
                    externalLabel.key,
                    externalLabel.params
                ),
                meta: null,
                icon,
                state,
                tooltip: null,
            };
        }
        if (bindings?.isOfflinePrimary()) {
            return {
                label: this.translate.instant('DOWNLOADS.PLAY_LOCAL'),
                meta: null,
                icon,
                state,
                tooltip: null,
            };
        }
        if (bindings?.hasPlaybackPosition()) {
            const remaining = this.label(
                formatRemainingLabel(bindings.position())
            );
            const resumeAt = this.label(
                durationChipLabel(bindings.position()?.positionSeconds)
            );
            return {
                label: this.translate.instant(
                    'WORKSPACE.DASHBOARD.HERO_CONTINUE'
                ),
                meta: remaining ?? bindings.formatPosition() ?? null,
                icon,
                state,
                // S1-5 (C143 a, MovieDetailPage.tsx:513): an embedded player
                // offers « Recommencer » itself after a resume; MPV and VLC
                // do not, so their hint keeps the way through « ⋯ ».
                tooltip: resumeAt
                    ? this.translate.instant(
                          this.portalPlayer.isEmbeddedPlayer()
                              ? 'XTREAM.RESUME_TOOLTIP_INLINE'
                              : 'XTREAM.RESUME_TOOLTIP',
                          { time: resumeAt }
                      )
                    : null,
            };
        }
        // « Lire » alone, as on the old sheet: the duration is its chip.
        return {
            label: this.translate.instant('XTREAM.PLAY'),
            meta: null,
            icon,
            state,
            tooltip: null,
        };
    });

    readonly castMembers = computed<TmdbEnrichedCastMember[]>(() => {
        const info = this.info();
        return info?.tmdb_cast?.length
            ? info.tmdb_cast
            : castMembersFromNames(
                  splitPeopleNames(info?.actors || info?.cast)
              );
    });

    readonly directorMembers = computed<TmdbEnrichedCastMember[]>(() => {
        const info = this.info();
        return info?.tmdb_directors?.length
            ? info.tmdb_directors
            : castMembersFromNames(splitPeopleNames(info?.director));
    });

    readonly castNames = computed(() =>
        this.castMembers().map((member) => member.name)
    );

    readonly directorNames = computed(() =>
        this.directorMembers().map((member) => member.name)
    );

    readonly similarRailItems = computed<SimilarRailItem[]>(() => {
        const bindings = this.bindings();
        const local = (bindings?.similarItems() ?? []).map((item) => ({
            key: `c${item.id}`,
            title: item.title,
            posterUrl: item.posterUrl,
            year: item.year,
        }));
        const crossPortal = (bindings?.similarInPortals() ?? []).map(
            (item) => ({
                key: `x${item.match.playlistId}-${item.match.xtreamId}`,
                title: item.title,
                posterUrl: item.posterUrl,
                year: item.year,
                tooltip: `${item.title} — ${item.match.playlistName}`,
            })
        );
        return [...local, ...crossPortal];
    });

    readonly trailerEmbedUrl = computed(() =>
        youtubeEmbedUrl(this.info()?.youtube_trailer)
    );
    /** Settings → Playback → Play trailers in details background. */
    readonly trailerBackdropUrl = computed(() =>
        this.settingsStore.detailTrailerBackdrop?.() === true
            ? this.trailerEmbedUrl()
            : null
    );

    openTrailer(): void {
        const embedUrl = this.trailerEmbedUrl();
        const title = this.info()?.name;
        if (embedUrl) {
            this.trailerDialog.open({ embedUrl, title: title ?? '' });
        }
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
     * (`urgent`): the film it opens is asked ahead. One from another portal
     * asks nothing — its sheet opens in that portal.
     */
    prefetchSimilarRailItem(item: SimilarRailItem, urgent: boolean): void {
        const local = this.localSimilar(item);
        if (local) {
            this.sheetPrefetch?.prefetch(
                { kind: 'vod', id: local.id, categoryId: local.categoryId },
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

    private label(label: ChipLabel | RemainingTimeLabel | null): string | null {
        return label ? this.translate.instant(label.key, label.params) : null;
    }
}
