import { inject, Injectable } from '@angular/core';
import {
    AURORA_PLAYING_STOPPED_MS,
    xtreamAccountOfStream,
    type StreamAccount,
} from '@iptvnator/shared/interfaces';
import { PlayingStreamsService } from '@iptvnator/ui/playback';

/** The `localStorage` key: `{ "<user name>": <when, in ms> }`. */
export const OTHERS_SEEN_KEY = 'aurora-others-seen';

/** How long somebody seen on the account may still come back (C655 = 3). */
export const OTHERS_SEEN_MS = 3 * 60 * 60_000;

/**
 * A stream of his that stopped this lately is the place counted, whoever was
 * there before: nobody had the time to come since. The downloads count the
 * same (`download-place.ts`).
 */
export const JUST_STOPPED_MS = 10_000;

/** The account, told by its user name: its password is never written. */
type SeenAccount = { readonly username: string };

/** `since`: the cut it comes from; `at`: when somebody was last counted. */
type SeenInDoubt = { readonly since: number; readonly at: number };

/**
 * DEFAUT-PARENT-COUPE-SIX-MINUTES (C655 = 3, Hugo, 23 Dec 2026; C684 = A, 24
 * Dec at 20:41): when this app last saw somebody else on an account. His
 * provider never says more than the plan's one place, so a parent who starts
 * a film after his was closed passes for that film for six minutes, and his
 * next start cut them. On an evening somebody was there, « Compte plein »
 * asks first; on the others nothing changes.
 *
 * Right after a cut, the place counted may still be his own dead connection
 * (his internet went): that is a doubt, kept apart from what is sure. It
 * counts at once — nobody is cut —, and {@link nobody} takes it back for six
 * minutes: a parent who took the place is counted longer than that, whatever
 * they do next. Not taken back, it is sure.
 *
 * On disk, the doubts with the rest: Aurora closed and opened again is the
 * same evening.
 */
@Injectable({ providedIn: 'root' })
export class OthersSeenService {
    private readonly streams = inject(PlayingStreamsService);
    /** For sure, by user name. */
    private readonly seen = readSeen();
    private readonly doubts = new Map<string, SeenInDoubt>();

    /**
     * Somebody has a place there. `cut`: said of a film of his just cut. The
     * answer: since when it is a doubt, `null` when it is sure.
     */
    note(
        account: StreamAccount,
        cut = false,
        nowMs = Date.now()
    ): number | null {
        const { username } = account;
        this.settle(nowMs);
        // Cut twice, it is his last dead connection that is still counted.
        const since =
            this.lastLoss(account, nowMs) ??
            this.doubts.get(username)?.since ??
            (cut ? nowMs : null);
        if (since === null) this.seen.set(username, nowMs);
        else this.doubts.set(username, { since, at: nowMs });
        this.write();
        return since;
    }

    /** Nobody else was there: the doubt goes, what was sure before stays. */
    nobody({ username }: SeenAccount, nowMs = Date.now()): void {
        this.settle(nowMs);
        if (this.doubts.delete(username)) this.write();
    }

    inDoubt({ username }: SeenAccount, nowMs = Date.now()): boolean {
        this.settle(nowMs);
        return this.doubts.has(username);
    }

    lately({ username }: SeenAccount, nowMs = Date.now()): boolean {
        const at = this.doubts.get(username)?.at ?? this.seen.get(username);
        // The PC's clock went back: seen just now, at the latest.
        return at !== undefined && nowMs - Math.min(at, nowMs) < OTHERS_SEEN_MS;
    }

    /** The doubts nothing took back in time are sure. */
    private settle(nowMs: number): void {
        this.doubts.forEach(({ since, at }, username) => {
            if (nowMs - since < AURORA_PLAYING_STOPPED_MS) return;
            this.doubts.delete(username);
            this.seen.set(username, at);
        });
    }

    /** When a stream of his last lost its place there, minutes ago at most. */
    private lastLoss(
        { username, password }: StreamAccount,
        nowMs: number
    ): number | undefined {
        const there = this.streams.losses
            .within(AURORA_PLAYING_STOPPED_MS, nowMs)
            .filter(({ url }) => {
                const its = xtreamAccountOfStream({ streamUrl: url });
                return its?.username === username && its.password === password;
            })
            .map(({ at }) => at);
        // Not the last one told: a download's cut is told after the fact.
        return there.length ? Math.max(...there) : undefined;
    }

    private write(): void {
        // No Object.fromEntries: the app's compile target lacks it.
        const kept: Record<string, number> = {};
        this.seen.forEach((at, name) => (kept[name] = at));
        this.doubts.forEach(({ at }, name) => (kept[name] = at));
        try {
            globalThis.localStorage.setItem(
                OTHERS_SEEN_KEY,
                JSON.stringify(kept)
            );
        } catch {
            // No store, or full: known until this app closes.
        }
    }
}

function readSeen(): Map<string, number> {
    try {
        const kept: unknown = JSON.parse(
            globalThis.localStorage.getItem(OTHERS_SEEN_KEY) ?? '{}'
        );
        return new Map(
            Object.entries(kept ?? {}).filter(
                (entry): entry is [string, number] =>
                    typeof entry[1] === 'number' && Number.isFinite(entry[1])
            )
        );
    } catch {
        return new Map();
    }
}
