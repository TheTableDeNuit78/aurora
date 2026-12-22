import type { PortalRailSection } from '@iptvnator/portal/shared/util';
import type {
    WorkspacePortalContext,
    WorkspaceShellPageKind,
} from '@iptvnator/workspace/shell/util';
import type { TranslateFn } from './workspace-shell-search-labels';

/**
 * The screens of the old Aurora top bar, in its order (Hugo, 17 Nov 2026 at
 * 13:46: "the visual alone, at 100 %"; `notes/ecrans-ancien/barre.md` § 1.2).
 * Each opens the IPTVnator page that does that job. Without its « Guide TV »:
 * the guide has no screen of its own, it docks on the live page (Hugo, 18 Nov
 * 2026 at 02:28 and 02:34: « sup guide tv en haut car il n'y a pas d'ecrna
 * dedie a lui »).
 */
export type WorkspaceBarTabKey =
    | 'home'
    | 'movies'
    | 'series'
    | 'live'
    | 'favorites'
    | 'downloads'
    | 'history'
    | 'recordings'
    | 'm3u'
    | 'accounts';

export interface WorkspaceBarTab {
    readonly key: WorkspaceBarTabKey;
    readonly label: string;
    /** Drawn in the "More" panel only: the bar itself writes names alone. */
    readonly icon: string;
    readonly path: readonly string[];
    readonly queryParams?: Readonly<Record<string, string>>;
}

export interface WorkspaceBarTabsInput {
    readonly showDashboard: boolean;
    /** The active account, also off its own pages (the route state's rail context). */
    readonly context: WorkspacePortalContext | null;
    readonly supportsDownloads: boolean;
    readonly translate: TranslateFn;
}

/** The section each provider plays live channels in. */
const LIVE_SECTION: Readonly<
    Record<WorkspacePortalContext['provider'], PortalRailSection>
> = {
    xtreams: 'live',
    stalker: 'itv',
    playlists: 'all',
};

export function buildWorkspaceBarTabs(
    input: WorkspaceBarTabsInput
): WorkspaceBarTab[] {
    const label = (key: string) =>
        input.translate(`WORKSPACE.SHELL.BAR.${key}`);
    const tabs: WorkspaceBarTab[] = [];

    if (input.showDashboard) {
        tabs.push({
            key: 'home',
            label: label('HOME'),
            icon: 'home',
            path: ['/workspace/dashboard'],
        });
    }

    const context = input.context;
    if (context) {
        const root = ['/workspace', context.provider, context.playlistId];
        if (context.provider !== 'playlists') {
            tabs.push(
                {
                    key: 'movies',
                    label: label('MOVIES'),
                    icon: 'movie',
                    path: [...root, 'vod'],
                },
                {
                    key: 'series',
                    label: label('SERIES'),
                    icon: 'tv',
                    path: [...root, 'series'],
                }
            );
        }
        tabs.push({
            key: 'live',
            label: label('LIVE'),
            icon: 'live_tv',
            path: [...root, LIVE_SECTION[context.provider]],
        });
    }

    // Downloads and the recordings live in the desktop app only (IPTVnator's
    // downloads button was too). No « Bibliothèque » tab: its page is gone,
    // the files on the disk are a tab of « Téléchargements » (R3c, C205 b,
    // C215 a; Hugo, 29 Nov 2026 at 20:41: « Supprimer complètement, et de
    // mettre les options dans le téléchargement »).
    tabs.push({
        key: 'favorites',
        label: label('FAVORITES'),
        icon: 'favorite',
        path: ['/workspace/global-favorites'],
    });
    if (input.supportsDownloads) {
        tabs.push({
            key: 'downloads',
            label: label('DOWNLOADS'),
            icon: 'download',
            path: ['/workspace/downloads'],
        });
    }
    tabs.push({
        key: 'history',
        label: label('HISTORY'),
        icon: 'history',
        path: ['/workspace/global-recent'],
    });
    if (input.supportsDownloads) {
        tabs.push({
            key: 'recordings',
            label: label('RECORDINGS'),
            icon: 'fiber_manual_record',
            path: ['/workspace/downloads'],
            queryParams: { filter: 'recording' },
        });
    }
    tabs.push(
        {
            key: 'm3u',
            label: label('M3U'),
            icon: 'playlist_play',
            path: ['/workspace/sources'],
        },
        {
            key: 'accounts',
            label: label('ACCOUNTS'),
            icon: 'manage_accounts',
            path: ['/workspace/sources'],
        }
    );

    return tabs;
}

export interface WorkspaceBarActiveState {
    readonly kind: WorkspaceShellPageKind;
    readonly section: PortalRailSection | null;
    /** `filter` of the downloads page (`all`, `movie`, `series`, `in-progress`, `recording`). */
    readonly downloadsFilter: string | null;
    /** The Sources page's type filter (`SourcesViewStateService`). */
    readonly sourcesType: string;
}

/** The tab the open page belongs to, or null (Settings, global search…). */
export function resolveActiveBarTab(
    state: WorkspaceBarActiveState
): WorkspaceBarTabKey | null {
    switch (state.kind) {
        case 'dashboard':
            return 'home';
        case 'global-favorites':
            return 'favorites';
        case 'global-recent':
            return 'history';
        case 'sources':
            return state.sourcesType === 'm3u' ? 'm3u' : 'accounts';
        case 'downloads':
            return downloadsTab(state);
        case 'portal':
            return portalTab(state);
        default:
            return null;
    }
}

// Every view of the downloads page is « Téléchargements », its « Sur le
// disque » tab and the gone Bibliothèque's old address (`view=library`)
// too (R3c); only the recordings have their own tab.
function downloadsTab(state: WorkspaceBarActiveState): WorkspaceBarTabKey {
    if (state.downloadsFilter === 'recording') return 'recordings';
    return 'downloads';
}

function portalTab(state: WorkspaceBarActiveState): WorkspaceBarTabKey | null {
    switch (state.section) {
        case 'vod':
            return 'movies';
        case 'series':
            return 'series';
        case 'live':
        case 'itv':
        case 'all':
        case 'groups':
            // A docked guide stays part of « Direct ».
            return 'live';
        case 'favorites':
            return 'favorites';
        case 'recent':
            return 'history';
        case 'downloads':
            return downloadsTab(state);
        default:
            return null;
    }
}
