import type { PortalRailSection } from '@iptvnator/portal/shared/util';
import {
    type BarScreenKey,
    normalizeBarOrder,
} from '@iptvnator/shared/interfaces';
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
    | 'm3u'
    | 'accounts';

export interface WorkspaceBarTab {
    readonly key: WorkspaceBarTabKey;
    readonly label: string;
    /** Drawn in the "More" panel only: the bar itself writes names alone. */
    readonly icon: string;
    readonly path: readonly string[];
    readonly queryParams?: Readonly<Record<string, string>>;
    /**
     * Greyed and inert (no link, a click does nothing): what an account
     * brings, while there is none yet (3B-BIENVENUE-MAQUETTE).
     */
    readonly disabled?: boolean;
    /**
     * Listed under « ⋯ » only, never written in the bar (« Playlists M3U »,
     * Hugo, 3 Dec 2026 at 11:47).
     */
    readonly moreOnly?: boolean;
}

export interface WorkspaceBarTabsInput {
    /** The active account, also off its own pages (the route state's rail context). */
    readonly context: WorkspacePortalContext | null;
    readonly supportsDownloads: boolean;
    readonly translate: TranslateFn;
    /**
     * The accounts are loaded and there is none: the first screen is the
     * welcome. Absent or false, the bar is the usual one.
     */
    readonly noAccount?: boolean;
    /** False: nothing of M3U shows (`M3uPlaylistsShownService`, #3309). */
    readonly showsM3u?: boolean;
    /**
     * The screens' order chosen in Settings ▸ Appearance (idea 4, 4-20);
     * absent, the order of origin. A screen this bar lacks (an M3U
     * playlist without films and series, downloads off the PC) is
     * skipped, the others keep their order; « Comptes » ends the bar.
     */
    readonly order?: readonly BarScreenKey[];
}

/** The tabs in the chosen order (every tab here is a `BarScreenKey`). */
function inChosenOrder(
    tabs: WorkspaceBarTab[],
    chosen: readonly BarScreenKey[] | undefined
): WorkspaceBarTab[] {
    const order: readonly string[] = normalizeBarOrder(chosen);
    return tabs.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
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
    if (input.noAccount === true) {
        return buildNoAccountBarTabs(input, label);
    }
    const tabs: WorkspaceBarTab[] = [
        {
            key: 'home',
            label: label('HOME'),
            icon: 'home',
            path: ['/workspace/dashboard'],
        },
    ];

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

    // Downloads live in the desktop app only (IPTVnator's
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
    const ordered = inChosenOrder(tabs, input.order);
    // « Comptes » ends the bar and is pinned there, never under « ⋯ », in
    // any chosen order; « Playlists M3U » left the bar for « ⋯ » (Hugo,
    // 3 Dec 2026 at 11:47: « "Comptes" toujours visible, "Playlists M3U"
    // passe sous "⋯" »).
    ordered.push({
        key: 'accounts',
        label: label('ACCOUNTS'),
        icon: 'manage_accounts',
        path: ['/workspace/sources'],
    });

    return ordered;
}

/**
 * The screens « ⋯ » always lists, after the ones the bar cannot fit:
 * « Playlists M3U » (the Sources page with its M3U filter, set by the
 * shell as the bar's tab did). None before an account (the welcome), nor
 * while M3U is hidden (#3309).
 */
export function buildWorkspaceMoreTabs(
    input: WorkspaceBarTabsInput
): WorkspaceBarTab[] {
    if (input.noAccount === true || input.showsM3u === false) {
        return [];
    }
    return [
        {
            key: 'm3u',
            label: input.translate('WORKSPACE.SHELL.BAR.M3U'),
            icon: 'playlist_play',
            path: ['/workspace/sources'],
            moreOnly: true,
        },
    ];
}

/**
 * 3B-BIENVENUE-MAQUETTE (C343 2a): with no account, the bar keeps the place
 * of what one brings — Accueil, Films, Séries, Direct, greyed and inert — and
 * leads to Downloads alone; Favoris, Historique, Playlists M3U and Comptes
 * wait for an account (the welcome is the way to add one). In the chosen
 * order too (4-20): adding the first account moves no screen.
 */
function buildNoAccountBarTabs(
    input: WorkspaceBarTabsInput,
    label: (key: string) => string
): WorkspaceBarTab[] {
    const greyed = (
        key: WorkspaceBarTabKey,
        labelKey: string,
        icon: string
    ): WorkspaceBarTab => ({
        key,
        label: label(labelKey),
        icon,
        path: [],
        disabled: true,
    });
    const tabs: WorkspaceBarTab[] = [
        greyed('home', 'HOME', 'home'),
        greyed('movies', 'MOVIES', 'movie'),
        greyed('series', 'SERIES', 'tv'),
        greyed('live', 'LIVE', 'live_tv'),
    ];
    if (input.supportsDownloads) {
        tabs.push({
            key: 'downloads',
            label: label('DOWNLOADS'),
            icon: 'download',
            path: ['/workspace/downloads'],
        });
    }
    return inChosenOrder(tabs, input.order);
}

export interface WorkspaceBarActiveState {
    readonly kind: WorkspaceShellPageKind;
    readonly section: PortalRailSection | null;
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
        // Every view of the downloads page is « Téléchargements »: its « Sur
        // le disque » tab, and the old addresses of the gone Bibliothèque
        // (`view=library`, R3c) and recordings (`filter=recording`, C125).
        case 'downloads':
            return 'downloads';
        case 'portal':
            return portalTab(state);
        default:
            return null;
    }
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
            return 'downloads';
        default:
            return null;
    }
}
