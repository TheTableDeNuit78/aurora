import type { PlaylistMeta } from '@iptvnator/shared/interfaces';

/** What the Home page knows when it decides it has nothing to show. */
export interface DashboardHomeEmptyState {
    /** Accounts, history, favourites and the newest titles all loaded. */
    readonly ready: boolean;
    readonly hasPlaylists: boolean;
    /** One per row, in any order: is it on screen? Read lazily. */
    readonly railsShown: readonly (() => boolean)[];
    /** One per row skeleton: is it on screen? Read lazily. */
    readonly skeletonsShown: readonly (() => boolean)[];
    /** The showcase's fallback: a film or a series in the history. */
    readonly heroCanFeature: () => boolean;
}

/**
 * The old « nothing » (HomePage.tsx:525-534, 965-975): an account, all
 * loaded, and not a row, a row still loading or a title the showcase could
 * feature — then the page says how to fill it. Nothing is read before it is
 * needed: a page still loading never computes its rows for this.
 */
export function isDashboardHomeEmpty(state: DashboardHomeEmptyState): boolean {
    return (
        state.ready &&
        state.hasPlaylists &&
        !state.railsShown.some((shown) => shown()) &&
        !state.skeletonsShown.some((shown) => shown()) &&
        !state.heroCanFeature()
    );
}

/**
 * « Parcourir les films »: Films of the account used last that has films
 * (an Xtream or a Stalker one), as the top bar's « Films » opens it; null
 * with M3U playlists alone, which have no Films page.
 */
export function dashboardBrowseMoviesLink(
    playlistsUsedLastFirst: readonly Pick<
        PlaylistMeta,
        '_id' | 'serverUrl' | 'macAddress'
    >[]
): string[] | null {
    const target = playlistsUsedLastFirst.find(
        (playlist) => !!playlist.serverUrl || !!playlist.macAddress
    );
    return target
        ? [
              '/workspace',
              target.serverUrl ? 'xtreams' : 'stalker',
              target._id,
              'vod',
          ]
        : null;
}
