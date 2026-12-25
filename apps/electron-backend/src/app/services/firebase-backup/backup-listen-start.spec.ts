/**
 * 3R-FIREBASE-ECOUTE-SANS-DOUBLE, through the whole engine
 * (`FirebaseBackupRunner`): its start reads Firebase back and applies, then
 * listens — the streams' first `put` (the same branches) applies nothing a
 * second time; a change of another PC after it, once. Fake clients and
 * timers: no request ever leaves.
 */
import type {
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { FirebaseBackupRunner } from './backup-runner';
import type { BackupRunnerDeps } from './backup-runner';
import { accountSegment } from './backup-sender';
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

const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

const favoritePath = (id: number): string[] => [
    accountSegment(ACCOUNT),
    firebaseKey('movie'),
    firebaseKey(String(id)),
];
const favorite = (id: number, at: number) => ({
    at,
    by: OTHER,
    v: { type: 'movie', xtream_id: id, name: `Film ${id}` },
});
const favoritesTree = (...places: [number, number][]) => {
    const [account, type] = favoritePath(0);
    const ids: Record<string, unknown> = {};
    for (const [id, at] of places)
        ids[firebaseKey(String(id))] = favorite(id, at);
    return { [account]: { [type]: ids } };
};
const keyOf = (id: number): string => [ACCOUNT, 'movie', String(id)].join(SEP);

/** One engine on `firebase` (each branch's tree, by name). */
function setup(firebase: Record<string, unknown>) {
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
    const deps: BackupRunnerDeps = {
        config: {
            read: () => ({ settings: SETTINGS, session: SESSION, key: KEY }),
            saveSession: () => true,
        },
        createClient: () => ({
            read: async <T = unknown>(
                session: FirebaseSession,
                path: readonly string[]
            ) => ({
                value: (firebase[path.slice(2).join('/')] ?? null) as T | null,
                session,
            }),
            update: async (session: FirebaseSession) => session,
        }),
        readMarks: () => [],
        readItem: () => null,
        clearMarks: () => undefined,
        localAccountIds: () => [ACCOUNT],
        apply,
        createListenClient: () => listenClient,
        // The schedule's timers are never run: no send here.
        setTimer: (run: () => void) => run,
        clearTimer: () => undefined,
    };
    const runner = new FirebaseBackupRunner(deps);
    const send = async (branch: string, event: string, data: unknown) => {
        const live = streams.filter((s) => s.path[2] === branch && !s.closed);
        if (live.length !== 1)
            throw new Error(`${live.length} streams of ${branch}`);
        live[0].handlers.onEvent(event, JSON.stringify(data));
        await settle();
    };
    return {
        runner,
        apply,
        send,
        open: () => streams.filter((s) => !s.closed).length,
    };
}

describe('the engine: nothing applied twice at start (3R-FIREBASE-ECOUTE-SANS-DOUBLE)', () => {
    let current: ReturnType<typeof setup> | null = null;
    afterEach(() => {
        current?.runner.stop();
        current = null;
    });

    it('its start reads back and applies, then listens: the first put applies nothing; a change of the other PC after it, once', async () => {
        const arbre = favoritesTree([1, 100], [2, 150]);
        const t = (current = setup({ favorites: arbre }));
        await t.runner.start();
        await settle();
        expect(t.runner.status().state).toBe('ready');
        expect(t.open()).toBe(9);
        // The start's read-back applied them, once.
        expect(t.apply).toHaveBeenCalledTimes(1);
        expect(t.apply.mock.calls[0][0].map((i) => i.key)).toEqual([
            keyOf(1),
            keyOf(2),
        ]);
        t.apply.mockClear();
        const apply = t.apply;

        await t.send('favorites', 'put', { path: '/', data: arbre });
        expect(apply).not.toHaveBeenCalled();

        await t.send('favorites', 'put', {
            path: `/${favoritePath(3).join('/')}`,
            data: favorite(3, 900),
        });
        expect(apply).toHaveBeenCalledTimes(1);
        expect(apply.mock.calls[0][0].map((i) => i.key)).toEqual([keyOf(3)]);
    });

    it('stopped once ready: every stream closed, nothing applied after', async () => {
        const arbre = favoritesTree([1, 100]);
        const t = (current = setup({ favorites: arbre }));
        await t.runner.start();
        await settle();
        t.apply.mockClear();

        t.runner.stop();

        expect(t.open()).toBe(0);
        expect(t.apply).not.toHaveBeenCalled();
    });
});
