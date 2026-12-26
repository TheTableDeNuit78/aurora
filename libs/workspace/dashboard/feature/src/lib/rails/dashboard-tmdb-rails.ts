import { DestroyRef, effect, inject, untracked } from '@angular/core';
import { HeardFrenchTitles, NetworkStatusService } from '@iptvnator/services';
import type {
    CatalogTitleMatch,
    DashboardRailsSettings,
    TitleCountries,
} from '@iptvnator/shared/interfaces';
import { playlistDisplayLabel } from '@iptvnator/shared/interfaces';
import { libraryRevision } from '@iptvnator/workspace/dashboard/data-access';

/** How a TMDB card that opens a catalog title is written. */
export interface DashboardTmdbCardCatalog {
    readonly title: string;
    readonly titleCountries?: TitleCountries | null;
    readonly categoryName?: string | null;
}

/** The home page's lookups that every other film or series card uses. */
export interface DashboardTmdbCardLookups {
    readonly titleCountries: (
        account: string | undefined,
        type: string | undefined
    ) => TitleCountries | null;
    readonly categoryName: (title: {
        readonly title: string;
        readonly playlist_id?: string;
        readonly type?: string;
        readonly category_id?: string | number | null;
    }) => string | null;
}

/**
 * A « Tendances » or « Recommandations » card that opens a title of the
 * catalog is written as every other card of that title (window 5, 22 Nov
 * 2026; `INVENTAIRE.md:33`: « Leurs cartes doivent avoir le style des
 * autres »): from the catalog's own name — « FR - Claws (2017) (US) » gives
 * « Claws (2017) », « FR » framed on the poster —, with its account's
 * countries (D798) and its category (D1202). Before, the TMDB name stood
 * alone, « Claws », without either. A card with no match opens the search
 * and keeps the TMDB name, as does a match from a worker without the field.
 */
export function dashboardTmdbCardCatalog(
    tmdbTitle: string,
    match: CatalogTitleMatch | null | undefined,
    lookups: DashboardTmdbCardLookups
): DashboardTmdbCardCatalog {
    const title = match?.catalogTitle;
    if (!match || !title) {
        return { title: tmdbTitle };
    }
    return {
        title,
        titleCountries: lookups.titleCountries(match.playlistId, match.type),
        categoryName: lookups.categoryName({
            title,
            playlist_id: match.playlistId,
            type: match.type,
            category_id: match.catalogCategoryId ?? null,
        }),
    };
}

/**
 * The line under a TMDB rail card's name. Its year and rating are not
 * there: they stay on the title's page, opened by a click (Hugo, 17 Nov
 * 2026 at 20:26: « j'aurais prefere garde le nombre d'etoiles sur la fiche
 * des films et serie et non pas en dessous du titre de film , l'annee de
 * sortie du film en dessous du titre sup que quand on clique dessus pour
 * voir la fiche »), so the name stands alone, as on « Nouveautés ». Like
 * there, the account it was found in shows only once there is more than
 * one to tell apart.
 */
export function dashboardTmdbCardSubtitle(
    playlistName: string | null | undefined,
    showAccount: boolean
): string | undefined {
    return (showAccount && playlistDisplayLabel(playlistName)) || undefined;
}

/** Loads a rail; « failed »: TMDB or the library could not be read. */
type LoadTmdbRail = (retry?: boolean) => Promise<void | 'failed'>;

/**
 * What the TMDB rails' loading reads from the dashboard; the rails
 * component satisfies it structurally, so the gate and its effects live
 * here rather than in that (already oversized) component.
 */
export interface DashboardTmdbRailsHost {
    readonly dashboardRails: () => Pick<
        DashboardRailsSettings,
        'tmdbTrending' | 'tmdbRecommendations'
    >;
    readonly languageTick: () => unknown;
    readonly data: {
        readonly globalFavoritesLoaded: () => boolean;
        readonly continueWatchingSettled: () => boolean;
        /** « Cette semaine dans tes séries »'s: what the Home page shows. */
        readonly globalRecentVodItems: () => unknown;
        /** The recommendations' seeds: those hidden from the Home page too. */
        readonly watchedVodItems: () => unknown;
        readonly globalFavoriteItems: () => unknown;
        readonly playlists: () => unknown;
    };
    /**
     * `isAvailable` reads TMDB's state (a signal): on a phone, TMDB is its
     * PC's, known once the relay answered (3R-TEL-ACCUEIL-TMDB-F5).
     */
    readonly trendingService: {
        readonly load: LoadTmdbRail;
        readonly isAvailable: boolean;
    };
    readonly recommendationsService: {
        readonly load: LoadTmdbRail;
        readonly isAvailable: boolean;
    };
}

/**
 * Whether a TMDB rail may start loading. Its batched title match
 * (`DB_MATCH_TITLES`) holds the single-threaded DB worker for seconds per
 * common word on a large catalog, so it waits until the dashboard's own
 * reads are through: the favorites, and the per-playlist playback positions
 * that Continue Watching and the hero gate on. A match issued before those
 * positions queues them behind it and keeps both skeletons up for as long
 * as the match runs.
 */
export function shouldLoadTmdbRail(
    enabled: boolean,
    host: Pick<DashboardTmdbRailsHost, 'data'>
): boolean {
    return (
        enabled &&
        host.data.globalFavoritesLoaded() &&
        host.data.continueWatchingSettled()
    );
}

/** When a rail whose load failed is asked again, the Home still open. */
const TMDB_RAIL_RETRY_MS: readonly number[] = [2_000, 10_000, 60_000];
/** Then, as long as the device says it has no network. */
const TMDB_RAIL_OFFLINE_RETRY_MS = 60_000;

/**
 * A rail's load, asked again by itself when it failed: a connection not back
 * yet (the PC just woken), the database busy. Before, the row stayed away
 * until the next visit to the Home. A few times only — a title TMDB does not
 * know fails each time —, then once more whenever the network comes back:
 * each failure reads the network itself, as Chromium does not always send
 * « online » (`NetworkStatusService.check`).
 */
function injectTmdbRailLoad(load: LoadTmdbRail): () => void {
    const network = inject(NetworkStatusService);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    let failed = false;
    let left = false;
    const ask = async (retry: boolean): Promise<void> => {
        clearTimeout(timer);
        failed = (await load(retry)) === 'failed';
        if (!failed || left) return;
        const online = network.check();
        const wait =
            TMDB_RAIL_RETRY_MS[tries] ??
            (online ? undefined : TMDB_RAIL_OFFLINE_RETRY_MS);
        if (wait === undefined) return;
        tries++;
        clearTimeout(timer);
        timer = setTimeout(() => void ask(true), wait);
    };
    inject(DestroyRef).onDestroy(() => {
        left = true;
        clearTimeout(timer);
    });
    effect(() => {
        if (!network.online() || !failed) return;
        tries = 0;
        untracked(() => void ask(true));
    });
    return () => {
        tries = 0;
        void ask(false);
    };
}

/** Starts the TMDB rails' loads when allowed. Call from an injection context. */
export function connectDashboardTmdbRails(host: DashboardTmdbRailsHost): void {
    const heardFrench = inject(HeardFrenchTitles);
    const loadTrending = injectTmdbRailLoad((retry) =>
        host.trendingService.load(retry)
    );
    const loadRecommendations = injectTmdbRailLoad((retry) =>
        host.recommendationsService.load(retry)
    );
    // Trending rail: needs the TMDB opt-in and the title matching (the PC's
    // DB worker, or a phone's kept catalogs). TMDB coming after the home's
    // data (a phone's PC relay answering late) loads it then, not at the
    // next visit.
    effect(() => {
        if (
            !shouldLoadTmdbRail(host.dashboardRails().tmdbTrending, host) ||
            !host.trendingService.isAvailable
        ) {
            return;
        }
        // "Show French content only" changed, or the phone app kept new
        // lists: the library matches are read again (the service keys its
        // load by it).
        libraryRevision();
        untracked(loadTrending);
    });

    // Recommendations rail: same gating as trending, plus tracked reads of
    // the seed source, the favorites (both feed the exclusion set) and the
    // playlist set (feeds the catalog key) so a newly watched/favorited
    // title or an imported/deleted playlist re-runs the load — the service
    // keys loads by seed + exclusion + catalog set and skips no-ops.
    effect(() => {
        if (
            !shouldLoadTmdbRail(
                host.dashboardRails().tmdbRecommendations,
                host
            ) ||
            !host.recommendationsService.isAvailable
        ) {
            return;
        }
        host.data.watchedVodItems();
        host.data.globalFavoriteItems();
        host.data.playlists();
        // A kept seed heard in French counts once its account is read (C142 a).
        heardFrench.titles();
        // Language feeds the service's load key (localized payloads), and
        // so does what the library matches were read under
        host.languageTick();
        libraryRevision();
        untracked(loadRecommendations);
    });
}
