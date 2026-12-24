import type {
    BackupKind,
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { randomBytes } from 'node:crypto';
import { BACKUP_KIND_MODULES } from '@iptvnator/shared/database';
import { seal } from './backup-crypto';
import { needsBackupKey, restoreBackup } from './backup-restore';
import type { BackupRestoreDeps } from './backup-restore';
import { backupPath, hashedSegment, sendBackupMarks } from './backup-sender';
import type { BackupRemotePlaces } from './backup-verify';
import { FirebaseRestClient } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';
import { startFakeFirebase } from './testing/fake-firebase';

/**
 * 3R-FIREBASE: the backup read back at start-up, against the fake Firebase
 * of the repo (nothing leaves for a real server). Firebase is filled by the
 * real sender, so each case also proves the restore reads what the sender
 * writes. The base side (`applyBackupItems`) has its own spec on SQLite.
 */

const SEP = String.fromCharCode(0x1f);
const k = (...parts: string[]): string => parts.join(SEP);

/** An id that carries a secret: it must come back whole, and only sealed. */
const ACCOUNT_ID = 'http://srv.example/get.php?username=hugo&password=secret';
const LONG = 'x'.repeat(800);

const ACCOUNT = {
    name: 'Compte 1',
    type: 'xtream',
    serverUrl: 'http://srv.example',
    username: 'hugo',
    password: 'secret',
    epg_urls: null,
    autoRefresh: 0,
};
const FAVORITE = {
    type: 'movie',
    xtream_id: 101,
    title: 'Alien',
    poster_url: null,
    backdrop_url: null,
    tmdb_id: 348,
    release_year: 1979,
    original_title: 'Alien',
    identity_conflict: 0,
    added_at: '2026-11-01 10:00:00',
    position: 0,
};
const RECENT = {
    type: 'series',
    xtream_id: 202,
    title: 'Dark',
    original_title: 'Dark',
    release_year: 2017,
    tmdb_id: null,
    viewed_at: '2026-11-30 20:00:00',
};
const POSITION = {
    content_type: 'vod',
    content_xtream_id: 101,
    series_xtream_id: null,
    season_number: null,
    episode_number: null,
    position_seconds: 1200,
    duration_seconds: 7000,
    updated_at: '2026-11-30 20:30:00',
};

const NONE: BackupRestoreResult = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};

function withoutNulls(value: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const name of Object.keys(value)) {
        if (value[name] !== null) out[name] = value[name];
    }
    return out;
}

class Outbox {
    private seq = 0;
    readonly marks = new Map<string, BackupMark>();
    private readonly items = new Map<string, Record<string, unknown>>();

    put(
        kind: BackupKind,
        key: string,
        value: Record<string, unknown>,
        at: number
    ): void {
        this.items.set(`${kind}|${key}`, value);
        this.mark(kind, key, 'put', at);
    }

    remove(kind: BackupKind, key: string, at: number): void {
        this.items.delete(`${kind}|${key}`);
        this.mark(kind, key, 'delete', at);
    }

    readonly readMarks = (limit: number): BackupMark[] =>
        [...this.marks.values()].sort((a, b) => a.seq - b.seq).slice(0, limit);

    readonly readItem = (mark: BackupMark): Record<string, unknown> | null => {
        const value = this.items.get(`${mark.kind}|${mark.key}`);
        return value === undefined ? null : { ...value };
    };

    readonly clearMark = (mark: BackupMark): boolean => {
        const now = this.marks.get(`${mark.kind}|${mark.key}`);
        if (now === undefined || now.seq !== mark.seq) return false;
        this.marks.delete(`${mark.kind}|${mark.key}`);
        return true;
    };

    private mark(
        kind: BackupKind,
        key: string,
        op: 'put' | 'delete',
        at: number
    ): void {
        this.seq += 1;
        this.marks.set(`${kind}|${key}`, {
            kind,
            key,
            op,
            changedAt: at,
            seq: this.seq,
        });
    }
}

// Takes the written-out expectations too (their `kind` is a plain string).
type Keyed = Pick<RemoteBackupItem, 'key'> & { readonly kind: string };
const byKey = (a: Keyed, b: Keyed): number =>
    `${a.kind}|${a.key}`.localeCompare(`${b.kind}|${b.key}`);

let fake: Awaited<ReturnType<typeof startFakeFirebase>>;
let client: FirebaseRestClient;
let session: FirebaseSession;
let outbox: Outbox;
const KEY = randomBytes(32);

beforeEach(async () => {
    fake = await startFakeFirebase();
    client = new FirebaseRestClient(fake.config);
    session = await client.signUp('hugo@example.test', 'Tres-Secret-42');
    outbox = new Outbox();
});

afterEach(async () => {
    await fake.close();
});

async function send(): Promise<void> {
    const result = await sendBackupMarks({
        client,
        session,
        key: KEY,
        deviceId: 'pc-1',
        readMarks: outbox.readMarks,
        readItem: outbox.readItem,
        clearMarks: (marks) => marks.forEach(outbox.clearMark),
    });
    expect(result.error).toBeNull();
    expect(outbox.marks.size).toBe(0);
}

function restore(over: Partial<BackupRestoreDeps> = {}) {
    const calls: RemoteBackupItem[][] = [];
    const reads: string[][] = [];
    const deps: BackupRestoreDeps = {
        client: {
            read: (s: FirebaseSession, path: readonly string[]) => {
                reads.push([...path]);
                return client.read(s, path);
            },
        } as BackupRestoreDeps['client'],
        session,
        key: KEY,
        localAccountIds: () => [],
        apply: (items) => {
            calls.push([...items]);
            return { ...NONE, applied: items.length };
        },
        ...over,
    };
    return { calls, reads, run: () => restoreBackup(deps) };
}

describe('restoreBackup (3R-FIREBASE, the restore at start-up)', () => {
    it('gives back what the sender wrote: the account opened, its children tied to its id, nulls gone', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT, 1000);
        outbox.put('favorite', k(ACCOUNT_ID, 'movie', '101'), FAVORITE, 1001);
        outbox.put('recent', k(ACCOUNT_ID, 'series', '202'), RECENT, 1002);
        outbox.put('position', k(ACCOUNT_ID, 'vod', '101'), POSITION, 1003);
        outbox.remove('position', k(ACCOUNT_ID, 'episode', '303'), 1004);
        await send();

        const { calls, reads, run } = restore();
        const outcome = await run();

        expect(outcome).toEqual({ ...NONE, applied: 5, read: 5, error: null });
        // Whole branches — the first four, then each module's (the settings
        // first, 3R-FIREBASE-TOUT-PETIT): never a `%h…` segment named to `read`.
        expect(reads).toEqual([
            ['users', session.uid, 'accounts'],
            ['users', session.uid, 'favorites'],
            ['users', session.uid, 'recent'],
            ['users', session.uid, 'positions'],
            ...BACKUP_KIND_MODULES.map((module) => [
                'users',
                session.uid,
                module.branch,
            ]),
        ]);
        expect(reads[4]).toEqual(['users', session.uid, 'settings']);
        expect(calls).toHaveLength(1);
        expect([...calls[0]].sort(byKey)).toEqual(
            [
                { kind: 'account', key: ACCOUNT_ID, at: 1000, value: ACCOUNT },
                {
                    kind: 'favorite',
                    key: k(ACCOUNT_ID, 'movie', '101'),
                    at: 1001,
                    value: withoutNulls(FAVORITE),
                },
                {
                    kind: 'recent',
                    key: k(ACCOUNT_ID, 'series', '202'),
                    at: 1002,
                    value: withoutNulls(RECENT),
                },
                {
                    kind: 'position',
                    key: k(ACCOUNT_ID, 'vod', '101'),
                    at: 1003,
                    value: withoutNulls(POSITION),
                },
                {
                    kind: 'position',
                    key: k(ACCOUNT_ID, 'episode', '303'),
                    at: 1004,
                    deleted: true,
                },
            ].sort(byKey)
        );
        // Accounts first: a new account exists before its children.
        expect(calls[0][0].kind).toBe('account');
    });

    it('a wrong key writes nothing and says so', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT, 1000);
        outbox.put('favorite', k(ACCOUNT_ID, 'movie', '101'), FAVORITE, 1001);
        await send();

        const { calls, run } = restore({ key: randomBytes(32) });
        const outcome = await run();

        expect(outcome).toEqual({ ...NONE, read: 1, error: 'unreadable' });
        expect(needsBackupKey(outcome.error)).toBe(true);
        expect(calls).toEqual([]);
    });

    it('Firebase out of reach writes nothing and gives the code', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT, 1000);
        await send();

        fake.setOffline(true);
        const offline = restore();
        expect(await offline.run()).toEqual({
            ...NONE,
            read: 0,
            error: 'offline',
        });
        expect(offline.calls).toEqual([]);

        fake.setOffline(false);
        fake.failNext(503);
        const down = restore();
        expect(await down.run()).toEqual({ ...NONE, read: 0, error: 'server' });
        expect(down.calls).toEqual([]);
        expect(needsBackupKey('server')).toBe(false);
    });

    it('a renewed token is handed back to keep', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT, 1000);
        await send();

        fake.expireTokens();
        const sessions: FirebaseSession[] = [];
        const { run } = restore({ onSession: (s) => sessions.push(s) });
        const outcome = await run();

        expect(outcome.error).toBeNull();
        expect(outcome.applied).toBe(1);
        expect(sessions.length).toBeGreaterThanOrEqual(1);
        expect(sessions[sessions.length - 1].idToken).not.toBe(session.idToken);
    });

    it('an account deleted: tied to the PC id when it has it; else its older children stay deleted and newer ones wait', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT, 1000);
        outbox.put('favorite', k(ACCOUNT_ID, 'movie', '101'), FAVORITE, 1001);
        // Two children older than the deletion, one newer: the counts below
        // tell "older stays deleted" from "newer stays deleted".
        outbox.put('favorite', k(ACCOUNT_ID, 'movie', '102'), FAVORITE, 1002);
        await send();
        outbox.remove('account', ACCOUNT_ID, 2000);
        outbox.put(
            'position',
            k(ACCOUNT_ID, 'vod', '101'),
            { ...POSITION, position_seconds: 50 },
            3000
        );
        await send();

        const known = restore({ localAccountIds: () => ['other', ACCOUNT_ID] });
        expect(await known.run()).toEqual({
            ...NONE,
            applied: 4,
            read: 4,
            error: null,
        });
        expect([...known.calls[0]].sort(byKey)).toEqual(
            [
                { kind: 'account', key: ACCOUNT_ID, at: 2000, deleted: true },
                {
                    kind: 'favorite',
                    key: k(ACCOUNT_ID, 'movie', '101'),
                    at: 1001,
                    value: withoutNulls(FAVORITE),
                },
                {
                    kind: 'favorite',
                    key: k(ACCOUNT_ID, 'movie', '102'),
                    at: 1002,
                    value: withoutNulls(FAVORITE),
                },
                {
                    kind: 'position',
                    key: k(ACCOUNT_ID, 'vod', '101'),
                    at: 3000,
                    value: withoutNulls({ ...POSITION, position_seconds: 50 }),
                },
            ].sort(byKey)
        );

        const unknown = restore();
        expect(await unknown.run()).toEqual({
            ...NONE,
            unchanged: 1,
            ignored: 2,
            waiting: 1,
            read: 4,
            error: null,
        });
        expect(unknown.calls).toEqual([[]]);
    });

    it('a segment hashed for its length is named by the value; a deletion there cannot be, and is counted failed', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT, 1000);
        outbox.put(
            'position',
            k(ACCOUNT_ID, 'vod', LONG),
            { ...POSITION, content_xtream_id: LONG },
            1001
        );
        outbox.remove('favorite', k(ACCOUNT_ID, 'movie', LONG), 1002);
        await send();

        const { calls, run } = restore();
        expect(await run()).toEqual({
            ...NONE,
            applied: 2,
            failed: 1,
            read: 3,
            error: null,
        });
        expect(calls[0].map((item) => item.key).sort()).toEqual(
            [ACCOUNT_ID, k(ACCOUNT_ID, 'vod', LONG)].sort()
        );
    });

    it('the base refusing the whole restore gives local, nothing counted', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT, 1000);
        await send();

        const errors: unknown[] = [];
        const { run } = restore({
            apply: () => {
                throw new Error('SQLITE_BUSY');
            },
            onLocalError: (error) => errors.push(error),
        });
        expect(await run()).toEqual({ ...NONE, read: 1, error: 'local' });
        expect(errors).toHaveLength(1);
    });
});

describe('the settings in the backup (3R-FIREBASE-TOUT-PETIT)', () => {
    const THEME = { json: '"dark"' };
    const MUTED = { json: '{"aurora-muted-titles-acc-vod":"[1,2]"}' };
    const settingsTree = (): Record<string, unknown> => {
        const root = fake.snapshot() as {
            users?: Record<string, Record<string, unknown>>;
        };
        return (root.users?.[session.uid]?.['settings'] ?? {}) as Record<
            string,
            unknown
        >;
    };

    it('leaves sealed at a hashed place, and comes back opened', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT, 1000);
        outbox.put('setting', 'app.theme', THEME, 1100);
        outbox.put('setting', 'lists.muted', MUTED, 1101);
        await send();

        expect(backupPath({ kind: 'setting', key: 'app.theme' })).toBe(
            `settings/${hashedSegment('app.theme')}`
        );
        const places = Object.keys(settingsTree()).sort();
        expect(places).toEqual(
            [hashedSegment('app.theme'), hashedSegment('lists.muted')].sort()
        );
        // Neither a name nor a value in clear at Google.
        const stored = JSON.stringify(fake.snapshot());
        for (const clear of ['app.theme', 'dark', 'aurora-muted-titles'])
            expect(stored).not.toContain(clear);

        const { calls, run } = restore();
        expect(await run()).toEqual({
            ...NONE,
            applied: 3,
            read: 3,
            error: null,
        });
        expect(
            calls[0].filter((item) => item.kind === 'setting').sort(byKey)
        ).toEqual([
            { kind: 'setting', key: 'app.theme', at: 1100, value: THEME },
            { kind: 'setting', key: 'lists.muted', at: 1101, value: MUTED },
        ]);
    });

    it('a deleted setting comes back by its key on this PC; one this PC never had changes nothing', async () => {
        outbox.put('setting', 'app.theme', THEME, 1000);
        await send();
        outbox.remove('setting', 'app.theme', 2000);
        outbox.remove('setting', 'lists.homeHidden', 2001);
        await send();

        const asked: string[] = [];
        const { calls, run } = restore({
            localKeys: (kind) => {
                asked.push(kind);
                return kind === 'setting' ? ['app.theme', 'app.zoom'] : [];
            },
        });
        expect(await run()).toEqual({
            ...NONE,
            applied: 1,
            unchanged: 1,
            read: 2,
            error: null,
        });
        expect(calls[0]).toEqual([
            { kind: 'setting', key: 'app.theme', at: 2000, deleted: true },
        ]);
        // Asked once for the whole branch.
        expect(asked).toEqual(['setting']);
    });

    it('a damaged setting fails alone once an account opened; a setting moved to another place never opens', async () => {
        outbox.put('account', ACCOUNT_ID, ACCOUNT, 1000);
        outbox.put('setting', 'app.theme', THEME, 1100);
        await send();
        const sealedTheme = settingsTree()[hashedSegment('app.theme')];
        fake.seed(
            ['users', session.uid, 'settings', hashedSegment('app.zoom')],
            sealedTheme
        );
        fake.seed(
            ['users', session.uid, 'settings', hashedSegment('app.speed')],
            { v: 'not sealed', at: 1200, by: 'pc-2' }
        );
        // Sealed with the right key, for its own place, but naming another
        // setting: the place and the name must agree.
        const volume = `settings/${hashedSegment('app.volume')}`;
        fake.seed(['users', session.uid, ...volume.split('/')], {
            ...(sealedTheme as Record<string, unknown>),
            v: seal({ id: 'app.theme', json: '"light"' }, KEY, volume),
        });

        const { calls, run } = restore();
        expect(await run()).toEqual({
            ...NONE,
            applied: 2,
            failed: 3,
            read: 5,
            error: null,
        });
        expect(calls[0].map((item) => item.key).sort()).toEqual(
            ['app.theme', ACCOUNT_ID].sort()
        );
    });

    it('settings alone, read with another key: nothing at all is written', async () => {
        outbox.put('setting', 'app.theme', THEME, 1100);
        await send();

        const { calls, run } = restore({ key: randomBytes(32) });
        expect(await run()).toEqual({ ...NONE, read: 1, error: 'unreadable' });
        expect(calls).toEqual([]);
    });

    it('leaves a branch not due unread: no request, nothing of it applied, no place of it given (C298 b)', async () => {
        const HEARD = {
            type: 'movie',
            xtream_id: 101,
            f: 1,
            v: 'french',
            n: 'Alien',
            t: 5,
        };
        outbox.put('account', ACCOUNT_ID, ACCOUNT, 1000);
        outbox.put('heard', k(ACCOUNT_ID, 'movie', '101'), HEARD, 1001);
        await send();

        const given: BackupRemotePlaces[] = [];
        const skipped = restore({
            skipKinds: ['heard'],
            onPlaces: (places) => given.push(places),
        });
        expect(await skipped.run()).toEqual({
            ...NONE,
            applied: 1,
            read: 1,
            error: null,
        });
        expect(skipped.reads.map((path) => path[2])).not.toContain('heard');
        expect(skipped.reads).toHaveLength(4 + BACKUP_KIND_MODULES.length - 1);
        expect(skipped.calls[0].map((item) => item.kind)).toEqual(['account']);
        expect(
            [...given[0].keys()].filter((path) => path.startsWith('heard/'))
        ).toEqual([]);

        // Due (the table empty, a week gone): the title comes back whole.
        const all = restore();
        expect(await all.run()).toEqual({
            ...NONE,
            applied: 2,
            read: 2,
            error: null,
        });
        expect(all.calls[0].find((item) => item.kind === 'heard')).toEqual({
            kind: 'heard',
            key: k(ACCOUNT_ID, 'movie', '101'),
            at: 1001,
            value: HEARD,
        });
    });
});
