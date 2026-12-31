/** Dates, as the phone and Hugo's PCs write them in his backup. */

/**
 * A date in ms. SQLite's « 2026-12-23 05:43:00 » is UTC, and says it nowhere;
 * a number is in seconds or in milliseconds.
 */
export function timeOf(value: unknown): number | null {
    if (typeof value === 'number' && value > 0)
        return value < 1e11 ? value * 1000 : value;
    if (typeof value !== 'string' || value === '') return null;
    const sqlite = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?$/.test(value);
    const time = Date.parse(sqlite ? `${value.replace(' ', 'T')}Z` : value);
    return Number.isNaN(time) ? null : time;
}

/**
 * As SQLite writes `CURRENT_TIMESTAMP`: the PC sorts these texts as they are,
 * and an ISO « T » would come after every hour of the same day.
 */
export const pcDate = (at: number): string =>
    new Date(at).toISOString().slice(0, 19).replace('T', ' ');

/** By a second at least: the PC's dates hold no less. */
export const isNewer = (one: number, other: number): boolean =>
    Math.floor(one / 1000) > Math.floor(other / 1000);
