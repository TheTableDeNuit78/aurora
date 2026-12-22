/**
 * 3R-FIREBASE-CATEGORIE-ENVOI-30S (Hugo, 7 Dec 2026 at 22:54, « C et B »):
 * a category hidden or shown leaves at once (`flushNow()` in the same look),
 * never waiting for the 30 s cadence; positions keep theirs. The clock and
 * the timers are injected, as in `backup-watch.spec.ts`.
 */
import type { BackupKind, BackupMark } from '@iptvnator/shared/database';
import { BACKUP_WATCH_INTERVAL_MS, BackupWatch } from './backup-watch';

interface Planned {
    readonly run: () => void;
    readonly at: number;
}

function setup() {
    let clock = 1_000_000;
    let seq = 0;
    const queue: BackupMark[] = [];
    const planned: Planned[] = [];
    const changed = jest.fn();
    const flushNow = jest.fn(async () => undefined);
    const watch = new BackupWatch({
        readMarks: (limit) => queue.slice(0, limit),
        changed,
        flushNow,
        now: () => clock,
        setTimer: (run, ms) => {
            const timer = { run, at: clock + ms };
            planned.push(timer);
            return timer;
        },
        clearTimer: (timer) => {
            const at = planned.indexOf(timer as Planned);
            if (at >= 0) planned.splice(at, 1);
        },
    });
    const add = (kind: BackupKind, key: string): BackupMark => {
        // The same item marked again: its mark replaced, with a new `seq`.
        const old = queue.findIndex((m) => m.kind === kind && m.key === key);
        if (old >= 0) queue.splice(old, 1);
        const mark: BackupMark = {
            kind,
            key,
            op: 'put',
            changedAt: clock,
            seq: ++seq,
        };
        queue.push(mark);
        return mark;
    };
    const sent = (): void => {
        queue.length = 0;
    };
    /** The clock moved, and each timer due ran (the watch's own looks). */
    const advance = async (ms: number): Promise<void> => {
        clock += ms;
        for (;;) {
            const due = planned.find((timer) => timer.at <= clock);
            if (due === undefined) break;
            planned.splice(planned.indexOf(due), 1);
            due.run();
            // Its look, then its next one planned.
            for (let i = 0; i < 5; i++) await Promise.resolve();
        }
    };
    return { watch, add, sent, advance, changed, flushNow, planned };
}

describe('BackupWatch — a category leaves at once (3R-FIREBASE-CATEGORIE-ENVOI-30S)', () => {
    let current: ReturnType<typeof setup> | null = null;

    afterEach(() => {
        current?.watch.stop();
        current = null;
    });

    it('a category mark: flushNow in the same look, before any clock advance', async () => {
        const t = (current = setup());
        const mark = t.add('category', 'account\u001fmovies\u001f21');
        expect(mark).toMatchObject({ kind: 'category', op: 'put' });

        await t.watch.look();

        expect(t.flushNow).toHaveBeenCalledTimes(1);
        expect(t.changed).toHaveBeenCalledTimes(1);
    });

    it('a position mark alone: changed() only, as before', async () => {
        const t = (current = setup());
        t.add('position', 'account\u001fvod\u001f7');

        await t.watch.look();

        expect(t.changed).toHaveBeenCalledTimes(1);
        expect(t.flushNow).not.toHaveBeenCalled();
    });

    it('5 category marks read together: one flushNow that look', async () => {
        const t = (current = setup());
        for (let id = 21; id <= 25; id++)
            t.add('category', `account\u001fmovies\u001f${id}`);

        await t.watch.look();

        expect(t.flushNow).toHaveBeenCalledTimes(1);
    });

    it('50 categories hidden in 2 s: one flushNow per look, never 50', async () => {
        const t = (current = setup());
        t.watch.start();
        for (let id = 0; id < 50; id++)
            t.add('category', `account\u001fseries\u001f${id}`);

        await t.advance(BACKUP_WATCH_INTERVAL_MS);

        expect(t.flushNow).toHaveBeenCalledTimes(1);
    });

    it('a mark still queued (its send failed) never flushes again; a new hide of it does', async () => {
        const t = (current = setup());
        t.add('category', 'account\u001fmovies\u001f21');
        await t.watch.look();
        // The send failed: the mark waits; the schedule retries it.
        await t.watch.look();
        await t.watch.look();
        expect(t.flushNow).toHaveBeenCalledTimes(1);

        // Shown again on this PC: a new mark (new `seq`) for the same category.
        t.add('category', 'account\u001fmovies\u001f21');
        await t.watch.look();

        expect(t.flushNow).toHaveBeenCalledTimes(2);
    });

    it('sent, then hidden again: it leaves at once again', async () => {
        const t = (current = setup());
        t.add('category', 'account\u001fmovies\u001f21');
        await t.watch.look();
        t.sent();
        await t.watch.look();

        t.add('category', 'account\u001fmovies\u001f21');
        await t.watch.look();

        expect(t.flushNow).toHaveBeenCalledTimes(2);
    });

    it('a category and a position left alone in the same look: one flushNow', async () => {
        const t = (current = setup());
        t.add('position', 'account\u001fvod\u001f7');
        await t.watch.look();
        await t.advance(20_000);
        t.flushNow.mockClear();
        t.add('category', 'account\u001fmovies\u001f21');

        await t.watch.look();

        expect(t.flushNow).toHaveBeenCalledTimes(1);
    });

    it('through its own looks (every second): the category leaves at the first one', async () => {
        const t = (current = setup());
        t.watch.start();
        t.add('category', 'account\u001fmovies\u001f21');

        await t.advance(BACKUP_WATCH_INTERVAL_MS);

        expect(t.flushNow).toHaveBeenCalledTimes(1);
        t.watch.stop();
        expect(t.planned).toHaveLength(0);
    });
});
