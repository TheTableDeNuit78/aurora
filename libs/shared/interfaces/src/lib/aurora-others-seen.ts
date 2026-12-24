/**
 * C655 = 3 (Hugo, 23 Dec 2026): on an evening somebody else was seen on an
 * account, « Compte plein » asks before a start. What one of his devices saw,
 * the others know too (24 Dec 2026): somebody seen by the PC was unknown to
 * his phone, whose next start could cut them, and the other way. Said by the
 * route of the stops (`aurora-playing.ts`), on the PC and the phones it serves.
 *
 * A device says only what it saw itself and is sure of: what it was told, said
 * again, would go round between two devices and never grow old.
 */

/** How long somebody seen on the account may still come back. */
export const AURORA_OTHERS_SEEN_MS = 3 * 60 * 60_000;

/** At most this many accounts said or kept, the latest, each name this long. */
export const AURORA_OTHERS_SEEN_MAX = 16;
const MAX_USERNAME = 256;

/** Somebody else was on this account then. Its password is never said. */
export interface AuroraOthersSeen {
    readonly username: string;
    readonly at: number;
}

/** The same between two devices: how long ago, each having its own clock. */
export interface AuroraOthersSeenAgo {
    readonly username: string;
    readonly agoMs: number;
}

/** One per account, the latest; those of another evening are gone. */
export function latestOthersSeen(
    seen: readonly AuroraOthersSeen[],
    nowMs: number
): AuroraOthersSeen[] {
    const latest = new Map<string, number>();
    for (const { username, at } of seen) {
        // This clock went back: seen just now, at the latest.
        const then = Math.min(at, nowMs);
        if (nowMs - then >= AURORA_OTHERS_SEEN_MS) continue;
        latest.set(username, Math.max(then, latest.get(username) ?? then));
    }
    return [...latest]
        .map(([username, at]) => ({ username, at }))
        .sort((a, b) => a.at - b.at)
        .slice(-AURORA_OTHERS_SEEN_MAX);
}

/** What a device says to another. */
export function sayOthersSeen(
    seen: readonly AuroraOthersSeen[],
    nowMs: number
): AuroraOthersSeenAgo[] {
    return latestOthersSeen(seen, nowMs).map(({ username, at }) => ({
        username,
        agoMs: nowMs - at,
    }));
}

/** What another device said, on this one's clock. */
export function hearOthersSeen(
    value: unknown,
    nowMs: number
): AuroraOthersSeen[] {
    return parseSeen(value, 'agoMs').map(({ username, time }) => ({
        username,
        at: nowMs - time,
    }));
}

/** What this device keeps, or hands from one of its processes to another. */
export function parseAuroraOthersSeen(value: unknown): AuroraOthersSeen[] {
    return parseSeen(value, 'at').map(({ username, time }) => ({
        username,
        at: time,
    }));
}

/** An entry that cannot be read is left out. */
function parseSeen(
    value: unknown,
    key: 'agoMs' | 'at'
): { username: string; time: number }[] {
    if (!Array.isArray(value)) return [];
    const seen: { username: string; time: number }[] = [];
    for (const entry of value) {
        if (seen.length >= AURORA_OTHERS_SEEN_MAX) break;
        const { username, [key]: time } = (entry ?? {}) as Record<
            string,
            unknown
        >;
        if (
            typeof username === 'string' &&
            username.length > 0 &&
            username.length <= MAX_USERNAME &&
            typeof time === 'number' &&
            Number.isFinite(time) &&
            time >= 0
        )
            seen.push({ username, time });
    }
    return seen;
}
