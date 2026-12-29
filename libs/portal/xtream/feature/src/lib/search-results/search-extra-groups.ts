import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { sourceDisplayName } from '@iptvnator/playlist/shared/util';
import { keptImage, type SettledDownload } from '@iptvnator/services';
import {
    createShortTermRank,
    getXtreamContentRoute,
    isCatalogUnavailable,
    type PlaylistMeta,
    resolvePlaylistSourceKind,
    searchTextForms,
} from '@iptvnator/shared/interfaces';

/**
 * The page the bar's search was opened from (C200, `?depuis=`). Hugo, 29 Nov
 * 2026 at 18:05: « qu'importe l'écran où je suis, quand je tape un truc, ça
 * recherche dans les 4 écrans. Direct, film, série, téléchargement. Puis
 * après, ça recherche aussi dans l'écran où je suis » — that page's own group
 * comes first. Without it, Direct, Films and Séries search as before, with
 * the downloaded files after them. Réglages has no bar search (Hugo, 18:13:
 * « Quand on est réglage, on cherche que dans réglage »), so no origin.
 */
export type SearchOrigin =
    'downloads' | 'global-favorites' | 'global-recent' | 'sources';

const SEARCH_ORIGINS: readonly SearchOrigin[] = [
    'downloads',
    'global-favorites',
    'global-recent',
    'sources',
];

export function parseSearchOrigin(
    value: string | null | undefined
): SearchOrigin | null {
    return SEARCH_ORIGINS.find((origin) => origin === value) ?? null;
}

/** One line of the accounts group: a name, and its kind. */
export interface SearchListRow {
    readonly id: string;
    readonly title: string;
    readonly subtitle: string;
    open(): void;
}

/**
 * Every word of the term is somewhere in the title, in any order — its
 * apostrophes and hyphens read as spaces or as nothing
 * (3R-RECHERCHE-SANS-ACCENTS-F5: « lhomme » meets « L’Homme »). A term of two
 * letters finds the start of a name only, as in the catalog (idea 117).
 */
export function titleMatchesTerm(title: string, term: string): boolean {
    const shortTermRank = createShortTermRank(term);
    if (shortTermRank) return shortTermRank(title) !== null;
    const words = searchTextForms(term).spaced.split(' ').filter(Boolean);
    if (words.length === 0) return false;
    const { spaced, glued } = searchTextForms(title);
    return words.every((word) => spaced.includes(word) || glued.includes(word));
}

/** A finished film or episode of this account: on the disk, ready to open. */
function isFinishedFileOf(item: SettledDownload, playlistId: string): boolean {
    return (
        item.playlistId === playlistId &&
        item.status === 'completed' &&
        (item.contentType === 'vod' || item.contentType === 'episode')
    );
}

/** An episode the Downloads page files under its series (a real series id). */
function seriesIdOf(item: SettledDownload): number | null {
    const id = item.seriesXtreamId;
    if (item.contentType !== 'episode' || id === undefined) return null;
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * The account's finished files that open on their own sheet, as on its
 * Downloads page: the films, and an episode it cannot file under a series.
 * A download still running or failed is not a file yet, and a replay
 * (catch-up) plays from the Downloads page, not from a sheet.
 */
export function matchingDownloadedFiles(
    items: readonly SettledDownload[],
    playlistId: string,
    term: string
): SettledDownload[] {
    return items.filter(
        (item) =>
            isFinishedFileOf(item, playlistId) &&
            seriesIdOf(item) === null &&
            titleMatchesTerm(item.title, term)
    );
}

/** One downloaded series, as the Downloads page shows it: one card. */
export interface DownloadedSeriesMatch {
    readonly seriesXtreamId: number;
    readonly title: string;
    readonly posterUrl?: string;
    readonly episodes: number;
}

/** « Série - S01E02 - Épisode »: the name the Downloads page gives a series. */
const STANDARD_EPISODE_TITLE = /^(.+?) - (?:S\d{2,})?E\d{2,} - /;

/**
 * Hugo, 29 Nov 2026 at 18:09 (C200 Qb b): a downloaded series is one card,
 * named as on the Downloads page (`createSeriesEntity`, the standard episode
 * name first); it matches when its name or one of its episodes does.
 */
export function matchingDownloadedSeries(
    items: readonly SettledDownload[],
    playlistId: string,
    term: string
): DownloadedSeriesMatch[] {
    const groups = new Map<number, SettledDownload[]>();
    for (const item of items) {
        const seriesId = seriesIdOf(item);
        if (seriesId === null || !isFinishedFileOf(item, playlistId)) continue;
        const members = groups.get(seriesId) ?? [];
        members.push(item);
        groups.set(seriesId, members);
    }
    const matches: DownloadedSeriesMatch[] = [];
    for (const [seriesXtreamId, members] of groups) {
        const title =
            members
                .map((item) => STANDARD_EPISODE_TITLE.exec(item.title)?.[1])
                .find((name) => name !== undefined) ??
            members.find((item) => item.title.trim().length > 0)?.title ??
            '';
        const found =
            titleMatchesTerm(title, term) ||
            members.some((item) => titleMatchesTerm(item.title, term));
        if (!found) continue;
        const posterUrl = members.find(
            (item) => (item.posterUrl?.trim().length ?? 0) > 0
        )?.posterUrl;
        matches.push({
            seriesXtreamId,
            title,
            ...(posterUrl === undefined
                ? {}
                : { posterUrl: keptImage(members, posterUrl) ?? posterUrl }),
            episodes: members.length,
        });
    }
    return matches;
}

/**
 * The query parameter the Downloads page reads to open a series' window
 * (C200 Qb b; the downloads page's side is the fenêtre 1's, which gives its
 * exact name once it is committed). The one place the link is built.
 */
export const DOWNLOADED_SERIES_PARAM = 'serie';

export function downloadedSeriesCommands(
    playlistId: string,
    seriesXtreamId: number
): { commands: string[]; queryParams: Record<string, string> } {
    return {
        commands: ['/workspace', 'xtreams', playlistId, 'downloads'],
        queryParams: { [DOWNLOADED_SERIES_PARAM]: String(seriesXtreamId) },
    };
}

/**
 * The favorites (or history) rows whose name matches, in their order. A row
 * whose account no longer has it opens nothing on its own page either
 * (`isCatalogUnavailable`), so it is not offered here.
 */
export function matchingCollectionItems(
    items: readonly UnifiedCollectionItem[],
    term: string
): UnifiedCollectionItem[] {
    return items.filter(
        (item) =>
            !isCatalogUnavailable(item) && titleMatchesTerm(item.name, term)
    );
}

/** The name the Comptes page shows for an account (never its password). */
export function accountName(account: PlaylistMeta): string {
    return sourceDisplayName(account) ?? '';
}

/** The accounts whose shown name matches, in the store's order. */
export function matchingAccounts(
    accounts: readonly PlaylistMeta[],
    term: string
): PlaylistMeta[] {
    return accounts.filter((account) =>
        titleMatchesTerm(accountName(account), term)
    );
}

/** « Xtream », « Stalker » or « M3U »: the account's kind, a proper name. */
export function accountKindLabel(account: PlaylistMeta): string {
    const kind = resolvePlaylistSourceKind(account);
    return kind === 'm3u' ? 'M3U' : kind === 'stalker' ? 'Stalker' : 'Xtream';
}

/**
 * Where the Comptes page opens an account (`RecentPlaylistsComponent.open`):
 * an Xtream one on its first section, a Stalker one on its portal, an M3U one
 * on its playlist.
 */
export function accountOpenCommands(
    account: PlaylistMeta,
    supportsXtreamSqlite: boolean
): string[] {
    if (account.serverUrl) {
        const section = supportsXtreamSqlite
            ? getXtreamContentRoute(account.xtreamContentTypes)
            : null;
        return [
            '/workspace',
            'xtreams',
            account._id,
            ...(section ? [section] : []),
        ];
    }
    if (account.macAddress) {
        return ['/workspace', 'stalker', account._id];
    }
    return ['/workspace', 'playlists', account._id];
}
