import { randomBytes } from 'node:crypto';
import type { BackupKind, BackupMark } from '@iptvnator/shared/database';
import { backupKindModule } from '@iptvnator/shared/database';
import {
    BACKUP_KEY_FIELDS,
    BackupCheckGuard,
    backupSetTimer,
    FirebaseStreamClient,
    LIVE_PLAYING_MS,
    LIVE_SAY_MS,
    LIVE_TAKE_MS,
    liveGivenOf,
    livePlaceOf,
    type BackupSetTimer,
    type LiveSaid,
    type SealedValue,
    type SendableMark,
} from '@iptvnator/shared/firebase-backup';
import {
    derivePhoneKey,
    inflated,
    isRightPhoneKey,
    openOnPhone,
    PHONE_BACKUP_BRANCHES,
    PHONE_HEARD_BRANCH,
    PHONE_LISTENED,
    phoneHashedSegment,
    phoneKeyFrom,
    phoneKeyText,
    PhoneListen,
    PhoneLive,
    phoneMarkPath,
    readPhoneBackup,
    readPhoneHeard,
    sealOnPhone,
    sendPhoneLists,
    sendPhoneMarks,
    type PhoneMark,
    type PhoneMarkKind,
    type PhoneReading,
} from '@iptvnator/shared/firebase-backup/phone';
import { NOTHING_ELSEWHERE } from '../hosted-playing-relay';
import { createPcLive, type PcSaid } from '../pc-live';
import {
    deriveBackupKey,
    openSealed,
    seal,
    SEAL_DEFLATE_FROM_BYTES,
    SEAL_PART_CHARS,
} from './backup-crypto';
import { obtainBackupKey } from './backup-key';
import { BackupLive } from './backup-live';
import { changeBackupPassword } from './backup-password-change';
import {
    backupBranch,
    backupPath,
    hashedSegment,
    sendBackupMarks,
} from './backup-sender';
import { FirebaseRestClient } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';
import { EMAIL, k, PASSWORD, quick } from './testing/backup-service-fixtures';
import { startFakeFirebase } from './testing/fake-firebase';
import { startFakeFirebaseStream } from './testing/fake-firebase-stream';

/**
 * The app of the phone reads what the PC keeps in Firebase (the mobile app,
 * 4.2). The PC's real code writes here — its key, its seal, its sender —, the
 * phone's real code reads, against the fake Firebase of the repo: the day one
 * side's shape moves, this file says so, before Hugo's phone does.
 */

/** An id that carries a secret: it comes back whole, from the sealed value. */
const XTREAM = 'http://srv.example/get.php?username=hugo&password=secret';
const M3U = 'list-1';
const ACCOUNT = {
    name: 'Compte 1',
    type: 'xtream',
    serverUrl: 'http://srv.example',
    username: 'hugo',
    password: 'secret',
};
const LIST = { name: 'Liste', type: 'm3u', payload: '{"_id":"list-1"}' };
const FAVORITE = { type: 'movie', xtream_id: 101, title: 'Alien' };
const RECENT = { type: 'series', xtream_id: 202, title: 'Dark' };
const POSITION = {
    content_type: 'vod',
    content_xtream_id: 101,
    position_seconds: 1200,
    duration_seconds: 7000,
};
const CATEGORY = { type: 'live', xtream_id: 7, name: 'Sport', hidden: 1 };

interface Put {
    readonly kind: BackupKind;
    readonly key: string;
    readonly at: number;
    /** `null`: taken off. */
    readonly value: Record<string, unknown> | null;
}

let fake: Awaited<ReturnType<typeof startFakeFirebase>>;
let client: FirebaseRestClient;
let session: FirebaseSession;
let key: Buffer;

beforeEach(async () => {
    fake = await startFakeFirebase();
    client = new FirebaseRestClient(fake.config);
    session = await client.signUp(EMAIL, PASSWORD);
});

afterEach(async () => {
    await fake.close();
});

/** Signs the PC in, and sends these with its real sender. */
async function pcSends(...puts: readonly Put[]): Promise<void> {
    ({ key } = await obtainBackupKey({
        client,
        session,
        password: PASSWORD,
        newParams: quick,
    }));
    const left = new Map(
        puts.map((put, i) => {
            const mark: BackupMark = {
                kind: put.kind,
                key: put.key,
                op: put.value === null ? 'delete' : 'put',
                changedAt: put.at,
                seq: i + 1,
            };
            return [mark.seq, { mark, put }] as const;
        })
    );
    const { error } = await sendBackupMarks({
        client,
        session,
        key,
        deviceId: 'pc-1',
        readMarks: (limit) =>
            [...left.values()].slice(0, limit).map(({ mark }) => mark),
        readItem: ({ seq }) => {
            const value = left.get(seq)?.put.value;
            return value ? { ...value } : null;
        },
        clearMarks: (marks) => marks.forEach(({ seq }) => left.delete(seq)),
    });
    expect(error).toBeNull();
    expect(left.size).toBe(0);
}

const read = (opener: string | CryptoKey = PASSWORD) =>
    readPhoneBackup(client, session, opener);

async function readWhole() {
    const backup = await read();
    if (backup === null) throw new Error('no backup read');
    return backup;
}

const seedAt = (path: readonly string[], value: unknown): void =>
    fake.seed(['users', session.uid, ...path], value);

const ACCOUNTS: readonly Put[] = [
    { kind: 'account', key: XTREAM, at: 1000, value: ACCOUNT },
    { kind: 'account', key: M3U, at: 1001, value: LIST },
];

describe('readPhoneBackup, on what the PC wrote (the mobile app, 4.2)', () => {
    it('gives everything back from the password alone: accounts, settings, lists, and what each account holds', async () => {
        const lists = { favorites: '["a"]', recently_viewed: '[]' };
        await pcSends(
            ...ACCOUNTS,
            { kind: 'account', key: 'old-1', at: 900, value: null },
            { kind: 'account-lists', key: M3U, at: 1002, value: lists },
            { kind: 'setting', key: 'app.theme', at: 5, value: { json: '1' } },
            {
                kind: 'favorite',
                key: k(XTREAM, 'movie', '101'),
                at: 1003,
                value: FAVORITE,
            },
            {
                kind: 'recent',
                key: k(XTREAM, 'series', '202'),
                at: 1004,
                value: RECENT,
            },
            {
                kind: 'position',
                key: k(XTREAM, 'episode', '303'),
                at: 1006,
                value: null,
            },
            {
                kind: 'position',
                key: k(XTREAM, 'vod', '101'),
                at: 1005,
                value: POSITION,
            },
            {
                kind: 'category',
                key: k(XTREAM, 'live', '7'),
                at: 1007,
                value: CATEGORY,
            },
            {
                kind: 'pin',
                key: 'tmdb:603',
                at: 1008,
                value: {
                    playlist_id: XTREAM,
                    portal_type: 'xtream',
                    content_id: 501,
                },
            },
            { kind: 'pin', key: 'title:dune:2021', at: 1009, value: null }
        );
        const from = fake.requests.length;

        const backup = await readWhole();

        const [xtream, m3u] = [XTREAM, M3U].map((id) =>
            backup.accounts.find((account) => account.id === id)
        );
        expect(backup.accounts).toHaveLength(2);
        expect(xtream).toEqual({
            id: XTREAM,
            at: 1000,
            value: ACCOUNT,
            lists: null,
            children: [
                {
                    kind: 'favorite',
                    type: 'movie',
                    id: '101',
                    at: 1003,
                    value: FAVORITE,
                },
                {
                    kind: 'recent',
                    type: 'series',
                    id: '202',
                    at: 1004,
                    value: RECENT,
                },
                {
                    kind: 'position',
                    type: 'episode',
                    id: '303',
                    at: 1006,
                    value: null,
                },
                {
                    kind: 'position',
                    type: 'vod',
                    id: '101',
                    at: 1005,
                    value: POSITION,
                },
                {
                    kind: 'category',
                    type: 'live',
                    id: '7',
                    at: 1007,
                    value: CATEGORY,
                },
            ],
        });
        expect(m3u).toEqual({
            id: M3U,
            at: 1001,
            value: LIST,
            lists,
            children: [],
        });
        expect([...backup.deletedAccounts]).toEqual([
            [hashedSegment('old-1'), 900],
        ]);
        expect(backup.settings).toEqual([
            { name: 'app.theme', at: 5, json: '1' },
        ]);
        // The sources he pinned on the PC (4.34).
        expect(backup.pins).toEqual([
            {
                segment: hashedSegment('title:dune:2021'),
                at: 1009,
                pin: null,
            },
            {
                segment: hashedSegment('tmdb:603'),
                at: 1008,
                pin: {
                    matchKey: 'tmdb:603',
                    playlistId: XTREAM,
                    contentId: 501,
                },
            },
        ]);
        expect(backup.damaged).toBe(0);

        // It only reads, and never the titles heard (10 MB for Hugo).
        const asked = fake.requests.slice(from);
        expect(new Set(asked.map(({ method }) => method))).toEqual(
            new Set(['GET'])
        );
        expect(asked.map(({ path }) => path).sort()).toEqual(
            ['backupKey', ...Object.values(PHONE_BACKUP_BRANCHES)]
                .map((branch) => `/users/${session.uid}/${branch}.json`)
                .sort()
        );
    });

    it('opens it again with the key of the reading before, no password', async () => {
        await pcSends(...ACCOUNTS);
        const first = await readWhole();
        // As the phone's vault keeps it (4.3): a text, from one start to the next.
        const kept = await phoneKeyText(first.key);
        const again = await read(await phoneKeyFrom(kept));
        expect(again?.accounts).toEqual(first.accounts);
        expect(await phoneKeyText(await phoneKeyFrom(kept))).toBe(kept);
        await expect(phoneKeyFrom(kept.slice(4))).rejects.toMatchObject({
            code: 'unreadable',
        });
    });

    it('says there is no backup yet, and does not make one', async () => {
        expect(await read()).toBeNull();
        expect(fake.snapshot()).toBeNull();
    });

    it('refuses another password, and the key from before it changed', async () => {
        await pcSends(...ACCOUNTS);
        const { key: old } = await readWhole();
        await expect(read('Tres-Secret-43')).rejects.toMatchObject({
            code: 'unreadable',
        });
        const params = quick();
        const changed = await deriveBackupKey('Tres-Secret-43', params);
        seedAt(['backupKey'], {
            params,
            check: seal('aurora-backup-key-check-v1', changed, 'key-check'),
        });
        await expect(read(old)).rejects.toMatchObject({ code: 'unreadable' });
    });

    // « Mot de passe oublié ? » on the PC (`backup-password-forgotten.ts`).
    it('asks again once the PC took a new password for a forgotten one, and reads everything with it', async () => {
        await pcSends(...ACCOUNTS);
        const before = await readWhole();
        const newPassword = 'Tres-Secret-43';
        await client.sendPasswordReset(EMAIL);
        fake.choosePassword(EMAIL, newPassword);
        await changeBackupPassword({
            client,
            email: EMAIL,
            oldPassword: '',
            newPassword,
            keptKey: key,
            newParams: quick,
        });
        // The phone as it was: its key opens nothing, its session is cut.
        await expect(read(before.key)).rejects.toMatchObject({
            code: 'unreadable',
        });
        await expect(client.refresh(session)).rejects.toMatchObject({
            code: 'signed-out',
        });
        session = await client.signIn(EMAIL, newPassword);
        expect((await read(newPassword))?.accounts).toEqual(before.accounts);
    });

    it('refuses another password too when an old backup has no check', async () => {
        await pcSends(...ACCOUNTS);
        seedAt(['backupKey', 'check'], null);
        expect((await readWhole()).accounts).toHaveLength(2);
        await expect(read('Tres-Secret-43')).rejects.toMatchObject({
            code: 'unreadable',
        });
    });

    it.each<[string, (place: string) => unknown]>([
        [
            'sealed with another key',
            (place) => seal({}, randomBytes(32), place),
        ],
        ['without its id', (place) => seal(ACCOUNT, key, place)],
        [
            'with the id of another place',
            (place) => seal({ ...ACCOUNT, id: M3U }, key, place),
        ],
    ])(
        'leaves out one account %s, and keeps the others',
        async (_what, sealed) => {
            await pcSends(...ACCOUNTS);
            const segment = hashedSegment(XTREAM);
            const v = sealed(`accounts/${segment}`);
            seedAt(['accounts', segment], { at: 1000, by: 'pc-1', v });
            const backup = await readWhole();
            expect(backup.accounts.map(({ id }) => id)).toEqual([M3U]);
            expect(backup.damaged).toBe(1);
        }
    );

    it('leaves out a place with no date, or with no value', async () => {
        await pcSends(...ACCOUNTS, {
            kind: 'favorite',
            key: k(XTREAM, 'movie', '101'),
            at: 1003,
            value: FAVORITE,
        });
        const account = hashedSegment(XTREAM);
        seedAt(['favorites', account, 'movie', '102'], { v: FAVORITE });
        seedAt(['favorites', account, 'movie', '103'], { at: 1 });
        const backup = await readWhole();
        const own = backup.accounts.find(({ id }) => id === XTREAM);
        expect(own?.children.map(({ id }) => id)).toEqual(['101']);
        expect(backup.damaged).toBe(2);
    });

    it('tells damaged lists from emptied ones, and from lists never kept apart', async () => {
        await pcSends(...ACCOUNTS, {
            kind: 'account-lists',
            key: M3U,
            at: 1002,
            value: null,
        });
        const listsOf = async (id: string) =>
            (await readWhole()).accounts.find((account) => account.id === id)
                ?.lists;
        expect(await listsOf(XTREAM)).toBeNull();
        expect(await listsOf(M3U)).toEqual({
            favorites: '[]',
            recently_viewed: '[]',
        });
        const segment = hashedSegment(M3U);
        const v = seal({}, randomBytes(32), `account-lists/${segment}`);
        seedAt(['account-lists', segment], { at: 1002, by: 'pc-1', v });
        expect(await listsOf(M3U)).toBe('damaged');
    });

    it('reads apart the titles a PC heard, one account and one type at a time (4.7)', async () => {
        const heard = (type: string, id: number, at: number, n: string) => ({
            kind: 'heard' as const,
            key: k(XTREAM, type, String(id)),
            at,
            value: { type, xtream_id: id, f: 1, v: 'french', n, t: 5 },
        });
        await pcSends(
            ...ACCOUNTS,
            heard('movie', 7, 1003, 'NL - Heat (1995)'),
            { ...heard('movie', 8, 1004, ''), value: null },
            heard('series', 9, 1005, 'EN - Dark')
        );
        const place = await phoneHashedSegment(XTREAM);
        seedAt([PHONE_HEARD_BRANCH, place, 'movie', '10'], { at: 1, v: 'x' });
        const from = fake.requests.length;
        await expect(
            readPhoneHeard(client, session, place, 'movie')
        ).resolves.toEqual([
            { id: 7, f: true, v: 'french', n: 'NL - Heat (1995)', t: 5 },
        ]);
        expect(fake.requests.length - from).toBe(1);
        await expect(
            readPhoneHeard(
                client,
                session,
                await phoneHashedSegment(M3U),
                'movie'
            )
        ).resolves.toEqual([]);
        expect(PHONE_HEARD_BRANCH).toBe(backupBranch('heard'));
    });

    it('names each branch and each field of a place as the PC does', async () => {
        for (const kind of Object.keys(PHONE_BACKUP_BRANCHES)) {
            expect([
                kind,
                PHONE_BACKUP_BRANCHES[
                    kind as keyof typeof PHONE_BACKUP_BRANCHES
                ],
            ]).toEqual([kind, backupBranch(kind)]);
        }
        expect(BACKUP_KEY_FIELDS.category).toEqual(
            backupKindModule('category')?.keyFields
        );
        expect(await phoneHashedSegment(XTREAM)).toBe(hashedSegment(XTREAM));
    });
});

describe('sendPhoneMarks, what he does on the phone, in the backup the PC wrote (the mobile app, 5.1)', () => {
    const PLACE = hashedSegment(XTREAM);
    type Value = Record<string, unknown>;
    /** What waits on the phone, the oldest first. */
    let left: PhoneMark[];
    let values: Map<number, Value>;
    let seq: number;

    beforeEach(() => {
        left = [];
        values = new Map();
        seq = 0;
    });

    /** `null`: he takes it off. */
    function does(
        kind: PhoneMarkKind,
        type: string,
        id: number,
        at: number,
        value: Value | null
    ): void {
        seq += 1;
        if (value !== null) values.set(seq, value);
        left.push({
            ...{ kind, type, id: String(id), account: PLACE },
            ...{ key: `gesture ${seq}`, changedAt: at, seq },
            op: value === null ? 'delete' : 'put',
        });
    }

    // Without `valueOf`: every object has one of its own, of another type.
    const sends = (
        over: Partial<
            Omit<Parameters<typeof sendPhoneMarks>[0], 'valueOf'>
        > = {}
    ): ReturnType<typeof sendPhoneMarks> =>
        sendPhoneMarks({
            client,
            session,
            deviceId: 'phone-1',
            marks: () => left,
            valueOf: (mark) => values.get(mark.seq) ?? null,
            clearMarks: (marks) => {
                const gone = marks.map((mark) => mark.seq);
                left = left.filter((mark) => !gone.includes(mark.seq));
            },
            ...over,
        });

    /** What the account holds in the backup, as each device reads it. */
    const held = async () =>
        (await readWhole()).accounts.find(({ id }) => id === XTREAM)
            ?.children ?? [];
    const placeAt = async (...path: readonly string[]) =>
        (await client.read(session, ['users', session.uid, ...path])).value;

    it('writes at the PC’s own places: what is newer there stays, a deletion keeps its date', async () => {
        const film = k(XTREAM, 'movie', '101');
        await pcSends(
            ...ACCOUNTS,
            { kind: 'favorite', key: film, at: 2000, value: FAVORITE },
            {
                kind: 'recent',
                key: k(XTREAM, 'series', '202'),
                at: 5000,
                value: RECENT,
            },
            {
                kind: 'position',
                key: k(XTREAM, 'vod', '101'),
                at: 1000,
                value: POSITION,
            },
            {
                kind: 'category',
                key: k(XTREAM, 'live', '7'),
                at: 1001,
                value: CATEGORY,
            }
        );
        const second = { ...FAVORITE, xtream_id: 102 };
        const further = { ...POSITION, position_seconds: 3600 };
        const shown = { type: 'live', xtream_id: 7, hidden: 0 };
        does('favorite', 'movie', 101, 3000, null);
        does('favorite', 'movie', 102, 3001, second);
        does('recent', 'series', 202, 4000, { ...RECENT, title: 'Older' });
        does('position', 'vod', 101, 3002, further);
        does('category', 'live', 7, 3003, shown);
        for (const mark of left)
            expect(phoneMarkPath(mark)).toBe(
                backupPath({
                    kind: mark.kind,
                    key: k(XTREAM, mark.type, mark.id),
                })
            );

        expect(await sends()).toEqual({
            sent: 4,
            skipped: 1,
            left: false,
            error: null,
        });
        expect(left).toEqual([]);
        const now = await held();
        expect(now).toHaveLength(5);
        expect(now).toEqual(
            expect.arrayContaining([
                {
                    ...{ kind: 'favorite', type: 'movie', id: '101' },
                    ...{ at: 3000, value: null },
                },
                {
                    ...{ kind: 'favorite', type: 'movie', id: '102' },
                    ...{ at: 3001, value: second },
                },
                {
                    ...{ kind: 'recent', type: 'series', id: '202' },
                    ...{ at: 5000, value: RECENT },
                },
                {
                    ...{ kind: 'position', type: 'vod', id: '101' },
                    ...{ at: 3002, value: further },
                },
                {
                    ...{ kind: 'category', type: 'live', id: '7' },
                    ...{ at: 3003, value: shown },
                },
            ])
        );
        expect(await placeAt('favorites', PLACE, 'movie', '102')).toEqual({
            at: 3001,
            by: 'phone-1',
            v: second,
        });
    });

    it('asks once for all past twenty gestures, dates them by Firebase’s clock, and leaves for the next send what he does meanwhile', async () => {
        const favorite = (id: number) => ({ ...FAVORITE, xtream_id: id });
        await pcSends(...ACCOUNTS, {
            kind: 'favorite',
            key: k(XTREAM, 'movie', '7'),
            at: 9000,
            value: favorite(7),
        });
        for (let id = 1; id <= 25; id += 1)
            does('favorite', 'movie', id, 1000 + id, favorite(id));
        const from = fake.requests.length;
        const result = await sends({
            clockOffsetMs: 500,
            client: {
                read: async <T>(...asked: Parameters<typeof client.read>) => {
                    const answer = await client.read<T>(...asked);
                    does('recent', 'series', 202, 8000, RECENT);
                    return answer;
                },
                update: (...asked) => client.update(...asked),
            },
        });
        expect(result).toMatchObject({ sent: 24, skipped: 1, error: null });
        expect(fake.requests.slice(from).map(({ method }) => method)).toEqual([
            'GET',
            'PATCH',
        ]);
        const dates = new Map(
            (await held()).map(({ kind, id, at }) => [`${kind} ${id}`, at])
        );
        expect(dates.size).toBe(25);
        expect(dates.get('favorite 7')).toBe(9000);
        expect(dates.get('favorite 25')).toBe(1525);

        // Its place was not read before that send.
        expect(left.map(({ kind }) => kind)).toEqual(['recent']);
        expect(await sends()).toMatchObject({ sent: 1, error: null });
        expect(await placeAt('recent', PLACE, 'series', '202', 'at')).toBe(
            8000
        );
    });

    it('joins a list of his with the one a PC left, sealed as the PC does, and writes it only to say more (sendPhoneLists)', async () => {
        const NAME = 'lists.homeHidden';
        const PATH = ['settings', hashedSegment(NAME)] as const;
        const textOf = (...titles: readonly string[]) => JSON.stringify(titles);
        await pcSends(...ACCOUNTS, {
            kind: 'setting',
            key: NAME,
            // His PC's clock is ahead of this phone's.
            at: 9000,
            value: { json: JSON.stringify(textOf('pc')) },
        });
        const { key: phoneKey } = await readWhole();
        let waiting: SendableMark[] = [];
        const moves = () => {
            seq += 1;
            waiting.push({
                ...{ kind: 'list', key: `list ${seq}`, op: 'put' },
                ...{ changedAt: 1000, seq },
            });
        };
        const sendsLists = (
            mine: readonly string[],
            name = NAME,
            read: Pick<FirebaseRestClient, 'read'>['read'] = (...asked) =>
                client.read(...asked)
        ) =>
            sendPhoneLists({
                client: { read, update: (...asked) => client.update(...asked) },
                ...{ session, key: phoneKey, deviceId: 'phone-1' },
                marks: () => waiting,
                clearMarks: (marks) => {
                    const gone = marks.map((mark) => mark.seq);
                    waiting = waiting.filter((one) => !gone.includes(one.seq));
                },
                nameOf: () => name,
                joined: (_mark, theirs) => {
                    const there = JSON.parse(theirs ?? '[]') as string[];
                    const more = mine.filter((one) => !there.includes(one));
                    return more.length > 0 ? textOf(...there, ...more) : null;
                },
                now: () => 5000,
            });
        const place = async (...path: readonly string[]) =>
            (await placeAt(...path)) as Record<string, unknown>;
        const opened = async () =>
            openSealed<Value>((await place(...PATH))['v'], key, PATH.join('/'));
        const pcs = await opened();

        moves();
        expect(await sendsLists(['phone'])).toMatchObject({ sent: 1 });
        expect(await place(...PATH)).toMatchObject({ at: 9001, by: 'phone-1' });
        expect(await opened()).toEqual({
            ...pcs,
            json: JSON.stringify(textOf('pc', 'phone')),
        });
        expect((await readWhole()).settings).toEqual([
            {
                name: NAME,
                at: 9001,
                json: JSON.stringify(textOf('pc', 'phone')),
            },
        ]);

        // All said there already: nothing written, nothing left waiting.
        const from = fake.requests.length;
        moves();
        expect(await sendsLists(['pc'])).toMatchObject({ sent: 0, skipped: 1 });
        // A place that cannot be read stays as it is.
        const damaged = { ...(await place(...PATH)), v: { v: 1 } };
        seedAt(PATH, damaged);
        moves();
        expect(await sendsLists(['new'])).toMatchObject({ sent: 0 });
        expect(await placeAt(...PATH)).toEqual(damaged);
        expect(waiting).toEqual([]);
        expect(
            fake.requests.slice(from).filter(({ method }) => method !== 'GET')
        ).toEqual([]);

        // None there yet; changed again while it was read: the next send's.
        moves();
        const late = await sendsLists(
            ['first'],
            'lists.titleLists',
            async (...asked) => {
                const answer = await client.read(...asked);
                moves();
                return answer as never;
            }
        );
        expect(late).toMatchObject({ sent: 1 });
        expect(waiting).toHaveLength(1);
        expect(
            await place('settings', hashedSegment('lists.titleLists'))
        ).toMatchObject({ at: 5000 });
    });

    it('writes nothing more once his password changed on a PC', async () => {
        await pcSends(...ACCOUNTS);
        const { key: held } = await readWhole();
        const guard = new BackupCheckGuard(client, (check) =>
            isRightPhoneKey(check, held)
        );
        const checked = () =>
            sends({ checkKey: (on, readNow) => guard.check(on, readNow) });
        does('position', 'vod', 101, 1000, POSITION);
        expect(await checked()).toMatchObject({ sent: 1, error: null });

        const params = quick();
        const changed = await deriveBackupKey('Tres-Secret-43', params);
        seedAt(['backupKey'], {
            params,
            check: seal('aurora-backup-key-check-v1', changed, 'key-check'),
        });
        does('favorite', 'movie', 101, 2000, FAVORITE);
        expect(await checked()).toEqual({
            sent: 0,
            skipped: 0,
            left: true,
            error: 'unreadable',
        });
        expect(left).toHaveLength(1);
        expect(await placeAt('favorites')).toBeNull();
    });

    describe('and what he does on his PCs, heard as he does it (PhoneListen)', () => {
        const FILM: Put = {
            kind: 'favorite',
            key: k(XTREAM, 'movie', '101'),
            at: 2000,
            value: FAVORITE,
        };
        /** `FILM`, as the app is told of it. */
        const ONE = { kind: 'favorite', type: 'movie', id: '101' };
        const PLACE_IN_FILM: Put = {
            kind: 'position',
            key: k(XTREAM, 'vod', '101'),
            at: 2002,
            value: POSITION,
        };
        let relay: Awaited<ReturnType<typeof startFakeFirebaseStream>>;
        let listen: PhoneListen;
        /** The branches it told of. */
        let news: string[];

        beforeEach(async () => {
            relay = await startFakeFirebaseStream(fake);
            // Through the relay: its streams say each write.
            client = new FirebaseRestClient(relay.config);
            news = [];
            listen = new PhoneListen({
                client: new FirebaseStreamClient(relay.config),
                session: () => session,
                keepSession: () => undefined,
                refused: () => undefined,
                deviceId: 'phone-1',
                news: (branch) => news.push(branch),
            });
        });

        afterEach(async () => {
            listen.stop();
            await relay.close();
        });

        const until = async (done: () => boolean | Promise<boolean>) => {
            while (!(await done()))
                await new Promise((resolve) => setTimeout(resolve, 5));
        };
        const under = (...path: readonly string[]) => [
            'users',
            session.uid,
            ...path,
        ];
        /** The places read by the network since, not by a stream. */
        async function asked(run: () => Promise<unknown>): Promise<string[]> {
            const from = relay.plainReads.length;
            await run();
            return relay.plainReads
                .slice(from)
                .map((path) => path.split('/').slice(2).join('/'))
                .sort();
        }

        it('reads the four branches it hears with no request, as the network gives them, and nothing else for a PC’s news', async () => {
            await pcSends(
                ...ACCOUNTS,
                FILM,
                {
                    kind: 'recent',
                    key: k(XTREAM, 'series', '202'),
                    at: 2001,
                    value: RECENT,
                },
                PLACE_IN_FILM,
                {
                    kind: 'category',
                    key: k(XTREAM, 'live', '7'),
                    at: 2003,
                    value: CATEGORY,
                }
            );
            const whole = await readWhole();
            const by = (from: PhoneReading | { client: FirebaseRestClient }) =>
                readPhoneBackup(from.client, session, whole.key);

            listen.start();
            // Its streams are still opening: waited for.
            const first = listen.reading(client);
            let opened: unknown;
            expect(
                await asked(async () => {
                    opened = await by(first);
                })
            ).toEqual([
                'account-lists',
                'accounts',
                'backupKey',
                'pins',
                'settings',
            ]);
            expect(opened).toEqual(whole);
            expect([...relay.streamPaths].sort()).toEqual(
                PHONE_LISTENED.map((branch) => under(branch).join('/')).sort()
            );
            expect(listen.hasNews).toBe(true);
            first.taken();
            expect(listen.hasNews).toBe(false);

            news.length = 0;
            await pcSends({ ...FILM, at: 3000, value: null });
            await until(() => listen.hasNews);
            expect(news).toEqual(['favorites']);
            // That place alone, for the app to take by itself.
            const said = (at: number) =>
                new Map([[PLACE, [expect.objectContaining({ ...ONE, at })]]]);
            expect(listen.news()).toMatchObject({ partly: false });
            expect(listen.news().children).toEqual(said(3000));
            const second = listen.reading(client, true);
            // Its lists are of the reading before, and it says so.
            expect([first.kept, second.kept]).toEqual([false, true]);
            let now: unknown;
            expect(
                await asked(async () => {
                    now = await by(second);
                })
            ).toEqual([]);
            expect(now).toEqual(await by({ client }));
            expect(now).not.toEqual(whole);
            // One more during that reading: it is not in it.
            news.length = 0;
            await pcSends({ ...FILM, at: 4000 });
            await until(() => news.length > 0);
            // The app took it by itself; that reading, older, put the list
            // back as it was: to take again.
            listen.news().taken();
            expect(listen.hasNews).toBe(false);
            expect(listen.news().children.size).toBe(0);
            second.taken();
            expect(listen.hasNews).toBe(true);
            expect(listen.news().children).toEqual(said(4000));
        });

        it('gives a send the dates it heard, and is not told of what this phone sent', async () => {
            await pcSends(...ACCOUNTS, { ...FILM, at: 5000 });
            listen.start();
            does('favorite', 'movie', 101, 4000, null);
            does('favorite', 'movie', 102, 4001, FAVORITE);
            const heard = listen.reading(client);
            expect(
                await asked(async () => {
                    const { read } = heard.client;
                    const update: typeof client.update = (...change) =>
                        client.update(...change);
                    expect(
                        await sends({ client: { read, update } })
                    ).toMatchObject({ sent: 1, skipped: 1, error: null });
                })
            ).toEqual([]);
            heard.taken();

            await until(async () => {
                const { client: now } = listen.reading(client);
                const path = under('favorites', PLACE, 'movie', '102', 'at');
                return (await now.read(session, path)).value === 4001;
            });
            // Of the opening alone.
            expect(news).toEqual(['favorites']);
            expect(listen.hasNews).toBe(false);
            expect(listen.news().children.size).toBe(0);
        });

        it('tells, opened again, what changed meanwhile, and reads by the network a branch it lost', async () => {
            const positions = under('positions');
            await pcSends(...ACCOUNTS, FILM);
            listen.start();
            const before = listen.reading(client);
            await before.client.read(session, positions);
            before.taken();
            listen.pause();
            await until(() => relay.openStreams === 0);
            news.length = 0;
            await pcSends(PLACE_IN_FILM);
            // Closed: only the network knows.
            const closed = listen.reading(client).client;
            expect(await asked(() => closed.read(session, positions))).toEqual([
                'positions',
            ]);
            expect(listen.hasNews).toBe(false);

            listen.start();
            await listen.reading(client).client.read(session, positions);
            expect(news).toEqual(['positions']);
            // Of a whole branch said again, what changed alone.
            const { children, partly, taken } = listen.news();
            expect(partly).toBe(false);
            expect([...children.values()]).toEqual([
                [
                    expect.objectContaining({
                        ...{ kind: 'position', type: 'vod', id: '101' },
                        ...{ at: 2002, value: POSITION },
                    }),
                ],
            ]);
            taken();

            // Erased whole: not one of the app's own changes.
            news.length = 0;
            await client.update(session, under('favorites'), { [PLACE]: null });
            await until(() => news.length > 0);
            expect(news).toEqual(['favorites']);
            expect(listen.news()).toMatchObject({ partly: true });
            expect(listen.news().children.size).toBe(0);
            const after = listen.reading(client, true).client;
            const favorites = under('favorites');
            expect(await asked(() => after.read(session, favorites))).toEqual([
                'favorites',
            ]);
            expect((await after.read(session, favorites)).value).toBeNull();
        });

        it('says what it plays to his PCs, and reads what they play and let go, each on its own clock (PhoneLive, BackupLive)', async () => {
            await pcSends(...ACCOUNTS);
            const phoneKey = await phoneKeyText((await readWhole()).key);
            const film = (id: number) =>
                `http://srv.example/movie/hugo/secret/${id}.mkv`;
            const QUIET = {
                ...{ playing: [], without: [], stopped: [] },
                ...{ losses: [], seen: [], film: null },
            };
            /** The phone's clock is this late on the PCs'. */
            const LATE_MS = 40_000;
            /** Two clocks set by one round trip never agree to the ms. */
            const near = (at: number | undefined, wanted: number) =>
                expect(Math.abs((at ?? 0) - wanted)).toBeLessThan(5_000);
            let patienceMs = LIVE_TAKE_MS;
            const waits: Record<number, () => number> = {
                [LIVE_SAY_MS]: () => 0,
                [LIVE_TAKE_MS]: () => patienceMs,
            };
            const setTimer: BackupSetTimer = (run, ms) =>
                backupSetTimer(run, waits[ms]?.() ?? ms);
            const TAKEN = {
                playlistId: 'acc-1',
                position: {
                    contentXtreamId: 4,
                    contentType: 'vod' as const,
                    positionSeconds: 641,
                },
                url: '/workspace/xtream/acc-1/vod/1/4',
                state: null,
            };

            const pcOf = (deviceId: string) => {
                const live = createPcLive();
                let page: ReturnType<PcSaid['said']> = QUIET;
                let changed = (): void => undefined;
                live.follow({
                    said: () => page,
                    onChange: (listener) => (changed = listener),
                    take: async () => {
                        const at = Date.now();
                        if (page.film === null) return null;
                        says({ stopped: [{ url: page.playing[0], at }] });
                        return { ...TAKEN, at };
                    },
                });
                const engine = new BackupLive({
                    port: live.port,
                    client: new FirebaseStreamClient(relay.config),
                    update: (...change) => client.update(...change),
                    session: () => session,
                    keepSession: () => undefined,
                    key,
                    deviceId,
                    clockOffset: () => 0,
                    setTimer,
                });
                engine.start();
                const says = (what: Partial<typeof page>): void => {
                    page = { ...QUIET, ...what };
                    changed();
                };
                return { live, engine, says };
            };
            // A name Firebase takes escaped alone.
            const [pc, other] = [pcOf('pc.1'), pcOf('pc-2')];
            let connected = true;
            let said: LiveSaid = { ...QUIET, pc: false };
            const phone = new PhoneLive({
                client,
                streams: new FirebaseStreamClient(relay.config),
                connection: () =>
                    connected ? { session, key: phoneKey } : null,
                onSession: () => undefined,
                deviceId: () => 'phone-1',
                said: () => said,
                now: () => Date.now() - LATE_MS,
                setTimer,
            });
            const heard = async () => (await phone.read()) ?? [];
            const playing = async () =>
                (await heard()).map((one) => one.playing).sort();
            try {
                const stop = Date.now();
                said = {
                    ...{ ...QUIET, pc: false, playing: [film(1), film(2)] },
                    ...{ without: [film(2)], film: { title: 'Dune' } },
                    stopped: [{ url: film(3), at: stop - LATE_MS }],
                };
                phone.changed();
                await until(() => pc.live.elsewhere().urls.length > 0);
                expect(pc.live.elsewhere()).toEqual({
                    urls: [film(1), film(2)],
                    lost: [film(2)],
                    stops: [{ url: film(3), at: expect.any(Number) }],
                    seen: [],
                    film: null,
                });
                near(pc.live.elsewhere().stops[0].at, stop);
                // Its own words are not another device's.
                expect(await heard()).toEqual([]);

                pc.says({ playing: [film(4)], film: { title: 'Alien' } });
                other.says({
                    playing: [film(5)],
                    stopped: [{ url: film(6), at: stop }],
                    seen: [{ username: 'hugo', at: stop }],
                });
                await until(async () => (await playing()).length === 2);
                expect(await playing()).toEqual([[film(4)], [film(5)]]);
                const one = (await heard()).find(({ film: plays }) => plays);
                expect(one).toMatchObject({
                    pc: true,
                    film: { title: 'Alien' },
                });
                near(one?.playsUntil, stop - LATE_MS + LIVE_PLAYING_MS);
                // What his other PC let go and saw; never what it reads.
                await until(() => pc.live.elsewhere().stops.length === 2);
                expect(pc.live.elsewhere()).toMatchObject({
                    urls: [film(1), film(2)],
                    seen: [{ username: 'hugo', at: stop }],
                });

                // « Continuer ici » (idea 174): that PC closes its film, known
                // to be let go by the time it is given; then it has none.
                const from = one?.device ?? '';
                const taken = await phone.takeFilm(from);
                expect(taken).toEqual({ ...TAKEN, at: expect.any(Number) });
                near(taken?.at, Date.now() - LATE_MS);
                expect(
                    (await heard()).find(({ device }) => device === from)
                ).toMatchObject({
                    ...{ playing: [], film: null },
                    stopped: [{ url: film(4) }],
                });
                expect(await phone.takeFilm(from)).toBeNull();
                // One that sleeps: what it gave another device is not for him.
                const place3 = liveGivenOf('pc-3');
                const given = {
                    to: 'phone-2',
                    ask: 1,
                    film: { ...TAKEN, at: 1 },
                };
                seedAt(place3.split('/'), {
                    v: seal(given, key, place3),
                    at: Date.now(),
                    by: 'pc-3',
                });
                patienceMs = 300;
                await expect(phone.takeFilm('pc-3')).rejects.toThrow(
                    'no answer'
                );
                pc.says({ playing: [film(4)], film: { title: 'Alien' } });
                await until(async () => (await playing()).length === 2);

                // Aurora closes on the PC: its film is let go.
                await pc.live.leave();
                const left = (await heard()).find((device) =>
                    device.stopped.some(({ url }) => url === film(4))
                );
                expect(left).toMatchObject({ playing: [], film: null });
                near(left?.stopped[0].at, Date.now() - LATE_MS);

                // Sealed with another password: not known any more.
                const place = livePlaceOf('pc-2');
                seedAt(place.split('/'), {
                    v: seal({ ...QUIET, pc: true }, randomBytes(32), place),
                    at: Date.now(),
                    by: 'pc-2',
                });
                expect(await heard()).toHaveLength(1);
                connected = false;
                expect(await phone.read()).toBeNull();
            } finally {
                phone.stop();
                pc.engine.stop();
                other.engine.stop();
            }
            // Nothing is heard any more: the page forgets his phone.
            expect(pc.live.elsewhere()).toBe(NOTHING_ELSEWHERE);
        });
    });
});

describe('the seal of the PC, opened on the phone', () => {
    const PLACE = 'accounts/%h00';
    const PARAMS = quick();
    let pcKey: Buffer;
    let phoneKey: CryptoKey;

    beforeAll(async () => {
        pcKey = await deriveBackupKey(PASSWORD, PARAMS);
        phoneKey = await derivePhoneKey(PASSWORD, PARAMS);
    });

    it.each([
        ['r 16', { r: 16 }],
        ['p 2', { p: 2 }],
        ['n 32768, what the PC writes today', { n: 32768 }],
    ])('draws the same key as the PC with %s', async (_what, over) => {
        const params = { ...PARAMS, ...over };
        const value = seal('oui', await deriveBackupKey('é ü', params), PLACE);
        const drawn = await derivePhoneKey('é ü', params);
        expect(await openOnPhone(value, drawn, PLACE)).toBe('oui');
    });

    /**
     * As in `backup-big-account.spec.ts`: less than half a second of work,
     * whose time grows with the machine's load. A real hang still fails.
     */
    const BIG_VALUE_BUDGET_MS = 30_000;
    it.each(Array.from({ length: 20 }, (_, n) => n + 1))(
        'gives each kind of value back, a big one deflated and in parts too, %i',
        async () => {
            const many = 'Ligne d’une liste, déjà vue\n'.repeat(20_000);
            expect(many.length).toBeGreaterThan(SEAL_DEFLATE_FROM_BYTES);
            // Nothing to deflate in it, just past the bound: in parts once sealed.
            const huge = randomBytes(Math.ceil(SEAL_PART_CHARS * 0.8)).toString(
                'base64'
            );
            for (const value of ['é', 0, null, many, huge]) {
                const sealed = seal(value, pcKey, PLACE);
                expect(Array.isArray(sealed.data)).toBe(value === huge);
                const opened = await openOnPhone(sealed, phoneKey, PLACE);
                // Never toBe(value): a miss would print megabytes.
                expect(opened === value).toBe(true);
            }
            const sealed = seal(ACCOUNT, pcKey, PLACE);
            expect(await openOnPhone(sealed, phoneKey, PLACE)).toEqual(ACCOUNT);
            // Firebase may hand an array back as an object of indexes.
            const text = sealed.data as string;
            const data = { 0: text.slice(0, 8), 1: text.slice(8) };
            expect(
                await openOnPhone({ ...sealed, data }, phoneKey, PLACE)
            ).toEqual(ACCOUNT);
        },
        BIG_VALUE_BUDGET_MS
    );

    it('seals what the PC opens, at its own place alone, never twice the same', async () => {
        const value = { json: 'é ü, déjà vu\n'.repeat(20_000), id: 'a list' };
        const sealed = await sealOnPhone(value, phoneKey, PLACE);
        const opened = openSealed<typeof value>(sealed, pcKey, PLACE);
        expect(opened.id).toBe('a list');
        // Never toBe(value.json): a miss would print it all.
        expect(opened.json === value.json).toBe(true);
        expect(() => openSealed(sealed, pcKey, 'accounts/%h01')).toThrow();
        const again = await sealOnPhone(value, phoneKey, PLACE);
        expect(again.iv).not.toBe(sealed.iv);
    });

    const other = (text: string): string =>
        (text.startsWith('A') ? 'B' : 'A') + text.slice(1);
    it.each<[string, (sealed: SealedValue) => unknown, string?]>([
        ['another place', (sealed) => sealed, 'accounts/%h01'],
        ['another iv', (sealed) => ({ ...sealed, iv: other(sealed.iv) })],
        ['another tag', (sealed) => ({ ...sealed, tag: other(sealed.tag) })],
        [
            'other data',
            (sealed) => ({ ...sealed, data: other(String(sealed.data)) }),
        ],
        [
            'a space in its data',
            (sealed) => ({ ...sealed, data: ` ${sealed.data}` }),
        ],
        ['no data', (sealed) => ({ ...sealed, data: undefined })],
        ['v 2', (sealed) => ({ ...sealed, v: 2 })],
        ['a deflated mark it had not', (sealed) => ({ ...sealed, z: 1 })],
        ['an unknown mark', (sealed) => ({ ...sealed, z: 2 })],
        ['nothing', () => null],
    ])('refuses %s as unreadable', async (_what, change, place = PLACE) => {
        const sealed = seal(ACCOUNT, pcKey, PLACE);
        await expect(
            openOnPhone(change(sealed), phoneKey, place)
        ).rejects.toMatchObject({ code: 'unreadable' });
    });

    it.each([
        ['not base64', 'not base64!'],
        ['of 15 bytes', Buffer.alloc(15, 1).toString('base64')],
        ['of 17 bytes', Buffer.alloc(17, 1).toString('base64')],
        // 16 bytes, but the last character carries bits base64 drops.
        ['not written canonically', `${'A'.repeat(21)}B==`],
        ['with a space', ` ${PARAMS.salt}`],
    ])('refuses a salt %s as bad-params', async (_what, salt) => {
        await expect(
            derivePhoneKey(PASSWORD, { ...PARAMS, salt })
        ).rejects.toMatchObject({ code: 'bad-params' });
    });

    it('refuses settings no backup of ours has, before any work', async () => {
        const started = Date.now();
        await expect(
            derivePhoneKey(PASSWORD, { ...PARAMS, n: 1048576, p: 4 })
        ).rejects.toMatchObject({ code: 'bad-params' });
        expect(Date.now() - started).toBeLessThan(250);
    });

    it('stops a value that would open past the memory it may take', async () => {
        const { deflateRawSync } = await import('node:zlib');
        const deflated = new Uint8Array(
            deflateRawSync(Buffer.alloc(1_000_000))
        );
        expect((await inflated(deflated.buffer, 1_000_000)).length).toBe(
            1_000_000
        );
        await expect(inflated(deflated.buffer, 999_999)).rejects.toThrow();
    });
});
