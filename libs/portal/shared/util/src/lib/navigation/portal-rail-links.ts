export type PortalProvider = 'xtreams' | 'stalker' | 'playlists';
export type PortalRailSection =
    | 'all'
    | 'downloads'
    | 'favorites'
    | 'groups'
    | 'itv'
    | 'live'
    | 'recent'
    | 'search'
    | 'series'
    | 'vod';

export interface PortalRailLink {
    icon: string;
    tooltip: string;
    path: (string | number)[];
    exact?: boolean;
    section?: PortalRailSection;
}

interface BuildPortalRailLinksOptions {
    provider: PortalProvider;
    playlistId: string;
}

/**
 * An account's own pages, for the bar to place. « Récemment ajoutés » and
 * « Recherche avancée » left them for good (Hugo, 29 Nov 2026 at 19:47 and
 * 20:42, C206 a, C215 a): the home page shows the new films and series, and
 * the search box opens the account's search on Enter. « Téléchargements » is
 * a tab of the bar itself.
 */
export function buildPortalRailLinks({
    provider,
    playlistId,
}: BuildPortalRailLinksOptions): PortalRailLink[] {
    const root = ['/workspace', provider, playlistId];

    if (provider === 'playlists') {
        return [
            {
                icon: 'tv',
                tooltip: 'All channels (this playlist)',
                path: [...root, 'all'],
                exact: true,
                section: 'all',
            },
            {
                icon: 'folder',
                tooltip: 'Groups (this playlist)',
                path: [...root, 'groups'],
                exact: true,
                section: 'groups',
            },
        ];
    }

    const live = provider === 'stalker' ? 'itv' : 'live';
    return [
        {
            icon: 'movie',
            tooltip: 'Movies (this playlist)',
            path: [...root, 'vod'],
            section: 'vod',
        },
        {
            icon: 'live_tv',
            tooltip: 'Live TV (this playlist)',
            path: [...root, live],
            section: live,
        },
        {
            icon: 'tv',
            tooltip: 'Series (this playlist)',
            path: [...root, 'series'],
            section: 'series',
        },
    ];
}
