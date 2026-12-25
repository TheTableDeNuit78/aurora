import type {
    PortalProvider,
    PortalRailSection,
} from '@iptvnator/portal/shared/util';

export type WorkspaceShellPageKind =
    | 'dashboard'
    | 'downloads'
    | 'global-favorites'
    | 'global-recent'
    /** 3R-NOUVEAUTES-ECRAN: « Nouveautés », the last update's new titles. */
    | 'new-titles'
    | 'portal'
    | 'settings'
    | 'sources'
    | 'unknown';

export type WorkspaceShellContextPanel = 'none' | 'category';

export interface WorkspacePortalContext {
    provider: PortalProvider;
    playlistId: string;
}

export type WorkspaceShellSearchMode =
    'none' | 'local-filter' | 'remote-search' | 'advanced-only';

export interface WorkspaceShellRoute {
    kind: WorkspaceShellPageKind;
    context: WorkspacePortalContext | null;
    section: PortalRailSection | null;
    isPortalFavoritesAllScope: boolean;
    searchMode: WorkspaceShellSearchMode;
    usesQuerySearch: boolean;
    contextPanel: WorkspaceShellContextPanel;
    /**
     * The page owns the whole content width (an Xtream movie or series sheet,
     * like the old Aurora's): the context panel keeps its variant, so the
     * shell keeps it mounted with its scroll, and only hides it.
     */
    hidesContextPanel: boolean;
}

const PORTAL_PROVIDERS: readonly PortalProvider[] = [
    'xtreams',
    'stalker',
    'playlists',
];

const PORTAL_SECTIONS: readonly PortalRailSection[] = [
    'all',
    'downloads',
    'favorites',
    'groups',
    'itv',
    'live',
    'recent',
    'search',
    'series',
    'vod',
];

const XTREAM_ROUTE_QUERY_SEARCH_SECTIONS = new Set<PortalRailSection>([
    'favorites',
    'downloads',
    'recent',
]);

const STALKER_ROUTE_QUERY_SEARCH_SECTIONS = new Set<PortalRailSection>([
    'favorites',
    'recent',
]);

const XTREAM_CATEGORY_CONTEXT_SECTIONS = new Set<PortalRailSection>([
    'vod',
    'series',
    'live',
]);

const STALKER_CATEGORY_CONTEXT_SECTIONS = new Set<PortalRailSection>([
    'vod',
    'series',
    'itv',
]);

function normalizePath(url: string): {
    segments: string[];
    queryParams: URLSearchParams;
} {
    const [urlWithoutFragment] = url.split('#');
    const [path, query = ''] = urlWithoutFragment.split('?');
    return {
        segments: path.split('/').filter(Boolean),
        queryParams: new URLSearchParams(query),
    };
}

function asPortalProvider(value?: string): PortalProvider | null {
    if (!value) {
        return null;
    }

    return PORTAL_PROVIDERS.includes(value as PortalProvider)
        ? (value as PortalProvider)
        : null;
}

function asPortalRailSection(value?: string): PortalRailSection | null {
    if (!value) {
        return null;
    }

    return PORTAL_SECTIONS.includes(value as PortalRailSection)
        ? (value as PortalRailSection)
        : null;
}

/**
 * An actor's page inside a portal (`<portal>/<id>/actor/<person>`,
 * xtream-feature.routes.ts and stalker-feature.routes.ts): none of the
 * account's sections, so its route has a null `section`.
 */
export function isWorkspaceActorPage(url: string): boolean {
    const { segments } = normalizePath(url);
    const provider = asPortalProvider(segments[1]);
    return (
        segments[0] === 'workspace' &&
        (provider === 'xtreams' || provider === 'stalker') &&
        segments.length === 5 &&
        segments[3] === 'actor'
    );
}

export function usesWorkspaceRouteQuerySearch(
    context: WorkspacePortalContext | null,
    section: PortalRailSection | null
): boolean {
    return resolvePortalSearchMode(context, section) !== 'none';
}

function resolvePortalSearchMode(
    context: WorkspacePortalContext | null,
    section: PortalRailSection | null
): Exclude<WorkspaceShellSearchMode, 'advanced-only'> {
    if (!context || !section) {
        return 'none';
    }

    if (context.provider === 'playlists') {
        return section === 'all' ||
            section === 'groups' ||
            section === 'favorites' ||
            section === 'recent'
            ? 'local-filter'
            : 'none';
    }

    if (context.provider === 'xtreams') {
        if (section === 'search') {
            return 'remote-search';
        }

        return section === 'vod' ||
            section === 'series' ||
            section === 'live' ||
            XTREAM_ROUTE_QUERY_SEARCH_SECTIONS.has(section)
            ? 'local-filter'
            : 'none';
    }

    if (context.provider === 'stalker') {
        if (
            section === 'vod' ||
            section === 'series' ||
            section === 'itv' ||
            section === 'search'
        ) {
            return 'remote-search';
        }

        return STALKER_ROUTE_QUERY_SEARCH_SECTIONS.has(section) ||
            section === 'downloads'
            ? 'local-filter'
            : 'none';
    }

    return 'none';
}

function resolveRouteSearchMode(
    kind: WorkspaceShellPageKind,
    context: WorkspacePortalContext | null,
    section: PortalRailSection | null
): WorkspaceShellSearchMode {
    if (kind === 'dashboard') {
        return 'advanced-only';
    }

    if (
        kind === 'sources' ||
        kind === 'settings' ||
        kind === 'downloads' ||
        kind === 'global-favorites' ||
        kind === 'global-recent'
    ) {
        return 'local-filter';
    }

    if (kind === 'portal') {
        return resolvePortalSearchMode(context, section);
    }

    return 'none';
}

function resolveContextPanel(
    context: WorkspacePortalContext | null,
    section: PortalRailSection | null
): WorkspaceShellContextPanel {
    // The settings have no side panel: their summary and the pills over
    // each page lead to every section (mock-up reglages.html, ideas 2 and 3,
    // validated by Hugo on 17 Nov 2026 at 13:22).
    if (!context || !section) {
        return 'none';
    }

    if (
        (context.provider === 'xtreams' &&
            XTREAM_CATEGORY_CONTEXT_SECTIONS.has(section)) ||
        (context.provider === 'stalker' &&
            STALKER_CATEGORY_CONTEXT_SECTIONS.has(section))
    ) {
        return 'category';
    }

    // An account's Downloads (the loupe's way in, `?serie=`) has no side
    // column either, as the bar's /workspace/downloads: one Downloads page,
    // whatever the way in. Its column counted the « En cours » pills alone,
    // said « Tous 0 » over the disk and filtered nothing there; each tab's
    // pills do that work (C225 a, Hugo, 30 Nov 2026 at 15:24: « C225A. »).
    return 'none';
}

export function parseWorkspaceShellRoute(url: string): WorkspaceShellRoute {
    const { segments, queryParams } = normalizePath(url);

    if (segments[0] !== 'workspace') {
        return {
            kind: 'unknown',
            context: null,
            section: null,
            isPortalFavoritesAllScope: false,
            searchMode: 'none',
            usesQuerySearch: false,
            contextPanel: 'none',
            hidesContextPanel: false,
        };
    }

    const sectionSegment = segments[3];
    const provider = asPortalProvider(segments[1]);

    if (provider && segments[2]) {
        const context: WorkspacePortalContext = {
            provider,
            playlistId: segments[2],
        };
        const section = asPortalRailSection(sectionSegment);
        const isFocusedDownloadDetail =
            (provider === 'xtreams' || provider === 'stalker') &&
            section === 'downloads' &&
            segments.length === 5 &&
            Boolean(segments[4]);
        // xtream-feature.routes.ts: `vod/:categoryId/:vodId` and
        // `series/:categoryId/:serialId`.
        const isXtreamSheet =
            provider === 'xtreams' &&
            (section === 'vod' || section === 'series') &&
            segments.length === 6 &&
            Boolean(segments[5]);

        return {
            kind: 'portal',
            context,
            section,
            isPortalFavoritesAllScope:
                section === 'favorites' &&
                (provider === 'xtreams' || provider === 'stalker') &&
                queryParams.get('scope') === 'all',
            searchMode: isFocusedDownloadDetail
                ? 'none'
                : resolveRouteSearchMode('portal', context, section),
            usesQuerySearch: isFocusedDownloadDetail
                ? false
                : usesWorkspaceRouteQuerySearch(context, section),
            contextPanel: isFocusedDownloadDetail
                ? 'none'
                : resolveContextPanel(context, section),
            hidesContextPanel: isXtreamSheet,
        };
    }

    const page = segments[1];
    const kind: WorkspaceShellPageKind =
        !page || page === 'dashboard'
            ? 'dashboard'
            : page === 'sources'
              ? 'sources'
              : page === 'settings'
                ? 'settings'
                : page === 'global-favorites'
                  ? 'global-favorites'
                  : page === 'global-recent'
                    ? 'global-recent'
                    : page === 'downloads'
                      ? 'downloads'
                      : page === 'new-titles'
                        ? 'new-titles'
                        : 'unknown';
    // A focused download detail hides the context panel and route search:
    // /workspace/downloads/:downloadId (3 segments). No recording page is
    // left (C125): its old addresses, which the routes send to Downloads,
    // are no detail. « Mes fichiers » is a list; the sheet of its films and
    // series is one: /workspace/downloads/files/:key (4 segments).
    const isFocusedDownloadDetail =
        kind === 'downloads' &&
        (segments[2] === 'files'
            ? segments.length === 4 && Boolean(segments[3])
            : segments.length === 3 &&
              segments[2] !== 'recording' &&
              Boolean(segments[2]));
    const searchMode = isFocusedDownloadDetail
        ? 'none'
        : resolveRouteSearchMode(kind, null, null);

    return {
        kind,
        context: null,
        section: null,
        isPortalFavoritesAllScope: false,
        searchMode,
        usesQuerySearch:
            searchMode === 'local-filter' || searchMode === 'remote-search',
        // Only a portal's catalog has a side column: its categories.
        contextPanel: 'none',
        hidesContextPanel: false,
    };
}
