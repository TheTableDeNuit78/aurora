import {
    foldSearchText,
    PlaylistMeta,
    resolvePlaylistSourceKind,
    SourceStatusBucket,
} from '@iptvnator/shared/interfaces';
import { sourceDisplayName, sourceHost } from './source-display';

/** « Playlists M3U », or every source (« Comptes » without an account). */
export type SourcesTypeFilter = 'all' | 'm3u';

/** A source's status bucket; null for local files and unchecked sources. */
export type SourceBucketOf = (
    playlist: PlaylistMeta
) => SourceStatusBucket | null;

export function matchesSourceType(
    playlist: PlaylistMeta,
    type: SourcesTypeFilter
): boolean {
    return type === 'all' || resolvePlaylistSourceKind(playlist) === type;
}

/**
 * Search by what the row shows: the name (stored and displayed) and the
 * host, folded for case and accents. An empty query matches everything.
 */
export function matchesSourceQuery(
    playlist: PlaylistMeta,
    query: string
): boolean {
    const folded = foldSearchText(query).trim();
    if (!folded) {
        return true;
    }
    const haystack = [
        playlist.title,
        playlist.filename,
        sourceDisplayName(playlist),
        sourceHost(playlist),
    ];
    return haystack.some(
        (value) => !!value && foldSearchText(value).includes(folded)
    );
}

export function filterSources(
    playlists: readonly PlaylistMeta[],
    type: SourcesTypeFilter,
    query: string
): PlaylistMeta[] {
    return playlists.filter(
        (playlist) =>
            matchesSourceType(playlist, type) &&
            matchesSourceQuery(playlist, query)
    );
}

/** Moves sources that do not respond to the top, keeping the order. */
export function orderFailingFirst(
    playlists: readonly PlaylistMeta[],
    bucketOf: SourceBucketOf
): PlaylistMeta[] {
    const failing: PlaylistMeta[] = [];
    const rest: PlaylistMeta[] = [];
    for (const playlist of playlists) {
        (bucketOf(playlist) === 'bad' ? failing : rest).push(playlist);
    }
    return [...failing, ...rest];
}

/**
 * The source that takes over when `removedId` leaves a list: the nearest
 * row after it, else before it, skipping rows that are leaving too (a
 * delete still running). Null when no other source can take over.
 */
export function replacementAfterRemoval<T extends { _id: string }>(
    rows: readonly T[],
    removedId: string,
    leaving: (row: T) => boolean
): T | null {
    const index = rows.findIndex((row) => row._id === removedId);
    if (index === -1) {
        return null;
    }
    for (let next = index + 1; next < rows.length; next += 1) {
        if (!leaving(rows[next])) {
            return rows[next];
        }
    }
    for (let previous = index - 1; previous >= 0; previous -= 1) {
        if (!leaving(rows[previous])) {
            return rows[previous];
        }
    }
    return null;
}
