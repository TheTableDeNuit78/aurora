/**
 * Each account's French copies of its titles heard, in one app-state row
 * (`aurora:heard-french-copies:<playlistId>`), as `heardFrenchCopies` found
 * them. Apart from that search: the home page only reads the row (4.78).
 */
export const HEARD_FRENCH_COPIES_PREFIX = 'aurora:heard-french-copies:';

/** One heard title (`movie:<xtreamId>`), and its French copies. */
export interface HeardFrenchCopies {
    /** The heard title, as it was named. */
    readonly n: string;
    /** Each copy: its xtream id and its name. */
    readonly c: readonly (readonly [number, string])[];
    /**
     * The other titles heard that are the same one and go before it: while
     * one is listed, and still heard in French, this one is not. Absent: none.
     */
    readonly h?: readonly (readonly [number, string])[];
}

/** The row as `heardFrenchCopies` gave it; anything unreadable is dropped. */
export function parseHeardFrenchCopies(
    raw: string | null | undefined
): Record<string, HeardFrenchCopies> {
    const copies: Record<string, HeardFrenchCopies> = {};
    let value: unknown;
    try {
        value = raw ? JSON.parse(raw) : null;
    } catch {
        return copies;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return copies;
    for (const [key, entry] of Object.entries(
        value as Record<string, unknown>
    )) {
        const { n, c, h } = (entry ?? {}) as Record<string, unknown>;
        if (!/^(?:movie|series):\d+$/.test(key) || typeof n !== 'string')
            continue;
        if (!Array.isArray(c)) continue;
        const kept = namedIds(c);
        const twins = Array.isArray(h) ? namedIds(h) : [];
        if (kept.length > 0 || twins.length > 0)
            copies[key] = {
                n,
                c: kept,
                ...(twins.length > 0 ? { h: twins } : {}),
            };
    }
    return copies;
}

const namedIds = (values: readonly unknown[]): [number, string][] =>
    values.filter(
        (value): value is [number, string] =>
            Array.isArray(value) &&
            Number.isSafeInteger(value[0]) &&
            typeof value[1] === 'string'
    );
