import { Injectable, signal, untracked, type Signal } from '@angular/core';
import {
    latestOthersSeen,
    parseAuroraOthersSeen,
    type AuroraOthersSeen,
} from '@iptvnator/shared/interfaces';

/** The `localStorage` key: `{ "<user name>": <when, in ms> }`. */
export const OTHERS_SEEN_KEY = 'aurora-others-seen';

/** The same, for whom his other devices saw. */
export const OTHERS_SEEN_ELSEWHERE_KEY = 'aurora-others-seen-elsewhere';

/** The same sighting, said again, comes back a few milliseconds off. */
const SAME_SIGHTING_MS = 60_000;

/** The account, told by its user name: its password is never written. */
type SeenAccount = { readonly username: string };

/**
 * DEFAUT-PARENT-COUPE-SIX-MINUTES (24 Dec 2026): who was seen on an account
 * this evening (C655 = 3), for sure, by this app and by Hugo's other devices —
 * somebody the PC had seen was unknown to his phone, whose next start could
 * cut them. `OthersSeenService` (« Compte plein ») notes whom this app saw;
 * `PlayingStreamsService` and `aurora-playing-report.ts` say it to the others,
 * `PlayingAnywhereService` hears theirs. Theirs are never said again: between
 * two devices they would never grow old.
 *
 * On disk: Aurora closed and opened again is the same evening.
 */
@Injectable({ providedIn: 'root' })
export class SeenThisEveningService {
    private readonly here = signal(readKept(OTHERS_SEEN_KEY));
    /** Theirs: never said again. */
    private elsewhere = readKept(OTHERS_SEEN_ELSEWHERE_KEY);

    /** Whom this app saw itself, for sure: what it says to his others. */
    readonly seenHere: Signal<readonly AuroraOthersSeen[]> =
        this.here.asReadonly();

    /** This app saw somebody there, for sure. */
    note({ username }: SeenAccount, at = Date.now()): void {
        this.here.set(
            latestOthersSeen([...untracked(this.here), { username, at }], at)
        );
        write(OTHERS_SEEN_KEY, untracked(this.here));
    }

    /** Whom his other devices saw. */
    learn(seen: readonly AuroraOthersSeen[], nowMs = Date.now()): void {
        const news = seen.filter(
            ({ username, at }) =>
                !this.elsewhere.some(
                    (known) =>
                        known.username === username &&
                        known.at > at - SAME_SIGHTING_MS
                )
        );
        if (!news.length) return;
        this.elsewhere = latestOthersSeen([...this.elsewhere, ...news], nowMs);
        write(OTHERS_SEEN_ELSEWHERE_KEY, this.elsewhere);
    }

    lately({ username }: SeenAccount, nowMs = Date.now()): boolean {
        return latestOthersSeen(
            [...untracked(this.here), ...this.elsewhere],
            nowMs
        ).some((seen) => seen.username === username);
    }
}

function write(key: string, seen: readonly AuroraOthersSeen[]): void {
    // No Object.fromEntries: the app's compile target lacks it.
    const kept: Record<string, number> = {};
    for (const { username, at } of seen) kept[username] = at;
    try {
        globalThis.localStorage.setItem(key, JSON.stringify(kept));
    } catch {
        // No store, or full: known until this app closes.
    }
}

function readKept(key: string): readonly AuroraOthersSeen[] {
    try {
        const kept: unknown = JSON.parse(
            globalThis.localStorage.getItem(key) ?? '{}'
        );
        return latestOthersSeen(
            parseAuroraOthersSeen(
                Object.entries(kept ?? {}).map(([username, at]) => ({
                    username,
                    at,
                }))
            ),
            Date.now()
        );
    } catch {
        return [];
    }
}
