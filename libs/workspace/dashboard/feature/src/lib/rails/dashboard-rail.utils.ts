import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { isPortalAccountPlaylist } from '@iptvnator/shared/interfaces';
import {
    buildCollectionViewState,
    COLLECTION_VIEW_STATE_KEY,
    CollectionContentType,
} from '@iptvnator/portal/shared/util';
import type {
    DashboardRailAction,
    DashboardRailCard,
    DashboardRailLayout,
} from './dashboard-rail.component';
import type { DashboardRailsSettings } from '@iptvnator/shared/interfaces';

// Cap dashboard rails at 24 items, as the old Aurora's home page did
// (HomePage.tsx:265-266, 519, 785, 819): a few screens of a row, the DOM
// stays cheap (the posters load lazily), and « Tout voir » is one click away
// for the full list.
export const RAIL_ITEM_LIMIT = 24;

// « Reprendre » alone stops at 20 (the old MAX_REPRENDRE, reprendre.ts:20);
// the series it looks up count on it (CONTINUE_WATCHING_VISIBLE_ITEMS).
export const CONTINUE_WATCHING_RAIL_LIMIT = 20;

// Six placeholder slots per skeleton rail fills a typical viewport without
// taking the whole page. Mirrors the recently-added skeleton density.
export const SKELETON_CARDS_PER_RAIL = [1, 2, 3, 4, 5, 6] as const;
export const SKELETON_RAILS = [1, 2, 3] as const;

/**
 * « Tout voir › » of a « Nouveautés » / « Nouvelles séries » row: the Films
 * (or Séries) page of the account that added the newest title, which opens
 * on its catalog newest first. Null with no title, and the row is not shown.
 */
export function recentlyAddedSeeAllLink(
    items: readonly { readonly playlist_id: string }[],
    section: 'vod' | 'series'
): string[] | null {
    const newest = items[0];
    return newest
        ? ['/workspace', 'xtreams', newest.playlist_id, section]
        : null;
}

export type DashboardSourceActionId =
    'refresh' | 'playlist-info' | 'account-info' | 'remove';

export function buildDashboardSourceActions(
    playlist: PlaylistMeta,
    canRefresh: boolean
): DashboardRailAction[] {
    const actions: DashboardRailAction[] = [];

    if (canRefresh) {
        actions.push({
            id: 'refresh',
            icon: 'sync',
            labelKey: playlist.serverUrl
                ? 'HOME.PLAYLISTS.REFRESH_XTREAM'
                : 'HOME.PLAYLISTS.REFRESH',
        });
    }

    actions.push({
        id: 'playlist-info',
        icon: 'edit',
        labelKey: 'HOME.PLAYLISTS.SHOW_DETAILS',
    });

    if (isPortalAccountPlaylist(playlist)) {
        actions.push({
            id: 'account-info',
            icon: 'person',
            labelKey: 'WORKSPACE.SHELL.ACCOUNT_INFO',
        });
    }

    actions.push({
        id: 'remove',
        icon: 'delete',
        labelKey: 'HOME.PLAYLISTS.REMOVE_DIALOG.TITLE',
        destructive: true,
        separatorBefore: true,
    });

    return actions;
}

export type DashboardContinueWatchingActionId =
    'resume' | 'mark-watched' | 'remove-from-history';

/**
 * ⋮ menu for Continue Watching cards (issue #1441). The default card click is
 * detail-only (movie-like); the explicit Resume action carries the one-shot
 * auto-play handoff instead. Reuses existing translation keys so no new
 * strings are needed across the language files.
 */
export function buildDashboardContinueWatchingActions(options: {
    canResume: boolean;
    canMarkWatched: boolean;
}): DashboardRailAction[] {
    const actions: DashboardRailAction[] = [];

    if (options.canResume) {
        actions.push({
            id: 'resume',
            icon: 'play_arrow',
            labelKey: 'XTREAM.RESUME_EPISODE',
        });
    }

    if (options.canMarkWatched) {
        actions.push({
            id: 'mark-watched',
            icon: 'check_circle',
            labelKey: 'XTREAM.MARK_WATCHED',
        });
    }

    actions.push({
        id: 'remove-from-history',
        icon: 'delete',
        labelKey: 'WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY',
        destructive: true,
        separatorBefore: actions.length > 0,
    });

    return actions;
}

export function liveRailTitleKeyForSource(
    source: 'favorites' | 'recent'
): string {
    return source === 'favorites'
        ? 'WORKSPACE.DASHBOARD.LIVE_FAVORITES'
        : 'WORKSPACE.DASHBOARD.RECENTLY_WATCHED_LIVE_TV';
}

export function buildDashboardCollectionViewState(
    selectedContentType: CollectionContentType
): Record<string, unknown> {
    return {
        [COLLECTION_VIEW_STATE_KEY]: buildCollectionViewState({
            selectedContentType,
        }),
    };
}

export function buildDashboardRailSeeAllState(
    cards: readonly Pick<DashboardRailCard, 'contentType'>[],
    fallbackContentType: CollectionContentType = 'movie'
): Record<string, unknown> {
    const firstContentType =
        cards.find(
            (
                card
            ): card is Pick<DashboardRailCard, 'contentType'> & {
                contentType: CollectionContentType;
            } =>
                card.contentType === 'live' ||
                card.contentType === 'movie' ||
                card.contentType === 'series'
        )?.contentType ?? fallbackContentType;

    return buildDashboardCollectionViewState(firstContentType);
}

type DashboardRecentRailSettings = Pick<
    DashboardRailsSettings,
    'continueWatching' | 'recentlyWatchedLive'
>;
type DashboardLiveFavoriteRailSettings = Pick<
    DashboardRailsSettings,
    'liveFavorites'
>;

export interface DashboardRecentContentSkeletonInput {
    readonly continueWatchingCount: number;
    /**
     * Continue Watching waits for the history and, to tell finished titles
     * apart, for their playback positions; the live rail only for the history.
     */
    readonly continueWatchingLoading: boolean;
    readonly globalRecentLoading: boolean;
    readonly recentLiveCount: number;
}

export function shouldShowRecentContentSkeleton(
    rails: DashboardRecentRailSettings,
    input: DashboardRecentContentSkeletonInput
): boolean {
    return (
        (rails.continueWatching &&
            input.continueWatchingLoading &&
            input.continueWatchingCount === 0) ||
        (rails.recentlyWatchedLive &&
            input.globalRecentLoading &&
            input.recentLiveCount === 0)
    );
}

/**
 * The recent-content skeleton holds the place of the recent rail it waits
 * for: Continue Watching (posters) while that rail is still loading with no
 * cards, recently watched live (channel cards) otherwise.
 */
export function recentContentSkeletonLayout(
    rails: DashboardRecentRailSettings,
    input: DashboardRecentContentSkeletonInput
): DashboardRailLayout {
    return rails.continueWatching &&
        input.continueWatchingLoading &&
        input.continueWatchingCount === 0
        ? 'cover'
        : 'channel';
}

export interface DashboardLiveFavoritesSkeletonInput {
    readonly globalFavoritesLoading: boolean;
}

export function shouldShowLiveFavoritesSkeleton(
    rails: DashboardLiveFavoriteRailSettings,
    input: DashboardLiveFavoritesSkeletonInput
): boolean {
    return rails.liveFavorites && input.globalFavoritesLoading;
}
