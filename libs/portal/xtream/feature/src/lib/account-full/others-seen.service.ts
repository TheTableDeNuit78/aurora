import { inject, Injectable } from '@angular/core';
import {
    AURORA_OTHERS_SEEN_MS,
    AURORA_PLAYING_STOPPED_MS,
    xtreamAccountOfStream,
    type StreamAccount,
} from '@iptvnator/shared/interfaces';
import {
    PlayingStreamsService,
    SeenThisEveningService,
} from '@iptvnator/ui/playback';

/**
 * A stream of his that stopped this lately is the place counted, whoever was
 * there before: nobody had the time to come since. The downloads count the
 * same (`download-place.ts`).
 */
export const JUST_STOPPED_MS = 10_000;

/** The account, told by its user name: its password is never written. */
type SeenAccount = { readonly username: string };

/** The `localStorage` key: `{ "<user name>": { since, at } }`. */
export const OTHERS_SEEN_DOUBTS_KEY = 'aurora-others-seen-doubts';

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
 * counts at once — nobody is cut —, and is never sure by itself: his PC
 * asleep or Aurora closed, nothing asked again five minutes later. The next
 * answer tells: {@link nobody}, or {@link somebody}, counted longer than a
 * dead connection is.
 *
 * What is sure is kept by {@link SeenThisEveningService}, which his phone and
 * his PC say to each other; a doubt is never said. On disk, the doubts too,
 * apart: Aurora closed and opened again is the same evening.
 */
@Injectable({ providedIn: 'root' })
export class OthersSeenService {
    private readonly streams = inject(PlayingStreamsService);
    /** For sure, by this app or by his others. */
    private readonly sure = inject(SeenThisEveningService);
    private readonly doubts = readDoubts();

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
        const known = this.doubts.get(username)?.since ?? 0;
        // Cut twice, it is his last dead connection that is still counted; one
        // older than six minutes is not.
        const since =
            this.lastLoss(account, nowMs) ??
            (nowMs - known < AURORA_PLAYING_STOPPED_MS ? known : null) ??
            (cut ? nowMs : null);
        if (since !== null) this.doubts.set(username, { since, at: nowMs });
        else {
            this.doubts.delete(username);
            this.sure.note(account, nowMs);
        }
        this.keepDoubts();
        return since;
    }

    /** Counted longer than his own dead connection is: no doubt any more. */
    somebody(account: SeenAccount): void {
        if (!this.doubts.delete(account.username)) return;
        this.keepDoubts();
        this.sure.note(account);
    }

    /** Nobody else was there: the doubt goes, what was sure before stays. */
    nobody({ username }: SeenAccount): void {
        if (this.doubts.delete(username)) this.keepDoubts();
    }

    inDoubt({ username }: SeenAccount): boolean {
        return this.doubts.has(username);
    }

    lately(account: SeenAccount, nowMs = Date.now()): boolean {
        const doubt = this.doubts.get(account.username);
        return (
            (!!doubt && nowMs - doubt.at < AURORA_OTHERS_SEEN_MS) ||
            this.sure.lately(account, nowMs)
        );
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

    private keepDoubts(): void {
        // No Object.fromEntries: the app's compile target lacks it.
        const kept: Record<string, SeenInDoubt> = {};
        this.doubts.forEach((doubt, username) => (kept[username] = doubt));
        try {
            globalThis.localStorage.setItem(
                OTHERS_SEEN_DOUBTS_KEY,
                JSON.stringify(kept)
            );
        } catch {
            // No store, or full: known until this app closes.
        }
    }
}

/** The doubts Aurora was closed on. */
function readDoubts(): Map<string, SeenInDoubt> {
    const doubts = new Map<string, SeenInDoubt>();
    try {
        const kept: unknown = JSON.parse(
            globalThis.localStorage.getItem(OTHERS_SEEN_DOUBTS_KEY) ?? '{}'
        );
        Object.entries(kept ?? {}).forEach(([username, doubt]) => {
            const { since, at } = (doubt ?? {}) as Partial<SeenInDoubt>;
            if (typeof since === 'number' && typeof at === 'number')
                doubts.set(username, { since, at });
        });
    } catch {
        // Nothing readable: none.
    }
    return doubts;
}
