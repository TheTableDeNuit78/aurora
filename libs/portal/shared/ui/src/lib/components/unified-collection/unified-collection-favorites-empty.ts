/**
 * Aurora's empty Favourites screen (`notes/ecrans-ancien/favoris.md`, « L'écran
 * vide, au pixel »; old app `FavoritesPage.tsx:189-223`): the four pills above
 * it, then three cards that each lead to where a star is given — Live TV,
 * Movies, Series of the active account. A card without a place to go (no
 * active account, or an M3U playlist, which has no movies or series) is shown
 * but disabled, as the old app disabled a gesture without an action.
 */
import { normalizeDateLocale } from '@iptvnator/pipes';

export type FavoritesEmptyPill = 'all' | 'live' | 'movie' | 'series';

export interface FavoritesEmptyPillDef {
    readonly key: FavoritesEmptyPill;
    readonly labelKey: string;
}

export const FAVORITES_EMPTY_PILLS: readonly FavoritesEmptyPillDef[] = [
    { key: 'all', labelKey: 'WORKSPACE.GLOBAL_FAVORITES.TAB_ALL' },
    { key: 'live', labelKey: 'WORKSPACE.GLOBAL_FAVORITES.TAB_LIVE' },
    { key: 'movie', labelKey: 'WORKSPACE.GLOBAL_FAVORITES.TAB_MOVIES' },
    { key: 'series', labelKey: 'WORKSPACE.GLOBAL_FAVORITES.TAB_SERIES' },
];

export interface FavoritesEmptyGesture {
    readonly key: 'live' | 'movie' | 'series';
    readonly titleKey: string;
    readonly detailKey: string;
    /** Where the card leads; `null` when the account has no such section. */
    readonly path: readonly string[] | null;
}

type Section = FavoritesEmptyGesture['key'];

/** The workspace route of each section, per provider (as the top bar builds them). */
function sectionPath(
    portalType: string | undefined,
    playlistId: string | undefined,
    section: Section
): readonly string[] | null {
    if (!playlistId) return null;
    if (portalType === 'xtream') {
        const leaf = { live: 'live', movie: 'vod', series: 'series' }[section];
        return ['/workspace', 'xtreams', playlistId, leaf];
    }
    if (portalType === 'stalker') {
        const leaf = { live: 'itv', movie: 'vod', series: 'series' }[section];
        return ['/workspace', 'stalker', playlistId, leaf];
    }
    if (portalType === 'm3u') {
        return section === 'live'
            ? ['/workspace', 'playlists', playlistId, 'all']
            : null;
    }
    return null;
}

/**
 * Each card's words, whole keys: `tools/i18n/check-usage.mjs` reads them as
 * written, and a key built from pieces reads as a missing one (R4).
 */
const GESTURE_KEYS: Record<Section, { title: string; detail: string }> = {
    live: {
        title: 'WORKSPACE.GLOBAL_FAVORITES.GESTURE_LIVE_TITLE',
        detail: 'WORKSPACE.GLOBAL_FAVORITES.GESTURE_LIVE_DETAIL',
    },
    movie: {
        title: 'WORKSPACE.GLOBAL_FAVORITES.GESTURE_MOVIES_TITLE',
        detail: 'WORKSPACE.GLOBAL_FAVORITES.GESTURE_MOVIES_DETAIL',
    },
    series: {
        title: 'WORKSPACE.GLOBAL_FAVORITES.GESTURE_SERIES_TITLE',
        detail: 'WORKSPACE.GLOBAL_FAVORITES.GESTURE_SERIES_DETAIL',
    },
};

export function buildFavoritesEmptyGestures(
    portalType: string | undefined,
    playlistId: string | undefined
): FavoritesEmptyGesture[] {
    return (['live', 'movie', 'series'] as const).map((key) => ({
        key,
        titleKey: GESTURE_KEYS[key].title,
        detailKey: GESTURE_KEYS[key].detail,
        path: sectionPath(portalType, playlistId, key),
    }));
}

/** The active account's catalogue, as the sentence names it. */
export interface FavoritesCatalogSizes {
    readonly movies: number;
    readonly channels: number;
}

/**
 * The loaded Xtream session as the routes see it (the Xtream store, read
 * structurally: this library may not import Xtream).
 */
export interface LoadedCatalogSource {
    playlistId(): string | null;
    vodStreamsPlaylistId(): string | null;
    vodStreams(): readonly unknown[];
    liveStreams(): readonly unknown[];
    contentLoadStateByType(): { readonly live: string; readonly vod: string };
}

/**
 * The sizes the old app wrote (« au milieu de 106 174 films et 21 738
 * chaînes », `FavoritesPage.tsx:195-202`), only from what is already in
 * memory: the session loaded for this very account, both lists fully read.
 * Otherwise `null`, and the sentence keeps « tout le catalogue »; nothing is
 * fetched for it. Same rule as the account dialog's counts
 * (`workspace-shell-header.service.ts`, `openAccountInfoFor`).
 */
export function loadedCatalogSizes(
    source: LoadedCatalogSource,
    accountId: string | undefined
): FavoritesCatalogSizes | null {
    const states = source.contentLoadStateByType();
    if (
        !accountId ||
        source.playlistId() !== accountId ||
        source.vodStreamsPlaylistId() !== accountId ||
        states.live !== 'ready' ||
        states.vod !== 'ready'
    ) {
        return null;
    }
    return {
        movies: source.vodStreams().length,
        channels: source.liveStreams().length,
    };
}

export interface FavoritesEmptyCount {
    readonly key: string;
    /** Grouped as the app's language writes it (« 106 174 », « 106,174 »). */
    readonly count: string;
}

export interface FavoritesEmptySentence {
    readonly key: string;
    readonly sizes: {
        readonly movies: FavoritesEmptyCount;
        readonly channels: FavoritesEmptyCount;
    } | null;
}

function formatCount(count: number, language: string): string {
    try {
        return new Intl.NumberFormat(normalizeDateLocale(language)).format(
            count
        );
    } catch {
        return String(count);
    }
}

/**
 * The empty screen's sentence: with both sizes, the old app's words and
 * numbers (one film, one channel in the singular, which the old app did
 * not); without a size, or with an empty list, « tout le catalogue » — no
 * number it has not got.
 */
export function buildFavoritesEmptySentence(
    sizes: FavoritesCatalogSizes | null,
    language: string
): FavoritesEmptySentence {
    if (!sizes || sizes.movies < 1 || sizes.channels < 1) {
        return { key: 'WORKSPACE.GLOBAL_FAVORITES.NO_ITEMS_BODY', sizes: null };
    }
    return {
        key: 'WORKSPACE.GLOBAL_FAVORITES.NO_ITEMS_BODY_SIZES',
        sizes: {
            movies: {
                key:
                    sizes.movies === 1
                        ? 'WORKSPACE.GLOBAL_FAVORITES.MOVIES_COUNT_ONE'
                        : 'WORKSPACE.GLOBAL_FAVORITES.MOVIES_COUNT_OTHER',
                count: formatCount(sizes.movies, language),
            },
            channels: {
                key:
                    sizes.channels === 1
                        ? 'WORKSPACE.GLOBAL_FAVORITES.CHANNELS_COUNT_ONE'
                        : 'WORKSPACE.GLOBAL_FAVORITES.CHANNELS_COUNT_OTHER',
                count: formatCount(sizes.channels, language),
            },
        },
    };
}
