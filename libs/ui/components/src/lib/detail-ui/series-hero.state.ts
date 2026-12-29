import { computed, type Signal } from '@angular/core';
import type { TranslateService } from '@ngx-translate/core';
import {
    formatRemainingLabel,
    sheetGenreName,
    sheetGenreNames,
    shortCountryList,
    shortCountryName,
    splitSeasonSuffix,
    type SeriesQuickStartActionKind,
} from '@iptvnator/portal/shared/util';
import {
    seriesStatusLabelKey,
    type PlaybackPositionData,
    type TmdbCountryFacet,
    type TmdbEnrichedCastMember,
    type TmdbGenreFacet,
    type TmdbSeriesStatus,
} from '@iptvnator/shared/interfaces';
import { castMembersFromNames, splitPeopleNames } from './cast-crew.util';
import {
    DOWNLOAD_SERIES_ACTION,
    seriesDownloadItem,
    type SeriesDownloadMenuExtras,
} from './series-download-menu';
import {
    SEASON_DISK_ACTION,
    seasonDiskSection,
} from './series-season-disk-menu';
import type { VodMoreMenuSection } from './vod-more-menu.model';

/** The next episode to play, as the quick-start helpers describe it. */
export interface SeriesHeroQuickStart {
    readonly labelKey: string;
    readonly labelParams?: Record<string, number>;
    readonly episodeLabel: string | null;
    readonly icon: string;
    readonly disabled: boolean;
    readonly kind: SeriesQuickStartActionKind | null;
    readonly position: PlaybackPositionData | null;
    /** "S02E03" of the episode the button acts on. */
    readonly episodeCode: string | null;
}

export interface SeriesHeroFacetChip<F> {
    readonly label: string;
    readonly facet: F | null;
}

export interface SeriesHeroPrimaryAction {
    readonly label: string;
    readonly meta: string | null;
    readonly icon: string;
    readonly disabled: boolean;
}

/**
 * The old `.serieActions` primary button: one line (« Lire S01E01 »,
 * « Reprendre S02E04 »), the episode's code and title in its tooltip.
 */
export interface SeriesHeroPrimaryActionLine {
    readonly label: string;
    /** No tooltip when the quick start names no episode. */
    readonly tooltip: string | null;
    readonly icon: string;
    readonly disabled: boolean;
}

export interface SeriesHeroStateDeps {
    readonly title: Signal<string | undefined>;
    readonly sourceLabel: Signal<string | null | undefined>;
    readonly status: Signal<TmdbSeriesStatus | undefined | null>;
    readonly year: Signal<string | null | undefined>;
    readonly tmdbGenres: Signal<readonly TmdbGenreFacet[] | undefined>;
    readonly genre: Signal<string | undefined>;
    readonly tmdbCountries: Signal<readonly TmdbCountryFacet[] | undefined>;
    readonly country?: Signal<string | undefined>;
    readonly tmdbCast: Signal<readonly TmdbEnrichedCastMember[] | undefined>;
    readonly cast: Signal<string | undefined>;
    readonly tmdbDirectors: Signal<
        readonly TmdbEnrichedCastMember[] | undefined
    >;
    readonly director: Signal<string | undefined>;
    readonly quickStart: Signal<SeriesHeroQuickStart | null>;
    /** `currentLang` names the countries in the app's language (#16). */
    readonly translate: Pick<
        TranslateService,
        'instant' | 'currentLang' | 'defaultLang'
    >;
    /**
     * The host's `injectTranslationTick()`: ticks on a language switch and
     * when a dictionary lands. Every label below is worded through a wrapper
     * that reads it, so the computeds re-word instead of keeping the
     * language (or the raw keys) they first ran with.
     */
    readonly language: Signal<unknown>;
}

/**
 * Everything the series hero shows: the title without its season suffix,
 * the chips (season, status, year, genres, countries), the credits and the
 * primary button's two lines ("Continue" / "S02E03 · 18m left").
 */
export function createSeriesHeroState(deps: SeriesHeroStateDeps) {
    const translate = (key: string, params?: Record<string, unknown>) => {
        deps.language();
        return deps.translate.instant(key, params);
    };
    const titleParts = computed(() => splitSeasonSuffix(deps.title()));
    const castMembers = computed<TmdbEnrichedCastMember[]>(() =>
        deps.tmdbCast()?.length
            ? [...(deps.tmdbCast() ?? [])]
            : castMembersFromNames(splitPeopleNames(deps.cast()))
    );
    const directorMembers = computed<TmdbEnrichedCastMember[]>(() =>
        deps.tmdbDirectors()?.length
            ? [...(deps.tmdbDirectors() ?? [])]
            : castMembersFromNames(splitPeopleNames(deps.director()))
    );

    return {
        kindLabel: computed(() => {
            const kind = translate('WORKSPACE.DASHBOARD.TYPE_SERIES');
            const source = deps.sourceLabel()?.trim();
            return source ? `${kind} · ${source}` : kind;
        }),
        title: computed(() => titleParts().title),
        seasonChip: computed(() => titleParts().season),
        year: computed(() => deps.year() ?? null),
        statusLabel: computed(() => {
            const status = deps.status();
            return status ? translate(seriesStatusLabelKey(status)) : null;
        }),
        // Named in the app's language (S2-16: « Reality » in a French app).
        genreChips: computed<SeriesHeroFacetChip<TmdbGenreFacet>[]>(() => {
            deps.language();
            const language =
                deps.translate.currentLang || deps.translate.defaultLang;
            const facets = deps.tmdbGenres();
            if (facets?.length) {
                return facets.map((facet) => ({
                    label: sheetGenreName(facet.name, language),
                    facet,
                }));
            }
            return sheetGenreNames(deps.genre(), language).map((label) => ({
                label,
                facet: null,
            }));
        }),
        countryChips: computed<SeriesHeroFacetChip<TmdbCountryFacet>[]>(() => {
            deps.language();
            const language =
                deps.translate.currentLang || deps.translate.defaultLang;
            const facets = deps.tmdbCountries();
            if (facets?.length) {
                return facets.map((facet) => ({
                    label: shortCountryName(facet.name, facet.code, language),
                    facet,
                }));
            }
            return shortCountryList(deps.country?.(), language).map(
                (label) => ({
                    label,
                    facet: null,
                })
            );
        }),
        castMembers,
        directorMembers,
        castNames: computed(() => castMembers().map((member) => member.name)),
        directorNames: computed(() =>
            directorMembers().map((member) => member.name)
        ),
        primaryAction: computed<SeriesHeroPrimaryAction | null>(() => {
            const quickStart = deps.quickStart();
            if (!quickStart) {
                return null;
            }
            if (quickStart.kind === 'completed') {
                return {
                    label: translate(
                        quickStart.labelKey,
                        quickStart.labelParams
                    ),
                    meta: quickStart.episodeLabel,
                    icon: quickStart.icon,
                    disabled: true,
                };
            }
            if (quickStart.kind === 'resume') {
                const remaining = formatRemainingLabel(quickStart.position);
                const parts = [
                    quickStart.episodeCode,
                    remaining
                        ? translate(remaining.key, remaining.params)
                        : null,
                ].filter((part): part is string => !!part);
                return {
                    label: translate('WORKSPACE.DASHBOARD.HERO_CONTINUE'),
                    meta: parts.length
                        ? parts.join(' · ')
                        : quickStart.episodeLabel,
                    icon: quickStart.icon,
                    disabled: quickStart.disabled,
                };
            }
            return {
                label: translate('XTREAM.PLAY'),
                meta: quickStart.episodeLabel,
                icon: quickStart.icon,
                disabled: quickStart.disabled,
            };
        }),
        /**
         * The same episode on one line, as the old sheet worded it under the
         * seasons (« Reprendre E04 »): the code names the season too, the
         * button speaking for the whole series. A watched series keeps its
         * own words (« Série vue »), disabled.
         */
        primaryActionLine: computed<SeriesHeroPrimaryActionLine | null>(() => {
            const quickStart = deps.quickStart();
            if (!quickStart) {
                return null;
            }
            const code = quickStart.episodeCode;
            const completed = quickStart.kind === 'completed';
            const label =
                completed || !code
                    ? translate(quickStart.labelKey, quickStart.labelParams)
                    : translate(
                          quickStart.kind === 'resume'
                              ? 'PORTALS.DETAIL.RESUME_EPISODE_CODE'
                              : 'PORTALS.DETAIL.PLAY_EPISODE_CODE',
                          { code }
                      );
            return {
                label,
                tooltip: quickStart.episodeLabel,
                icon: quickStart.icon,
                disabled: completed || quickStart.disabled,
            };
        }),
    };
}

export const SERIES_MENU_ACTION = {
    SeasonWatched: 'season-watched',
    SeriesWatched: 'series-watched',
    ResetProgress: 'reset-progress',
    Sources: 'sources',
    // 3R-LECTEURS-P18F-2-3: 'external-player' (« lecteur externe ») is gone:
    // no menu row has carried it since every episode plays in the app.
    CopyUrl: 'copy-url',
    DownloadSeason: 'download-season',
    /** Idea 141: every season at once (`series-download-menu.ts`). */
    DownloadSeries: DOWNLOAD_SERIES_ACTION,
    /** C262: the season's disk rows (`series-season-disk-menu.ts`). */
    SeasonRedownload: SEASON_DISK_ACTION.Redownload,
    SeasonRemoveFromDisk: SEASON_DISK_ACTION.RemoveFromDisk,
    ShowInCategory: 'show-in-category',
    HideFromContinueWatching: 'hide-continue-watching',
} as const;

/** What the selected season's watched toggle needs (its watch presenter). */
export interface SeriesSeasonWatchInput {
    readonly seasonWatchVisible: boolean;
    readonly seasonFullyWatched: boolean;
    readonly seasonEligibleCount: number;
    readonly seasonActionDisabled: boolean;
}

/**
 * « ✓ Saison vue », the selected season's watched toggle, in the row beside
 * « ⋯ » (H26 4-5, Hugo, 26 Nov 2026 at 23:48: « a droite de telecharger
 * […] mettre vu ou autre les trucs vraiment utile et le reste moin utile le
 * garde dans les 3 points »): out of the menu, where it was a row. A toggle:
 * its name is the word it shows (WCAG 2.5.3, axe `label-content-name-mismatch`),
 * its state `aria-pressed`; its whole action — mark or unmark, and how many
 * episodes — is its hint, the tooltip that also describes it.
 */
export interface SeriesSeasonWatchedAction {
    readonly id: typeof SERIES_MENU_ACTION.SeasonWatched;
    readonly active: boolean;
    readonly disabled: boolean;
    readonly hintKey: string;
    readonly hintParams: { readonly count: number };
}

/** Nothing where the provider's seasons cannot be marked. */
export function buildSeasonWatchedAction(
    input: SeriesSeasonWatchInput
): SeriesSeasonWatchedAction | null {
    if (!input.seasonWatchVisible) {
        return null;
    }
    return {
        id: SERIES_MENU_ACTION.SeasonWatched,
        active: input.seasonFullyWatched,
        disabled: input.seasonActionDisabled,
        hintKey: input.seasonFullyWatched
            ? 'XTREAM.MARK_SEASON_UNWATCHED'
            : 'XTREAM.MARK_SEASON_WATCHED',
        hintParams: { count: input.seasonEligibleCount },
    };
}

export interface SeriesMenuInput {
    readonly seriesMenuVisible: boolean;
    readonly seriesFullyWatched: boolean;
    readonly seriesEligibleCount: number;
    readonly seriesCountKnown: boolean;
    readonly seriesActionDisabled: boolean;
    readonly hasProgress: boolean;
    /** An episode plays: its next position tick would undo a reset. */
    readonly playbackActive: boolean;
    /** A season/series watched batch still persists: a reset request is refused meanwhile. */
    readonly watchBatchRunning: boolean;
    readonly sourcesCount: number;
    readonly copyUrlEpisodeCode: string | null;
    readonly downloadVisible: boolean;
    readonly downloadCount: number;
    readonly downloadDisabled: boolean;
    readonly downloadBusy: boolean;
    readonly categoryName: string | null;
    readonly inContinueWatching: boolean;
}

export type SeriesDownloadMenuInput = Pick<
    SeriesMenuInput,
    'downloadVisible' | 'downloadCount' | 'downloadDisabled' | 'downloadBusy'
> & {
    /** C262: the selected season's episodes on the disk; no disk rows at 0. */
    readonly diskCount?: number;
    /** C262: one of the season's disk actions runs. */
    readonly diskBusy?: boolean;
} & SeriesDownloadMenuExtras;

/** The selected season's download row, worded by the menu that holds it. */
function seasonDownloadItem(
    input: SeriesDownloadMenuInput,
    labelKey: string
): VodMoreMenuSection['items'][number] {
    // While the series is queued, that row says so; this one waits.
    const busy = input.downloadBusy && !input.series?.busy;
    return {
        id: SERIES_MENU_ACTION.DownloadSeason,
        labelKey: busy ? 'DOWNLOADS.ADDING_TO_QUEUE' : labelKey,
        labelParams: { count: input.downloadCount },
        icon: 'download',
        hint: (!busy && input.downloadSize) || undefined,
        disabled: input.downloadDisabled,
        testId: 'download-season',
    };
}

/**
 * The list of the old series sheet's own « ⬇ Télécharger ▾ » button
 * (`.menuActions`): the whole selected season. Nothing where downloads are
 * not shown, so the button goes with it.
 */
export function buildSeriesDownloadSections(
    input: SeriesDownloadMenuInput
): VodMoreMenuSection[] {
    if (!input.downloadVisible) {
        return [];
    }
    const sections: VodMoreMenuSection[] = [
        {
            items: [
                seasonDownloadItem(input, 'DOWNLOADS.WHOLE_SEASON'),
                ...(input.series ? [seriesDownloadItem(input.series)] : []),
            ],
        },
    ];
    const diskCount = input.diskCount ?? 0;
    if (diskCount > 0) {
        sections.push(
            seasonDiskSection(
                diskCount,
                Boolean(input.diskBusy) || input.downloadBusy
            )
        );
    }
    return sections;
}

/**
 * Rows of the series "…" menu. Rows a provider cannot serve are left out;
 * the selected season's watched toggle has its own button beside it
 * (`buildSeasonWatchedAction`).
 */
export function buildSeriesMenuSections(
    input: SeriesMenuInput
): VodMoreMenuSection[] {
    const watching: VodMoreMenuSection['items'][number][] = [];
    if (input.seriesMenuVisible) {
        watching.push({
            id: SERIES_MENU_ACTION.SeriesWatched,
            labelKey: input.seriesFullyWatched
                ? 'XTREAM.MARK_SERIES_UNWATCHED'
                : input.seriesCountKnown
                  ? 'XTREAM.MARK_SERIES_WATCHED'
                  : 'XTREAM.MARK_SERIES_WATCHED_ALL',
            labelParams: { count: input.seriesEligibleCount },
            icon: input.seriesFullyWatched ? 'remove_done' : 'done_all',
            disabled: input.seriesActionDisabled,
            testId: 'toggle-series-watched',
        });
    }
    if (input.hasProgress && !input.seriesFullyWatched) {
        watching.push({
            id: SERIES_MENU_ACTION.ResetProgress,
            labelKey: 'PORTALS.DETAIL.RESET_PROGRESS',
            icon: 'history_toggle_off',
            disabled: input.playbackActive || input.watchBatchRunning,
            testId: 'vod-menu-reset-progress',
        });
    }
    const source: VodMoreMenuSection['items'][number][] = [];
    if (input.sourcesCount > 1) {
        source.push({
            id: SERIES_MENU_ACTION.Sources,
            labelKey: 'PORTALS.DETAIL.OTHER_SOURCES',
            icon: 'video_library',
            hint: input.sourcesCount,
            kind: 'sources',
            testId: 'vod-menu-sources',
        });
    }
    if (input.copyUrlEpisodeCode) {
        source.push({
            id: SERIES_MENU_ACTION.CopyUrl,
            labelKey: 'PORTALS.COPY_STREAM_URL',
            icon: 'link',
            hint: input.copyUrlEpisodeCode,
            testId: 'vod-menu-copy-url',
        });
    }
    const download = input.downloadVisible
        ? [seasonDownloadItem(input, 'DOWNLOADS.DOWNLOAD_SEASON')]
        : [];
    const place: VodMoreMenuSection['items'][number][] = [];
    if (input.categoryName) {
        place.push({
            id: SERIES_MENU_ACTION.ShowInCategory,
            labelKey: 'PORTALS.DETAIL.SHOW_IN_CATEGORY',
            icon: 'folder_open',
            hint: input.categoryName,
            testId: 'vod-menu-show-in-category',
        });
    }
    if (input.inContinueWatching) {
        place.push({
            id: SERIES_MENU_ACTION.HideFromContinueWatching,
            labelKey: 'PORTALS.DETAIL.HIDE_FROM_CONTINUE_WATCHING',
            icon: 'visibility_off',
            testId: 'vod-menu-hide-continue',
        });
    }
    return [
        { labelKey: 'PORTALS.DETAIL.GROUP_WATCHING', items: watching },
        { labelKey: 'PORTALS.DETAIL.GROUP_SOURCE', items: source },
        { items: download },
        { items: place },
    ];
}
