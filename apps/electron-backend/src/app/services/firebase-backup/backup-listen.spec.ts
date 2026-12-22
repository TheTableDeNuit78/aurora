/**
 * 3R-FIREBASE-ECOUTE-DIRECT: the listening (`backup-listen.ts`) with a fake
 * stream client and injected timers — never a request to Firebase.
 */
import type {
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { seal } from './backup-crypto';
import {
    BACKUP_LISTEN_IDLE_MS,
    BACKUP_LISTEN_RETRY_MAX_MS,
    BackupListen,
} from './backup-listen';
import type { BackupListenDeps } from './backup-listen';
import { accountSegment, backupPath } from './backup-sender';
import {
    firebaseKey,
    type FirebaseRestClient,
    type FirebaseSession,
} from './firebase-rest-client';
import { FirebaseStreamClient } from './firebase-stream-client';
import type {
    BackupListenClient,
    FirebaseStreamEnd,
    FirebaseStreamHandlers,
} from './firebase-stream-client';

const KEY = Buffer.alloc(32, 7);
const OTHER_KEY = Buffer.alloc(32, 9);
const ME = 'pc-this';
const OTHER = 'pc-other';
const ACCOUNT = 'acc-1';
const SEP = '\u001f';

interface Opened {
    readonly path: readonly string[];
    readonly token: string;
    readonly handlers: FirebaseStreamHandlers;
    closed: boolean;
}

interface Planned {
    readonly run: () => void;
    readonly at: number;
    readonly ms: number;
}

const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

/** A favorite's place under `favorites`: `<account>/<type>/<id>`. */
const favoritePath = (id: number): string[] => [
    accountSegment(ACCOUNT),
    firebaseKey('movie'),
    firebaseKey(String(id)),
];
const favorite = (id: number, at: number, by: string) => ({
    at,
    by,
    v: { type: 'movie', xtream_id: id, name: `Film ${id}` },
});

function setup(extra: Partial<BackupListenDeps> = {}) {
    let clock = 5_000_000;
    let session: FirebaseSession = {
        uid: 'u1',
        email: 'hugo@example.test',
        idToken: 'tok-1',
        refreshToken: 'refresh-1',
        expiresAt: clock + 3_600_000,
    };
    const opened: Opened[] = [];
    const planned: Planned[] = [];
    const client = {
        open: (
            current: FirebaseSession,
            path: readonly string[],
            handlers: FirebaseStreamHandlers
        ) => {
            const stream: Opened = {
                path,
                token: current.idToken,
                handlers,
                closed: false,
            };
            opened.push(stream);
            return {
                close: () => {
                    stream.closed = true;
                },
            };
        },
        fresh: jest.fn(async (current: FirebaseSession) => current),
        refresh: jest.fn(async (current: FirebaseSession) => ({
            ...current,
            idToken: `${current.idToken}+`,
            expiresAt: clock + 3_600_000,
        })),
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
    const refused = jest.fn();
    const accountsTaken = jest.fn();
    const keepSession = jest.fn((renewed: FirebaseSession) => {
        session = renewed;
    });
    const logs: string[] = [];
    const listen = new BackupListen({
        client: client as BackupListenClient,
        session: () => session,
        keepSession,
        deviceId: ME,
        key: KEY,
        localAccountIds: () => [ACCOUNT],
        apply,
        accountsTaken,
        refused,
        now: () => clock,
        setTimer: (run, ms) => {
            const timer = { run, at: clock + ms, ms };
            planned.push(timer);
            return timer;
        },
        clearTimer: (timer) => {
            const at = planned.indexOf(timer as Planned);
            if (at >= 0) planned.splice(at, 1);
        },
        log: (message) => logs.push(message),
        ...extra,
    });
    /** The streams still open, by branch. */
    const live = (branch: string): Opened[] =>
        opened.filter((s) => s.path[2] === branch && !s.closed);
    const one = (branch: string): Opened => {
        const found = live(branch);
        if (found.length !== 1)
            throw new Error(`${found.length} streams of ${branch}`);
        return found[0];
    };
    const send = async (
        branch: string,
        event: string,
        data: unknown
    ): Promise<void> => {
        one(branch).handlers.onEvent(event, JSON.stringify(data));
        await settle();
    };
    /** The server ends the stream. */
    const end = async (branch: string, why: FirebaseStreamEnd) => {
        const stream = one(branch);
        stream.closed = true;
        stream.handlers.onEnd(why);
        await settle();
    };
    const advance = async (ms: number): Promise<void> => {
        const until = clock + ms;
        for (;;) {
            planned.sort((a, b) => a.at - b.at);
            const due = planned.find((timer) => timer.at <= until);
            if (due === undefined) break;
            planned.splice(planned.indexOf(due), 1);
            clock = Math.max(clock, due.at);
            due.run();
            await settle();
        }
        clock = until;
    };
    return {
        listen,
        client,
        opened,
        planned,
        apply,
        refused,
        accountsTaken,
        keepSession,
        logs,
        live,
        send,
        end,
        advance,
        session: () => session,
        tick: (ms: number) => {
            clock += ms;
        },
    };
}

type Setup = ReturnType<typeof setup>;

describe('BackupListen (3R-FIREBASE-ECOUTE-DIRECT)', () => {
    let current: Setup | null = null;
    const start = async (extra: Partial<BackupListenDeps> = {}) => {
        const t = (current = setup(extra));
        t.listen.start();
        await settle();
        return t;
    };

    afterEach(() => {
        current?.listen.stop();
        current = null;
    });

    it('one stream per useful branch, under users/<uid>', async () => {
        const t = await start();
        expect(t.opened.map((s) => s.path.join('/'))).toEqual([
            'users/u1/accounts',
            'users/u1/favorites',
            'users/u1/recent',
            'users/u1/positions',
            'users/u1/settings',
            'users/u1/categories',
            'users/u1/pins',
            'users/u1/epg-links',
            // 3R-FIREBASE-M3U-FAVORI-RENVOIE-LISTE-F4: an M3U list's
            // favourites, heard live as when they rode on its account.
            'users/u1/account-lists',
        ]);
        expect(t.listen.openStreams).toBe(9);
    });

    it('the « déjà vus » are never listened to: never in the addresses, never applied', async () => {
        const urlsEcoutees: string[] = [];
        const fetch = (async (url: string | URL | Request) => {
            urlsEcoutees.push(String(url));
            return new Response(new ReadableStream<Uint8Array>(), {
                status: 200,
                headers: { 'content-type': 'text/event-stream' },
            });
        }) as unknown as typeof globalThis.fetch;
        const stream = new FirebaseStreamClient(
            {
                apiKey: 'k',
                databaseUrl: 'https://aurora-test.example.app',
            },
            { fetch }
        );
        // The real addresses; the session kept as it is (the clock is fake).
        const real: BackupListenClient = {
            open: (session, path, handlers) =>
                stream.open(session, path, handlers),
            fresh: async (session) => session,
            refresh: async (session) => session,
        };
        // Even asked for by name.
        const t = await start({
            client: real,
            kinds: ['favorite', 'heard', 'heard-link', 'position'],
        });

        expect(urlsEcoutees).toHaveLength(2);
        expect(urlsEcoutees.join(' ')).not.toMatch(/heard|seen|watched/);
        t.listen.stop();

        const all = await start({ client: real });
        expect(urlsEcoutees).toHaveLength(11);
        expect(urlsEcoutees.join(' ')).not.toMatch(/heard|seen|watched/);
        expect(all.apply).not.toHaveBeenCalled();
    });

    it("a put of another PC: applied through the start's read-back path", async () => {
        const t = await start();
        const place = favorite(42, 1_000, OTHER);

        await t.send('favorites', 'put', {
            path: `/${favoritePath(42).join('/')}`,
            data: place,
        });

        expect(t.apply).toHaveBeenCalledTimes(1);
        expect(t.apply.mock.calls[0][0]).toEqual([
            {
                kind: 'favorite',
                key: [ACCOUNT, 'movie', '42'].join(SEP),
                at: 1_000,
                value: place.v,
            },
        ]);
    });

    it('a put of THIS PC (its own send): nothing applied', async () => {
        const t = await start();
        const appliquer = t.apply;

        await t.send('favorites', 'put', {
            path: `/${favoritePath(42).join('/')}`,
            data: favorite(42, 1_000, ME),
        });

        expect(appliquer).not.toHaveBeenCalled();
    });

    it('the first put (the whole branch) and a multi-path patch: each place of another PC, once', async () => {
        const t = await start();
        const [account, type] = favoritePath(1);
        await t.send('favorites', 'put', {
            path: '/',
            data: {
                [account]: {
                    [type]: {
                        [firebaseKey('1')]: favorite(1, 100, OTHER),
                        [firebaseKey('2')]: favorite(2, 100, ME),
                    },
                },
            },
        });
        expect(t.apply.mock.calls[0][0].map((i) => i.key)).toEqual([
            [ACCOUNT, 'movie', '1'].join(SEP),
        ]);

        await t.send('favorites', 'patch', {
            path: '/',
            data: {
                [favoritePath(3).join('/')]: favorite(3, 200, OTHER),
                // The same version again (a reopening's first put): not twice.
                [favoritePath(1).join('/')]: favorite(1, 100, OTHER),
            },
        });
        expect(t.apply).toHaveBeenCalledTimes(2);
        expect(t.apply.mock.calls[1][0].map((i) => i.key)).toEqual([
            [ACCOUNT, 'movie', '3'].join(SEP),
        ]);
    });

    it('an older place than the newest seen there (an old send arriving late): kept out', async () => {
        const t = await start();
        const path = `/${favoritePath(42).join('/')}`;
        // This PC sent its newer value…
        await t.send('favorites', 'put', {
            path,
            data: favorite(42, 2_000, ME),
        });
        // …then another PC's older one lands over it in Firebase.
        await t.send('favorites', 'put', {
            path,
            data: favorite(42, 1_000, OTHER),
        });

        expect(t.apply).not.toHaveBeenCalled();
        expect(t.logs.join('\n')).toContain('older place(s) of favorites');
    });

    it('keep-alive: nothing applied, nothing reopened', async () => {
        const t = await start();
        await t.send('favorites', 'keep-alive', null);
        expect(t.apply).not.toHaveBeenCalled();
        expect(t.opened).toHaveLength(9);
        expect(t.planned.filter((p) => p.ms !== BACKUP_LISTEN_IDLE_MS)).toEqual(
            []
        );
    });

    it('cancel, or the end of the stream: reopened after a wait that grows (1st < 2nd), bounded', async () => {
        const t = await start();
        await t.send('favorites', 'cancel', null);
        expect(t.live('favorites')).toHaveLength(0);
        const waits: number[] = [];
        const nextWait = (): number => {
            const retry = t.planned.filter(
                (p) => p.ms !== BACKUP_LISTEN_IDLE_MS
            );
            expect(retry).toHaveLength(1);
            return retry[0].ms;
        };
        waits.push(nextWait());
        await t.advance(waits[0]);
        expect(t.live('favorites')).toHaveLength(1);

        for (let i = 0; i < 9; i++) {
            await t.end('favorites', null);
            const wait = nextWait();
            waits.push(wait);
            await t.advance(wait);
            expect(t.live('favorites')).toHaveLength(1);
        }

        expect(waits[0]).toBeLessThan(waits[1]);
        expect(waits[1]).toBeLessThan(waits[2]);
        expect(Math.max(...waits)).toBe(BACKUP_LISTEN_RETRY_MAX_MS);
        expect(waits[0]).toBe(1_000);
    });

    it('a stream that worked a long time: the waits start over from the first', async () => {
        const t = await start();
        await t.end('favorites', null);
        await t.advance(1_000);
        await t.end('favorites', null);
        await t.advance(2_000);
        // Then an hour without a cut.
        t.tick(3_600_000);
        await t.end('favorites', null);
        const retry = t.planned.filter((p) => p.ms !== BACKUP_LISTEN_IDLE_MS);
        expect(retry.map((p) => p.ms)).toEqual([1_000]);
    });

    it('auth_revoked: the token renewed, then the stream reopened with the new one', async () => {
        const t = await start();
        await t.send('positions', 'auth_revoked', 'token expired');

        expect(t.client.refresh).toHaveBeenCalledTimes(1);
        expect(t.keepSession).toHaveBeenCalledTimes(1);
        expect(t.live('positions').map((s) => s.token)).toEqual(['tok-1+']);
        expect(t.session().idToken).toBe('tok-1+');
    });

    it('every stream revoked at once: one renewal for all', async () => {
        const t = await start();
        for (const stream of t.opened.slice())
            stream.handlers.onEvent('auth_revoked', '"expired"');
        await settle();

        expect(t.client.refresh).toHaveBeenCalledTimes(1);
        expect(t.listen.openStreams).toBe(9);
        expect(
            t.opened.filter((s) => !s.closed).every((s) => s.token === 'tok-1+')
        ).toBe(true);
    });

    it('an expired token at opening (HTTP 401): renewed, then reopened', async () => {
        const t = await start();
        await t.end('recent', 'expired');
        expect(t.client.refresh).toHaveBeenCalledTimes(1);
        expect(t.live('recent').map((s) => s.token)).toEqual(['tok-1+']);
    });

    it('a renewal refused (signed out): refused, no listening any more', async () => {
        const t = await start();
        t.client.refresh.mockRejectedValueOnce(
            Object.assign(
                new (jest.requireActual(
                    './firebase-rest-client'
                ).FirebaseBackupError)('signed-out')
            )
        );
        await t.send('favorites', 'auth_revoked', null);

        expect(t.refused).toHaveBeenCalledWith('signed-out');
        expect(t.listen.openStreams).toBe(0);
        await t.advance(600_000);
        expect(t.opened.filter((s) => !s.closed)).toHaveLength(0);
    });

    it('a stream denied (HTTP 403): refused, nothing reopens', async () => {
        const t = await start();
        await t.end('pins', 'denied');
        expect(t.refused).toHaveBeenCalledWith('denied');
        expect(t.opened.filter((s) => !s.closed)).toHaveLength(0);
    });

    it('offline: all closed, nothing tried; online: reopened, and the first put catches up', async () => {
        const t = await start();
        t.listen.pause();
        expect(t.opened.filter((s) => !s.closed)).toHaveLength(0);
        await t.advance(600_000);
        expect(t.opened).toHaveLength(9);

        t.listen.start();
        await settle();
        expect(t.listen.openStreams).toBe(9);
        expect(t.opened).toHaveLength(18);
        // What another PC sent meanwhile: in the reopened stream's first put.
        await t.send('favorites', 'put', {
            path: '/',
            data: {
                [favoritePath(7)[0]]: {
                    [favoritePath(7)[1]]: {
                        [favoritePath(7)[2]]: favorite(7, 3_000, OTHER),
                    },
                },
            },
        });
        expect(t.apply.mock.calls[0][0].map((i) => i.key)).toEqual([
            [ACCOUNT, 'movie', '7'].join(SEP),
        ]);
    });

    it('a stream silent for 90 s (no keep-alive): closed, then reopened', async () => {
        const t = await start();
        await t.advance(BACKUP_LISTEN_IDLE_MS);
        // All 9 went silent: each closed, each reopened after its first wait.
        await t.advance(1_000);
        expect(t.listen.openStreams).toBe(9);
        expect(t.opened).toHaveLength(18);
    });

    it('stop(): all closed, nothing reopens, even 10 min later', async () => {
        const t = await start();
        await t.end('favorites', null);
        t.listen.stop();
        const fluxOuverts = t.opened.filter((s) => !s.closed).length;
        expect(fluxOuverts).toBe(0);

        await t.advance(600_000);
        expect(t.opened.filter((s) => !s.closed)).toHaveLength(0);
        expect(t.opened).toHaveLength(9);
        expect(t.planned).toEqual([]);
        t.listen.start();
        expect(t.opened).toHaveLength(9);
    });

    it('an account of another PC sealed with another key: ignored and said in the log', async () => {
        const t = await start();
        const segment = accountSegment('acc-2');
        const path = `accounts/${segment}`;
        await t.send('accounts', 'put', {
            path: `/${segment}`,
            data: {
                at: 500,
                by: OTHER,
                v: seal({ id: 'acc-2', name: 'Autre' }, OTHER_KEY, path),
            },
        });

        expect(t.apply).not.toHaveBeenCalled();
        expect(t.logs.join('\n')).toContain('does not open: ignored');
        expect(t.accountsTaken).not.toHaveBeenCalled();
    });

    it('an account of another PC: applied, then its branches read (the reads of a new account)', async () => {
        const t = await start();
        const segment = accountSegment('acc-2');
        const value = { id: 'acc-2', name: 'Autre', type: 'xtream' };
        await t.send('accounts', 'put', {
            path: `/${segment}`,
            data: {
                at: 500,
                by: OTHER,
                v: seal(value, KEY, `accounts/${segment}`),
            },
        });

        expect(t.apply).toHaveBeenCalledTimes(1);
        expect(t.apply.mock.calls[0][0]).toEqual([
            {
                kind: 'account',
                key: 'acc-2',
                at: 500,
                value: { name: 'Autre', type: 'xtream' },
            },
        ]);
        expect(t.accountsTaken).toHaveBeenCalledTimes(1);
    });

    it('a change inside a place (never written by the app): said, nothing applied', async () => {
        const t = await start();
        await t.send('favorites', 'put', {
            path: `/${favoritePath(42).join('/')}/at`,
            data: 9_000,
        });
        expect(t.apply).not.toHaveBeenCalled();
        expect(t.logs.join('\n')).toContain('not a place');
    });

    // 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5, the survivors of the Stryker of
    // 8 Dec 2026 at 21:29: when the key is asked again, and never else.
    it('after the first event, a place sealed again elsewhere asks the key again; a whole place never does', async () => {
        const unreadable = jest.fn();
        const t = await start({ unreadable });
        const place = favoritePath(42).join('/');
        await t.send('favorites', 'put', {
            path: `/${place}`,
            data: favorite(42, 1_000, OTHER),
        });
        await t.send('favorites', 'put', {
            path: `/${favoritePath(43).join('/')}`,
            data: favorite(43, 1_100, OTHER),
        });
        expect(t.apply).toHaveBeenCalledTimes(2);
        expect(unreadable).not.toHaveBeenCalled();

        await t.send('favorites', 'put', { path: `/${place}/v`, data: 'x' });
        expect(unreadable).toHaveBeenCalledTimes(1);
    });

    it('nothing to ask the key of: the change said, the places beside it still applied', async () => {
        const t = await start();
        await t.send('favorites', 'put', {
            path: `/${favoritePath(41).join('/')}`,
            data: favorite(41, 900, OTHER),
        });
        await t.send('favorites', 'patch', {
            path: '/',
            data: {
                [`${favoritePath(42).join('/')}/v`]: 'x',
                [favoritePath(43).join('/')]: favorite(43, 1_000, OTHER),
            },
        });
        expect(t.logs.join('\n')).toContain('not a place');
        expect(t.logs.join('\n')).not.toContain('failed');
        expect(t.apply).toHaveBeenCalledTimes(2);
        expect(t.apply.mock.calls[1][0].map((i) => i.key)).toEqual([
            [ACCOUNT, 'movie', '43'].join(SEP),
        ]);
    });

    it('an account sealed with another key asks the key again; a change failing here does not', async () => {
        const unreadable = jest.fn();
        const t = await start({ unreadable });
        t.apply.mockImplementationOnce(() => {
            throw new Error('base locked');
        });
        await t.send('favorites', 'put', {
            path: `/${favoritePath(42).join('/')}`,
            data: favorite(42, 1_000, OTHER),
        });
        expect(t.logs.join('\n')).toContain('was not applied');
        expect(unreadable).not.toHaveBeenCalled();

        const segment = accountSegment('acc-2');
        await t.send('accounts', 'put', {
            path: `/${segment}`,
            data: {
                at: 500,
                by: OTHER,
                v: seal({ id: 'acc-2' }, OTHER_KEY, `accounts/${segment}`),
            },
        });
        expect(unreadable).toHaveBeenCalledTimes(1);
    });

    it('an account sealed with another key, nothing to ask: said, no event failing', async () => {
        const t = await start();
        const segment = accountSegment('acc-2');
        await t.send('accounts', 'put', {
            path: `/${segment}`,
            data: {
                at: 500,
                by: OTHER,
                v: seal({ id: 'acc-2' }, OTHER_KEY, `accounts/${segment}`),
            },
        });
        expect(t.logs.join('\n')).toContain('does not open: ignored');
        expect(t.logs.join('\n')).not.toContain('failed');
    });

    it('an event that is not JSON: said, the next ones still taken', async () => {
        const t = await start();
        t.live('favorites')[0].handlers.onEvent('put', '{not json');
        await t.send('favorites', 'put', {
            path: `/${favoritePath(42).join('/')}`,
            data: favorite(42, 1_000, OTHER),
        });
        expect(t.logs.join('\n')).toContain('could not be read');
        expect(t.apply).toHaveBeenCalledTimes(1);
    });
});

describe('BackupListen.known: nothing applied twice at start (3R-FIREBASE-ECOUTE-SANS-DOUBLE)', () => {
    let current: Setup | null = null;
    afterEach(() => {
        current?.listen.stop();
        current = null;
    });

    /** The favorites' tree as Firebase holds it (`<account>/<type>/<id>`). */
    const favoritesTree = (
        ...places: [number, ReturnType<typeof favorite>][]
    ): Record<string, unknown> => {
        const [account, type] = favoritePath(0);
        const ids: Record<string, unknown> = {};
        for (const [id, place] of places) ids[firebaseKey(String(id))] = place;
        return { [account]: { [type]: ids } };
    };
    /** What the start's read-back applied, then the streams opened. */
    const knownThenStart = async (branch: string, tree: unknown) => {
        const t = (current = setup());
        t.listen.known(branch, tree);
        t.listen.start();
        await settle();
        return t;
    };
    const keyOf = (id: number): string =>
        [ACCOUNT, 'movie', String(id)].join(SEP);

    it("after known('favorites', tree), the stream's first put of the same tree: nothing applied", async () => {
        const arbre = favoritesTree(
            [1, favorite(1, 100, OTHER)],
            [2, favorite(2, 150, OTHER)],
            [3, favorite(3, 90, ME)]
        );
        const t = await knownThenStart('favorites', arbre);
        const apply = t.apply;

        await t.send('favorites', 'put', { path: '/', data: arbre });

        expect(apply).not.toHaveBeenCalled();
    });

    it('the same put with one place newer on Firebase: that place alone, once — and not again when the stream reopens', async () => {
        const t = await knownThenStart(
            'favorites',
            favoritesTree(
                [1, favorite(1, 100, OTHER)],
                [2, favorite(2, 150, OTHER)]
            )
        );
        const apply = t.apply;
        const plusNeuf = favoritesTree(
            [1, favorite(1, 100, OTHER)],
            [2, favorite(2, 400, OTHER)]
        );

        await t.send('favorites', 'put', { path: '/', data: plusNeuf });

        expect(apply).toHaveBeenCalledTimes(1);
        expect(apply.mock.calls[0][0]).toEqual([
            {
                kind: 'favorite',
                key: keyOf(2),
                at: 400,
                value: favorite(2, 400, OTHER).v,
            },
        ]);
        // Offline then back: the reopened stream's first put, nothing more.
        t.listen.pause();
        t.listen.start();
        await settle();
        await t.send('favorites', 'put', { path: '/', data: plusNeuf });
        expect(apply).toHaveBeenCalledTimes(1);
    });

    it('a date is never lowered: an older tree known after a newer put leaves an old send kept out', async () => {
        const t = await knownThenStart('favorites', null);
        await t.send('favorites', 'put', {
            path: `/${favoritePath(2).join('/')}`,
            data: favorite(2, 400, OTHER),
        });
        expect(t.apply).toHaveBeenCalledTimes(1);

        t.listen.known(
            'favorites',
            favoritesTree([2, favorite(2, 150, OTHER)])
        );
        await t.send('favorites', 'put', {
            path: `/${favoritePath(2).join('/')}`,
            data: favorite(2, 300, OTHER),
        });

        expect(t.apply).toHaveBeenCalledTimes(1);
        expect(t.logs.join('\n')).toContain('older place(s) of favorites');
    });

    it('an empty branch read back (null): the first put applies what came since', async () => {
        const t = await knownThenStart('favorites', null);
        await t.send('favorites', 'put', {
            path: '/',
            data: favoritesTree([5, favorite(5, 100, OTHER)]),
        });
        expect(t.apply).toHaveBeenCalledTimes(1);
        expect(t.apply.mock.calls[0][0].map((i) => i.key)).toEqual([keyOf(5)]);
    });

    it('the accounts known: their first put applies nothing and reads no branch again', async () => {
        const segment = accountSegment('acc-2');
        const arbre = {
            [segment]: {
                at: 500,
                by: OTHER,
                v: seal(
                    { id: 'acc-2', name: 'Autre', type: 'xtream' },
                    KEY,
                    `accounts/${segment}`
                ),
            },
        };
        const t = await knownThenStart('accounts', arbre);

        await t.send('accounts', 'put', { path: '/', data: arbre });

        expect(t.apply).not.toHaveBeenCalled();
        expect(t.accountsTaken).not.toHaveBeenCalled();
    });

    it('a branch never listened to (« déjà vus »), or after stop(): nothing taken, nothing thrown', async () => {
        const t = (current = setup());
        expect(() =>
            t.listen.known('heard', { x: { at: 1, by: OTHER, v: 1 } })
        ).not.toThrow();
        t.listen.stop();
        expect(() =>
            t.listen.known(
                'favorites',
                favoritesTree([1, favorite(1, 1, OTHER)])
            )
        ).not.toThrow();
        expect(t.opened).toHaveLength(0);
        expect(t.apply).not.toHaveBeenCalled();
    });
});

describe('what a send waits for and compares (3R-FIREBASE-ENVOI-SANS-ECRASER)', () => {
    let current: Setup | null = null;
    afterEach(() => {
        current?.listen.stop();
        current = null;
    });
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
    /** The last stream opened, and the ones before it. */
    const LAST = BRANCHES[BRANCHES.length - 1];
    const BEFORE_LAST = BRANCHES.slice(0, -1);
    /** A stream's first event on an empty branch. */
    const EMPTY = { path: '/', data: null };
    /** Where a send of this PC writes favorite `id` (the sender's own path). */
    const sendPath = (id: number): string =>
        backupPath({
            kind: 'favorite',
            key: [ACCOUNT, 'movie', String(id)].join(SEP),
        }) as string;
    const putFavorite = (t: Setup, id: number, at: number, by: string) =>
        t.send('favorites', 'put', {
            path: `/${favoritePath(id).join('/')}`,
            data: favorite(id, at, by),
        });
    /** A wait, and whether it ended. */
    const watch = (wait: Promise<void>): { done: boolean } => {
        const seen = { done: false };
        void wait.then(() => {
            seen.done = true;
        });
        return seen;
    };

    it('newestAt: the newest date heard where a send writes — read back, applied, older or of this PC; never lowered', async () => {
        const t = (current = setup());
        const [account, type] = favoritePath(0);
        t.listen.known('favorites', {
            [account]: {
                [type]: { [firebaseKey('42')]: favorite(42, 2_000, OTHER) },
            },
        });
        t.listen.start();
        await settle();
        const newestAt = (id: number) =>
            t.listen.catchUp.newestAt(sendPath(id));
        expect(newestAt(42)).toBe(2_000);

        await putFavorite(t, 42, 1_500, OTHER);
        expect(newestAt(42)).toBe(2_000);
        await putFavorite(t, 43, 3_000, OTHER);
        expect(newestAt(43)).toBe(3_000);
        await putFavorite(t, 44, 4_000, ME);
        expect(newestAt(44)).toBe(4_000);
        expect(newestAt(45)).toBeUndefined();
        expect(t.apply).toHaveBeenCalledTimes(1);
    });

    it("caughtUp: every stream's first event, not a keep-alive; at once after; a stream opened again waits for its own", async () => {
        const t = (current = setup());
        t.listen.start();
        await settle();
        const first = watch(t.listen.caughtUp());
        for (const branch of BEFORE_LAST) await t.send(branch, 'put', EMPTY);
        await t.send(LAST, 'keep-alive', null);
        expect(first.done).toBe(false);
        await t.send(LAST, 'put', EMPTY);
        expect(first.done).toBe(true);
        const again = watch(t.listen.caughtUp());
        await settle();
        expect(again.done).toBe(true);

        await t.end('favorites', null);
        // Waiting to open again: nothing can be heard, nothing held.
        const closed = watch(t.listen.caughtUp());
        await settle();
        expect(closed.done).toBe(true);
        await t.advance(1_000);
        expect(t.live('favorites')).toHaveLength(1);
        const reopened = watch(t.listen.caughtUp());
        await settle();
        expect(reopened.done).toBe(false);
        await t.send('favorites', 'put', EMPTY);
        expect(reopened.done).toBe(true);
    });

    it('caughtUp: a stream that ends before its first event lets the waiting send go at once, never 10 s each time', async () => {
        const t = (current = setup());
        t.listen.start();
        await settle();
        const waiting = watch(t.listen.caughtUp());
        for (const branch of BEFORE_LAST) await t.send(branch, 'put', EMPTY);
        expect(waiting.done).toBe(false);
        // The last one cannot open (a proxy, Firebase refusing the stream).
        await t.end(LAST, null);
        expect(waiting.done).toBe(true);
        const meanwhile = watch(t.listen.caughtUp());
        await settle();
        expect(meanwhile.done).toBe(true);
        // Its retry opens: held again until its own first event.
        await t.advance(1_000);
        expect(t.live(LAST)).toHaveLength(1);
        const retried = watch(t.listen.caughtUp());
        await settle();
        expect(retried.done).toBe(false);
        await t.end(LAST, null);
        expect(retried.done).toBe(true);
    });

    it('caughtUp: 10 s after a stream began to open at most — a silent one never holds a later send; at once when paused or stopped', async () => {
        const t = (current = setup());
        t.listen.start();
        await settle();
        const silent = watch(t.listen.caughtUp());
        await t.advance(4_000);
        // A send asked later still ends 10 s after the opening, not after it.
        const later = watch(t.listen.caughtUp());
        await t.advance(5_999);
        expect(silent.done).toBe(false);
        expect(later.done).toBe(false);
        await t.advance(1);
        expect(silent.done).toBe(true);
        expect(later.done).toBe(true);
        // Still silent (a proxy holding the streams): nothing held any more.
        const afterwards = watch(t.listen.caughtUp());
        await settle();
        expect(afterwards.done).toBe(true);

        // Opened again: held again, for its own 10 s.
        t.listen.pause();
        t.listen.start();
        await settle();
        const paused = watch(t.listen.caughtUp());
        await settle();
        expect(paused.done).toBe(false);
        t.listen.pause();
        await settle();
        expect(paused.done).toBe(true);
        const whilePaused = watch(t.listen.caughtUp());
        await settle();
        expect(whilePaused.done).toBe(true);

        t.listen.start();
        await settle();
        const stopped = watch(t.listen.caughtUp());
        t.listen.stop();
        await settle();
        expect(stopped.done).toBe(true);
        expect(t.planned.filter((timer) => timer.ms === 10_000)).toEqual([]);
    });
});

describe('the newest put back over an older one that landed after it (3R-FIREBASE-ENVOI-COURSE)', () => {
    let current: Setup | null = null;
    afterEach(() => {
        current?.listen.stop();
        current = null;
    });
    const begin = async () => {
        const update = jest.fn(
            async (...args: Parameters<FirebaseRestClient['update']>) => args[0]
        );
        const t = (current = setup({ update }));
        t.listen.start();
        await settle();
        return { t, update };
    };
    /** Where this PC hears favorite 42 (built in each test, C441 A). */
    let at42: string;
    /** Where a send writes favorite 42 (the sender's own path). */
    let id42: string;
    beforeEach(() => {
        at42 = `/${favoritePath(42).join('/')}`;
        id42 = backupPath({
            kind: 'favorite',
            key: [ACCOUNT, 'movie', '42'].join(SEP),
        }) as string;
    });

    it('the race: another PC sends older, it lands last — this PC puts its newer one back, as heard, once', async () => {
        const { t, update } = await begin();
        const mine = favorite(42, 2_000, ME);
        await t.send('favorites', 'patch', {
            path: '/',
            data: { [favoritePath(42).join('/')]: mine },
        });
        await t.send('favorites', 'put', {
            path: at42,
            data: favorite(42, 1_000, OTHER),
        });

        expect(update).toHaveBeenCalledTimes(1);
        const [session, base, changes] = update.mock.calls[0];
        expect(session.uid).toBe('u1');
        expect(base).toEqual(['users', 'u1']);
        // Where a send writes, the same date, the same PC, the same value.
        expect(changes).toEqual({ [id42]: mine });
        expect(t.apply).not.toHaveBeenCalled();
        expect(t.logs.join('\n')).toContain(
            '1 newer place(s) of favorites put back'
        );

        // Its echo: the same date — nothing applied, nothing put back again.
        await t.send('favorites', 'put', { path: at42, data: mine });
        expect(update).toHaveBeenCalledTimes(1);
        expect(t.apply).not.toHaveBeenCalled();
    });

    it("this PC's own older send lands after another PC's newer one (applied here): that one put back, its PC kept", async () => {
        const { t, update } = await begin();
        const theirs = favorite(42, 2_000, OTHER);
        await t.send('favorites', 'put', { path: at42, data: theirs });
        expect(t.apply).toHaveBeenCalledTimes(1);

        await t.send('favorites', 'put', {
            path: at42,
            data: favorite(42, 1_000, ME),
        });

        expect(update).toHaveBeenCalledTimes(1);
        expect(update.mock.calls[0][2]).toEqual({ [id42]: theirs });
        expect(t.apply).toHaveBeenCalledTimes(1);
    });

    it("the newest of a read-back (a start's), or the same date heard again, is the one put back", async () => {
        const { t, update } = await begin();
        const [account, type] = favoritePath(42);
        const known = favorite(42, 2_000, OTHER);
        t.listen.known('favorites', {
            [account]: { [type]: { [firebaseKey('42')]: known } },
        });
        await t.send('favorites', 'put', {
            path: at42,
            data: favorite(42, 1_500, OTHER),
        });
        expect(update.mock.calls[0][2]).toEqual({ [id42]: known });

        // The same date heard again with other bytes (Firebase's now): kept.
        const again = { ...known, v: { ...known.v, name: 'Film 42 bis' } };
        await t.send('favorites', 'put', { path: at42, data: again });
        await t.send('favorites', 'put', {
            path: at42,
            data: favorite(42, 1_600, OTHER),
        });
        expect(update).toHaveBeenCalledTimes(2);
        expect(update.mock.calls[1][2]).toEqual({ [id42]: again });
    });

    it("a read-back over a place already heard: the same date (Firebase's bytes now) or a newer one is the one put back", async () => {
        const { t, update } = await begin();
        const [account, type] = favoritePath(42);
        const readBack = (place: unknown) =>
            t.listen.known('favorites', {
                [account]: { [type]: { [firebaseKey('42')]: place } },
            });
        const heard = favorite(42, 2_000, OTHER);
        await t.send('favorites', 'put', { path: at42, data: heard });
        expect(t.apply).toHaveBeenCalledTimes(1);

        const same = { ...heard, v: { ...heard.v, name: 'Film 42 bis' } };
        readBack(same);
        await t.send('favorites', 'put', {
            path: at42,
            data: favorite(42, 1_000, OTHER),
        });
        expect(update.mock.calls[0][2]).toEqual({ [id42]: same });

        const newer = favorite(42, 3_000, OTHER);
        readBack(newer);
        await t.send('favorites', 'put', {
            path: at42,
            data: favorite(42, 1_000, OTHER),
        });
        expect(update).toHaveBeenCalledTimes(2);
        expect(update.mock.calls[1][2]).toEqual({ [id42]: newer });
    });

    it("a sealed place put back only if this PC's key opens both: the newest held, and the older one that landed", async () => {
        const { t, update } = await begin();
        const segment = accountSegment(ACCOUNT);
        const path = `accounts/${segment}`;
        const value = { id: ACCOUNT, name: 'Compte', type: 'xtream' };
        const older = {
            at: 1_000,
            by: OTHER,
            v: seal(value, KEY, path),
        };
        const put = (data: unknown) =>
            t.send('accounts', 'put', { path: `/${segment}`, data });
        // Sent by this PC with its key: put back.
        const mine = { at: 2_000, by: ME, v: seal(value, KEY, path) };
        await put(mine);
        await put(older);
        expect(update).toHaveBeenCalledTimes(1);
        expect(update.mock.calls[0][2]).toEqual({ [path]: mine });

        // The older one sealed with another key (a password changed on
        // another PC, not yet known here): left alone.
        await put({ ...older, v: seal(value, OTHER_KEY, path) });
        expect(update).toHaveBeenCalledTimes(1);

        // The newest held sealed with another key: never put back either.
        const stale = { at: 3_000, by: ME, v: seal(value, OTHER_KEY, path) };
        await put(stale);
        await put(older);
        expect(update).toHaveBeenCalledTimes(1);
        expect(
            t.logs.filter(
                (line) =>
                    line ===
                    'listening: 1 place(s) of accounts sealed with another key: nothing put back'
            )
        ).toHaveLength(2);

        // A removal (nothing sealed in it) over a newest of this PC's key.
        const removed = { at: 4_000, by: ME, deleted: true };
        await put(removed);
        await put(older);
        expect(update).toHaveBeenCalledTimes(2);
        expect(update.mock.calls[1][2]).toEqual({ [path]: removed });
    });

    it('a put back refused: only logged, the listening goes on; once stopped, nothing leaves', async () => {
        const { t, update } = await begin();
        update.mockRejectedValueOnce(new Error('offline'));
        const mine = favorite(42, 2_000, ME);
        await t.send('favorites', 'put', { path: at42, data: mine });
        await t.send('favorites', 'put', {
            path: at42,
            data: favorite(42, 1_000, OTHER),
        });
        expect(update).toHaveBeenCalledTimes(1);
        expect(t.logs.join('\n')).toContain(
            '1 newer place(s) of favorites could not be put back'
        );
        expect(t.listen.openStreams).toBe(9);

        // Heard older again (a reopening's first put): tried again.
        await t.send('favorites', 'put', {
            path: at42,
            data: favorite(42, 1_000, OTHER),
        });
        expect(update).toHaveBeenCalledTimes(2);

        const stream = t.live('favorites')[0];
        t.listen.stop();
        stream.handlers.onEvent(
            'put',
            JSON.stringify({ path: at42, data: favorite(42, 1_000, OTHER) })
        );
        await settle();
        expect(update).toHaveBeenCalledTimes(2);
    });
});
