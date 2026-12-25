import type {
    BackupKind,
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { randomBytes } from 'node:crypto';
import {
    openSealed,
    seal,
    SEAL_DEFLATE_FROM_BYTES,
    SEAL_PART_CHARS,
} from './backup-crypto';
import { restoreBackup } from './backup-restore';
import type { BackupRestoreDeps } from './backup-restore';
import { accountSegment, sendBackupMarks } from './backup-sender';
import { FirebaseRestClient } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';
import { startFakeFirebase } from './testing/fake-firebase';

/**
 * 3R-FIREBASE-M3U-TROP-GROSSE-F4: an M3U account holds its whole list in its
 * `payload` (`app-playlist-codec.ts`), sealed at its place. Firebase keeps a
 * string of 10 MiB at most (its limits page; Google's emulator, 21 Dec.
 * 2026: 10 485 760 bytes written, one more refused — the fake Firebase does
 * the same). Measured that day: 10 000 channels seal to 11.98 MB, refused,
 * and the send stopped there at each try — everything after it waited for
 * ever. Now a big value is deflated (÷ 10.4 on an M3U), and what stays past
 * 8 MiB goes in parts at the same place: it goes, and it comes back whole.
 */

const SEP = String.fromCharCode(0x1f);
const ACCOUNT_ID = 'http://m3u.example/get.php?username=hugo&password=secret';
const FIREBASE_STRING_BYTES = 10 * 1024 * 1024;

/** An M3U list as `createPlaylistObject` keeps it: each item with its `raw`. */
function m3uAccount(channels: number): Record<string, unknown> {
    const items = [];
    for (let i = 0; i < channels; i++) {
        const name = `FR| Titre du programme ${i} (2024)`;
        const logo = `http://m3u.example:8080/images/${i.toString(16).padStart(12, '0')}.jpg`;
        const url = `http://m3u.example:8080/movie/hugo/secret/${100000 + i}.mkv`;
        const raw = `#EXTINF:-1 tvg-id="film${i}.fr" tvg-name="${name}" tvg-logo="${logo}" group-title="VOD| FILMS ${i % 120}",${name}\n${url}`;
        items.push({
            name,
            tvg: { id: `film${i}.fr`, name, url: '', logo, rec: '' },
            group: { title: `VOD| FILMS ${i % 120}` },
            http: { referrer: '', 'user-agent': '' },
            url,
            raw,
            timeshift: '',
            catchup: { type: '', days: '', source: '' },
            id: `${i.toString(16).padStart(8, '0')}-4a5b-4c6d-8e9f-0a1b2c3d4e5f`,
        });
    }
    const playlist = {
        _id: ACCOUNT_ID,
        title: 'Ma liste',
        count: channels,
        playlist: { header: { attrs: {}, raw: '#EXTM3U' }, items },
        favorites: [],
        autoRefresh: false,
    };
    return {
        name: 'Ma liste',
        type: 'm3u',
        url: ACCOUNT_ID,
        autoRefresh: 0,
        payload: JSON.stringify(playlist),
    };
}

const FAVORITE = {
    type: 'live',
    xtream_id: 7,
    title: 'TF1',
    poster_url: null,
    backdrop_url: null,
    tmdb_id: null,
    release_year: null,
    original_title: null,
    identity_conflict: 0,
    added_at: '2026-12-21 00:30:00',
    position: 0,
};

const NONE: BackupRestoreResult = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};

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
        this.seq += 1;
        this.marks.set(`${kind}|${key}`, {
            kind,
            key,
            op: 'put',
            changedAt: at,
            seq: this.seq,
        });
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
}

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

const send = () =>
    sendBackupMarks({
        client,
        session,
        key: KEY,
        deviceId: 'pc-1',
        readMarks: outbox.readMarks,
        readItem: outbox.readItem,
        clearMarks: (marks) => marks.forEach(outbox.clearMark),
    });

async function restored(): Promise<RemoteBackupItem[]> {
    const calls: RemoteBackupItem[][] = [];
    const deps: BackupRestoreDeps = {
        client,
        session,
        key: KEY,
        localAccountIds: () => [],
        apply: (items) => {
            calls.push([...items]);
            return { ...NONE, applied: items.length };
        },
    };
    const outcome = await restoreBackup(deps);
    expect(outcome.error).toBeNull();
    return calls.flat();
}

/** The sealed value at the account's place in the fake Firebase. */
function sealedAt(): Record<string, unknown> {
    const tree = fake.snapshot() as {
        users: Record<
            string,
            { accounts: Record<string, { v: Record<string, unknown> }> }
        >;
    };
    return tree.users[session.uid].accounts[accountSegment(ACCOUNT_ID)].v;
}

describe('a big M3U account in the backup (3R-FIREBASE-M3U-TROP-GROSSE-F4)', () => {
    it('goes, and what follows it goes too: 12 000 channels, past what Firebase keeps in one string', async () => {
        const account = m3uAccount(12000);
        // As it was sealed until now: one string past Firebase's bound.
        const asBefore = Buffer.byteLength(
            JSON.stringify({ ...account, id: ACCOUNT_ID })
        );
        expect(Math.ceil(asBefore / 3) * 4).toBeGreaterThan(
            FIREBASE_STRING_BYTES
        );
        outbox.put('account', ACCOUNT_ID, account, 1000);
        outbox.put(
            'favorite',
            [ACCOUNT_ID, 'live', '7'].join(SEP),
            FAVORITE,
            1001
        );

        const result = await send();

        expect(result).toEqual({
            sent: 2,
            skipped: 0,
            left: false,
            error: null,
        });
        expect(outbox.marks.size).toBe(0);
        const v = sealedAt();
        expect(v['z']).toBe(1);
        expect(typeof v['data']).toBe('string');
        expect((v['data'] as string).length).toBeLessThan(
            FIREBASE_STRING_BYTES / 4
        );
        const back = await restored();
        const opened = back.find((item) => item.kind === 'account');
        expect(opened).toEqual({
            kind: 'account',
            key: ACCOUNT_ID,
            at: 1000,
            value: account,
        });
        expect(back.some((item) => item.kind === 'favorite')).toBe(true);
    });

    /**
     * A value past the bound is this test's subject, so its weight is too:
     * just past it, 0.8 × the bound in random bytes — 8.95 MB of text that
     * hardly deflates, sealed to 8.99 MB, two parts. The 12.6 MB it sealed
     * before were not needed: the test took 530 to 633 ms alone, against 389
     * to 436 ms now (deflating alone: 230 to 253 ms, against 166 to 187 ms),
     * and it went past the 5 s of a test beside the other suites of the
     * night's run (3O-LOTS-OUTILS-JEST-C-9-SUITES-F2). What stays is the
     * subject, about 0.4 s of work whose time grows with the machine's load:
     * it gets its budget here. A real hang still fails.
     */
    const BIG_VALUE_BUDGET_MS = 30_000;
    it(
        'still past 8 MiB once deflated: in parts at the same place, each under the bound, back whole',
        async () => {
            // A list that hardly deflates (random text), just past the bound.
            const account = {
                ...m3uAccount(10),
                payload: randomBytes(Math.ceil(SEAL_PART_CHARS * 0.8)).toString(
                    'base64'
                ),
            };
            outbox.put('account', ACCOUNT_ID, account, 2000);

            const result = await send();

            expect(result.error).toBeNull();
            expect(result.sent).toBe(1);
            const v = sealedAt();
            expect(v['z']).toBe(1);
            // Kept as Firebase keeps an array: an object of indexes.
            const kept = v['data'] as Record<string, string>;
            expect(Object.keys(kept)).toEqual(['0', '1']);
            const parts = Object.values(kept);
            for (const part of parts)
                expect(part.length).toBeLessThanOrEqual(SEAL_PART_CHARS);
            const back = await restored();
            expect(back).toEqual([
                { kind: 'account', key: ACCOUNT_ID, at: 2000, value: account },
            ]);
        },
        BIG_VALUE_BUDGET_MS
    );
});

describe('the sealing of a big value (3R-FIREBASE-M3U-TROP-GROSSE-F4)', () => {
    it('a small value is sealed as before, byte for byte in its shape: no `z`, one string', () => {
        const sealed = seal({ name: 'Compte 1' }, KEY, 'accounts/x');
        expect(Object.keys(sealed)).toEqual(['v', 'iv', 'tag', 'data']);
        expect(typeof sealed.data).toBe('string');
        expect(openSealed(sealed, KEY, 'accounts/x')).toEqual({
            name: 'Compte 1',
        });
    });

    it('a big one is deflated; `z` taken off or set on a small one, or the value moved elsewhere, it no longer opens', () => {
        const value = { payload: 'x'.repeat(SEAL_DEFLATE_FROM_BYTES) };
        const sealed = seal(value, KEY, 'accounts/x');
        expect(sealed.z).toBe(1);
        expect(openSealed(sealed, KEY, 'accounts/x')).toEqual(value);
        const without: Record<string, unknown> = { ...sealed };
        delete without['z'];
        expect(() => openSealed(without, KEY, 'accounts/x')).toThrow(
            'Backup encryption: unreadable'
        );
        expect(() => openSealed(sealed, KEY, 'accounts/y')).toThrow(
            'Backup encryption: unreadable'
        );
        const small = seal({ name: 'Compte 1' }, KEY, 'accounts/x');
        expect(() => openSealed({ ...small, z: 1 }, KEY, 'accounts/x')).toThrow(
            'Backup encryption: unreadable'
        );
        expect(() => openSealed({ ...small, z: 2 }, KEY, 'accounts/x')).toThrow(
            'Backup encryption: unreadable'
        );
    });

    it('its parts come back in order, as an array or as Firebase may hand an array back (an object of indexes)', () => {
        const value = {
            payload: randomBytes(7 * 1024 * 1024).toString('base64'),
        };
        const sealed = seal(value, KEY, 'accounts/x');
        const parts = sealed.data as string[];
        expect(parts.length).toBeGreaterThan(1);
        const asObject = Object.fromEntries(
            parts.map((part, i) => [String(i), part])
        );
        expect(
            openSealed({ ...sealed, data: asObject }, KEY, 'accounts/x')
        ).toEqual(value);
        expect(() =>
            openSealed(
                { ...sealed, data: [...parts].reverse() },
                KEY,
                'accounts/x'
            )
        ).toThrow('Backup encryption: unreadable');
    });
});

describe('a big body gets the time to leave (3R-FIREBASE-M3U-TROP-GROSSE-F4)', () => {
    it('past 1 MiB, as if sent at 1 Mbit/s; a small body keeps its time', async () => {
        const slow = new FirebaseRestClient(fake.config, { timeoutMs: 300 });
        fake.delayNext(1200);
        await expect(
            slow.update(session, ['users', session.uid], {
                'accounts/big': 'a'.repeat(3 * 1024 * 1024),
            })
        ).resolves.toBeDefined();
        fake.delayNext(1200);
        await expect(
            slow.update(session, ['users', session.uid], {
                'accounts/small': 'a',
            })
        ).rejects.toThrow('Firebase backup: timeout');
    });
});
