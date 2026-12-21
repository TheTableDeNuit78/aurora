import {
    BACKUP_KINDS,
    type BackupKind,
    type BackupMark,
} from '@iptvnator/shared/database';
import {
    BACKUP_CADENCE_KINDS,
    BACKUP_WATCH_INTERVAL_MS,
    BACKUP_WATCH_LIMIT,
    BackupWatch,
} from './backup-watch';
import type { BackupWatchDeps } from './backup-watch';

/**
 * The watch over the backup queue: any mark → `changed()`; a position left
 * alone → `flushNow()`, once; nothing after `stop()`.
 */

interface PlannedTimer {
    readonly run: () => void;
    readonly ms: number;
    cleared: boolean;
}

function setup(overrides: Partial<BackupWatchDeps> = {}) {
    let clock = 1_000_000;
    let seq = 0;
    const marks = new Map<string, BackupMark>();
    const timers: PlannedTimer[] = [];
    const calls = { changed: 0, flushNow: 0, reads: 0 };
    const logs: string[] = [];
    const put = (kind: BackupKind, key: string): void => {
        seq++;
        marks.set(`${kind}|${key}`, {
            kind,
            key,
            op: 'put',
            changedAt: clock,
            seq,
        });
    };
    const watch = new BackupWatch({
        readMarks: (limit) => {
            calls.reads++;
            return [...marks.values()]
                .sort((a, b) => a.seq - b.seq)
                .slice(0, limit);
        },
        changed: () => {
            calls.changed++;
        },
        flushNow: async () => {
            calls.flushNow++;
            return null;
        },
        now: () => clock,
        setTimer: (run, ms) => {
            const timer: PlannedTimer = { run, ms, cleared: false };
            timers.push(timer);
            return timer;
        },
        clearTimer: (timer) => {
            (timer as PlannedTimer).cleared = true;
        },
        intervalMs: 5_000,
        settleMs: 20_000,
        log: (message) => logs.push(message),
        ...overrides,
    });
    return {
        watch,
        marks,
        timers,
        calls,
        logs,
        put,
        advance: (ms: number) => {
            clock += ms;
        },
    };
}

describe('BackupWatch', () => {
    it('starts one timer only, at its interval, even when started twice', () => {
        const { watch, timers } = setup();
        watch.start();
        watch.start();
        expect(timers).toHaveLength(1);
        expect(timers[0].ms).toBe(5_000);
        watch.stop();
    });

    it('calls changed() when the queue holds a mark, never when it is empty', async () => {
        const { watch, calls, put } = setup();
        await watch.look();
        expect(calls.changed).toBe(0);
        // A playing position (a cadence kind): changed(), no flush of its
        // own — a gesture's flush is the test of its own further down.
        put('position', 'acc|vod|1');
        await watch.look();
        expect(calls.changed).toBe(1);
        expect(calls.flushNow).toBe(0);
    });

    it('flushes once when a position is left alone for the settle time (the player stopped)', async () => {
        const { watch, calls, put, advance } = setup();
        put('position', 'acc|vod|101');
        await watch.look();
        advance(10_000);
        await watch.look();
        expect(calls.flushNow).toBe(0);
        advance(10_000);
        await watch.look();
        expect(calls.flushNow).toBe(1);
        advance(5_000);
        await watch.look();
        advance(60_000);
        await watch.look();
        expect(calls.flushNow).toBe(1);
    });

    it('never flushes while the player keeps writing every 15 s', async () => {
        const { watch, calls, put, advance } = setup();
        for (let step = 0; step < 12; step++) {
            if (step % 3 === 0) put('position', 'acc|vod|101');
            await watch.look();
            advance(5_000);
        }
        expect(calls.flushNow).toBe(0);
        expect(calls.changed).toBe(12);
    });

    it('flushes again for a newer position of the same title, once it settles too', async () => {
        const { watch, calls, put, advance } = setup();
        put('position', 'acc|vod|101');
        await watch.look();
        advance(20_000);
        await watch.look();
        expect(calls.flushNow).toBe(1);
        put('position', 'acc|vod|101');
        await watch.look();
        advance(20_000);
        await watch.look();
        expect(calls.flushNow).toBe(2);
    });

    // 3R-FIREBASE-DIRECT-SECONDES-F5 (Hugo, 8 Dec 2026 at 14:35: « il envoie
    // mais je le vois apres mal de seconde apres »): a gesture leaves at once.
    it('a favourite, a recent and an account leave at once: one flush that look, never again for the same marks', async () => {
        const { watch, calls, put, advance } = setup();
        put('favorite', 'f-1');
        put('recent', 'r-1');
        put('account', 'acc');
        await watch.look();
        expect(calls.flushNow).toBe(1);
        advance(60_000);
        await watch.look();
        expect(calls.flushNow).toBe(1);
        expect(calls.changed).toBe(2);
    });

    it('each kind of the queue: a gesture leaves at once, the cadence kinds never on their own', async () => {
        const flushes: Record<string, number> = {};
        for (const kind of BACKUP_KINDS) {
            const { watch, calls, put, advance } = setup();
            put(kind as BackupKind, `${kind}-1`);
            await watch.look();
            // Still there 10 s later (a send that failed): never twice.
            advance(10_000);
            await watch.look();
            flushes[kind] = calls.flushNow;
        }
        const expected: Record<string, number> = {};
        for (const kind of BACKUP_KINDS)
            expected[kind] = BACKUP_CADENCE_KINDS.indexOf(kind) >= 0 ? 0 : 1;
        expect(flushes).toEqual(expected);
        // The cadence: a playing position and the French-sound listening only.
        expect([...BACKUP_CADENCE_KINDS].sort()).toEqual([
            'heard',
            'heard-link',
            'position',
        ]);
        expect(flushes['favorite']).toBe(1);
        expect(flushes['setting']).toBe(1);
        expect(flushes['heard']).toBe(0);
    });

    it('the French-sound listening writing all the time: never one flush per look', async () => {
        const { watch, calls, put, advance } = setup();
        for (let id = 0; id < 30; id++) {
            put('heard', `acc|movie|${id}`);
            await watch.look();
            advance(1_000);
        }
        expect(calls.flushNow).toBe(0);
        expect(calls.changed).toBe(30);
    });

    it('a favourite added while a film plays: it leaves at once, the positions keep their cadence', async () => {
        const { watch, calls, put, advance } = setup();
        put('position', 'acc|vod|101');
        await watch.look();
        advance(5_000);
        put('favorite', 'f-1');
        await watch.look();
        expect(calls.flushNow).toBe(1);
        advance(5_000);
        put('position', 'acc|vod|101');
        await watch.look();
        expect(calls.flushNow).toBe(1);
    });

    it('looks every second by default', () => {
        const { watch, timers } = setup({ intervalMs: undefined });
        watch.start();
        expect(timers[0].ms).toBe(1_000);
        expect(BACKUP_WATCH_INTERVAL_MS).toBe(1_000);
        watch.stop();
    });

    it('counts a title written again after its send from its new write', async () => {
        const { watch, calls, put, advance, marks } = setup();
        put('position', 'acc|vod|101');
        await watch.look();
        marks.clear();
        await watch.look();
        advance(30_000);
        put('position', 'acc|vod|101');
        await watch.look();
        expect(calls.flushNow).toBe(0);
    });

    it('reads at most the limit, the oldest first', async () => {
        let asked = -1;
        const { watch } = setup({
            readMarks: (limit) => {
                asked = limit;
                return [];
            },
        });
        await watch.look();
        expect(asked).toBe(BACKUP_WATCH_LIMIT);
    });

    it('logs a queue it cannot read, never throws, and looks again on its timer', async () => {
        let failing = true;
        const { watch, timers, logs, calls } = setup({
            readMarks: () => {
                if (failing) throw new Error('SQLITE_BUSY');
                return [
                    {
                        kind: 'favorite',
                        key: 'f',
                        op: 'put',
                        changedAt: 1,
                        seq: 1,
                    },
                ];
            },
        });
        watch.start();
        timers[0].run();
        await Promise.resolve();
        await Promise.resolve();
        expect(logs).toEqual(['the backup watch could not read the queue']);
        failing = false;
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(timers).toHaveLength(2);
        timers[1].run();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(calls.changed).toBe(1);
        watch.stop();
    });

    it('stops for good: the timer cleared, no read, no changed()', async () => {
        const { watch, timers, calls, put } = setup();
        put('favorite', 'f-1');
        watch.start();
        watch.stop();
        expect(timers[0].cleared).toBe(true);
        await watch.look();
        watch.start();
        expect(calls.reads).toBe(0);
        expect(calls.changed).toBe(0);
        expect(timers).toHaveLength(1);
    });
});
