import type {
    BackupItemKey,
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BackupConfig } from './backup-config';
import { openSealed, seal } from './backup-crypto';
import { obtainBackupKey } from './backup-key';
import { restoreBackup } from './backup-restore';
import type { BackupRestoreDeps } from './backup-restore';
import { FirebaseBackupRunner } from './backup-runner';
import type { BackupRunnerDeps, BackupRunnerStatus } from './backup-runner';
import { backupPath } from './backup-sender';
import { backupItemsToResend, sameBackupValue } from './backup-verify';
import type { BackupRemotePlace, BackupRemotePlaces } from './backup-verify';
import { FirebaseRestClient } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';
import { quick, quickKey } from './testing/backup-service-fixtures';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';

/**
 * 3R-FIREBASE: the check at each start (Hugo, 2 Dec 2026 at 21:45 and
 * 21:47: « a chaque ouverture de l'app […] verifie pour bien avoir une save
 * dans firebase a jour »). The comparison alone; the engine against the fake
 * Firebase (real HTTP on 127.0.0.1) with a base in memory that keeps
 * `applyBackupItems`' rule; and `backupBaseOf`'s check on SQLite with the
 * app's tables.
 */

const SEP = String.fromCharCode(0x1f);
const k = (...parts: string[]): string => parts.join(SEP);
const ACCOUNT_ID = 'acc-1';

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
    tmdb_id: 348,
    identity_conflict: 0,
    added_at: '2026-11-01 10:00:00',
    position: 0,
};
const RECENT = {
    type: 'series',
    xtream_id: 202,
    title: 'Dark',
    tmdb_id: null,
    viewed_at: '2026-11-30 20:00:00',
};
const POSITION = {
    content_type: 'vod',
    content_xtream_id: 101,
    series_xtream_id: null,
    position_seconds: 1200,
    duration_seconds: 7000,
    updated_at: '2026-11-30 20:30:00',
};

const ACCOUNT_KEY: BackupItemKey = { kind: 'account', key: ACCOUNT_ID };
const FAVORITE_KEY: BackupItemKey = {
    kind: 'favorite',
    key: k(ACCOUNT_ID, 'movie', '101'),
};
const RECENT_KEY: BackupItemKey = {
    kind: 'recent',
    key: k(ACCOUNT_ID, 'series', '202'),
};
const POSITION_KEY: BackupItemKey = {
    kind: 'position',
    key: k(ACCOUNT_ID, 'vod', '101'),
};

const NONE: BackupRestoreResult = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};

const nameOf = (item: BackupItemKey): string => `${item.kind}|${item.key}`;

function withoutNulls(value: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const name of Object.keys(value)) {
        if (value[name] !== null) out[name] = value[name];
    }
    return out;
}

/** `applyBackupItems`' « unchanged »: each field alike, null and missing alike. */
function sameFields(
    a: Record<string, unknown>,
    b: Record<string, unknown>
): boolean {
    return Object.keys(a)
        .concat(Object.keys(b))
        .every((name) => (a[name] ?? null) === (b[name] ?? null));
}

interface Row extends BackupItemKey {
    readonly value: Record<string, unknown>;
}

/**
 * The base in memory: one mark per item (a growing `seq`), its rows,
 * `applyBackupItems`' rule (a mark here at or after the remote's `at` keeps
 * the PC's; else the remote is taken, its mark removed) and `backupBaseOf`'s
 * check (`INSERT OR IGNORE`: a waiting mark is never touched).
 */
class MemoryBase {
    private seq = 0;
    readonly marks = new Map<string, BackupMark>();
    readonly rows = new Map<string, Row>();
    /** Items whose remote value or trace the read-back cannot take (`failed`). */
    readonly refused = new Set<string>();
    /** The marks each check added. */
    readonly checks: number[] = [];

    put(
        item: BackupItemKey,
        value: Record<string, unknown>,
        marked = true
    ): void {
        this.rows.set(nameOf(item), {
            kind: item.kind,
            key: item.key,
            value: { ...value },
        });
        if (marked) this.mark(item, 'put');
    }

    mark(item: BackupItemKey, op: 'put' | 'delete'): void {
        this.seq += 1;
        this.marks.set(nameOf(item), {
            kind: item.kind,
            key: item.key,
            op,
            changedAt: Date.now(),
            seq: this.seq,
        });
    }

    readonly readMarks = (limit: number): BackupMark[] =>
        [...this.marks.values()]
            .sort((a, b) => a.seq - b.seq)
            .slice(0, limit)
            .map((mark) => ({ ...mark }));

    readonly readItem = (
        item: BackupItemKey
    ): Record<string, unknown> | null => {
        const row = this.rows.get(nameOf(item));
        return row === undefined ? null : { ...row.value };
    };

    readonly clearMark = (mark: BackupMark): boolean => {
        const name = nameOf(mark);
        if (this.marks.get(name)?.seq !== mark.seq) return false;
        this.marks.delete(name);
        return true;
    };

    readonly localAccountIds = (): string[] =>
        [...this.rows.values()]
            .filter((row) => row.kind === 'account')
            .map((row) => row.key);

    readonly apply = (
        items: readonly RemoteBackupItem[]
    ): BackupRestoreResult => {
        const result = { ...NONE };
        for (const item of items) {
            const name = nameOf(item);
            const mark = this.marks.get(name);
            const row = this.rows.get(name);
            if (mark !== undefined && mark.changedAt >= item.at) {
                result.kept += 1;
            } else if (this.refused.has(name)) {
                result.failed += 1;
            } else if (item.deleted === true) {
                this.rows.delete(name);
                this.marks.delete(name);
                result.applied += 1;
            } else if (
                row !== undefined &&
                sameFields(row.value, item.value ?? {})
            ) {
                result.unchanged += 1;
            } else {
                this.rows.set(name, {
                    kind: item.kind,
                    key: item.key,
                    value: { ...(item.value ?? {}) },
                });
                this.marks.delete(name);
                result.applied += 1;
            }
        }
        return result;
    };

    readonly verify = (places: BackupRemotePlaces): number => {
        const keys = [...this.rows.values()].map((row) => ({
            kind: row.kind,
            key: row.key,
        }));
        let added = 0;
        for (const item of backupItemsToResend({
            places,
            keys,
            readItem: this.readItem,
        })) {
            if (this.marks.has(nameOf(item))) continue;
            this.mark(item, 'put');
            added += 1;
        }
        this.checks.push(added);
        return added;
    };
}

async function waitFor(check: () => boolean, ms = 4000): Promise<void> {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) throw new Error('waitFor: timed out');
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}

const pause = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

describe('sameBackupValue (3R-FIREBASE, the check at each start)', () => {
    it('a null, a missing field, a number that is not finite: alike, as Firebase keeps them; the order of keys never counts', () => {
        expect(
            sameBackupValue(
                'favorite',
                { a: 1, b: null, c: 'x' },
                { c: 'x', a: 1 }
            )
        ).toBe(true);
        expect(
            sameBackupValue('position', { d: Infinity, p: 2 }, { p: 2 })
        ).toBe(true);
        expect(sameBackupValue('favorite', { a: 1 }, { a: '1' })).toBe(false);
        expect(sameBackupValue('favorite', { a: 1 }, { a: 1, b: 0 })).toBe(
            false
        );
        expect(sameBackupValue('favorite', { a: 1 }, 'abîmé')).toBe(false);
        // An account is sealed whole: nested values; an array read back as
        // an object of indexes; an emptied object, gone.
        expect(
            sameBackupValue(
                'account',
                { urls: ['a', 'b'], p: { q: null } },
                { urls: { 0: 'a', 1: 'b' } }
            )
        ).toBe(true);
        expect(
            sameBackupValue(
                'account',
                { urls: ['a', 'b'] },
                { urls: ['b', 'a'] }
            )
        ).toBe(false);
    });

    it("history: only what the read-back writes back counts (type, id, when seen), never the catalog's titles", () => {
        const seen = {
            type: 'series',
            xtream_id: 202,
            title: 'Dark',
            viewed_at: '2026-11-30 20:00:00',
        };
        expect(
            sameBackupValue('recent', seen, {
                ...seen,
                title: 'Dark (VF)',
                tmdb_id: 70523,
            })
        ).toBe(true);
        expect(
            sameBackupValue('recent', seen, {
                ...seen,
                viewed_at: '2026-11-30 21:00:00',
            })
        ).toBe(false);
        expect(
            sameBackupValue('favorite', seen, { ...seen, title: 'Dark (VF)' })
        ).toBe(false);
    });
});

describe('backupItemsToResend (3R-FIREBASE, the check at each start)', () => {
    it('the missing and the different, in order; never a deletion, an equal value, a row gone, a key without place', () => {
        const rows = new Map<string, Record<string, unknown>>([
            [nameOf(ACCOUNT_KEY), ACCOUNT],
            [nameOf(FAVORITE_KEY), FAVORITE],
            [nameOf(RECENT_KEY), RECENT],
            [nameOf(POSITION_KEY), POSITION],
        ]);
        const gone: BackupItemKey = {
            kind: 'position',
            key: k(ACCOUNT_ID, 'vod', '102'),
        };
        const noPlace: BackupItemKey = { kind: 'favorite', key: 'no-parts' };
        const places = new Map<string, BackupRemotePlace>([
            [
                backupPath(FAVORITE_KEY) as string,
                { deleted: false, v: withoutNulls(FAVORITE) },
            ],
            [backupPath(RECENT_KEY) as string, { deleted: true }],
            [
                backupPath(POSITION_KEY) as string,
                { deleted: false, v: { ...POSITION, position_seconds: 10 } },
            ],
        ]);
        const reads: string[] = [];

        const out = backupItemsToResend({
            places,
            keys: [
                ACCOUNT_KEY,
                FAVORITE_KEY,
                RECENT_KEY,
                POSITION_KEY,
                gone,
                noPlace,
            ],
            readItem: (item) => {
                reads.push(nameOf(item));
                return rows.get(nameOf(item)) ?? null;
            },
        });

        expect(out).toEqual([ACCOUNT_KEY, POSITION_KEY]);
        // A deletion is never even read, nor a key the sender cannot place.
        expect(reads).toEqual([
            nameOf(ACCOUNT_KEY),
            nameOf(FAVORITE_KEY),
            nameOf(POSITION_KEY),
            nameOf(gone),
        ]);
    });

    it("a category its twin gave this account is never sent again as this PC's choice; this PC's own choice still is (C406 B)", () => {
        // 3R-CATEGORIES-FR-CACHEES (C406 B): the read-back gave TWIN_ID the
        // places ACCOUNT_ID holds (`shareCategoryPlaces`), none of its own;
        // sent again from here they were dated now, and once ACCOUNT_ID was
        // deleted the newest of the provider (Hugo's account added again,
        // 7 Dec 2026 at 20:16: 45 hidden).
        const TWIN_ID = 'acc-2';
        const ELSEWHERE_ID = 'acc-3';
        const categoryOf = (accountId: string, id: number): BackupItemKey => ({
            kind: 'category',
            key: k(accountId, 'movies', String(id)),
        });
        const hidden = (id: number): Record<string, unknown> => ({
            type: 'movies',
            xtream_id: id,
            hidden: 1,
        });
        const accountPlace = (
            accountId: string,
            value: Record<string, unknown>
        ): [string, BackupRemotePlace] => [
            backupPath({ kind: 'account', key: accountId }) as string,
            { deleted: false, v: withoutNulls(value) },
        ];
        const categoryPlace = (
            id: number,
            place: BackupRemotePlace
        ): [string, BackupRemotePlace] => [
            backupPath(categoryOf(ACCOUNT_ID, id)) as string,
            place,
        ];
        const held = categoryOf(TWIN_ID, 7);
        const ownChoice = categoryOf(TWIN_ID, 8);
        const twinPlaceDeleted = categoryOf(TWIN_ID, 9);
        const otherProvider = categoryOf(ELSEWHERE_ID, 7);
        const places = new Map<string, BackupRemotePlace>([
            accountPlace(ACCOUNT_ID, ACCOUNT),
            accountPlace(TWIN_ID, { ...ACCOUNT, name: 'Compte 2' }),
            accountPlace(ELSEWHERE_ID, {
                ...ACCOUNT,
                serverUrl: 'http://ailleurs.example',
            }),
            categoryPlace(7, { deleted: false, v: hidden(7) }),
            categoryPlace(8, { deleted: false, v: hidden(8) }),
            categoryPlace(9, { deleted: true }),
        ]);
        const rows = new Map<string, Record<string, unknown>>([
            [nameOf(held), hidden(7)],
            [nameOf(ownChoice), { ...hidden(8), hidden: 0 }],
            [nameOf(twinPlaceDeleted), hidden(9)],
            [nameOf(otherProvider), hidden(7)],
        ]);

        const out = backupItemsToResend({
            places,
            keys: [held, ownChoice, twinPlaceDeleted, otherProvider],
            readItem: (item) => rows.get(nameOf(item)) ?? null,
        });

        // Held alike by its twin: nothing. Shown here, hidden by the twin:
        // this PC's choice. The twin's place deleted, or another provider's
        // account: no twin holds it.
        expect(out).toEqual([ownChoice, twinPlaceDeleted, otherProvider]);
    });
});

describe('the check at each start, against the fake Firebase (3R-FIREBASE)', () => {
    let fake: FakeFirebase;
    let session: FirebaseSession;
    let key: Buffer;
    let config: BackupConfig;
    let runners: FirebaseBackupRunner[];
    let logs: string[];

    const patches = (): number =>
        fake.requests.filter((request) => request.method === 'PATCH').length;

    /** An item's place in the fake, from its root. */
    const at = (item: BackupItemKey): string[] => [
        'users',
        session.uid,
        ...(backupPath(item) as string).split('/'),
    ];

    /** What Firebase holds at an item's place, as plain JSON. */
    const held = (item: BackupItemKey): Record<string, unknown> | undefined => {
        let node: unknown = fake.snapshot();
        for (const part of at(item)) {
            node = (node as Record<string, unknown> | null | undefined)?.[part];
        }
        return node === undefined || node === null
            ? undefined
            : (JSON.parse(JSON.stringify(node)) as Record<string, unknown>);
    };

    const make = (
        base: MemoryBase,
        statuses: BackupRunnerStatus[],
        overrides: Partial<BackupRunnerDeps> = {}
    ): FirebaseBackupRunner => {
        const runner = new FirebaseBackupRunner({
            config: {
                read: () => config,
                saveSession: (next) => {
                    config = { ...config, session: next };
                },
            },
            createClient: () => new FirebaseRestClient(fake.config),
            readMarks: base.readMarks,
            readItem: base.readItem,
            clearMarks: (marks) => marks.forEach(base.clearMark),
            localAccountIds: base.localAccountIds,
            apply: base.apply,
            verify: base.verify,
            intervalMs: 10,
            // No second read-back during a case: a failure stays as it is.
            retryFirstMs: 60_000,
            retryMaxMs: 60_000,
            flushLimitMs: 2_000,
            log: (message) => logs.push(message),
            onStatus: (status) => statuses.push(status),
            ...overrides,
        });
        runners.push(runner);
        return runner;
    };

    /** One start of the app — read-back, check, first send —, then closed: its PATCHes. */
    const open = async (
        base: MemoryBase,
        overrides: Partial<BackupRunnerDeps> = {}
    ): Promise<number> => {
        const before = patches();
        const statuses: BackupRunnerStatus[] = [];
        const runner = make(base, statuses, overrides);
        await runner.start();
        await waitFor(
            () =>
                statuses.some((status) => status.state === 'sending') &&
                runner.status().state === 'ready'
        );
        expect(runner.status().lastError).toBeNull();
        runner.stop();
        return patches() - before;
    };

    /** A PC with one item of each kind, all sent by a first start. */
    const sentOnce = async (): Promise<MemoryBase> => {
        const base = new MemoryBase();
        base.put(ACCOUNT_KEY, ACCOUNT);
        base.put(FAVORITE_KEY, FAVORITE);
        base.put(RECENT_KEY, RECENT);
        base.put(POSITION_KEY, POSITION);
        expect(await open(base)).toBe(1);
        // Firebase was empty: the four were missing, their marks waited already.
        expect(base.checks).toEqual([0]);
        expect(base.marks.size).toBe(0);
        return base;
    };

    beforeEach(async () => {
        fake = await startFakeFirebase();
        const client = new FirebaseRestClient(fake.config);
        session = await client.signUp('hugo@example.test', 'Tres-Secret-42');
        key = randomBytes(32);
        runners = [];
        logs = [];
        config = {
            settings: {
                apiKey: fake.config.apiKey,
                databaseUrl: fake.config.databaseUrl,
                email: 'hugo@example.test',
                deviceId: 'pc-1',
            },
            session,
            key,
        };
    });

    afterEach(async () => {
        for (const runner of runners) runner.stop();
        await fake.close();
    });

    it("two starts in a row: the second marks nothing and sends nothing — the PC's nulls and Firebase's missing fields alike", async () => {
        const base = await sentOnce();

        expect(await open(base)).toBe(0);
        expect(base.checks).toEqual([0, 0]);
        expect(base.marks.size).toBe(0);
        expect(logs).toEqual([]);
        // The read-back found them unchanged: the PC keeps its own rows.
        expect(base.readItem(FAVORITE_KEY)).toEqual(FAVORITE);
    });

    it('an item erased in the console (or never arrived) is sent again at the next start — each kind, the account sealed', async () => {
        const base = await sentOnce();
        for (const item of [
            ACCOUNT_KEY,
            FAVORITE_KEY,
            RECENT_KEY,
            POSITION_KEY,
        ])
            fake.seed(at(item), null);
        expect(held(FAVORITE_KEY)).toBeUndefined();

        expect(await open(base)).toBe(1);

        expect(base.checks).toEqual([0, 4]);
        expect(base.marks.size).toBe(0);
        expect(logs).toEqual([
            'Firebase backup: 4 item(s) missing or different in Firebase',
        ]);
        expect(held(FAVORITE_KEY)).toEqual({
            v: withoutNulls(FAVORITE),
            at: expect.any(Number),
            by: 'pc-1',
        });
        expect(held(RECENT_KEY)?.['v']).toEqual(withoutNulls(RECENT));
        expect(held(POSITION_KEY)?.['v']).toEqual(withoutNulls(POSITION));
        const account = held(ACCOUNT_KEY);
        expect(JSON.stringify(account)).not.toContain('secret');
        expect(
            openSealed(account?.['v'], key, backupPath(ACCOUNT_KEY) as string)
        ).toEqual({ ...ACCOUNT, id: ACCOUNT_ID });

        // And the start after: nothing more.
        expect(await open(base)).toBe(0);
        expect(base.checks).toEqual([0, 4, 0]);
    });

    it('the password lost: a new account of the same project gets everything of this PC, opened by the new password alone; the old one stays as it was', async () => {
        // Hugo, 29 Dec 2026 at 15:41: « je veux me co a firebase sur mon tel
        // mais je ne connais plus mon mdp ».
        const base = await sentOnce();
        const branchOf = (uid: string): string =>
            JSON.stringify(
                (fake.snapshot() as { users: Record<string, unknown> }).users[
                    uid
                ]
            );
        const oldUid = session.uid;
        const oldBranch = branchOf(oldUid);
        const email = 'hugo.neuf@example.test';
        const password = 'Nouveau-Secret-7';
        const client = new FirebaseRestClient(fake.config);
        const signUp = await client.signUp(email, password);
        const made = await obtainBackupKey({
            client,
            session: signUp,
            password,
            deriveKey: quickKey,
            newParams: quick,
        });
        expect(made.created).toBe(true);
        session = made.session;
        key = made.key;
        config = {
            settings: {
                apiKey: fake.config.apiKey,
                databaseUrl: fake.config.databaseUrl,
                email,
                deviceId: 'pc-1',
            },
            session,
            key,
        };

        expect(await open(base)).toBe(1);

        expect(session.uid).not.toBe(oldUid);
        expect(base.checks).toEqual([0, 4]);
        expect(base.marks.size).toBe(0);
        expect(held(FAVORITE_KEY)?.['v']).toEqual(withoutNulls(FAVORITE));
        expect(held(RECENT_KEY)?.['v']).toEqual(withoutNulls(RECENT));
        expect(held(POSITION_KEY)?.['v']).toEqual(withoutNulls(POSITION));
        // Another device: the e-mail and the new password, nothing else.
        const phone = await obtainBackupKey({
            client,
            session: await client.signIn(email, password),
            password,
            deriveKey: quickKey,
        });
        expect(phone.created).toBe(false);
        expect(
            openSealed(
                held(ACCOUNT_KEY)?.['v'],
                phone.key,
                backupPath(ACCOUNT_KEY) as string
            )
        ).toEqual({ ...ACCOUNT, id: ACCOUNT_ID });
        expect(branchOf(oldUid)).toBe(oldBranch);
    });

    it("a place held otherwise — a value the read-back refuses, an unreadable one — gets the PC's value back", async () => {
        const base = await sentOnce();
        // Another PC's position, for the wrong title: the read-back cannot take it.
        fake.seed(at(POSITION_KEY), {
            v: {
                ...withoutNulls(POSITION),
                content_xtream_id: 999,
                position_seconds: 5,
            },
            at: Date.now() + 60_000,
            by: 'pc-2',
        });
        base.refused.add(nameOf(POSITION_KEY));
        // A favorite whose value is not an object.
        fake.seed(at(FAVORITE_KEY), { v: 'abîmé', at: 5, by: 'pc-2' });

        expect(await open(base)).toBe(1);

        expect(base.checks).toEqual([0, 2]);
        expect(held(POSITION_KEY)).toEqual({
            v: withoutNulls(POSITION),
            at: expect.any(Number),
            by: 'pc-1',
        });
        expect(held(FAVORITE_KEY)?.['v']).toEqual(withoutNulls(FAVORITE));
        expect(base.readItem(POSITION_KEY)).toEqual(POSITION);
    });

    it('an account is compared opened: sealed again with a fresh iv, nothing leaves; held otherwise, it is sent again', async () => {
        const base = await sentOnce();
        const path = backupPath(ACCOUNT_KEY) as string;
        const first = held(ACCOUNT_KEY) as { v: unknown; at: number };
        const again = seal({ ...ACCOUNT, id: ACCOUNT_ID }, key, path);
        expect(again).not.toEqual(first.v);
        fake.seed(at(ACCOUNT_KEY), { v: again, at: first.at, by: 'pc-2' });

        expect(await open(base)).toBe(0);
        expect(base.checks).toEqual([0, 0]);

        const other = seal(
            { ...ACCOUNT, name: 'Autre', id: ACCOUNT_ID },
            key,
            path
        );
        fake.seed(at(ACCOUNT_KEY), { v: other, at: first.at, by: 'pc-2' });
        base.refused.add(nameOf(ACCOUNT_KEY));

        expect(await open(base)).toBe(1);
        expect(base.checks).toEqual([0, 0, 1]);
        expect(openSealed(held(ACCOUNT_KEY)?.['v'], key, path)).toEqual({
            ...ACCOUNT,
            id: ACCOUNT_ID,
        });
    });

    it('a mark waiting is never touched — a put keeps its seq, a delete stays a delete — and the check comes before the first send', async () => {
        const base = await sentOnce();
        // Changed on the PC since the last send: its mark waits.
        base.put(POSITION_KEY, { ...POSITION, position_seconds: 1500 });
        // A delete waiting for an item the PC still lists, held otherwise.
        base.put(
            FAVORITE_KEY,
            { ...FAVORITE, title: 'Alien, le 8e passager' },
            false
        );
        base.mark(FAVORITE_KEY, 'delete');
        const waiting = base.readMarks(10);
        let seen: BackupMark[] = [];

        const sent = await open(base, {
            verify: (places) => {
                const added = base.verify(places);
                seen = base.readMarks(10);
                return added;
            },
        });

        expect(seen).toEqual(waiting);
        expect(seen.map((mark) => mark.op)).toEqual(['put', 'delete']);
        expect(base.checks).toEqual([0, 0]);
        expect(sent).toBe(1);
        expect(held(POSITION_KEY)?.['v']).toMatchObject({
            position_seconds: 1500,
        });
        expect(held(FAVORITE_KEY)).toEqual({
            deleted: true,
            at: expect.any(Number),
            by: 'pc-1',
        });
    });

    it('a deletion in Firebase is never sent back, even one the read-back could not apply', async () => {
        const base = await sentOnce();
        fake.seed(at(FAVORITE_KEY), {
            deleted: true,
            at: Date.now() + 60_000,
            by: 'pc-2',
        });
        base.refused.add(nameOf(FAVORITE_KEY));

        expect(await open(base)).toBe(0);

        expect(base.checks).toEqual([0, 0]);
        expect(held(FAVORITE_KEY)).toMatchObject({ deleted: true, by: 'pc-2' });
        expect(base.readItem(FAVORITE_KEY)).toEqual(FAVORITE);
    });

    it('a read-back that fails marks nothing: Firebase out of reach, Firebase refusing, a wrong key', async () => {
        const base = await sentOnce();
        // What a check would put back, if one ran.
        fake.seed(at(POSITION_KEY), null);

        fake.setOffline(true);
        const offline = make(base, []);
        await offline.start();
        expect(offline.status()).toMatchObject({
            state: 'restoring',
            lastError: 'offline',
        });
        offline.stop();
        fake.setOffline(false);

        fake.failNext(503);
        const down = make(base, []);
        await down.start();
        expect(down.status()).toMatchObject({
            state: 'restoring',
            lastError: 'server',
        });
        down.stop();

        config = { ...config, key: randomBytes(32) };
        const wrongKey = make(base, []);
        await wrongKey.start();
        expect(wrongKey.status().state).toBe('needs-backup-key');
        wrongKey.stop();

        expect(base.checks).toEqual([0]);
        expect(base.marks.size).toBe(0);
        expect(held(POSITION_KEY)).toBeUndefined();
    });

    it('stopped during the read-back (« Se déconnecter », the app closing): nothing is marked, nothing leaves', async () => {
        const base = await sentOnce();
        fake.seed(at(POSITION_KEY), null);
        let stoppedDuringRead = false;
        const engine = make(base, [], {
            createClient: () => {
                const real = new FirebaseRestClient(fake.config);
                return {
                    // The stop lands while the last branch's answer comes back.
                    read: async (...args: Parameters<typeof real.read>) => {
                        const reply = await real.read(...args);
                        if (args[1][args[1].length - 1] === 'positions') {
                            engine.stop();
                            stoppedDuringRead = true;
                        }
                        return reply;
                    },
                    update: real.update.bind(real),
                } as Pick<FirebaseRestClient, 'read' | 'update'>;
            },
        });
        const before = patches();

        await engine.start();
        await pause(80);

        expect(stoppedDuringRead).toBe(true);
        expect(base.checks).toEqual([0]);
        expect(base.marks.size).toBe(0);
        expect(patches()).toBe(before);
    });

    it('the read-back hands over each readable place once its apply went well — never after a failed read or a failed apply', async () => {
        const base = await sentOnce();
        fake.seed(at(RECENT_KEY), {
            deleted: true,
            at: Date.now(),
            by: 'pc-2',
        });
        fake.seed(at(FAVORITE_KEY), { v: 'abîmé', at: 5, by: 'pc-2' });
        // An account another device deleted, that this PC never had: its
        // trace is handed over too, so the check never sends it back.
        const goneAccount: BackupItemKey = { kind: 'account', key: 'p-gone' };
        fake.seed(at(goneAccount), { deleted: true, at: 7, by: 'pc-2' });
        const seen: BackupRemotePlaces[] = [];
        const run = (over: Partial<BackupRestoreDeps> = {}) =>
            restoreBackup({
                client: new FirebaseRestClient(fake.config),
                session,
                key,
                localAccountIds: base.localAccountIds,
                apply: base.apply,
                onPlaces: (places) => seen.push(places),
                ...over,
            });

        expect((await run()).error).toBeNull();
        expect(seen).toHaveLength(1);
        const places = seen[0];
        const path = (item: BackupItemKey): string =>
            backupPath(item) as string;
        // The unreadable favorite has no place: the check sends it again.
        expect([...places.keys()].sort()).toEqual(
            [ACCOUNT_KEY, goneAccount, RECENT_KEY, POSITION_KEY]
                .map(path)
                .sort()
        );
        expect(places.get(path(goneAccount))).toEqual({ deleted: true });
        // The account opened, without its id (as `readBackupItem` reads it).
        expect(places.get(path(ACCOUNT_KEY))).toEqual({
            deleted: false,
            v: ACCOUNT,
        });
        expect(places.get(path(RECENT_KEY))).toEqual({ deleted: true });
        expect(places.get(path(POSITION_KEY))).toEqual({
            deleted: false,
            v: withoutNulls(POSITION),
        });

        fake.setOffline(true);
        expect((await run()).error).toBe('offline');
        fake.setOffline(false);
        expect((await run({ key: randomBytes(32) })).error).toBe('unreadable');
        const busy = await run({
            apply: () => {
                throw new Error('the base is busy');
            },
            onLocalError: () => undefined,
        });
        expect(busy.error).toBe('local');
        expect(seen).toHaveLength(1);
    });
});

const ROOT = resolve(__dirname, '../../../../../..');
const DATABASE_LIB = resolve(ROOT, 'libs/shared/database/src/lib');
const OUT_MARK = '@@backup-verify-out@@';

/**
 * A script on SQLite with the app's tables, through `backupBaseOf`, as the
 * app runs it (better-sqlite3 is built for Electron: Electron runs as node,
 * as in `backup-outbox.spec.ts`). Its `out` comes back as JSON.
 */
function runOnSqlite<T>(body: string): T {
    const url = (file: string) => JSON.stringify(pathToFileURL(file).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url(resolve(DATABASE_LIB, 'connection.ts'))});
        const outbox = await import(${url(resolve(DATABASE_LIB, 'backup-outbox.ts'))});
        const { backupBaseOf } = await import(${url(resolve(__dirname, 'backup-base.ts'))});
        const { backupPath } = await import(${url(resolve(__dirname, 'backup-sender.ts'))});
        console.log = () => undefined;
        console.warn = () => undefined;
        const sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')");
        sqlite.exec("INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (1, 'p1', 'Films', 'movies', 1), (2, 'p1', 'Séries', 'series', 2)");
        const title = sqlite.prepare('INSERT INTO content (id, category_id, title, xtream_id, type, added) VALUES (?, ?, ?, ?, ?, ?)');
        title.run(1, 1, 'Alien', 101, 'movie', '1700000000');
        title.run(2, 2, 'Dark', 202, 'series', '1700000000');
        outbox.ensureBackupOutbox(sqlite);
        const S = String.fromCharCode(31);
        const item = (kind, ...parts) => ({ kind, key: parts.join(S) });
        const marks = () => outbox.readBackupMarks(sqlite).map((m) => [m.kind, outbox.backupKeyParts(m.key).join('|'), m.op, m.seq]);
        const out = {};
        ${body}
        process.stdout.write('${OUT_MARK}' + JSON.stringify(out));
    `;
    const text = execFileSync(
        createRequire(__filename)('electron') as string,
        ['--import', 'tsx', '--eval', script],
        {
            cwd: ROOT,
            encoding: 'utf8',
            timeout: 30_000,
            env: {
                ...process.env,
                ELECTRON_RUN_AS_NODE: '1',
                TSX_TSCONFIG_PATH: resolve(ROOT, 'tsconfig.base.json'),
            },
        }
    );
    return JSON.parse(text.slice(text.lastIndexOf(OUT_MARK) + OUT_MARK.length));
}

describe("backupBaseOf's check on SQLite (3R-FIREBASE)", () => {
    it('nothing when Firebase holds it all; then the missing and the different get a put — never a waiting mark, never a deletion', () => {
        type Mark = [string, string, string, number];
        const out = runOnSqlite<{
            same: number;
            sameMarks: Mark[];
            waiting: Mark[];
            added: number;
            after: Mark[];
            again: number;
            afterAgain: Mark[];
        }>(`
            sqlite.prepare("INSERT INTO favorites (playlist_id, xtream_id, type, title) VALUES ('p1', 101, 'movie', 'Alien')").run();
            sqlite.prepare("INSERT INTO playback_positions (playlist_id, content_xtream_id, content_type, position_seconds, duration_seconds) VALUES ('p1', 101, 'vod', 300, 7000)").run();
            sqlite.exec("INSERT INTO recently_viewed (content_id, playlist_id, viewed_at) VALUES (2, 'p1', '2026-12-01 02:00:00')");
            const base = backupBaseOf(sqlite);
            // Everything sent: Firebase holds each value as the sender wrote it,
            // without its nulls (an account is sealed whole: its nulls stay).
            const kept = (value) => JSON.parse(JSON.stringify(value, (name, v) => (v === null ? undefined : v)));
            const places = new Map();
            for (const mark of base.readMarks(500)) {
                const value = base.readItem(mark);
                places.set(backupPath(mark), { deleted: false, v: mark.kind === 'account' ? value : kept(value) });
                base.clearMarks([mark]);
            }
            out.same = base.verify(places);
            out.sameMarks = marks();
            const favorite = item('favorite', 'p1', 'movie', '101');
            const recent = item('recent', 'p1', 'series', '202');
            const position = item('position', 'p1', 'vod', '101');
            // Erased in the console; held otherwise; deleted by another device.
            places.delete(backupPath(favorite));
            places.set(backupPath(position), { deleted: false, v: { ...places.get(backupPath(position)).v, position_seconds: 12 } });
            places.set(backupPath(recent), { deleted: true });
            // Changed on this PC since: its mark waits, held otherwise in Firebase too.
            sqlite.exec("UPDATE playlists SET name = 'Compte 1 bis' WHERE id = 'p1'");
            out.waiting = marks();
            out.added = base.verify(places);
            out.after = marks();
            out.again = base.verify(places);
            out.afterAgain = marks();
        `);

        expect(out.same).toBe(0);
        expect(out.sameMarks).toEqual([]);
        expect(out.waiting).toEqual([
            ['account', 'p1', 'put', expect.any(Number)],
        ]);
        expect(out.added).toBe(2);
        expect(out.after).toEqual([
            out.waiting[0],
            ['favorite', 'p1|movie|101', 'put', expect.any(Number)],
            ['position', 'p1|vod|101', 'put', expect.any(Number)],
        ]);
        expect(out.again).toBe(0);
        expect(out.afterAgain).toEqual(out.after);
    });
});
