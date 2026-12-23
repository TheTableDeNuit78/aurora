/**
 * When a position was saved, in ms: ISO in the browser, SQLite's
 * `CURRENT_TIMESTAMP` (« 2026-11-20 09:30:00 », UTC) on the desktop.
 */
export function savedAtMs(updatedAt: string | undefined): number {
    if (!updatedAt) return Number.NaN;
    return Date.parse(
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(updatedAt)
            ? `${updatedAt.replace(' ', 'T')}Z`
            : updatedAt
    );
}

/**
 * The provider's `added` of each title, by the id the catalog index gives
 * (`xtream_id`, `stream_id`, `series_id`, `id`): « Nouveau » is the Films
 * grid's rule (`isNewTitle`, two weeks).
 */
export function addedById(
    streams: readonly object[]
): Map<number, string | number> {
    const added = new Map<number, string | number>();
    for (const stream of streams) {
        const row = stream as Record<string, unknown>;
        const id = Number(
            row['xtream_id'] ??
                row['stream_id'] ??
                row['series_id'] ??
                row['id']
        );
        const value = row['added'];
        if (
            Number.isInteger(id) &&
            id > 0 &&
            !added.has(id) &&
            (typeof value === 'string' || typeof value === 'number')
        ) {
            added.set(id, value);
        }
    }
    return added;
}
