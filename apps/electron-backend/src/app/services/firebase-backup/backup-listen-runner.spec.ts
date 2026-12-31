/**
 * 3R-FIREBASE-ECOUTE-DIRECT: the engine's side of the listening — only while
 * `ready` and online, with the settings and key its start read; and
 * 3R-FIREBASE-ECOUTE-SANS-DOUBLE: what a read-back applied, never applied
 * again by the streams' first `put`.
 */
import type {
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import {
    BACKUP_LISTEN_IDLE_MS,
    LIVE_ASK_MS,
    LIVE_PLAYING_MS,
    LIVE_RENEW_MS,
    LIVE_SAY_MS,
    livePlaceOf,
    type LiveHeard,
    type LiveSaid,
} from '@iptvnator/shared/firebase-backup';
import type { PhoneAppFilm } from '@iptvnator/shared/interfaces';
import { NOT_READ } from './backup-account-reread';
import type { ReadBackDeps } from './backup-account-reread';
import { openSealed, seal } from './backup-crypto';
import { BACKUP_LISTENED_KINDS, BACKUP_NOT_LISTENED } from './backup-listen';
import type { BackupListen } from './backup-listen';
import { BackupListening, guardedClient } from './backup-listen-runner';
import type {
    BackupListeningHost,
    BackupReadClient,
} from './backup-listen-runner';
import type { BackupClient, BackupRunnerDeps } from './backup-runner-types';
import { accountSegment, backupBranch } from './backup-sender';
import { FirebaseBackupError, firebaseKey } from './firebase-rest-client';
import type {
    FirebaseRestClient,
    FirebaseSession,
} from './firebase-rest-client';
import type {
    BackupListenClient,
    FirebaseStreamHandlers,
} from './firebase-stream-client';

const SETTINGS = {
    apiKey: 'k',
    databaseUrl: 'https://aurora-test.example.app',
    email: 'hugo@example.test',
    deviceId: 'pc-this',
};
const SESSION: FirebaseSession = {
    uid: 'u1',
    email: 'hugo@example.test',
    idToken: 'tok-1',
    refreshToken: 'refresh-1',
    expiresAt: Number.MAX_SAFE_INTEGER,
};

const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

const KEY = Buffer.alloc(32, 7);
/** 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: another PC's key, its password changed. */
const OTHER_KEY = Buffer.alloc(32, 9);
const OTHER = 'pc-other';
const SEP = '\u001f';
const applied = (items: readonly RemoteBackupItem[]): BackupRestoreResult => ({
    applied: items.length,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
});

function setup(
    withClient = true,
    clockOffset?: () => number,
    more: Partial<BackupRunnerDeps> = {}
) {
    const streams: {
        path: readonly string[];
        handlers: FirebaseStreamHandlers;
        closed: boolean;
    }[] = [];
    const client: BackupListenClient = {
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
    const createListenClient = jest.fn(() => client);
    /** 3R-FIREBASE-ENVOI-COURSE: the client that puts a newest place back. */
    const update = jest.fn(
        async (...args: Parameters<FirebaseRestClient['update']>) => args[0]
    );
    const createClient = jest.fn(() => ({ read: jest.fn(), update }));
    const timers: unknown[] = [];
    /** What the listening applies (the read-backs here have their own). */
    const apply = jest.fn<
        BackupRestoreResult,
        [readonly RemoteBackupItem[], number?]
    >(applied);
    const deps = {
        localAccountIds: () => ['acc-1'],
        apply,
        createListenClient: withClient ? createListenClient : undefined,
        createClient,
        setTimer: (run: () => void) => {
            timers.push(run);
            return run;
        },
        clearTimer: () => undefined,
        ...more,
    } as unknown as BackupRunnerDeps;
    let online = true;
    let stopped = false;
    const rereads = { removed: jest.fn(), check: jest.fn(async () => 0) };
    /** 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: the key's check, read until `keyRead`. */
    let keyRead: () => void = () => undefined;
    const keyUnreadable = jest.fn(
        () =>
            new Promise<void>((resolve) => {
                keyRead = resolve;
            })
    );
    const host: BackupListeningHost = {
        deps: () => deps,
        session: () => SESSION,
        keepSession: jest.fn(),
        rereads: rereads as unknown as BackupListeningHost['rereads'],
        refused: jest.fn(),
        online: () => online,
        keyUnreadable,
        ...(clockOffset === undefined ? {} : { clockOffset }),
    };
    const listening = new BackupListening(host);
    listening.use(SETTINGS, KEY);
    /** One event on the open stream of `branch`. */
    const send = async (branch: string, event: string, data: unknown) => {
        const live = streams.filter((s) => s.path[2] === branch && !s.closed);
        if (live.length !== 1)
            throw new Error(`${live.length} streams of ${branch}`);
        live[0].handlers.onEvent(event, JSON.stringify(data));
        await settle();
    };
    return {
        listening,
        host,
        rereads,
        createListenClient,
        createClient,
        update,
        streams,
        apply,
        send,
        keyUnreadable,
        keyRead: () => keyRead(),
        open: () => streams.filter((s) => !s.closed).length,
        setOnline: (value: boolean) => {
            online = value;
        },
        /** The engine stopped for good (`readBackOnce`'s `stopped`). */
        isStopped: () => stopped,
        setStopped: (value: boolean) => {
            stopped = value;
        },
    };
}

/** A favorite's place under `favorites`, sent by another PC. */
const favoritePath = (id: number): string[] => [
    accountSegment('acc-1'),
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
const keyOf = (id: number): string => ['acc-1', 'movie', String(id)].join(SEP);

/** Firebase's branches as a read-back reads them; `fail`: no network. */
function readClient(
    branches: Record<string, unknown>,
    during: () => void = () => undefined,
    fail = false
): BackupReadClient {
    return {
        read: async <T = unknown>(
            session: FirebaseSession,
            path: readonly string[]
        ) => {
            during();
            if (fail) throw new FirebaseBackupError('offline');
            return { value: (branches[path[2]] ?? null) as T | null, session };
        },
    };
}

/** The engine's read-back (`readBackOnce`'s deps), with its own `apply`. */
const readBackDeps = (
    client: BackupReadClient,
    apply: jest.Mock,
    stopped: () => boolean = () => false
): ReadBackDeps => ({
    client,
    key: KEY,
    session: SESSION,
    localAccountIds: () => ['acc-1'],
    apply,
    stopped,
    log: () => undefined,
});

describe('BackupListening (the engine side)', () => {
    let current: ReturnType<typeof setup> | null = null;
    const make = (withClient = true) => (current = setup(withClient));
    afterEach(() => {
        current?.listening.state('off');
        current = null;
    });

    it('without createListenClient: never any listening (the essays of before)', async () => {
        const t = make(false);
        t.listening.state('ready');
        await settle();
        expect(t.listening.listening).toBeNull();
        expect(t.streams).toHaveLength(0);
    });

    it('ready: listening with the project read at start; any other state: closed', async () => {
        const t = make();
        t.listening.state('restoring');
        await settle();
        expect(t.streams).toHaveLength(0);

        t.listening.state('ready');
        await settle();
        expect(t.createListenClient).toHaveBeenCalledWith({
            apiKey: 'k',
            databaseUrl: 'https://aurora-test.example.app',
        });
        expect(t.open()).toBe(9);

        for (const state of [
            'restoring',
            'needs-sign-in',
            'needs-backup-key',
            'off',
        ] as const) {
            t.listening.state(state);
            expect(t.open()).toBe(0);
            expect(t.listening.listening).toBeNull();
            t.listening.state('ready');
            await settle();
            expect(t.open()).toBe(9);
        }
    });

    it('offline: closed; online: opened again; ready while offline: not opened', async () => {
        const t = make();
        t.listening.state('ready');
        await settle();
        t.setOnline(false);
        t.listening.network(false);
        expect(t.open()).toBe(0);

        t.listening.state('restoring');
        t.listening.state('ready');
        await settle();
        expect(t.open()).toBe(0);

        t.setOnline(true);
        t.listening.network(true);
        await settle();
        expect(t.open()).toBe(9);
    });

    it('a refusal: the engine told, the listening dropped', async () => {
        const t = make();
        t.listening.state('ready');
        await settle();
        t.streams[0].closed = true;
        t.streams[0].handlers.onEnd('denied');
        await settle();

        expect(t.host.refused).toHaveBeenCalledWith('denied');
        expect(t.listening.listening).toBeNull();
        expect(t.open()).toBe(0);
    });

    /** An account of another PC, sealed with a key this PC lacks. */
    const resealed = (id: string) => {
        const segment = accountSegment(id);
        return {
            path: `/${segment}`,
            data: {
                at: 500,
                by: OTHER,
                v: seal({ id, name: id }, OTHER_KEY, `accounts/${segment}`),
            },
        };
    };

    it('3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: accounts resealed with another key: the engine reads the key once for the burst, again for a later one; a change that opens: never', async () => {
        const t = make();
        t.listening.state('ready');
        await settle();
        await t.send('favorites', 'put', {
            path: `/${favoritePath(42).join('/')}`,
            data: favorite(42, 1_000),
        });
        expect(t.apply).toHaveBeenCalledTimes(1);
        expect(t.keyUnreadable).not.toHaveBeenCalled();

        for (const id of ['acc-2', 'acc-3', 'acc-4'])
            await t.send('accounts', 'put', resealed(id));
        expect(t.keyUnreadable).toHaveBeenCalledTimes(1);
        expect(t.apply).toHaveBeenCalledTimes(1);

        t.keyRead();
        await settle();
        await t.send('accounts', 'put', resealed('acc-5'));
        expect(t.keyUnreadable).toHaveBeenCalledTimes(2);
    });

    it('3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: a new password on another PC seals each place’s `v` again, its date kept: heard once caught up, the engine reads the key once; in the first event (the whole branch): never', async () => {
        const t = make();
        t.listening.state('ready');
        await settle();
        const a2 = accountSegment('acc-2');
        const a3 = accountSegment('acc-3');
        // The branch's first event: what it holds, the start's check read.
        await t.send('accounts', 'put', {
            path: `/${a2}/v`,
            data: 'sealed-again',
        });
        expect(t.keyUnreadable).not.toHaveBeenCalled();

        // Caught up: the change's one write, each `v` and nothing else.
        await t.send('accounts', 'patch', {
            path: '/',
            data: { [`${a2}/v`]: 'sealed-again', [`${a3}/v`]: 'sealed-again' },
        });
        expect(t.keyUnreadable).toHaveBeenCalledTimes(1);
        expect(t.apply).not.toHaveBeenCalled();

        // Still read: the late places' write asks nothing more.
        await t.send('accounts', 'put', { path: `/${a3}/v`, data: 'late' });
        expect(t.keyUnreadable).toHaveBeenCalledTimes(1);
    });

    it('3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: heard, then the listening stopped before it was read: no read of the key', async () => {
        const t = make();
        t.listening.state('ready');
        await settle();
        const live = t.streams.filter(
            (s) => s.path[2] === 'accounts' && !s.closed
        );
        expect(live).toHaveLength(1);
        live[0].handlers.onEvent('put', JSON.stringify(resealed('acc-2')));
        t.listening.state('off');
        await settle();

        expect(t.keyUnreadable).not.toHaveBeenCalled();
    });

    it('3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: a read of the key that fails: said in the log, the next burst reads again', async () => {
        const t = make();
        const logs: string[] = [];
        (t.host.deps() as { log?: (message: string) => void }).log = (
            message
        ) => logs.push(message);
        t.keyUnreadable.mockImplementationOnce(() =>
            Promise.reject(new FirebaseBackupError('offline'))
        );
        t.listening.state('ready');
        await settle();

        await t.send('accounts', 'put', resealed('acc-2'));
        expect(logs.join('\n')).toContain(
            'Firebase backup: the key could not be checked'
        );

        await t.send('accounts', 'put', resealed('acc-3'));
        expect(t.keyUnreadable).toHaveBeenCalledTimes(2);
    });

    it('3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: an engine without the key check: accounts resealed elsewhere are left, nothing fails', async () => {
        const t = setup();
        const logs: string[] = [];
        (t.host.deps() as { log?: (message: string) => void }).log = (
            message
        ) => logs.push(message);
        const listening = new BackupListening({
            ...t.host,
            keyUnreadable: undefined,
        });
        listening.use(SETTINGS, KEY);
        listening.state('ready');
        await settle();

        await t.send('accounts', 'put', resealed('acc-2'));
        await t.send('accounts', 'put', resealed('acc-3'));

        expect(t.apply).not.toHaveBeenCalled();
        expect(logs.join('\n')).not.toContain('failed');
        listening.state('off');
    });

    it('3R-FIREBASE-ENVOI-COURSE: the newest put back through a client of the project read at start, made at the first only', async () => {
        const t = make();
        t.listening.state('ready');
        await settle();
        const at42 = `/${favoritePath(42).join('/')}`;
        const mine = { ...favorite(42, 2_000), by: SETTINGS.deviceId };
        await t.send('favorites', 'put', { path: at42, data: mine });
        expect(t.createClient).not.toHaveBeenCalled();

        await t.send('favorites', 'put', {
            path: at42,
            data: favorite(42, 1_000),
        });
        await t.send('favorites', 'put', {
            path: at42,
            data: favorite(42, 1_500),
        });

        expect(t.createClient).toHaveBeenCalledTimes(1);
        expect(t.createClient).toHaveBeenCalledWith({
            apiKey: 'k',
            databaseUrl: 'https://aurora-test.example.app',
        });
        expect(t.update).toHaveBeenCalledTimes(2);
        expect(t.update.mock.calls[0]).toEqual([
            SESSION,
            ['users', 'u1'],
            { [`favorites/${favoritePath(42).join('/')}`]: mine },
        ]);
        expect(t.apply).not.toHaveBeenCalled();
    });
});

describe('BackupListening: nothing applied twice at start (3R-FIREBASE-ECOUTE-SANS-DOUBLE)', () => {
    let current: ReturnType<typeof setup> | null = null;
    const make = (withClient = true, clockOffset?: () => number) =>
        (current = setup(withClient, clockOffset));
    afterEach(() => {
        current?.listening.state('off');
        current = null;
    });
    /** Built in each test (C441 A): built at load, Stryker ties it to none. */
    let arbre: ReturnType<typeof favoritesTree>;
    beforeEach(() => {
        arbre = favoritesTree([1, 100], [2, 150]);
    });
    /** The start: `restoring`, its read-back, then `ready`. */
    const startWith = async (
        t: ReturnType<typeof setup>,
        client: BackupReadClient
    ) => {
        const readBackApply = jest.fn(applied);
        t.listening.state('restoring');
        const read = await t.listening.readBack(
            readBackDeps(client, readBackApply, t.isStopped)
        );
        return { read, readBackApply };
    };

    it('a start with its read-back, then the listening ready and its first put: nothing applied; a change of the other PC after: once', async () => {
        const t = make();
        const { read, readBackApply } = await startWith(
            t,
            readClient({ favorites: arbre })
        );
        expect(read.error).toBeNull();
        // The read-back applied them, once.
        expect(readBackApply).toHaveBeenCalledTimes(1);
        expect(readBackApply.mock.calls[0][0].map((i) => i.key)).toEqual([
            keyOf(1),
            keyOf(2),
        ]);
        t.listening.state('ready');
        await settle();
        const apply = t.apply;

        await t.send('favorites', 'put', { path: '/', data: arbre });
        expect(apply).not.toHaveBeenCalled();

        await t.send('favorites', 'put', {
            path: `/${favoritePath(3).join('/')}`,
            data: favorite(3, 900),
        });
        expect(apply).toHaveBeenCalledTimes(1);
        expect(apply.mock.calls[0][0].map((i) => i.key)).toEqual([keyOf(3)]);
        // 3R-FIREBASE-HORLOGE: an engine without a clock's gap: 0.
        expect(apply.mock.calls[0][1]).toBe(0);
    });

    it("3R-FIREBASE-HORLOGE: a change heard applies with the engine's gap of the moment", async () => {
        let gap = 4_000;
        const t = make(true, () => gap);
        await startWith(t, readClient({ favorites: arbre }));
        t.listening.state('ready');
        await settle();
        await t.send('favorites', 'put', { path: '/', data: arbre });

        await t.send('favorites', 'put', {
            path: `/${favoritePath(3).join('/')}`,
            data: favorite(3, 900),
        });
        gap = -2_000;
        await t.send('favorites', 'put', {
            path: `/${favoritePath(4).join('/')}`,
            data: favorite(4, 950),
        });

        expect(t.apply.mock.calls.map((call) => call[0][0].key)).toEqual([
            keyOf(3),
            keyOf(4),
        ]);
        expect(t.apply.mock.calls.map((call) => call[1])).toEqual([
            4_000, -2_000,
        ]);
    });

    it('a read-back that fails: nothing kept, the first put applies all (as before)', async () => {
        const t = make();
        const { read, readBackApply } = await startWith(
            t,
            readClient({ favorites: arbre }, undefined, true)
        );
        expect(read.error).toBe('offline');
        expect(readBackApply).not.toHaveBeenCalled();
        t.listening.state('ready');
        await settle();

        await t.send('favorites', 'put', { path: '/', data: arbre });

        expect(t.apply).toHaveBeenCalledTimes(1);
        expect(t.apply.mock.calls[0][0].map((i) => i.key)).toEqual([
            keyOf(1),
            keyOf(2),
        ]);
    });

    it('a place newer on Firebase than what the read-back read: applied, alone', async () => {
        const t = make();
        await startWith(t, readClient({ favorites: arbre }));
        t.listening.state('ready');
        await settle();

        await t.send('favorites', 'put', {
            path: '/',
            data: favoritesTree([1, 100], [2, 400]),
        });

        expect(t.apply).toHaveBeenCalledTimes(1);
        expect(t.apply.mock.calls[0][0].map((i) => i.key)).toEqual([keyOf(2)]);
    });

    it('the engine stopped during the read-back, or a start that did not end ready: nothing kept', async () => {
        const stoppedDuring = make();
        await startWith(
            stoppedDuring,
            readClient({ favorites: arbre }, () =>
                stoppedDuring.setStopped(true)
            )
        );
        stoppedDuring.setStopped(false);
        stoppedDuring.listening.state('ready');
        await settle();
        await stoppedDuring.send('favorites', 'put', {
            path: '/',
            data: arbre,
        });
        expect(stoppedDuring.apply).toHaveBeenCalledTimes(1);
        stoppedDuring.listening.state('off');

        // Read back, then asked to sign in again before `ready`.
        const t = make();
        await startWith(t, readClient({ favorites: arbre }));
        t.listening.state('needs-sign-in');
        t.listening.state('ready');
        await settle();
        await t.send('favorites', 'put', { path: '/', data: arbre });
        expect(t.apply).toHaveBeenCalledTimes(1);
    });

    it("an account added, read again while listening: its branches go to the running listening — a stream's first put applies none of them", async () => {
        const t = make();
        t.listening.state('ready');
        await settle();
        const readBackApply = jest.fn(applied);
        const read = await t.listening.readBack(
            readBackDeps(readClient({ favorites: arbre }), readBackApply)
        );
        expect(read.error).toBeNull();
        expect(readBackApply).toHaveBeenCalledTimes(1);

        await t.send('favorites', 'put', { path: '/', data: arbre });

        expect(t.apply).not.toHaveBeenCalled();
    });

    it('3R-STRYKER-ECOUTE-ANCIENS: a read-back that fails after reading favorites keeps nothing — the first put applies all', async () => {
        const t = make();
        const position = backupBranch('position');
        const failsLate: BackupReadClient = {
            read: async <T = unknown>(
                session: FirebaseSession,
                path: readonly string[]
            ) => {
                if (path[2] === position)
                    throw new FirebaseBackupError('offline');
                const value = path[2] === 'favorites' ? arbre : null;
                return { value: value as T | null, session };
            },
        };
        const { read } = await startWith(t, failsLate);
        expect(read.error).toBe('offline');
        t.listening.state('ready');
        await settle();

        await t.send('favorites', 'put', { path: '/', data: arbre });

        expect(t.apply).toHaveBeenCalledTimes(1);
        expect(t.apply.mock.calls[0][0].map((i) => i.key)).toEqual([
            keyOf(1),
            keyOf(2),
        ]);
    });
});

describe('BackupListening: what his devices play now, said and heard (the mobile app, 5.1)', () => {
    const FILM = 'http://srv.example/movie/hugo/secret/101.mkv';
    const BEFORE = 'http://srv.example/movie/hugo/secret/100.mkv';
    const PHONE = firebaseKey('phone-1');
    /** This PC's clock is late on Firebase's. */
    const GAP = 4_000;
    const QUIET: LiveSaid = {
        ...{ pc: true, playing: [], without: [], stopped: [] },
        ...{ losses: [], seen: [], film: null },
    };
    let clock: number;
    let timers: { run: () => void; at: number }[];
    let said: LiveSaid;
    let tellsIt: (now: boolean) => Promise<void> | void;
    let heard: jest.Mock<void, [readonly LiveHeard[]]>;
    let take: jest.Mock<Promise<PhoneAppFilm | null>, []>;
    let t: ReturnType<typeof setup>;

    beforeEach(async () => {
        clock = 1_000_000;
        timers = [];
        said = QUIET;
        heard = jest.fn();
        take = jest.fn(async () => null);
        t = setup(true, () => GAP, {
            live: {
                said: () => said,
                onSaid: (listener) => {
                    tellsIt = listener;
                    return () => (tellsIt = () => undefined);
                },
                heard,
                take,
            },
            now: () => clock,
            setTimer: (run, ms) => {
                const timer = { run, at: clock + ms };
                timers.push(timer);
                return timer;
            },
            clearTimer: (timer) => {
                timers = timers.filter((one) => one !== timer);
            },
        });
        t.listening.state('ready');
        await settle();
        await t.send('live', 'put', { path: '/', data: null });
    });
    afterEach(() => t.listening.state('off'));

    const passes = async (ms: number): Promise<void> => {
        const end = clock + ms;
        const next = () =>
            timers
                .filter(({ at }) => at <= end)
                .sort((a, b) => a.at - b.at)
                .shift();
        for (let due = next(); due !== undefined; due = next()) {
            timers.splice(timers.indexOf(due), 1);
            clock = due.at;
            due.run();
            await settle();
        }
        clock = end;
    };
    /** Each place this PC wrote, opened. */
    const written = () =>
        t.update.mock.calls.map(([, , change]) => {
            const [place] = Object.keys(change);
            const { v, at, by } = change[place] as Record<string, unknown>;
            return { place, at, by, said: openSealed<LiveSaid>(v, KEY, place) };
        });
    /** Another device of his writes it now, by Firebase's clock. */
    const says = (what: Partial<LiveSaid>, device = PHONE, key = KEY) =>
        t.send('live', 'patch', {
            path: '/',
            data: {
                [`${device}/said`]: {
                    v: seal({ ...QUIET, ...what }, key, livePlaceOf(device)),
                    at: clock + GAP,
                    by: 'phone-1',
                },
            },
        });

    it('writes at its own place, a second after a change, and by Firebase’s clock; « nothing », never first', async () => {
        await passes(LIVE_SAY_MS);
        expect(t.update).not.toHaveBeenCalled();

        said = {
            ...{ ...QUIET, playing: [FILM], film: { title: 'Alien' } },
            stopped: [{ url: BEFORE, at: 900_000 }],
        };
        tellsIt(false);
        await passes(LIVE_SAY_MS - 1);
        tellsIt(false);
        expect(t.update).not.toHaveBeenCalled();
        await passes(1);
        expect(written()).toEqual([
            {
                place: `live/${firebaseKey(SETTINGS.deviceId)}/said`,
                at: clock + GAP,
                by: SETTINGS.deviceId,
                said: {
                    ...said,
                    stopped: [{ url: BEFORE, at: 900_000 + GAP }],
                },
            },
        ]);
        // What Firebase gives back of it is not somebody else's.
        await says({}, firebaseKey(SETTINGS.deviceId));
        expect(heard).not.toHaveBeenCalled();
    });

    it('says it again each minute while it plays, whatever else is told; never twice what ended', async () => {
        said = { ...QUIET, playing: [FILM] };
        tellsIt(false);
        await passes(LIVE_SAY_MS);
        expect(t.update).toHaveBeenCalledTimes(1);
        // The same thing told again and again does not put the minute off.
        for (let i = 0; i < 5; i += 1) {
            await passes(LIVE_RENEW_MS / 6);
            tellsIt(false);
        }
        expect(t.update).toHaveBeenCalledTimes(1);
        await passes(LIVE_RENEW_MS / 6);
        expect(t.update).toHaveBeenCalledTimes(2);

        // He closes Aurora: said at once, and waited for.
        said = { ...QUIET, stopped: [{ url: FILM, at: clock }] };
        await tellsIt(true);
        expect(written().at(-1)?.said.playing).toEqual([]);
        await passes(2 * LIVE_RENEW_MS);
        expect(t.update).toHaveBeenCalledTimes(3);
    });

    it('tries again in a minute what could not be written, the last word alone', async () => {
        t.update.mockRejectedValueOnce(new FirebaseBackupError('offline'));
        said = { ...QUIET, stopped: [{ url: FILM, at: clock }] };
        tellsIt(false);
        await passes(LIVE_SAY_MS);
        expect(t.update).toHaveBeenCalledTimes(1);
        await passes(LIVE_RENEW_MS);
        expect(t.update).toHaveBeenCalledTimes(2);
        await passes(2 * LIVE_RENEW_MS);
        expect(t.update).toHaveBeenCalledTimes(2);
    });

    it('hears a phone on this PC’s clock; silent for two minutes and a half, what it read is let go', async () => {
        const from = clock;
        await says({
            ...{ pc: false, playing: [FILM, BEFORE], without: [BEFORE] },
            stopped: [{ url: BEFORE, at: from + GAP - 1_000 }],
        });
        const phone = {
            ...{ ...QUIET, pc: false, device: PHONE },
            playsUntil: from + LIVE_PLAYING_MS,
        };
        const before = { url: BEFORE, at: from - 1_000 };
        expect(heard.mock.calls).toEqual([
            [
                [
                    {
                        ...{ ...phone, stopped: [before] },
                        ...{ playing: [FILM, BEFORE], without: [BEFORE] },
                    },
                ],
            ],
        ]);

        // Its stream went silent meanwhile, and opened again.
        expect(BACKUP_LISTEN_IDLE_MS).toBeLessThan(LIVE_PLAYING_MS);
        await passes(LIVE_PLAYING_MS - 1);
        expect(heard).toHaveBeenCalledTimes(1);
        await passes(1);
        expect(heard).toHaveBeenCalledTimes(2);
        // What held no place is not one let go.
        expect(heard).toHaveBeenLastCalledWith([
            { ...phone, stopped: [before, { url: FILM, at: from }] },
        ]);
    });

    it('forgets what it cannot open, and all of it once the engine stops', async () => {
        await says({ playing: [FILM] });
        // Another password, on that phone.
        await says({ playing: [FILM] }, PHONE, OTHER_KEY);
        expect(heard).toHaveBeenLastCalledWith([]);
        expect(t.keyUnreadable).not.toHaveBeenCalled();

        await says({ playing: [FILM] });
        t.listening.state('off');
        expect(heard).toHaveBeenLastCalledWith([]);
        expect(t.open()).toBe(0);
        const count = t.update.mock.calls.length;
        said = { ...QUIET, playing: [FILM] };
        await tellsIt(true);
        expect(t.update).toHaveBeenCalledTimes(count);
    });

    it('refused, it ends alone: the backup listens on', async () => {
        expect(t.open()).toBe(BACKUP_LISTENED_KINDS.length + 1);
        await says({ playing: [FILM] });
        const live = t.streams.find((one) => one.path[2] === 'live');
        if (live) live.closed = true;
        live?.handlers.onEnd('denied');
        await settle();

        expect(heard).toHaveBeenLastCalledWith([]);
        expect(t.host.refused).not.toHaveBeenCalled();
        t.listening.network(false);
        t.listening.network(true);
        await settle();
        expect(t.open()).toBe(BACKUP_LISTENED_KINDS.length);
    });

    it('« Continuer ici » on his phone: closes its film, says so, then gives it; never for an old ask, one heard already, or another PC’s (idea 174)', async () => {
        const HERE = firebaseKey(SETTINGS.deviceId);
        const TAKEN: PhoneAppFilm = {
            playlistId: 'acc-1',
            position: {
                contentXtreamId: 101,
                contentType: 'vod',
                positionSeconds: 641,
            },
            at: 900_000,
            url: '/workspace/xtream/acc-1/vod/1/101',
            state: null,
        };
        /** A phone asks, so long ago by Firebase's clock. */
        const asks = (agoMs = 0, device = HERE, event = 'patch') => {
            const ask = { at: clock + GAP - agoMs, by: 'phone-1' };
            const data =
                event === 'patch'
                    ? { [`${device}/ask`]: ask }
                    : { [device]: { ask } };
            return t.send('live', event, { path: '/', data });
        };
        said = { ...QUIET, playing: [FILM], film: { title: 'Alien' } };
        tellsIt(false);
        await passes(LIVE_SAY_MS);
        await asks(LIVE_ASK_MS + 1);
        await asks(0, firebaseKey('pc-2'));
        expect(take).not.toHaveBeenCalled();

        take.mockImplementationOnce(async () => {
            said = { ...QUIET, stopped: [{ url: FILM, at: clock }] };
            return TAKEN;
        });
        await asks(LIVE_ASK_MS);
        // Its stream opens again, and says the whole branch again.
        await asks(LIVE_ASK_MS, HERE, 'put');
        expect(take).toHaveBeenCalledTimes(1);
        const [, stop, given, ...more] = written();
        expect(more).toEqual([]);
        expect(stop).toMatchObject({
            place: `live/${HERE}/said`,
            said: { playing: [], film: null },
        });
        expect(given).toEqual({
            place: `live/${HERE}/given`,
            at: clock + GAP,
            by: SETTINGS.deviceId,
            said: {
                to: 'phone-1',
                ask: clock + GAP - LIVE_ASK_MS,
                film: { ...TAKEN, at: TAKEN.at + GAP },
            },
        });

        // It plays none any more: said too.
        await asks();
        expect(written().at(-1)?.said).toMatchObject({ film: null });
        expect(t.update).toHaveBeenCalledTimes(4);
        // Its page does not answer: his phone waits, then says so.
        await passes(1);
        take.mockRejectedValueOnce(new Error('page gone'));
        await asks();
        expect(take).toHaveBeenCalledTimes(3);
        expect(t.update).toHaveBeenCalledTimes(4);
    });
});

describe('BackupListening: the holes Stryker showed (3R-STRYKER-ECOUTE-ANCIENS)', () => {
    let current: ReturnType<typeof setup> | null = null;
    const make = (withClient = true) => (current = setup(withClient));
    afterEach(() => {
        current?.listening.state('off');
        current = null;
    });
    /** Built in each test (C441 A): built at load, Stryker ties it to none. */
    let arbre: ReturnType<typeof favoritesTree>;
    beforeEach(() => {
        arbre = favoritesTree([1, 100], [2, 150]);
    });

    it('ready again while listening: the same listening, never a second one', async () => {
        const t = make();
        t.listening.state('ready');
        await settle();
        const first = t.listening.listening;
        expect(first).not.toBeNull();

        t.listening.state('ready');
        await settle();

        expect(t.listening.listening).toBe(first);
        expect(t.createListenClient).toHaveBeenCalledTimes(1);
        expect(t.open()).toBe(9);
    });

    it('the network before any listening: nothing thrown, nothing opened', () => {
        const t = make();
        expect(() => t.listening.network(false)).not.toThrow();
        expect(() => t.listening.network(true)).not.toThrow();
        expect(t.open()).toBe(0);
    });

    it('a read-back without a client: not read, nothing logged, nothing applied', async () => {
        const t = make();
        const log = jest.fn();
        const apply = jest.fn(applied);
        const deps: ReadBackDeps = {
            ...readBackDeps(readClient({ favorites: arbre }), apply),
            client: null,
            log,
        };

        const read = await t.listening.readBack(deps);

        expect(read).toEqual(NOT_READ);
        expect(log).not.toHaveBeenCalled();
        expect(apply).not.toHaveBeenCalled();
    });

    it('a read-back gives the listening every listened branch it read, in order, and never the « déjà vus »', async () => {
        const t = make();
        t.listening.state('ready');
        await settle();
        const known = jest.spyOn(
            t.listening.listening as BackupListen,
            'known'
        );
        const asked: string[] = [];
        const base = readClient({ favorites: arbre });
        const recording: BackupReadClient = {
            read: <T = unknown>(
                session: FirebaseSession,
                path: readonly string[]
            ) => {
                asked.push(path[2]);
                return base.read<T>(session, path);
            },
        };

        const read = await t.listening.readBack(
            readBackDeps(recording, jest.fn(applied))
        );

        expect(read.error).toBeNull();
        const listened = BACKUP_LISTENED_KINDS.map((kind) =>
            backupBranch(kind)
        );
        // Each listened kind has its branch (what `?? ''` would hide).
        expect(listened.every((name) => typeof name === 'string')).toBe(true);
        expect(BACKUP_NOT_LISTENED.length).toBeGreaterThan(0);
        const notListened = BACKUP_NOT_LISTENED.map((kind) =>
            backupBranch(kind)
        );
        // The « déjà vus » were read, then kept out.
        for (const name of notListened) expect(asked).toContain(name);
        expect(known.mock.calls.map(([name]) => name)).toEqual(listened);
        expect(known).toHaveBeenCalledWith('favorites', arbre);
    });

    it('the listening cannot be made: said in the log, no listening; a log that throws stops nothing', async () => {
        const t = make();
        const boom = new Error('no stream client');
        const log = jest.fn();
        Object.assign(t.host.deps(), {
            log,
            createListenClient: () => {
                throw boom;
            },
        });

        t.listening.state('ready');
        await settle();

        expect(t.listening.listening).toBeNull();
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(
            'Firebase backup: the listening could not be made',
            boom
        );

        log.mockImplementation(() => {
            throw new Error('log down');
        });
        t.listening.state('off');
        expect(() => t.listening.state('ready')).not.toThrow();
        expect(t.listening.listening).toBeNull();
    });

    it('accounts taken by the listening: the engine drops what it read and checks again', async () => {
        const t = make();
        t.listening.state('ready');
        await settle();
        const deps = (
            t.listening.listening as unknown as {
                deps: { accountsTaken?: () => void };
            }
        ).deps;

        deps.accountsTaken?.();

        expect(t.rereads.removed).toHaveBeenCalledTimes(1);
        expect(t.rereads.check).toHaveBeenCalledTimes(1);
    });

    it('guardedClient: once stopped, read and update are refused « offline » and nothing leaves', async () => {
        const read = jest.fn();
        const readBytes = jest.fn();
        const update = jest.fn();
        const inner: BackupClient = { read, readBytes, update };
        let stopped = false;
        const guarded = guardedClient(inner, () => stopped);
        stopped = true;

        await expect(guarded.read(SESSION, ['users'])).rejects.toMatchObject({
            code: 'offline',
        });
        await expect(
            guarded.readBytes?.(SESSION, ['users'])
        ).rejects.toMatchObject({ code: 'offline' });
        await expect(
            guarded.update(SESSION, ['users', 'u1'], {})
        ).rejects.toMatchObject({ code: 'offline' });
        expect(read).not.toHaveBeenCalled();
        expect(readBytes).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
    });
});
