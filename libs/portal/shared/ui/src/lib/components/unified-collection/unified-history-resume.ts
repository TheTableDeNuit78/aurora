import {
    isCatalogUnavailable,
    PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import {
    formatRemainingLabel,
    getPortalPlaybackProgressPercent,
    isPortalPlaybackInProgress,
    RemainingTimeLabel,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';

/*
 * The history's « Reprendre » cards and each row's thin bar
 * (`notes/ecrans-ancien/historique.md` § 0 point 5), done better than the
 * old app: what is left of a title, never how long it was watched (C90 A);
 * a series once, at its newest episode, with « S1·E5 » as the home's card
 * has it. Pure: the component reads the positions, this sorts them out.
 */

/** The old app's row of four cards at most (`HistoryPage.tsx:67-70`). */
export const HISTORY_RESUME_LIMIT = 4;

/**
 * Under this many seconds left, « il reste … » says nothing: the home's
 * rule (`dashboardRemainingLabel`, `libs/workspace/dashboard/feature/src/lib/
 * rails/dashboard-playback.utils.ts:22-32`), which this library may not
 * import.
 */
export const HISTORY_REMAINING_SILENT_SECONDS = 30;

/** One account's positions, keyed so that a row never scans them all. */
export interface HistoryPositionIndex {
    /** `<content id>::vod|episode` → its position. */
    readonly byContent: ReadonlyMap<string, PlaybackPositionData>;
    /** A series id → the position of its newest episode. */
    readonly newestBySeries: ReadonlyMap<number, PlaybackPositionData>;
}

/** Positions by account (`playlistId`), the same provider id kept apart. */
export type HistoryPositionIndexes = ReadonlyMap<string, HistoryPositionIndex>;

export interface HistoryEpisode {
    readonly season: number;
    readonly episode: number;
}

export interface HistoryResumeCard {
    readonly item: UnifiedCollectionItem;
    readonly position: PlaybackPositionData;
    /** 0–100, the app's own rounding (`getPortalPlaybackProgressPercent`). */
    readonly percent: number;
    /** « il reste 1 h 12 min »; `null` under 30 s or without a duration. */
    readonly remaining: RemainingTimeLabel | null;
    /** A series' season and episode, for « S1·E5 »; `null` otherwise. */
    readonly episode: HistoryEpisode | null;
}

function contentKey(id: number, type: 'vod' | 'episode'): string {
    return `${id}::${type}`;
}

/** A provider id as a number, whether stored as one or as its digits. */
function finiteId(value: unknown): number | null {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }
    if (typeof value !== 'string' || value.trim() === '') return null;
    const id = Number(value);
    return Number.isFinite(id) ? id : null;
}

function isNewer(
    current: PlaybackPositionData | undefined,
    candidate: PlaybackPositionData
): boolean {
    return !current || (candidate.updatedAt ?? '') > (current.updatedAt ?? '');
}

/** Keys one account's positions once, instead of a scan per row. */
export function indexHistoryPositions(
    positions: readonly PlaybackPositionData[] | null | undefined
): HistoryPositionIndex {
    const byContent = new Map<string, PlaybackPositionData>();
    const newestBySeries = new Map<number, PlaybackPositionData>();
    for (const position of positions ?? []) {
        const id = finiteId(position?.contentXtreamId);
        if (id === null) continue;
        const key = contentKey(id, position.contentType);
        if (isNewer(byContent.get(key), position)) {
            byContent.set(key, position);
        }
        const series = finiteId(position.seriesXtreamId);
        if (
            position.contentType === 'episode' &&
            series !== null &&
            isNewer(newestBySeries.get(series), position)
        ) {
            newestBySeries.set(series, position);
        }
    }
    return { byContent, newestBySeries };
}

/**
 * The provider id a row's positions are kept under: an Xtream row's
 * `xtreamId`, a Stalker row's `stalkerId`; `null` for a channel or an M3U
 * row, which keep none.
 */
export function historyRowContentId(
    item: UnifiedCollectionItem
): number | null {
    if (item.contentType === 'live') return null;
    if (item.sourceType === 'xtream') return finiteId(item.xtreamId);
    if (item.sourceType === 'stalker') return finiteId(item.stalkerId);
    return null;
}

/**
 * A row's position, matched as the home matches its cards
 * (`DashboardDataService.storedPlaybackPositionForItem`): a film by its
 * `vod` position; a series row carries the series id, or an episode's for
 * a direct play, and since both kinds of ids can collide, the series wins.
 */
export function historyRowPosition(
    item: UnifiedCollectionItem,
    index: HistoryPositionIndex | undefined
): PlaybackPositionData | null {
    const id = historyRowContentId(item);
    if (id === null || !index) return null;
    if (item.contentType === 'movie') {
        return index.byContent.get(contentKey(id, 'vod')) ?? null;
    }
    return (
        index.newestBySeries.get(id) ??
        index.byContent.get(contentKey(id, 'episode')) ??
        null
    );
}

/** A started row's watched share (0–100), `null` when not started or done. */
export function historyRowProgress(
    item: UnifiedCollectionItem,
    index: HistoryPositionIndex | undefined
): number | null {
    return historyRowState(item, index)?.percent ?? null;
}

/** « il reste … », silent under 30 s and without a known duration. */
export function historyRemainingLabel(
    position: PlaybackPositionData
): RemainingTimeLabel | null {
    if (
        position.durationSeconds != null &&
        position.durationSeconds - position.positionSeconds <=
            HISTORY_REMAINING_SILENT_SECONDS
    ) {
        return null;
    }
    return formatRemainingLabel(position);
}

/** A started row of the list: its thin bar, and what is left of it. */
export interface HistoryRowState {
    /** The watched share, 0–100. */
    readonly percent: number;
    /** « il reste … », as its « Reprendre » card says it; `null` when silent. */
    readonly remaining: RemainingTimeLabel | null;
}

/**
 * A row's bar and what is left (the phone writes it after the date,
 * T-TEL-HISTORIQUE), from the position its card reads; `null` when not
 * started or done, and for a channel.
 */
export function historyRowState(
    item: UnifiedCollectionItem,
    index: HistoryPositionIndex | undefined
): HistoryRowState | null {
    const position = historyRowPosition(item, index);
    if (position === null || !isPortalPlaybackInProgress(position)) {
        return null;
    }
    return {
        percent: getPortalPlaybackProgressPercent(position),
        remaining: historyRemainingLabel(position),
    };
}

/** The accounts whose positions the rows need, each once. */
export function historyResumeAccounts(
    rows: readonly UnifiedCollectionItem[]
): string[] {
    const accounts = new Set<string>();
    for (const row of rows) {
        if (historyRowContentId(row) !== null) accounts.add(row.playlistId);
    }
    return [...accounts];
}

function viewedTime(item: UnifiedCollectionItem): number {
    const time = item.viewedAt ? Date.parse(item.viewedAt) : Number.NaN;
    return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

/** One title per account: a series by its own id, whatever row led to it. */
function titleKey(
    item: UnifiedCollectionItem,
    position: PlaybackPositionData
): string {
    const id =
        item.contentType === 'series'
            ? (finiteId(position.seriesXtreamId) ?? historyRowContentId(item))
            : historyRowContentId(item);
    return `${item.sourceType}::${item.playlistId}::${item.contentType}::${id}`;
}

function episodeOf(position: PlaybackPositionData): HistoryEpisode | null {
    return position.seasonNumber != null && position.episodeNumber != null
        ? { season: position.seasonNumber, episode: position.episodeNumber }
        : null;
}

/**
 * The « Reprendre » cards: the started films and series (more than 10 s,
 * under 90 %), the newest first, each title once — a series at its newest
 * episode; when that one is done, no older episode stands in for it.
 */
export function historyResumeCards(
    rows: readonly UnifiedCollectionItem[],
    indexes: HistoryPositionIndexes,
    limit: number = HISTORY_RESUME_LIMIT
): HistoryResumeCard[] {
    const ordered = rows
        .map((item, order) => ({ item, order, time: viewedTime(item) }))
        .sort((a, b) => b.time - a.time || a.order - b.order);
    const seen = new Set<string>();
    const cards: HistoryResumeCard[] = [];
    for (const { item } of ordered) {
        if (cards.length >= limit) break;
        if (isCatalogUnavailable(item)) continue;
        const position = historyRowPosition(item, indexes.get(item.playlistId));
        if (!position) continue;
        const key = titleKey(item, position);
        if (seen.has(key)) continue;
        seen.add(key);
        if (!isPortalPlaybackInProgress(position)) continue;
        cards.push({
            item,
            position,
            percent: getPortalPlaybackProgressPercent(position),
            remaining: historyRemainingLabel(position),
            episode: item.contentType === 'series' ? episodeOf(position) : null,
        });
    }
    return cards;
}
