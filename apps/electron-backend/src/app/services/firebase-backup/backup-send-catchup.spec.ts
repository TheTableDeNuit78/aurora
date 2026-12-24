/**
 * 3R-FIREBASE-ENVOI-SANS-ECRASER, through the whole engine
 * (`FirebaseBackupRunner`): a send first waits for every stream's first
 * event — what another PC changed while this one was away —, then never
 * writes a change older than what Firebase was heard to hold; it leaves
 * after `catchUpMs` at most. Fake clients and timers: no request leaves.
 */
import type {
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { FirebaseBackupRunner } from './backup-runner';
import type { BackupRunnerDeps } from './backup-runner';
import { accountSegment, backupPath } from './backup-sender';
import { firebaseKey } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';
import type {
    BackupListenClient,
    FirebaseStreamHandlers,
} from './firebase-stream-client';

const SESSION: FirebaseSession = {
    uid: 'u1',
    email: 'hugo@example.test',
    idToken: 'tok-1',
    refreshToken: 'refresh-1',
    expiresAt: Number.MAX_SAFE_INTEGER,
};
const SETTINGS = {
    apiKey: 'k',
    databaseUrl: 'https://aurora-test.example.app',
    email: 'hugo@example.test',
    deviceId: 'pc-this',
};
const KEY = Buffer.alloc(32, 7);
const ACCOUNT = 'acc-1';
const OTHER = 'pc-other';
const SEP = '\u001f';
const BRANCHES = [
    'accounts',
    'favorites',
    'recent',
    'positions',
    'settings',
    'categories',
    'pins',
    'epg-links',
    'account-lists',
];

const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

const keyOf = (id: number): string => [ACCOUNT, 'movie', String(id)].join(SEP);
/** This PC's favorite `id`, changed at `changedAt`. */
const mark = (id: number, changedAt: number, seq: number): BackupMark => ({
    kind: 'favorite',
    key: keyOf(id),
    op: 'put',
    changedAt,
    seq,
});
/** The other PC's favorites, as Firebase holds them. */
const favoritesTree = (...places: [number, number][]) => {
    const ids: Record<string, unknown> = {};
    for (const [id, at] of places)
        ids[firebaseKey(String(id))] = {
            at,
            by: OTHER,
            v: { type: 'movie', xtream_id: id, name: `Film ${id}` },
        };
    return { [accountSegment(ACCOUNT)]: { [firebaseKey('movie')]: ids } };
};

/** One engine whose queue holds `marks`; Firebase empty at its start. */
function setup(marks: BackupMark[], catchUpMs?: number) {
    const streams: {
        path: readonly string[];
        handlers: FirebaseStreamHandlers;
        closed: boolean;
    }[] = [];
    const listenClient: BackupListenClient = {
        open: (_session, path, handlers) => {
            const stream = { path, handlers, closed: false };
            streams.push(stream);
            return {
                close: () => {
                    stream.closed = true;
                },
            };
        },
        fresh: async (session) => session,
        refresh: async (session) => session,
    };
    const queue = new Map<string, BackupMark>();
    for (const one of marks) queue.set(one.key, one);
    const readMarks = jest.fn((limit: number) =>
        [...queue.values()].sort((a, b) => a.seq - b.seq).slice(0, limit)
    );
    const update = jest.fn<
        Promise<FirebaseSession>,
        [FirebaseSession, readonly string[], Record<string, unknown>]
    >(async (session) => session);
    const apply = jest.fn(
        (items: readonly RemoteBackupItem[]): BackupRestoreResult => ({
            applied: items.length,
            kept: 0,
            waiting: 0,
            unchanged: 0,
            ignored: 0,
            failed: 0,
        })
    );
    /** Never run by themselves: `fire(ms)` runs those of this length. */
    const timers: { run: () => void; ms: number }[] = [];
    /** The engine's clock: still, so a wait lasts exactly `catchUpMs`. */
    const now = () => 50_000;
    const deps: BackupRunnerDeps = {
        config: {
            read: () => ({ settings: SETTINGS, session: SESSION, key: KEY }),
            saveSession: () => true,
        },
        createClient: () => ({
            read: async <T = unknown>(session: FirebaseSession) => ({
                value: null as T | null,
                session,
            }),
            update,
        }),
        readMarks,
        readItem: (one) => ({
            type: 'movie',
            xtream_id: Number(one.key.split(SEP)[2]),
            name: 'Film',
        }),
        clearMarks: (sent) => sent.forEach((one) => queue.delete(one.key)),
        localAccountIds: () => [ACCOUNT],
        apply,
        createListenClient: () => listenClient,
        catchUpMs,
        now,
        setTimer: (run: () => void, ms: number) => {
            const timer = { run, ms };
            timers.push(timer);
            return timer;
        },
        clearTimer: (timer: unknown) => {
            const at = timers.indexOf(timer as { run: () => void; ms: number });
            if (at >= 0) timers.splice(at, 1);
        },
    };
    const runner = new FirebaseBackupRunner(deps);
    const send = async (branch: string, event: string, data: unknown) => {
        const live = streams.filter((s) => s.path[2] === branch && !s.closed);
        if (live.length !== 1)
            throw new Error(`${live.length} streams of ${branch}`);
        live[0].handlers.onEvent(event, JSON.stringify(data));
        await settle();
    };
    const fire = async (ms: number) => {
        for (const timer of timers.filter((one) => one.ms === ms)) {
            timers.splice(timers.indexOf(timer), 1);
            timer.run();
        }
        await settle();
    };
    /** The places each PATCH wrote. */
    const written = () =>
        update.mock.calls.map((call) => Object.keys(call[2]).sort());
    return { runner, queue, readMarks, apply, send, fire, written };
}

describe('the engine never sends over a newer change (3R-FIREBASE-ENVOI-SANS-ECRASER)', () => {
    let current: ReturnType<typeof setup> | null = null;
    afterEach(() => {
        current?.runner.stop();
        current = null;
    });

    it('its streams just opened: the send waits for their first events; the other PC newer on 5 → 5 never sent, 6 sent', async () => {
        // This PC changed 5 at 1 000 and 6 at 3 000; the other PC, 5 at 2 000.
        const five = mark(5, 1_000, 1);
        const six = mark(6, 3_000, 2);
        const t = (current = setup([five, six]));
        await t.runner.start();
        await settle();
        expect(t.runner.status().state).toBe('ready');
        // What the start's read-back applied: none of this essay's.
        t.apply.mockClear();

        const flushed = t.runner.flushNow();
        await settle();
        expect(t.readMarks).not.toHaveBeenCalled();
        expect(t.written()).toEqual([]);

        await t.send('favorites', 'put', {
            path: '/',
            data: favoritesTree([5, 2_000]),
        });
        expect(t.apply).toHaveBeenCalledTimes(1);
        for (const branch of BRANCHES.filter((one) => one !== 'favorites'))
            await t.send(branch, 'put', { path: '/', data: null });

        const result = await flushed;
        expect(result).toEqual({
            sent: 1,
            skipped: 1,
            left: false,
            error: null,
        });
        expect(t.written()).toEqual([[backupPath(six)]]);
        expect(t.queue.size).toBe(0);
    });

    it('a stream that never speaks: the send leaves after catchUpMs, still never over a date heard', async () => {
        const t = (current = setup([mark(6, 3_000, 1)], 4_000));
        await t.runner.start();
        await settle();

        const flushed = t.runner.flushNow();
        await settle();
        expect(t.written()).toEqual([]);
        await t.fire(4_000);

        expect(await flushed).toEqual({
            sent: 1,
            skipped: 0,
            left: false,
            error: null,
        });
        expect(t.written()).toEqual([[backupPath(mark(6, 3_000, 1))]]);
    });
});
