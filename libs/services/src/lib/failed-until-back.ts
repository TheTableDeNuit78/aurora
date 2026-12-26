import {
    computed,
    effect,
    inject,
    Injectable,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import { NetworkStatusService } from './network-status.service';

/**
 * What still fails this long after the network's return is asked once more: a
 * device says « back » before anything answers (the router's own Internet, its
 * name server; DEFAUT-FICHE-RETOUR-RESEAU-15-S-F1).
 */
export const ASKED_AGAIN_AFTER_RETURN_MS = 3_000;
/** A cut breaks things a little before the device says it. */
const CUT_SAID_LATE_MS = 5_000;
/** « online » is not always sent (Chromium): the device is read this often. */
const RETURN_READ_EVERY_MS = 5_000;

/** A time without a network, by `performance.now()`. */
interface NetworkAbsence {
    readonly from: number;
    readonly to: number;
}

/**
 * The times the device had no network, once it is back: at its return, then
 * {@link ASKED_AGAIN_AFTER_RETURN_MS} later, that time counted in.
 */
@Injectable({ providedIn: 'root' })
export class NetworkAbsences {
    private readonly network = inject(NetworkStatusService);
    private readonly ended = signal<readonly NetworkAbsence[]>([]);
    private readonly times = signal(0);
    /** Grows each time what the cut broke may be asked again. */
    readonly rounds = this.times.asReadonly();

    constructor() {
        let left: number | null = null;
        effect((onCleanup) => {
            if (!this.network.online()) {
                left ??= performance.now() - CUT_SAID_LATE_MS;
                const timer = setInterval(
                    () => this.network.check(),
                    RETURN_READ_EVERY_MS
                );
                onCleanup(() => clearInterval(timer));
                return;
            }
            if (left === null) return;
            const from = left;
            left = null;
            untracked(() => this.end(from));
            const timer = setTimeout(
                () => this.end(from),
                ASKED_AGAIN_AFTER_RETURN_MS
            );
            onCleanup(() => clearTimeout(timer));
        });
    }

    /** Whether what failed at `time` failed for want of a network, now back. */
    covers(time: number): boolean {
        return this.ended().some(({ from, to }) => time > from && time < to);
    }

    private end(from: number): void {
        const to = performance.now();
        this.ended.update((ended) => [
            ...ended.filter((absence) => absence.from !== from),
            { from, to },
        ]);
        this.times.update((times) => times + 1);
    }
}

/**
 * DEFAUT-IMAGES-PAS-REVENUES-AVEC-INTERNET-F7: what failed to load on a
 * screen, by address (or any key) — a picture its card no longer draws. What
 * failed while the device had no network is forgotten when it is back, so
 * the screen asks again by itself; what fails with a network stays failed,
 * and nothing that is drawn moves. Before, posters and wide images missed
 * during a cut stayed on their letters until the screen was opened again.
 *
 * Made in an injection context (a component's field).
 */
export class FailedUntilBack {
    private readonly absences = inject(NetworkAbsences);
    private readonly failed = signal<
        ReadonlyMap<string, { readonly at: number; readonly round: number }>
    >(new Map());

    /** The keys that count as failed now. */
    readonly now: Signal<ReadonlySet<string>> = computed(
        () => {
            const now = new Set<string>();
            for (const [key, { at }] of this.failed())
                if (!this.absences.covers(at)) now.add(key);
            return now;
        },
        {
            equal: (a, b) =>
                a.size === b.size && [...a].every((key) => b.has(key)),
        }
    );

    has(key: string): boolean {
        return this.now().has(key);
    }

    /** How many times `key` was forgotten: its next ask is another one. */
    round(key: string): number {
        const known = this.failed().get(key);
        if (!known) return 0;
        return known.round + (this.absences.covers(known.at) ? 1 : 0);
    }

    add(key: string): void {
        untracked(() => {
            if (this.has(key)) return;
            const round = this.round(key);
            this.failed.update((failed) =>
                new Map(failed).set(key, { at: performance.now(), round })
            );
        });
    }
}
