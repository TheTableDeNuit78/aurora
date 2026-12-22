import type { BackupKind, BackupMark } from '@iptvnator/shared/database';
import { BACKUP_WATCH_LIMIT, BackupWatch } from './backup-watch';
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
        put('favorite', 'f-1');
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

    it('never flushes for a favourite, a recent or an account left alone', async () => {
        const { watch, calls, put, advance } = setup();
        put('favorite', 'f-1');
        put('recent', 'r-1');
        put('account', 'acc');
        await watch.look();
        advance(60_000);
        await watch.look();
        expect(calls.flushNow).toBe(0);
        expect(calls.changed).toBe(2);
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
