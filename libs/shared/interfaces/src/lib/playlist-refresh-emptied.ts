/**
 * Idea 31 (CHOISIES.md:151; Hugo, 22 Nov 2026 at 14:45): a playlist that
 * comes back with no channel on a refresh — an expired account, a list
 * emptied of its entries — never replaces the full one (a page that is not an
 * M3U at all never gets here: the parser refuses it). The old app
 * refused it the same way (m3u/store.ts:257-288: nothing written, its
 * channels kept); a playlist that was already empty may stay empty.
 */

/**
 * The channels a refreshed playlist brings: its parsed items
 * (`playlist.items`, else `items`) and its `count`. A refresh only counts as
 * empty when every one of them says so.
 */
export function refreshedChannelCount(refreshed: unknown): number {
    const record = asRecord(refreshed);
    const parsed = asRecord(record?.['playlist']);
    const items = Array.isArray(parsed?.['items'])
        ? (parsed?.['items'] as unknown[])
        : Array.isArray(record?.['items'])
          ? (record?.['items'] as unknown[])
          : [];
    const count = record?.['count'];
    return Math.max(
        items.length,
        typeof count === 'number' && Number.isFinite(count) ? count : 0
    );
}

/**
 * True when the refresh must be refused: it brought no channel while the
 * playlist had some. An unknown previous count refuses nothing.
 */
export function isEmptiedPlaylistRefresh(
    previousCount: number | null | undefined,
    refreshed: unknown
): boolean {
    return (
        typeof previousCount === 'number' &&
        previousCount > 0 &&
        refreshedChannelCount(refreshed) === 0
    );
}

/** The error a refused refresh throws; its callers name it to the user. */
export class PlaylistRefreshEmptyError extends Error {
    constructor(readonly previousCount: number) {
        super(
            `The playlist came back empty: its ${previousCount} channels are kept`
        );
        this.name = 'PlaylistRefreshEmptyError';
    }
}

/** Recognises the refusal, by its class or by its name. */
export function isPlaylistRefreshEmptyError(error: unknown): boolean {
    return (
        error instanceof PlaylistRefreshEmptyError ||
        asRecord(error)?.['name'] === 'PlaylistRefreshEmptyError'
    );
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}
