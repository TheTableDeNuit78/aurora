import {
    PortalRailLink,
    PortalRailSection,
} from '@iptvnator/portal/shared/util';
import {
    WorkspacePortalContext,
    WorkspaceShellPageKind,
} from '@iptvnator/workspace/shell/util';
import {
    FILTER_SECTION_PLACEHOLDER,
    RAIL_TOOLTIP_KEYS,
    SEARCH_PLAYLIST_PLACEHOLDER,
    SEARCH_SECTION_PLACEHOLDER,
    SEARCH_SOURCES_PLACEHOLDER,
} from './workspace-shell-constants';

export type TranslateFn = (
    key: string,
    params?: Record<string, string | number>
) => string;

// R3 (Hugo, 29 Nov 2026 at 20:42, C215 a): the Xtream « Library » section
// left the app with « Recently added » — no route, no rail link — so a
// section's tooltip no longer depends on the provider.
export function getRailTooltipKey(section?: PortalRailSection): string {
    return (
        (section ? RAIL_TOOLTIP_KEYS[section] : null) ??
        'WORKSPACE.SHELL.RAIL_CONTEXT_ACTIONS'
    );
}

export function translateRailLinks(
    links: PortalRailLink[],
    translate: TranslateFn
): PortalRailLink[] {
    return links.map((link) => ({
        ...link,
        tooltip: translate(getRailTooltipKey(link.section)),
    }));
}

export function resolveSearchPlaceholderKey(
    kind: WorkspaceShellPageKind,
    context: WorkspacePortalContext | null,
    section: PortalRailSection | null
): string {
    if (kind === 'sources') {
        return SEARCH_SOURCES_PLACEHOLDER;
    }

    if (kind === 'dashboard' || section === 'search') {
        return SEARCH_PLAYLIST_PLACEHOLDER;
    }

    if (
        context &&
        (section === 'vod' ||
            section === 'series' ||
            section === 'live' ||
            section === 'itv')
    ) {
        return SEARCH_SECTION_PLACEHOLDER;
    }

    return FILTER_SECTION_PLACEHOLDER;
}
