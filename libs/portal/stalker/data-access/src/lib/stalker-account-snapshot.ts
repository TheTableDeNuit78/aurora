/**
 * Portals report dates as unix seconds, unix milliseconds, or date strings
 * ("2026-10-01", "0000-00-00"). Returns unix seconds, or undefined when the
 * value cannot be read as a real future-or-past date.
 */
export function parseStalkerDate(
    value: number | string | null | undefined
): number | undefined {
    if (value === null || value === undefined || value === '') {
        return undefined;
    }

    // Signed numerics included: portals encode "unlimited" as "-1"/"0",
    // and Date.parse('-1') would otherwise read as January 1, 2001.
    if (typeof value === 'number' || /^-?\d+$/.test(String(value).trim())) {
        const numeric = Number(value);
        if (!Number.isFinite(numeric) || numeric <= 0) {
            return undefined;
        }
        // Values past the year 3000 in seconds are actually milliseconds.
        return numeric > 32_503_680_000
            ? Math.round(numeric / 1000)
            : Math.round(numeric);
    }

    const text = String(value).trim();

    // A bare `YYYY-MM-DD` is a calendar date, but Date.parse reads it as
    // UTC midnight — rendered locally that shows the previous day west of
    // UTC and moves the days-left boundary. Build it in local time instead.
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (dateOnly) {
        const year = Number(dateOnly[1]);
        const month = Number(dateOnly[2]);
        const day = Number(dateOnly[3]);
        const local = new Date(year, month - 1, day);
        // Round-trip check: the multi-argument constructor normalizes
        // out-of-range components ('2026-00-00' → Nov 30, 2025), which
        // would fabricate an expiry from a placeholder.
        if (
            local.getFullYear() !== year ||
            local.getMonth() !== month - 1 ||
            local.getDate() !== day
        ) {
            return undefined;
        }
        const timestamp = local.getTime();
        return Number.isFinite(timestamp) && timestamp > 0
            ? Math.round(timestamp / 1000)
            : undefined;
    }

    const parsed = Date.parse(text);
    if (!Number.isFinite(parsed) || parsed <= 0) {
        return undefined;
    }
    return Math.round(parsed / 1000);
}
