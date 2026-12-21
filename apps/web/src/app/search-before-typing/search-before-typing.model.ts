import {
    formatRemainingLabel,
    playbackProgressPercent,
    type RemainingTimeLabel,
} from '@iptvnator/portal/shared/util';
import type { LibraryDiskSummary } from '@iptvnator/portal/downloads/feature';
import {
    type PlaybackPositionData,
    type PortalActivityItem,
    resolvePortalActivityWatchKind,
} from '@iptvnator/shared/interfaces';

/** The keys of the Search page before anything is typed (Idée 3). */
export const BEFORE_TYPING = 'PORTALS.SEARCH_VIEW.BEFORE_TYPING';

/** « À reprendre » shows three titles, as the mock-up. */
export const SEARCH_RESUME_LIMIT = 3;

/*
 * The Accueil's two rules for « Reprendre » (`isContinueWatchingRecentItem`
 * and `buildPlaybackPositionReloadKey`, dashboard-playback.utils.ts:17-34),
 * kept here: their library is the Accueil's page, loaded on demand, and a
 * static import would bring that whole page along with the Search
 * (docs/architecture/nx-workspace-boundaries.md:405-450). The spec checks
 * that both answer as the Accueil's.
 */

/** A film or a series: what « À reprendre » can show. */
export function isResumableRecentItem(
    item: Pick<PortalActivityItem, 'type'>
): boolean {
    return item.type === 'movie' || item.type === 'series';
}

/** Changes only when the titles whose positions are shown change. */
export function playbackPositionsReloadKey(
    items: readonly Pick<
        PortalActivityItem,
        'playlist_id' | 'type' | 'xtream_id'
    >[]
): string {
    return items
        .filter(isResumableRecentItem)
        .map((item) => `${item.playlist_id}::${item.type}::${item.xtream_id}`)
        .sort()
        .join('|');
}

export type SearchDoorProvider = 'xtreams' | 'stalker' | 'playlists';
export type SearchDoorKey = 'movies' | 'series' | 'live' | 'disk';

export interface SearchTextKey {
    readonly key: string;
    readonly params?: Readonly<Record<string, string | number>>;
}

/** One of the four doors under the blocks (mock-up lines 150-155). */
export interface SearchDoor {
    readonly key: SearchDoorKey;
    readonly title: SearchTextKey;
    /** Null while the Bibliothèque's count is on its way: the line stays. */
    readonly meta: SearchTextKey | null;
    readonly link: readonly string[];
    readonly queryParams?: Readonly<Record<string, string>>;
}

/**
 * The section each provider plays its channels in — the bar's « Direct »
 * tab goes to the same one (`workspace-bar-tabs.ts`, LIVE_SECTION).
 */
const LIVE_SECTION: Readonly<Record<SearchDoorProvider, string>> = {
    xtreams: 'live',
    stalker: 'itv',
    playlists: 'all',
};

export interface SearchDoorsInput {
    /** The active account, as the bar reads it; null without one. */
    readonly account: {
        readonly provider: SearchDoorProvider;
        readonly playlistId: string;
    } | null;
    /** The desktop app: the Bibliothèque and its files exist there only. */
    readonly supportsDownloads: boolean;
    /**
     * The Bibliothèque's files; 'reading' until its page's code is loaded
     * (never « rien encore » before it is known).
     */
    readonly disk: LibraryDiskSummary | 'reading' | null;
    /** « 9,1 Go », the unit already in the reader's words. */
    readonly diskSize: string;
}

/**
 * Films, Séries, Chaînes et guide, Sur le disque: each opens the page the
 * bar's tab opens for the active account (an M3U list has no Films or
 * Séries, and the Bibliothèque lives in the desktop app only).
 */
export function buildSearchDoors(input: SearchDoorsInput): SearchDoor[] {
    const doors: SearchDoor[] = [];
    const account = input.account;
    if (account) {
        const root = ['/workspace', account.provider, account.playlistId];
        const provider: SearchTextKey = {
            key: `${BEFORE_TYPING}.DOOR_PROVIDER`,
        };
        if (account.provider !== 'playlists') {
            doors.push(
                {
                    key: 'movies',
                    title: { key: `${BEFORE_TYPING}.DOOR_MOVIES` },
                    meta: provider,
                    link: [...root, 'vod'],
                },
                {
                    key: 'series',
                    title: { key: `${BEFORE_TYPING}.DOOR_SERIES` },
                    meta: provider,
                    link: [...root, 'series'],
                }
            );
        }
        doors.push({
            key: 'live',
            title: { key: `${BEFORE_TYPING}.DOOR_LIVE` },
            meta: { key: `${BEFORE_TYPING}.DOOR_LIVE_HINT` },
            link: [...root, LIVE_SECTION[account.provider]],
        });
    }
    if (input.supportsDownloads) {
        doors.push({
            key: 'disk',
            title: { key: `${BEFORE_TYPING}.DOOR_DISK` },
            meta: diskMeta(input.disk, input.diskSize),
            link: ['/workspace/downloads'],
            // « Sur le disque », the tab of Téléchargements (C205 b): the
            // Library page is gone (C215 a).
            queryParams: { view: 'disk' },
        });
    }
    return doors;
}

function diskMeta(
    disk: LibraryDiskSummary | 'reading' | null,
    size: string
): SearchTextKey | null {
    if (disk === 'reading') {
        return null;
    }
    if (!disk || disk.files === 0) {
        return { key: `${BEFORE_TYPING}.DOOR_DISK_EMPTY` };
    }
    return disk.files === 1
        ? { key: `${BEFORE_TYPING}.DOOR_DISK_ONE`, params: { size } }
        : {
              key: `${BEFORE_TYPING}.DOOR_DISK_OTHER`,
              params: { count: disk.files, size },
          };
}

/** One line of « À reprendre » (mock-up lines 133-138). */
export interface SearchResumeRow {
    readonly id: string;
    readonly title: string;
    /** « · S1 E2 » after the title: the episode a series is on. */
    readonly episode: {
        readonly season: number;
        readonly episode: number;
    } | null;
    readonly posterUrl: string | null;
    /** 0-100, or null when the duration is unknown: no track then. */
    readonly progress: number | null;
    /** « reste 19 min », as the old app's resume cards and the Accueil. */
    readonly remaining: SearchTextKey | null;
}

/**
 * A title the Accueil's « Reprendre » rail holds, written as the mock-up's
 * line: its poster, its title (« · S1 E2 » on an episode), the track of
 * what is watched and the time left. No count of what was watched, no time
 * watched (Hugo, 20 Nov 2026 at 04:11, C90 A).
 */
export function buildSearchResumeRow(
    item: PortalActivityItem & { readonly viewed_at?: string },
    position: PlaybackPositionData | null
): SearchResumeRow {
    const episode =
        resolvePortalActivityWatchKind(item) === 'series' &&
        position?.seasonNumber != null &&
        position?.episodeNumber != null
            ? { season: position.seasonNumber, episode: position.episodeNumber }
            : null;
    return {
        id: `${item.playlist_id}:${item.type}:${item.id}:${item.viewed_at ?? ''}`,
        title: item.title,
        episode,
        posterUrl: item.poster_url?.trim() || null,
        progress: playbackProgressPercent(position),
        remaining: searchRemainingLabel(formatRemainingLabel(position)),
    };
}

/** The Accueil's « il reste 19 min », in the mock-up's « reste 19 min ». */
function searchRemainingLabel(
    label: RemainingTimeLabel | null
): SearchTextKey | null {
    if (!label) {
        return null;
    }
    const suffix = label.key.slice(label.key.lastIndexOf('.') + 1);
    return { key: `${BEFORE_TYPING}.${suffix}`, params: label.params };
}
