import { randomBytes } from 'node:crypto';
import type { BackupKind, BackupMark } from '@iptvnator/shared/database';
import { openSealed } from './backup-crypto';
import {
    accountSegment,
    BACKUP_MAX_PATHS,
    backupPath,
    backupPathSegment,
    hashedSegment,
    needsSignIn,
    sendBackupMarks,
    type BackupHeardDates,
    type BackupSenderDeps,
} from './backup-sender';
import {
    FirebaseRestClient,
    firebaseKey,
    type FirebaseSession,
} from './firebase-rest-client';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';

/** `BACKUP_KEY_SEPARATOR` of the outbox. */
const SEP = String.fromCharCode(0x1f);
const DEVICE = 'pc-salon';
const KEY = randomBytes(32);

/** An Xtream address taken as an account id: its user and password inside. */
const ACCOUNT_ID =
    'http://provider.example:8080/get.php?username=hugo-user&password=secret-pass&type=m3u';
const ACCOUNT = {
    name: 'Compte salon',
    serverUrl: 'http://provider.example:8080',
    username: 'hugo-user',
    password: 'secret-pass',
    type: 'xtream',
    auto_import_epg: 1,
    autoRefresh: 0,
    position: 2,
};
/** What must never be readable in the backup. */
const SECRETS = [
    'hugo-user',
    'secret-pass',
    'provider.example',
    'Compte salon',
];

const FAVORITE = {
    type: 'movie',
    xtream_id: 101,
    title: 'Alien',
    tmdb_id: 348,
    identity_conflict: 0,
    added_at: '2026-11-30 20:00:00',
    position: 3,
};
const RECENT = {
    type: 'series',
    xtream_id: 202,
    title: 'Dark',
    viewed_at: '2026-11-30 21:00:00',
};
const POSITION = {
    content_type: 'episode',
    content_xtream_id: 555,
    series_xtream_id: 202,
    season_number: 1,
    episode_number: 3,
    position_seconds: 1234,
    duration_seconds: 2600,
};

const key = (...parts: string[]): string => parts.join(SEP);

/**
 * The outbox as `backup-outbox.ts` keeps it: one mark per item, a newer
 * change replacing it under a bigger `seq`; `readMarks` is `readBackupMarks`
 * (ORDER BY seq LIMIT ?), `clearMark` is one mark of `clearBackupMarks` (only
 * the same `seq`), `readItem` stands for `readBackupItem`.
 */
class MemoryOutbox {
    private seq = 0;
    private clock = 1_764_500_000_000;
    private readonly marks = new Map<string, BackupMark>();
    private readonly items = new Map<string, Record<string, unknown>>();

    put(kind: BackupKind, itemKey: string, value: Record<string, unknown>) {
        this.items.set(this.id(kind, itemKey), value);
        this.mark(kind, itemKey, 'put');
    }

    remove(kind: BackupKind, itemKey: string) {
        this.items.delete(this.id(kind, itemKey));
        this.mark(kind, itemKey, 'delete');
    }

    /** The row goes and marks nothing, as a cascade does. */
    cascade(kind: BackupKind, itemKey: string) {
        this.items.delete(this.id(kind, itemKey));
    }

    markOf(kind: BackupKind, itemKey: string): BackupMark | null {
        return this.marks.get(this.id(kind, itemKey)) ?? null;
    }

    get size(): number {
        return this.marks.size;
    }

    readonly readMarks = (limit = 500): BackupMark[] =>
        [...this.marks.values()]
            .sort((a, b) => a.seq - b.seq)
            .slice(0, limit)
            .map((mark) => ({ ...mark }));

    readonly clearMark = (
        sent: Pick<BackupMark, 'kind' | 'key' | 'seq'>
    ): boolean => {
        const id = this.id(sent.kind, sent.key);
        if (this.marks.get(id)?.seq !== sent.seq) return false;
        this.marks.delete(id);
        return true;
    };

    readonly readItem = (mark: BackupMark): Record<string, unknown> | null => {
        const value = this.items.get(this.id(mark.kind, mark.key));
        return value === undefined ? null : { ...value };
    };

    private mark(kind: BackupKind, itemKey: string, op: 'put' | 'delete') {
        const id = this.id(kind, itemKey);
        this.marks.delete(id);
        this.clock += 1000;
        this.marks.set(id, {
            kind,
            key: itemKey,
            op,
            changedAt: this.clock,
            seq: ++this.seq,
        });
    }

    private id(kind: string, itemKey: string): string {
        return `${kind}${SEP}${itemKey}`;
    }
}

type Update = Pick<FirebaseRestClient, 'update'>['update'];

let fake: FakeFirebase;
let client: FirebaseRestClient;
let session: FirebaseSession;
let outbox: MemoryOutbox;

beforeEach(async () => {
    fake = await startFakeFirebase();
    client = new FirebaseRestClient(fake.config);
    session = await client.signUp('hugo@example.test', 'Tres-Secret-42');
    outbox = new MemoryOutbox();
});

afterEach(async () => {
    await fake.close();
});

function deps(over: Partial<BackupSenderDeps> = {}): BackupSenderDeps {
    return {
        client,
        session,
        onSession: (next) => {
            session = next;
        },
        key: KEY,
        deviceId: DEVICE,
        readMarks: outbox.readMarks,
        readItem: outbox.readItem,
        clearMarks: (marks) => marks.forEach(outbox.clearMark),
        ...over,
    };
}

/** The real client, with `before` and `after` run around each `update`. */
function watched(hooks: {
    before?: (call: number, changes: Record<string, unknown>) => void;
    after?: (call: number) => void;
}): {
    client: Pick<FirebaseRestClient, 'update'>;
    calls: string[][];
    tokens: string[];
} {
    const calls: string[][] = [];
    const tokens: string[] = [];
    const update: Update = async (current, base, changes) => {
        calls.push(Object.keys(changes));
        tokens.push(current.idToken);
        hooks.before?.(calls.length, { ...changes });
        const next = await client.update(current, base, changes);
        hooks.after?.(calls.length);
        return next;
    };
    return { client: { update }, calls, tokens };
}

function child(node: unknown, name: string): unknown {
    return typeof node === 'object' && node !== null
        ? (node as Record<string, unknown>)[name]
        : undefined;
}

/** What the fake holds at a path under `users/<uid>`, as stored. */
function stored(path: string): unknown {
    return ['users', session.uid, ...path.split('/')].reduce(
        child,
        fake.snapshot()
    );
}

const patches = (): number =>
    fake.requests.filter((request) => request.method === 'PATCH').length;

function fillPositions(count: number, account = 'acc-1'): string[] {
    const keys: string[] = [];
    for (let i = 0; i < count; i++) {
        const itemKey = key(account, 'vod', String(10_000 + i));
        outbox.put('position', itemKey, {
            content_type: 'vod',
            content_xtream_id: 10_000 + i,
            position_seconds: i + 1,
        });
        keys.push(itemKey);
    }
    return keys;
}

describe('accountSegment (5-RELECTURE-TITRES-ECOUTES-F3)', () => {
    it('gives each account its own place, whichever was asked before', () => {
        const ids = ['acc-1', 'acc-1', 'acc-2', '', 'acc-1', ACCOUNT_ID, ''];
        expect(ids.map(accountSegment)).toEqual(ids.map(hashedSegment));
    });
});

describe('sendBackupMarks (3R-FIREBASE)', () => {
    it('sends each kind to its place, stamped, and empties the queue', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT);
        outbox.put('favorite', key(ACCOUNT_ID, 'movie', '101'), FAVORITE);
        outbox.put('recent', key(ACCOUNT_ID, 'series', '202'), RECENT);
        outbox.put('position', key(ACCOUNT_ID, 'episode', '555'), POSITION);
        outbox.put('favorite', key(ACCOUNT_ID, 'movie', '102'), FAVORITE);
        outbox.remove('favorite', key(ACCOUNT_ID, 'movie', '102'));
        const at = new Map(
            outbox
                .readMarks()
                .map((mark): [string, number] => [mark.key, mark.changedAt])
        );

        const result = await sendBackupMarks(deps());

        expect(result).toEqual({
            sent: 5,
            skipped: 0,
            left: false,
            error: null,
        });
        expect(outbox.size).toBe(0);
        expect(patches()).toBe(1);
        const A = accountSegment(ACCOUNT_ID);
        expect(stored(`favorites/${A}/movie/%3101`)).toEqual({
            v: FAVORITE,
            at: at.get(key(ACCOUNT_ID, 'movie', '101')),
            by: DEVICE,
        });
        expect(stored(`recent/${A}/series/%3202`)).toEqual({
            v: RECENT,
            at: at.get(key(ACCOUNT_ID, 'series', '202')),
            by: DEVICE,
        });
        expect(stored(`positions/${A}/episode/%3555`)).toEqual({
            v: POSITION,
            at: at.get(key(ACCOUNT_ID, 'episode', '555')),
            by: DEVICE,
        });
        // A deletion: a dated trace, never an erased place.
        expect(stored(`favorites/${A}/movie/%3102`)).toEqual({
            deleted: true,
            at: at.get(key(ACCOUNT_ID, 'movie', '102')),
            by: DEVICE,
        });
        expect(stored(`accounts/${A}`)).toMatchObject({
            at: at.get(ACCOUNT_ID),
            by: DEVICE,
        });
    });

    it('never lets an account be read in clear, and opens it at its place only', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT);
        outbox.put('favorite', key(ACCOUNT_ID, 'movie', '101'), FAVORITE);

        expect((await sendBackupMarks(deps())).error).toBeNull();

        const tree = JSON.stringify(fake.snapshot());
        for (const secret of SECRETS) expect(tree).not.toContain(secret);
        expect(tree).not.toContain(firebaseKey(ACCOUNT_ID));
        const place = `accounts/${accountSegment(ACCOUNT_ID)}`;
        const sealed = child(stored(place), 'v');
        expect(openSealed(sealed, KEY, place)).toEqual({
            ...ACCOUNT,
            id: ACCOUNT_ID,
        });
        expect(() =>
            openSealed(sealed, KEY, `accounts/${hashedSegment('other')}`)
        ).toThrow('Backup encryption: unreadable');
    });

    it('removes nothing without a network, and the next send finishes', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT);
        outbox.put('position', key(ACCOUNT_ID, 'episode', '555'), POSITION);
        const before = outbox.readMarks();
        fake.setOffline(true);

        const cut = await sendBackupMarks(deps());

        expect(cut).toEqual({
            sent: 0,
            skipped: 0,
            left: true,
            error: 'offline',
        });
        expect(outbox.readMarks()).toEqual(before);
        expect(fake.snapshot()).toBeNull();

        fake.setOffline(false);
        const again = await sendBackupMarks(deps());
        expect(again).toEqual({
            sent: 2,
            skipped: 0,
            left: false,
            error: null,
        });
        expect(outbox.size).toBe(0);
        expect(
            child(
                stored(`positions/${accountSegment(ACCOUNT_ID)}/episode/%3555`),
                'v'
            )
        ).toEqual(POSITION);
    });

    it('keeps what a cut in the middle did not send, and sends it later', async () => {
        const keys = fillPositions(1201);
        const cutAfterFirst = watched({
            after: (call) => {
                if (call === 1) fake.setOffline(true);
            },
        });

        const cut = await sendBackupMarks(
            deps({ client: cutAfterFirst.client })
        );

        expect(cut).toEqual({
            sent: 500,
            skipped: 0,
            left: true,
            error: 'offline',
        });
        // The 500 oldest went, the 701 others all wait.
        expect(outbox.readMarks(2000).map((mark) => mark.key)).toEqual(
            keys.slice(500)
        );

        fake.setOffline(false);
        const again = await sendBackupMarks(deps());
        expect(again).toEqual({
            sent: 701,
            skipped: 0,
            left: false,
            error: null,
        });
        const branch = stored(`positions/${accountSegment('acc-1')}/vod`);
        expect(Object.keys(branch as object)).toHaveLength(1201);
    });

    it('sends 1 201 marks in 3 PATCHes, the oldest first', async () => {
        const keys = fillPositions(1201);
        const order = watched({});
        const removals: number[] = [];

        const result = await sendBackupMarks(
            deps({
                client: order.client,
                clearMarks: (marks) => {
                    removals.push(marks.length);
                    marks.forEach(outbox.clearMark);
                },
            })
        );

        // One write a PATCH, never one a mark
        // (5-SAUVEGARDE-ENVOI-UN-PAR-UN-F1).
        expect(removals).toEqual([500, 500, 201]);
        expect(outbox.size).toBe(0);
        expect(result).toEqual({
            sent: 1201,
            skipped: 0,
            left: false,
            error: null,
        });
        expect(patches()).toBe(3);
        expect(order.calls.map((paths) => paths.length)).toEqual([
            500, 500, 201,
        ]);
        expect(([] as string[]).concat(...order.calls)).toEqual(
            keys.map((itemKey) =>
                backupPath({ kind: 'position', key: itemKey })
            )
        );
        expect(BACKUP_MAX_PATHS).toBe(500);
    });

    it('never puts more than 500 paths in a PATCH, even from a bigger read', async () => {
        fillPositions(1201);
        const order = watched({});

        const result = await sendBackupMarks(
            deps({
                client: order.client,
                readMarks: () => outbox.readMarks(5000),
            })
        );

        expect(result).toMatchObject({ sent: 1201, left: false, error: null });
        expect(order.calls.map((paths) => paths.length)).toEqual([
            500, 500, 201,
        ]);
    });

    it('keeps a mark changed during the send, and sends its new value next', async () => {
        const itemKey = key('acc-1', 'vod', '7');
        outbox.put('position', itemKey, { position_seconds: 10 });
        const changing = watched({
            before: () =>
                outbox.put('position', itemKey, { position_seconds: 20 }),
        });

        const first = await sendBackupMarks(deps({ client: changing.client }));

        expect(first).toMatchObject({ sent: 1, left: true, error: null });
        expect(outbox.markOf('position', itemKey)?.seq).toBe(2);
        const place = `positions/${accountSegment('acc-1')}/vod/%37`;
        expect(child(stored(place), 'v')).toEqual({ position_seconds: 10 });

        const second = await sendBackupMarks(deps());
        expect(second).toEqual({
            sent: 1,
            skipped: 0,
            left: false,
            error: null,
        });
        expect(stored(place)).toEqual({
            v: { position_seconds: 20 },
            at: expect.any(Number),
            by: DEVICE,
        });
        expect(outbox.size).toBe(0);
    });

    it('skips a put whose row is gone, without sending it as a deletion', async () => {
        const itemKey = key('acc-1', 'movie', '101');
        for (const gone of [itemKey, key('acc-1', 'movie', '102')]) {
            outbox.put('favorite', gone, FAVORITE);
            outbox.cascade('favorite', gone);
        }
        const removals: number[] = [];

        const result = await sendBackupMarks(
            deps({
                clearMarks: (marks) => {
                    removals.push(marks.length);
                    marks.forEach(outbox.clearMark);
                },
            })
        );

        expect(removals).toEqual([2]);
        expect(result).toEqual({
            sent: 0,
            skipped: 2,
            left: false,
            error: null,
        });
        expect(outbox.size).toBe(0);
        expect(patches()).toBe(0);
        expect(fake.snapshot()).toBeNull();
    });

    it('gives digit ids a key the base never turns into an array', async () => {
        outbox.put('account', '12345', { name: 'A', type: 'xtream' });
        outbox.put('position', key('12345', 'vod', '1'), {
            position_seconds: 1,
        });
        outbox.put('position', key('12345', 'vod', '2'), {
            position_seconds: 2,
        });

        expect((await sendBackupMarks(deps())).error).toBeNull();

        const { value } = await client.read<Record<string, unknown>>(session, [
            'users',
            session.uid,
            'positions',
        ]);
        const vod = child(child(value, accountSegment('12345')), 'vod');
        expect(Array.isArray(vod)).toBe(false);
        expect(Object.keys(vod as object).sort()).toEqual(['%31', '%32']);
        expect(
            backupPath({ kind: 'position', key: key('12345', 'vod', '1') })
        ).toBe(`positions/${hashedSegment('12345')}/vod/%31`);
    });

    it('gives a 2 000-character id a valid place, always the same', async () => {
        const long = `http://provider.example/${'é'.repeat(1976)}`;
        expect(long).toHaveLength(2000);
        const mark = {
            kind: 'favorite' as const,
            key: key(long, 'movie', '42'),
        };
        outbox.put('account', long, { name: 'B', type: 'm3u-url' });
        outbox.put('favorite', mark.key, FAVORITE);

        expect(await sendBackupMarks(deps())).toEqual({
            sent: 2,
            skipped: 0,
            left: false,
            error: null,
        });

        const path = backupPath(mark);
        expect(path).toBe(backupPath({ ...mark }));
        expect(path).toMatch(/^favorites\/%h[0-9a-f]{64}\/movie\/%342$/);
        expect(child(stored(path ?? ''), 'v')).toEqual(FAVORITE);
        expect(backupPath({ kind: 'account', key: long })).toMatch(
            /^accounts\/%h[0-9a-f]{64}$/
        );
        // Any segment: escaped, or hashed when it alone overfills a place —
        // 768 bytes, less `/users/<uid>` at its longest (135) and the room
        // kept for the value's keys (128): 505, its « / » counted.
        expect(backupPathSegment('movie')).toBe('movie');
        expect(backupPathSegment('a.b')).toBe(firebaseKey('a.b'));
        expect(backupPathSegment('/'.repeat(300))).toBe(
            hashedSegment('/'.repeat(300))
        );
        expect(backupPathSegment('x'.repeat(504))).toBe('x'.repeat(504));
        expect(backupPathSegment('x'.repeat(505))).toBe(
            hashedSegment('x'.repeat(505))
        );
    });

    // 3R-FIREBASE-CLE-768-F4: the database's 768 bytes are the whole path's
    // (Google's emulator refuses a key of 766 bytes under `users/<uid>`). An
    // id of 700 bytes was kept as is — a key the database takes alone — and
    // its PATCH refused, again at each send.
    it('keeps each place within 768 bytes, users/<uid> and its value included', async () => {
        const ids = {
            // Kept before; past 768 bytes once under users/<uid>.
            refused: 'x'.repeat(700),
            // Fits alone, not beside the branch, account and type.
            beside: 'x'.repeat(450),
        };
        const longType = 'y'.repeat(480);
        const marks = {
            refused: key('acc-1', 'movie', ids.refused),
            beside: key('acc-1', 'movie', ids.beside),
            both: key('acc-1', longType, '7'),
        };
        const values = {
            refused: { ...FAVORITE, xtream_id: ids.refused },
            beside: { ...FAVORITE, xtream_id: ids.beside },
            both: { ...FAVORITE, type: longType, xtream_id: 7 },
        };
        outbox.put('account', 'acc-1', { name: 'A', type: 'xtream' });
        for (const name of ['refused', 'beside', 'both'] as const)
            outbox.put('favorite', marks[name], values[name]);

        expect(await sendBackupMarks(deps())).toEqual({
            sent: 4,
            skipped: 0,
            left: false,
            error: null,
        });

        const at = (name: keyof typeof marks): string =>
            backupPath({ kind: 'favorite', key: marks[name] }) ?? '';
        const account = `favorites/${accountSegment('acc-1')}`;
        expect(at('refused')).toBe(
            `${account}/movie/${hashedSegment(ids.refused)}`
        );
        expect(at('beside')).toBe(
            `${account}/movie/${hashedSegment(ids.beside)}`
        );
        // A short id stays: hashed, it would only grow (66 bytes).
        expect(at('both')).toBe(
            `${account}/${hashedSegment(longType)}/${firebaseKey('7')}`
        );
        // Each read back whole, its own fields naming what was hashed.
        for (const name of ['refused', 'beside', 'both'] as const)
            expect(child(stored(at(name)), 'v')).toEqual(values[name]);
        // The id first: a long type stays when hashing the id is enough.
        const longId = 'z'.repeat(200);
        expect(
            backupPath({
                kind: 'favorite',
                key: key('acc-1', 'y'.repeat(300), longId),
            })
        ).toBe(`${account}/${'y'.repeat(300)}/${hashedSegment(longId)}`);
    });

    it('keeps the session renewed between two PATCHes, and gives it back', async () => {
        fillPositions(1201);
        const renewing = watched({
            after: (call) => {
                if (call === 1) fake.expireTokens();
            },
        });
        const seen: FirebaseSession[] = [];
        const first = session;

        const result = await sendBackupMarks(
            deps({
                client: renewing.client,
                onSession: (next) => seen.push(next),
            })
        );

        expect(result).toMatchObject({ sent: 1201, error: null });
        expect(seen).toHaveLength(1);
        expect(seen[0].idToken).not.toBe(first.idToken);
        expect(seen[0].uid).toBe(first.uid);
        // The 2nd PATCH renewed it once; the 3rd used the renewed one.
        expect(renewing.tokens).toEqual([
            first.idToken,
            first.idToken,
            seen[0].idToken,
        ]);
        const renewals = fake.requests.filter(
            (request) =>
                request.method === 'POST' && request.path.endsWith('/token')
        ).length;
        expect(renewals).toBe(1);
    });

    it('stops on a refusal or a server error, and removes nothing', async () => {
        outbox.put('position', key('acc-1', 'vod', '7'), {
            position_seconds: 1,
        });
        const before = outbox.readMarks();

        fake.failNext(503);
        expect(await sendBackupMarks(deps())).toEqual({
            sent: 0,
            skipped: 0,
            left: true,
            error: 'server',
        });
        fake.failNext(401);
        const refused = await sendBackupMarks(deps());
        expect(refused.error).toBe('denied');
        expect(outbox.readMarks()).toEqual(before);
        expect(needsSignIn('denied')).toBe(true);
        expect(needsSignIn('signed-out')).toBe(true);
        expect(needsSignIn('offline')).toBe(false);
        expect(needsSignIn('timeout')).toBe(false);
        expect(needsSignIn('local')).toBe(false);
    });

    it('sends nothing, and never an account in clear, when this PC fails', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT);
        const errors: unknown[] = [];

        const badKey = await sendBackupMarks(
            deps({ key: Buffer.alloc(8), onLocalError: (e) => errors.push(e) })
        );
        expect(badKey).toEqual({
            sent: 0,
            skipped: 0,
            left: true,
            error: 'local',
        });
        expect(errors).toHaveLength(1);

        const baseBusy = await sendBackupMarks(
            deps({
                readItem: () => {
                    throw new Error('SQLITE_BUSY');
                },
            })
        );
        expect(baseBusy.error).toBe('local');
        expect(patches()).toBe(0);
        expect(fake.snapshot()).toBeNull();
        expect(outbox.size).toBe(1);
    });

    it('sends again what a closed app wrote but did not remove — twice at worst, never lost', async () => {
        outbox.put('position', key('acc-1', 'vod', '7'), {
            position_seconds: 42,
        });
        let closing = true;
        const closed = await sendBackupMarks(
            deps({
                clearMarks: (marks) => {
                    if (closing) throw new Error('app closed');
                    marks.forEach(outbox.clearMark);
                },
            })
        );
        expect(closed.error).toBe('local');
        expect(outbox.size).toBe(1);
        const place = `positions/${accountSegment('acc-1')}/vod/%37`;
        const firstCopy = stored(place);
        expect(child(firstCopy, 'v')).toEqual({ position_seconds: 42 });

        closing = false;
        expect(await sendBackupMarks(deps())).toMatchObject({
            sent: 1,
            left: false,
            error: null,
        });
        expect(stored(place)).toEqual(firstCopy);
        expect(outbox.size).toBe(0);
    });

    it('cuts a PATCH at about maxBytes; one bigger item goes alone', async () => {
        fillPositions(6);
        outbox.put('favorite', key('acc-1', 'movie', '9'), {
            ...FAVORITE,
            title: 'x'.repeat(2000),
        });
        const sizes = watched({});
        const one = JSON.stringify({
            [backupPath({
                kind: 'position',
                key: key('acc-1', 'vod', '10000'),
            }) ?? '']: {
                v: {
                    content_type: 'vod',
                    content_xtream_id: 10_000,
                    position_seconds: 1,
                },
                at: 1_764_500_001_000,
                by: DEVICE,
            },
        }).length;

        const result = await sendBackupMarks(
            deps({ client: sizes.client, maxBytes: one * 2 + 10 })
        );

        expect(result).toMatchObject({ sent: 7, error: null });
        expect(sizes.calls.map((paths) => paths.length)).toEqual([2, 2, 2, 1]);
    });

    it('leaves a mark whose key it cannot read, without blocking the others', async () => {
        outbox.put('favorite', key('acc-1', 'movie'), FAVORITE);
        outbox.put('favorite', 'no-parts', FAVORITE);
        fillPositions(3);

        const result = await sendBackupMarks(deps({ maxPaths: 2 }));

        expect(result).toEqual({
            sent: 3,
            skipped: 0,
            left: false,
            error: null,
        });
        expect(outbox.readMarks().map((mark) => mark.key)).toEqual([
            key('acc-1', 'movie'),
            'no-parts',
        ]);
        expect(backupPath({ kind: 'favorite', key: 'no-parts' })).toBeNull();
    });
});

/** A listening that heard `dates` (by `backupPath`), caught up by `ready`. */
function heard(
    dates: Record<string, number>,
    ready: () => Promise<void> = async () => undefined
): BackupHeardDates {
    return { caughtUp: ready, newestAt: (path) => dates[path] };
}

describe('sendBackupMarks never writes over a newer change (3R-FIREBASE-ENVOI-SANS-ECRASER)', () => {
    it('a mark older than what Firebase was heard to hold: removed, never sent — a put or a deletion; equal or newer: sent', async () => {
        const [older, gone, same, newer] = ['101', '102', '103', '104'].map(
            (id) => key('acc-1', 'movie', id)
        );
        for (const itemKey of [older, gone, same, newer])
            outbox.put('favorite', itemKey, FAVORITE);
        outbox.remove('favorite', gone);
        const mark = (itemKey: string) =>
            outbox.markOf('favorite', itemKey) as BackupMark;
        // Read before the send: it removes the marks.
        const paths = new Map<string, string>();
        for (const itemKey of [older, gone, same, newer])
            paths.set(itemKey, backupPath(mark(itemKey)) as string);
        const path = (itemKey: string) => paths.get(itemKey) as string;
        const at = {
            older: mark(older).changedAt,
            gone: mark(gone).changedAt,
            same: mark(same).changedAt,
            newer: mark(newer).changedAt,
        };
        // Another PC changed 101 and 102 after this one; 103 at the same
        // moment; 104 before.
        const dates = {
            [path(older)]: at.older + 1,
            [path(gone)]: at.gone + 1,
            [path(same)]: at.same,
            [path(newer)]: at.newer - 1,
        };

        const result = await sendBackupMarks(deps({ heard: heard(dates) }));

        expect(result).toEqual({
            sent: 2,
            skipped: 2,
            left: false,
            error: null,
        });
        expect(outbox.size).toBe(0);
        expect(patches()).toBe(1);
        expect(stored(path(older))).toBeUndefined();
        expect(stored(path(gone))).toBeUndefined();
        expect(stored(path(same))).toMatchObject({ at: at.same, by: DEVICE });
        expect(stored(path(newer))).toMatchObject({
            at: at.newer,
            by: DEVICE,
        });
    });

    it('waits for the listening to catch up before reading the queue: a mark its newer value removed meanwhile is never sent', async () => {
        const itemKey = key('acc-1', 'movie', '101');
        outbox.put('favorite', itemKey, FAVORITE);
        let caughtUp: () => void = () => undefined;
        const ready = new Promise<void>((resolve) => {
            caughtUp = resolve;
        });
        const readMarks = jest.fn(outbox.readMarks);

        const sending = sendBackupMarks(
            deps({ readMarks, heard: heard({}, () => ready) })
        );
        for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
        expect(readMarks).not.toHaveBeenCalled();
        // The other PC's newer favorite applied (`applyBackupItems`): this
        // PC's older mark removed.
        outbox.clearMark(outbox.markOf('favorite', itemKey) as BackupMark);
        caughtUp();

        expect(await sending).toEqual({
            sent: 0,
            skipped: 0,
            left: false,
            error: null,
        });
        expect(patches()).toBe(0);
    });
});

describe("sendBackupMarks dates by Firebase's clock (3R-FIREBASE-HORLOGE)", () => {
    it('stamps each place with its date plus the gap — a put and a deletion', async () => {
        const [kept, gone] = ['101', '102'].map((id) =>
            key('acc-1', 'movie', id)
        );
        outbox.put('favorite', kept, FAVORITE);
        outbox.put('favorite', gone, FAVORITE);
        outbox.remove('favorite', gone);
        const at = (itemKey: string) =>
            (outbox.markOf('favorite', itemKey) as BackupMark).changedAt;
        const keptAt = at(kept);
        const goneAt = at(gone);
        const keptPath = backupPath(
            outbox.markOf('favorite', kept) as BackupMark
        ) as string;
        const gonePath = backupPath(
            outbox.markOf('favorite', gone) as BackupMark
        ) as string;

        const result = await sendBackupMarks(deps({ clockOffsetMs: 5_000 }));

        expect(result.sent).toBe(2);
        expect(stored(keptPath)).toMatchObject({ at: keptAt + 5_000 });
        expect(stored(gonePath)).toEqual({
            deleted: true,
            at: goneAt + 5_000,
            by: DEVICE,
        });
    });

    it('a PC 5 s late: its change wins over one heard 3 s « later » by the dates, loses to one 6 s later', async () => {
        const [mine, theirs] = ['101', '102'].map((id) =>
            key('acc-1', 'movie', id)
        );
        outbox.put('favorite', mine, FAVORITE);
        outbox.put('favorite', theirs, FAVORITE);
        const mark = (itemKey: string) =>
            outbox.markOf('favorite', itemKey) as BackupMark;
        const minePath = backupPath(mark(mine)) as string;
        const theirsPath = backupPath(mark(theirs)) as string;
        const mineAt = mark(mine).changedAt;
        const theirsAt = mark(theirs).changedAt;
        // This PC's clock 5 s behind Firebase's: its change at `mineAt` was
        // made at `mineAt + 5 000` in truth — after the one heard at +3 000.
        const dates = {
            [minePath]: mineAt + 3_000,
            [theirsPath]: theirsAt + 6_000,
        };

        const result = await sendBackupMarks(
            deps({ heard: heard(dates), clockOffsetMs: 5_000 })
        );

        expect(result).toEqual({
            sent: 1,
            skipped: 1,
            left: false,
            error: null,
        });
        expect(stored(minePath)).toMatchObject({
            at: mineAt + 5_000,
            by: DEVICE,
        });
        expect(stored(theirsPath)).toBeUndefined();
    });

    it('without a gap: the dates as the base gave them (before this task)', async () => {
        const itemKey = key('acc-1', 'movie', '101');
        outbox.put('favorite', itemKey, FAVORITE);
        const mark = outbox.markOf('favorite', itemKey) as BackupMark;
        const path = backupPath(mark) as string;
        const dates = { [path]: mark.changedAt + 3_000 };

        const result = await sendBackupMarks(deps({ heard: heard(dates) }));

        expect(result.sent).toBe(0);
        expect(result.skipped).toBe(1);
        expect(stored(path)).toBeUndefined();
    });
});
