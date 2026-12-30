/**
 * 3R-FIREBASE-HORLOGE (C409 B; Hugo, 8 Dec 2026 at 13:04: « Le choix B pour
 * l'horloge. »): each PC dates its changes by its own clock (the outbox's
 * triggers, SQLite's `now`), and « the newest wins » everywhere — the send,
 * the read-back, the listening. Two PCs whose clocks differ by S seconds: a
 * change made on the late one less than S seconds after the other's lost,
 * on every PC (0.80 s measured on Hugo's PC, 8 Dec 2026;
 * notes/fenetre-1-7dec/course/HORLOGE.md). The old Aurora did the same
 * (`Date.now()`, no server time). The app of the phone (5.1) dates its own
 * by its clock too: « this PC » below is any device that sends.
 *
 * The gap of this PC's clock to Firebase's: Firebase's own time written
 * (`{".sv": "timestamp"}`) at `users/<uid>/clock/<this PC>`, then read back;
 * the PC's time of the write is taken at the middle of its round trip, so the
 * error is half that round trip at most (tens of ms, against ~0.8 s). Every
 * date of this PC is then read as Firebase's: the `at` sent
 * (`backup-send.ts`) and each one compared with a remote date
 * (`applyBackupItems`). Not measured: the last gap stays (0 at first).
 */
import { firebaseKey } from './firebase-key';
import type {
    FirebaseRestClient,
    FirebaseSession,
} from './firebase-rest-client';

/** One place per PC under `users/<uid>`: never one of the backup's branches. */
export const BACKUP_CLOCK_BRANCH = 'clock';
/** A write slower than this measures too loosely: its gap is not taken. */
export const BACKUP_CLOCK_MAX_ROUND_TRIP_MS = 10_000;
/**
 * Beyond a day, an answer is broken, not a clock: not taken. Hours are
 * taken: a PC set hours wrong (two systems on one PC, one keeping the
 * hardware clock in UTC) is the one whose changes most need it.
 */
export const BACKUP_CLOCK_MAX_GAP_MS = 24 * 60 * 60 * 1000;
/**
 * A PC's clock drifts (about a second a day without the time service, which
 * starts only on demand on Hugo's PC): measured again at the next send once
 * this old, beside the start and each return of the network.
 */
export const BACKUP_CLOCK_REMEASURE_MS = 6 * 60 * 60 * 1000;

export type BackupClockClient = Pick<FirebaseRestClient, 'read' | 'update'>;

export interface BackupClockDeps {
    readonly client: BackupClockClient;
    readonly session: FirebaseSession;
    /** A session renewed by a request: the engine keeps it. */
    readonly onSession: (session: FirebaseSession) => void;
    /** This PC (`BackupSettings.deviceId`): its own place. */
    readonly deviceId: string;
    /** This PC's clock, the one the base dates its changes by. */
    readonly now: () => number;
}

export interface BackupClockSample {
    /** What to add to a date of this PC, to the ms. */
    readonly offsetMs: number;
    /** The write's round trip: the true gap is within half of it. */
    readonly roundTripMs: number;
}

/**
 * One measure: a write and a read. `null` for an answer that is not a
 * time, a round trip too slow or a gap beyond a day. A Firebase error is
 * thrown as the client's.
 */
export async function measureBackupClock(
    deps: BackupClockDeps
): Promise<BackupClockSample | null> {
    const { client, deviceId, now } = deps;
    const base = ['users', deps.session.uid];
    const change = {
        [`${BACKUP_CLOCK_BRANCH}/${firebaseKey(deviceId)}`]: {
            '.sv': 'timestamp',
        },
    };
    let session = deps.session;
    let sent = now();
    let written = await client.update(session, base, change);
    let answered = now();
    if (written !== session) {
        // The token renewed first: that round trip is not the write's alone
        // (its middle is off), so the write is made again, fresh.
        session = written;
        deps.onSession(session);
        sent = now();
        written = await client.update(session, base, change);
        answered = now();
        if (written !== session) deps.onSession(written);
    }
    const read = await client.read<unknown>(written, [
        'users',
        written.uid,
        BACKUP_CLOCK_BRANCH,
        deviceId,
    ]);
    if (read.session !== written) deps.onSession(read.session);
    const firebaseTime = read.value;
    const roundTrip = answered - sent;
    if (
        typeof firebaseTime !== 'number' ||
        !Number.isFinite(firebaseTime) ||
        roundTrip < 0 ||
        roundTrip > BACKUP_CLOCK_MAX_ROUND_TRIP_MS
    )
        return null;
    const offsetMs = Math.round(firebaseTime - (sent + answered) / 2);
    return Math.abs(offsetMs) > BACKUP_CLOCK_MAX_GAP_MS
        ? null
        : { offsetMs, roundTripMs: roundTrip };
}

/**
 * The gap kept: the last one while the measure's error (half its round
 * trip, 1 ms more for the rounding) still covers it — no jitter from one
 * measure to the next, and 0 between two clocks that agree —, else the
 * measured one.
 */
export function nextBackupClockGap(
    kept: number,
    sample: BackupClockSample
): number {
    const error = sample.roundTripMs / 2 + 1;
    return Math.abs(sample.offsetMs - kept) <= error ? kept : sample.offsetMs;
}

export interface BackupClockHost {
    /** This PC's clock (the engine's `now`). */
    readonly now: () => number;
    /** The app's log: never a token, a key or a password. */
    readonly log: (message: string, error?: unknown) => void;
    /** The client to measure with; `null`: nothing measured (stopped, off). */
    readonly client: () => BackupClockClient | null;
    readonly session: () => FirebaseSession;
    readonly onSession: (session: FirebaseSession) => void;
    readonly deviceId: () => string;
}

/** The engine's gap: measured, kept, measured again. */
export class BackupClock {
    private readonly host: BackupClockHost;
    private gap = 0;
    private triedAt: number | null = null;
    private running: Promise<void> | null = null;

    constructor(host: BackupClockHost) {
        this.host = host;
    }

    /** What to add to a date of this PC: the last gap measured, 0 before. */
    get offsetMs(): number {
        return this.gap;
    }

    /** Never tried, or tried `BACKUP_CLOCK_REMEASURE_MS` ago or more. */
    stale(): boolean {
        return (
            this.triedAt === null ||
            this.host.now() - this.triedAt >= BACKUP_CLOCK_REMEASURE_MS
        );
    }

    /**
     * One measure at a time (one under way is joined), never throwing: a
     * failure or an answer not taken keeps the last gap, and is logged.
     * Without a client: nothing, and not tried.
     */
    measure(): Promise<void> {
        if (this.running !== null) return this.running;
        const client = this.host.client();
        if (client === null) return Promise.resolve();
        this.triedAt = this.host.now();
        this.running = this.measureOnce({
            client,
            session: this.host.session(),
            onSession: this.host.onSession,
            deviceId: this.host.deviceId(),
        }).finally(() => {
            this.running = null;
        });
        return this.running;
    }

    /** The measure under way; at once without one. Never rejects. */
    settled(): Promise<void> {
        return this.running ?? Promise.resolve();
    }

    private async measureOnce(
        deps: Omit<BackupClockDeps, 'now'>
    ): Promise<void> {
        try {
            const sample = await measureBackupClock({
                ...deps,
                now: this.host.now,
            });
            if (sample === null)
                this.host.log(
                    'the clock gap was not taken: the last one stays'
                );
            else this.gap = nextBackupClockGap(this.gap, sample);
        } catch (error) {
            this.host.log('the clock gap could not be measured', error);
        }
    }
}
