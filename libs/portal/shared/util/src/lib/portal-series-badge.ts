import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { isPortalPlaybackWatched } from './portal-playback-positions';

/**
 * The old Series card's progress badge, top left of the poster
 * (`notes/ecrans-ancien/series.md`; the old `badgeDeLaSerie`, D33), read here
 * from IPTVnator's saved episode positions instead of the old history.
 */
export interface PortalSeriesBadge {
    /**
     * `episode`: the episode played last is under way, its code shown;
     * `next`: it is finished — « À SUIVRE », the series detail knows what
     * comes next; `started`: under way, the provider gave no episode number
     * — « EN COURS ».
     */
    readonly kind: 'episode' | 'next' | 'started';
    /** « S02E06 », or null when the provider gave no season and number. */
    readonly code: string | null;
}

const playedAt = (row: PlaybackPositionData): number => {
    const time = row.updatedAt ? Date.parse(row.updatedAt) : Number.NaN;
    return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
};

/** A season or episode number a code can show: a whole number, 0 or more. */
const isIndex = (value: unknown): value is number =>
    Number.isInteger(value) && (value as number) >= 0;

const episodeCode = (row: PlaybackPositionData): string | null => {
    const { seasonNumber: season, episodeNumber: episode } = row;
    if (!isIndex(season) || !isIndex(episode)) {
        return null;
    }
    const pad = (value: number) => String(value).padStart(2, '0');
    return `S${pad(season)}E${pad(episode)}`;
};

const orderOf = (value: unknown): number => (isIndex(value) ? value : -1);

/**
 * Whether `row` was played after `other`. The database stamps a save to the
 * second (`CURRENT_TIMESTAMP`), and a season marked watched writes all its
 * episodes in one transaction: on the same time, the furthest episode is
 * the one the series has reached.
 */
const playedAfter = (
    row: PlaybackPositionData,
    other: PlaybackPositionData
): boolean => {
    const time = playedAt(row) - playedAt(other);
    if (time > 0 || time < 0) {
        return time > 0;
    }
    return (
        (orderOf(row.seasonNumber) - orderOf(other.seasonNumber) ||
            orderOf(row.episodeNumber) - orderOf(other.episodeNumber)) > 0
    );
};

/**
 * From a series' episode positions: the one played last says where the
 * series stands. No « number + 1 » (D33): nothing here knows whether a next
 * episode exists, so a finished one reads « À SUIVRE » and the hint says how
 * far. Null for a series never played.
 */
export function portalSeriesBadge(
    rows: readonly PlaybackPositionData[] | null | undefined
): PortalSeriesBadge | null {
    if (!rows?.length) {
        return null;
    }
    let latest = rows[0];
    for (const row of rows) {
        if (playedAfter(row, latest)) {
            latest = row;
        }
    }
    const code = episodeCode(latest);
    if (isPortalPlaybackWatched(latest)) {
        return { kind: 'next', code };
    }
    return code ? { kind: 'episode', code } : { kind: 'started', code: null };
}
