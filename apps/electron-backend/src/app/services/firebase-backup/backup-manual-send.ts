/**
 * « Envoyer maintenant » and its « Annuler », for one engine
 * (`FirebaseBackupRunner`), with the engine's own flush (`flush`).
 *
 * 3R-FIREBASE-ANNULER-ENVOI-F5 (Hugo, 8 Dec 2026 at 14:35: « impossible
 * d'annuler pendant l'envoi »): each send the schedule runs gets its own
 * stop (`begin`). « Annuler » asks it: the sender writes nothing more — a
 * request already sent ends on its own, what it wrote stays written and its
 * marks go; the rest waits in the base for the next send (nothing half
 * written: one PATCH is all or nothing in Firebase). The click's answer is
 * `'cancelled'` at once, never after the request in flight.
 *
 * 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5 (same words: « il dit envoyé alors que
 * c'est pas le même mdp que l'autre pc »): the click's send — the one that
 * starts now, or the next one when a send already runs (the schedule never
 * runs two at a time) — reads the key in Firebase first, even with nothing
 * to send (`checkFirst`).
 *
 * Here, not in `backup-runner.ts`: that file is at its `max-lines`.
 */
import type { BackupSchedule } from './backup-schedule';
import type { BackupSendResult } from './backup-sender';

/** The send's result; `'cancelled'`; `null`: the wait passed, it goes on. */
export type BackupManualOutcome = BackupSendResult | 'cancelled' | null;

/** What the engine lends its sends. */
export interface BackupManualSendPorts {
    /** The schedule to flush; `null`: none yet, or the engine stopped. */
    readonly schedule: () => BackupSchedule | null;
    /** How long a flush is waited for (the send itself goes on after). */
    readonly limitMs: () => number;
    readonly setTimer: (run: () => void, ms: number) => unknown;
    readonly clearTimer: (timer: unknown) => void;
    /** The engine's status said again. */
    readonly publish: () => void;
}

/** One send, as the sender sees it. */
export interface BackupSendTurn {
    /** « Annuler » was asked (or the engine stopped): nothing more written. */
    readonly stopped: () => boolean;
    /** The click's send: the key read in Firebase first, even for nothing. */
    readonly checkFirst: boolean;
    /** The send is over. */
    end(): void;
}

/** One send's stop: asked once, for good. */
interface SendStop {
    asked: boolean;
}

/** One click on « Envoyer maintenant », waiting for its answer. */
interface Click {
    /** A send took it on (`begin`). */
    started: boolean;
    cancelled: boolean;
    readonly answer: (outcome: BackupManualOutcome) => void;
}

export class BackupManualSends {
    private readonly ports: BackupManualSendPorts;
    private current: SendStop | null = null;
    private click: Click | null = null;

    constructor(ports: BackupManualSendPorts) {
        this.ports = ports;
    }

    /**
     * A send starts. The click waiting rides on it; cancelled before it
     * started, the send stops at once, nothing asked of Firebase.
     */
    begin(): BackupSendTurn {
        const stop: SendStop = { asked: false };
        this.current = stop;
        const click = this.click;
        let checkFirst = false;
        if (click !== null && !click.started) {
            click.started = true;
            checkFirst = true;
            if (click.cancelled) stop.asked = true;
        }
        return {
            stopped: () => stop.asked,
            checkFirst,
            end: () => {
                if (this.current === stop) this.current = null;
            },
        };
    }

    /** A send runs, and « Annuler » was not asked of it. */
    sending(): boolean {
        return this.current !== null && !this.current.asked;
    }

    /**
     * The state the card shows: `'sending'` while a send runs on a ready
     * engine; « Annuler » asked, back to what it was at once, its last
     * request in flight or not.
     */
    shown<S extends string>(state: S): S | 'sending' {
        return state === 'ready' && this.sending() ? 'sending' : state;
    }

    /**
     * The engine's `flushNow()` (the restore's, the password change's, the
     * quit's): the schedule's send, waited for `limitMs` at most.
     */
    async flush(): Promise<BackupSendResult | null> {
        const schedule = this.ports.schedule();
        if (schedule === null) return null;
        let timer: unknown = null;
        const limit = new Promise<null>((resolve) => {
            timer = this.ports.setTimer(
                () => resolve(null),
                this.ports.limitMs()
            );
        });
        try {
            return await Promise.race([
                schedule.flushNow().catch(() => null),
                limit,
            ]);
        } finally {
            this.ports.clearTimer(timer);
        }
    }

    /**
     * « Envoyer maintenant », the schedule's own send. The answer: its
     * result, `'cancelled'` at once on « Annuler », or `null` once
     * `limitMs` passed (the send goes on; « Annuler » still stops it) or
     * without a schedule.
     */
    send(): Promise<BackupManualOutcome> {
        const schedule = this.ports.schedule();
        if (schedule === null) return Promise.resolve(null);
        return new Promise<BackupManualOutcome>((resolve) => {
            let timer: unknown = null;
            let answered = false;
            const click: Click = {
                started: false,
                cancelled: false,
                answer: (outcome) => {
                    if (answered) return;
                    answered = true;
                    this.ports.clearTimer(timer);
                    resolve(outcome);
                },
            };
            this.click = click;
            timer = this.ports.setTimer(
                () => click.answer(null),
                this.ports.limitMs()
            );
            const settled = (result: BackupSendResult | null): void => {
                if (this.click === click) this.click = null;
                click.answer(result?.cancelled === true ? 'cancelled' : result);
            };
            schedule.flushNow().then(settled, () => settled(null));
        });
    }

    /**
     * « Annuler » (or the engine stopping): the send under way writes
     * nothing more; the click waiting drops its send and answers
     * `'cancelled'` now. `false`: nothing was under way (twice is once).
     */
    cancel(): boolean {
        const current = this.current;
        const click = this.click;
        const running = current !== null && !current.asked;
        const waiting = click !== null && !click.cancelled;
        if (current !== null) current.asked = true;
        if (click !== null) {
            click.cancelled = true;
            click.answer('cancelled');
        }
        return running || waiting;
    }

    /** « Annuler » on the card: `cancel()`, the status said at once. */
    cancelSend(): boolean {
        const stopped = this.cancel();
        if (stopped) this.ports.publish();
        return stopped;
    }
}
