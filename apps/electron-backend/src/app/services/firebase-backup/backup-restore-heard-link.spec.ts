import { randomBytes } from 'node:crypto';
import type {
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { seal } from './backup-crypto';
import { restoreBackup } from './backup-restore';
import type { BackupRestoreDeps } from './backup-restore';
import { hashedSegment, sendBackupMarks } from './backup-sender';
import type { BackupSenderDeps } from './backup-sender';
import type { FirebaseSession } from './firebase-rest-client';

/**
 * 3R-FIREBASE-REPRISE-FOURNISSEUR (C347 b): PC 1 deletes the account « s »;
 * what it sent — its titles under its hashed id, the account's deletion, its
 * link — is read back on PC 2, which never had it. The link ties the titles
 * (only) to the old id, for `takeHeardThroughLink` (`backup-kind-heard-link.spec.ts`
 * runs that part on SQLite). Never the server or the user name to Google.
 */

const SEP = String.fromCharCode(0x1f);
const k = (...parts: string[]): string => parts.join(SEP);
const KEY = randomBytes(32);
const PROVIDER = `provider.test:8080${SEP}hugo-user`;
const SESSION: FirebaseSession = {
    uid: 'uid-hugo',
    email: 'hugo@example.test',
    idToken: 'id-token',
    refreshToken: 'refresh-token',
    expiresAt: Date.now() + 3600 * 1000,
};
const NONE: BackupRestoreResult = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};
const HEARD_1 = {
    type: 'movie',
    xtream_id: 1,
    f: 1,
    v: 'french',
    n: 'FR - Heat (1995)',
    t: 10,
};
const HEARD_3 = {
    type: 'series',
    xtream_id: 3,
    f: 0,
    v: 'unknown',
    n: 'EN - Breaking Bad',
    t: 30,
};

type Tree = Record<string, unknown>;

/** Firebase, in memory: each PATCH's paths written into one tree. */
function fakeFirebase() {
    const tree: Tree = {};
    const patches: Readonly<Record<string, unknown>>[] = [];
    const update: BackupSenderDeps['client']['update'] = (
        session,
        base,
        changes
    ) => {
        expect(base).toEqual(['users', session.uid]);
        patches.push(changes);
        for (const path of Object.keys(changes)) {
            const segments = path.split('/');
            let node = tree;
            for (const segment of segments.slice(0, -1)) {
                const next = node[segment];
                node[segment] =
                    typeof next === 'object' && next !== null ? next : {};
                node = node[segment] as Tree;
            }
            node[segments[segments.length - 1]] = changes[path];
        }
        return Promise.resolve(session);
    };
    const read: BackupRestoreDeps['client']['read'] = <T = unknown>(
        session: FirebaseSession,
        path: readonly string[]
    ) =>
        Promise.resolve({
            value: (tree[path[2]] ?? null) as T | null,
            session,
        });
    return { tree, patches, update, read };
}

/** PC 1's outbox once « s » is deleted: what is left to send, oldest first. */
async function sendFromPc1(firebase: ReturnType<typeof fakeFirebase>) {
    let marks: BackupMark[] = [
        {
            kind: 'heard',
            key: k('old-a', 'movie', '1'),
            op: 'put',
            changedAt: 100,
            seq: 1,
        },
        {
            kind: 'heard',
            key: k('old-a', 'series', '3'),
            op: 'put',
            changedAt: 101,
            seq: 2,
        },
        {
            kind: 'favorite',
            key: k('old-a', 'movie', '1'),
            op: 'put',
            changedAt: 102,
            seq: 3,
        },
        { kind: 'account', key: 'new-b', op: 'put', changedAt: 103, seq: 4 },
        { kind: 'account', key: 'old-a', op: 'delete', changedAt: 500, seq: 5 },
        { kind: 'heard-link', key: 'old-a', op: 'put', changedAt: 500, seq: 6 },
    ];
    const values: Record<string, Record<string, unknown>> = {
        [`heard:${k('old-a', 'movie', '1')}`]: HEARD_1,
        [`heard:${k('old-a', 'series', '3')}`]: HEARD_3,
        [`favorite:${k('old-a', 'movie', '1')}`]: {
            type: 'movie',
            xtream_id: 1,
            title: 'Heat',
        },
        'account:new-b': {
            name: 's',
            serverUrl: 'http://Provider.Test:8080/',
            username: 'hugo-user',
        },
        'heard-link:old-a': { p: PROVIDER },
    };
    const result = await sendBackupMarks({
        client: { update: firebase.update },
        session: SESSION,
        key: KEY,
        deviceId: 'pc-1',
        readMarks: (limit) => marks.slice(0, limit),
        readItem: (mark) => values[`${mark.kind}:${mark.key}`] ?? null,
        clearMarks: (sent) => {
            const gone = sent.map((mark) => mark.seq);
            marks = marks.filter((one) => !gone.includes(one.seq));
        },
    });
    expect(result.error).toBeNull();
    expect(marks).toEqual([]);
}

function restoreOnPc2(
    firebase: ReturnType<typeof fakeFirebase>,
    localAccountIds: readonly string[]
) {
    const calls: RemoteBackupItem[][] = [];
    const deps: BackupRestoreDeps = {
        client: { read: firebase.read },
        session: SESSION,
        key: KEY,
        localAccountIds: () => localAccountIds,
        apply: (items) => {
            calls.push([...items]);
            return { ...NONE, applied: items.length };
        },
    };
    return { calls, run: () => restoreBackup(deps) };
}

const keysOf = (items: readonly RemoteBackupItem[], kind: string): string[] =>
    items
        .filter((item) => item.kind === kind)
        .map((item) => item.key.split(SEP).join('/'))
        .sort();

describe('the link of an account deleted, through Firebase (C347 b)', () => {
    it('leaves sealed at the hashed old id; nothing sent names the server or the user', async () => {
        const firebase = fakeFirebase();
        await sendFromPc1(firebase);
        expect(JSON.stringify(firebase.patches)).not.toMatch(
            /provider\.test|hugo-user/i
        );
        const links = firebase.tree['heard-links'] as Tree;
        expect(Object.keys(links)).toEqual([hashedSegment('old-a')]);
        expect(JSON.stringify(links)).not.toContain('old-a');
    });

    it('ties the titles under the old id to it on a PC that never had it; its favourites stay deleted', async () => {
        const firebase = fakeFirebase();
        await sendFromPc1(firebase);
        const pc2 = restoreOnPc2(firebase, []);
        const outcome = await pc2.run();
        expect(outcome.error).toBeNull();
        const items = pc2.calls[0];
        expect(keysOf(items, 'heard')).toEqual([
            'old-a/movie/1',
            'old-a/series/3',
        ]);
        expect(items.find((item) => item.kind === 'heard-link')).toEqual({
            kind: 'heard-link',
            key: 'old-a',
            at: expect.any(Number),
            value: { p: PROVIDER },
        });
        expect(
            items.find(
                (item) =>
                    item.key === k('old-a', 'movie', '1') &&
                    item.kind === 'heard'
            )?.value
        ).toEqual(HEARD_1);
        // The favourite of the account deleted: older than its deletion, ignored as before.
        expect(keysOf(items, 'favorite')).toEqual([]);
        expect(outcome.ignored).toBe(1);
        expect(outcome.waiting).toBe(0);
    });

    it('without its link the titles of an account deleted stay ignored, as before', async () => {
        const firebase = fakeFirebase();
        await sendFromPc1(firebase);
        delete firebase.tree['heard-links'];
        const pc2 = restoreOnPc2(firebase, []);
        const outcome = await pc2.run();
        expect(keysOf(pc2.calls[0], 'heard')).toEqual([]);
        expect(outcome.ignored).toBe(3);
    });

    it('a link sealed with another key fails alone: its titles are not tied, the rest goes through', async () => {
        const firebase = fakeFirebase();
        await sendFromPc1(firebase);
        const links = firebase.tree['heard-links'] as Tree;
        const place = hashedSegment('old-z');
        links[place] = {
            v: seal(
                { id: 'old-z', p: PROVIDER },
                randomBytes(32),
                `heard-links/${place}`
            ),
            at: 600,
            by: 'pc-9',
        };
        (firebase.tree['heard'] as Tree)[hashedSegment('old-z')] = {
            movie: {
                '9': { v: { ...HEARD_1, xtream_id: 9 }, at: 50, by: 'pc-9' },
            },
        };
        const pc2 = restoreOnPc2(firebase, []);
        const outcome = await pc2.run();
        expect(outcome.error).toBeNull();
        expect(outcome.failed).toBe(1);
        expect(keysOf(pc2.calls[0], 'heard')).toEqual([
            'old-a/movie/1',
            'old-a/series/3',
        ]);
        expect(keysOf(pc2.calls[0], 'heard-link')).toEqual(['old-a']);
    });

    it('the account restored with its own id keeps its titles and its favourites, as before', async () => {
        const firebase = fakeFirebase();
        await sendFromPc1(firebase);
        const pc2 = restoreOnPc2(firebase, ['old-a']);
        await pc2.run();
        expect(keysOf(pc2.calls[0], 'heard')).toEqual([
            'old-a/movie/1',
            'old-a/series/3',
        ]);
        expect(keysOf(pc2.calls[0], 'favorite')).toEqual(['old-a/movie/1']);
        expect(
            pc2.calls[0].find(
                (item) => item.kind === 'account' && item.key === 'old-a'
            )?.deleted
        ).toBe(true);
    });
});
