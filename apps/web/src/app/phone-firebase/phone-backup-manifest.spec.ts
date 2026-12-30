import type {
    BackupChild,
    PhoneBackupAccount,
} from '@iptvnator/shared/firebase-backup/phone';
import type {
    M3uPlaylistBackupEntry,
    PlaylistBackupEntry,
    StalkerPlaylistBackupEntry,
    XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';
import {
    listenToXtreamUserDataEdits,
    writeXtreamUserDataMap,
    XTREAM_USER_DATA_KEYS,
    type XtreamUserDataEdit,
} from '@iptvnator/services';
import { PHONE_CATEGORIES_KEY } from '@iptvnator/services/xtream-phone-categories';
import { comparePhoneTitles, phoneTwins } from './phone-backup-gestures';
import {
    accountSeenKey,
    phoneAccounts,
    type SeenAccounts,
} from './phone-backup-manifest';
import {
    clearGestures,
    noteGestures,
    noteLists,
    notesOf,
    waitingGestures,
    type PhoneGesture,
} from './phone-gestures';
import { phoneValues } from './phone-values';

/**
 * The accounts of Hugo's Firebase backup and this phone's own, made one (the
 * mobile app, 4.2). The import that follows REPLACES an account's favourites,
 * history and resumes: a title missing from these entries is a title lost.
 */

const DAY = Date.parse('2026-12-20T10:00:00.000Z');
const HOUR = 3_600_000;
const iso = (at: number): string => new Date(at).toISOString();
/** SQLite's own writing: UTC, without saying so. */
const sqlite = (at: number): string => iso(at).slice(0, 19).replace('T', ' ');

const XTREAM_ID = 'http://srv.example/get.php?username=hugo&password=secret';

const child = (
    kind: BackupChild['kind'],
    type: string,
    id: string | number,
    at: number,
    value: BackupChild['value']
): BackupChild => ({ kind, type, id: String(id), at, value });

const favorite = (id: number, at: number, title = `Film ${id}`) =>
    child('favorite', 'movie', id, at, { title, added_at: sqlite(at) });
const recent = (id: number, at: number) =>
    child('recent', 'movie', id, at, { viewed_at: sqlite(at) });
const position = (id: number, at: number, seconds: number) =>
    child('position', 'vod', id, at, {
        position_seconds: seconds,
        duration_seconds: 7000,
        updated_at: sqlite(at),
    });
const category = (id: number, at: number, hidden: 0 | 1) =>
    child('category', 'live', id, at, { hidden });
const takenOff = (kind: BackupChild['kind'], id: number, at: number) =>
    child(kind, kind === 'position' ? 'vod' : 'movie', id, at, null);
/** Categories hidden on the phone, as it keeps them. */
const live = (...hidden: readonly number[]) =>
    hidden.map((xtreamId) => ({ categoryType: 'live' as const, xtreamId }));

function xtream(
    children: readonly BackupChild[] = [],
    over: Partial<PhoneBackupAccount> = {}
): PhoneBackupAccount {
    return {
        id: XTREAM_ID,
        at: DAY,
        value: {
            name: 'Compte 1',
            type: 'xtream',
            serverUrl: 'http://srv.example',
            username: 'hugo',
            password: 'secret',
        },
        lists: null,
        children,
        ...over,
    };
}

const M3U_VALUE = {
    name: 'Ma liste',
    type: 'm3u-url',
    url: 'http://list.example/tv.m3u',
    payload: JSON.stringify({
        title: 'Ma liste',
        hiddenGroupTitles: ['Adultes'],
        playlist: {
            header: { raw: '#EXTM3U' },
            items: [
                { raw: '#EXTINF:-1,Une\nhttp://tv.example/1' },
                { raw: '#EXTINF:-1,Deux\nhttp://tv.example/2' },
            ],
        },
    }),
};
const channel = (id: number): string => `http://tv.example/${id}`;
const watched = (id: number, at: number) => ({
    source: 'm3u' as const,
    id: `c${id}`,
    url: channel(id),
    title: `Chaîne ${id}`,
    category_id: 'live' as const,
    added_at: iso(at),
});

function m3u(
    favorites: readonly string[],
    recentlyViewed: readonly unknown[] = [],
    over: Partial<PhoneBackupAccount> = {}
): PhoneBackupAccount {
    return {
        id: 'list-1',
        at: DAY,
        value: M3U_VALUE,
        lists: {
            favorites: JSON.stringify(favorites),
            recently_viewed: JSON.stringify(recentlyViewed),
        },
        children: [],
        ...over,
    };
}

/** What the phone exports after the import: its own ids, the rest as written. */
const onPhone = (
    entries: readonly PlaylistBackupEntry[]
): PlaylistBackupEntry[] =>
    entries.map((entry, i) => ({ ...entry, exportedId: `phone-${i}` }));

function read(
    account: PhoneBackupAccount | readonly PhoneBackupAccount[],
    here: readonly PlaylistBackupEntry[] = [],
    before: SeenAccounts = {}
) {
    const accounts = 'id' in account ? [account] : account;
    return phoneAccounts(accounts, here, before);
}

/** The first reading, on a phone with nothing: what it holds afterwards. */
function firstReading(...accounts: readonly PhoneBackupAccount[]) {
    const { entries, seen } = read(accounts);
    return { here: onPhone(entries), seen };
}

function only<T extends PlaylistBackupEntry>(
    entries: readonly PlaylistBackupEntry[]
): T {
    expect(entries).toHaveLength(1);
    return entries[0] as T;
}
const onlyXtream = (entries: readonly PlaylistBackupEntry[]) =>
    only<XtreamPlaylistBackupEntry>(entries);
const onlyM3u = (entries: readonly PlaylistBackupEntry[]) =>
    only<M3uPlaylistBackupEntry>(entries);

const ids = (items: readonly { xtreamId: number }[]): number[] =>
    items.map(({ xtreamId }) => xtreamId);

/** The phone's own change, made between two readings. */
function changed<T extends PlaylistBackupEntry>(
    here: readonly PlaylistBackupEntry[],
    userState: Partial<T['userState']>
): PlaylistBackupEntry[] {
    const entry = only<T>(here);
    return [
        { ...entry, userState: { ...entry.userState, ...userState } },
    ] as PlaylistBackupEntry[];
}

describe('An Xtream account of the backup', () => {
    it('comes whole on an empty phone, its dates read as UTC', () => {
        const { entries } = read(
            xtream([
                favorite(1, DAY),
                recent(2, DAY + HOUR),
                position(3, DAY, 1200),
                category(7, DAY, 1),
            ])
        );
        const entry = onlyXtream(entries);
        expect(entry).toMatchObject({
            portalType: 'xtream',
            title: 'Compte 1',
            connection: {
                serverUrl: 'http://srv.example',
                username: 'hugo',
                password: 'secret',
            },
        });
        expect(entry.userState).toMatchObject({
            favorites: [
                {
                    contentType: 'movie',
                    xtreamId: 1,
                    addedAt: iso(DAY),
                    snapshot: { title: 'Film 1' },
                },
            ],
            recentlyViewed: [
                {
                    contentType: 'movie',
                    xtreamId: 2,
                    viewedAt: iso(DAY + HOUR),
                },
            ],
            playbackPositions: [
                {
                    contentType: 'vod',
                    contentXtreamId: 3,
                    positionSeconds: 1200,
                    durationSeconds: 7000,
                    updatedAt: iso(DAY),
                },
            ],
            hiddenCategories: [{ categoryType: 'live', xtreamId: 7 }],
        });
    });

    it('is not written again when nothing changed, memory or not', () => {
        const account = xtream([
            favorite(1, DAY),
            recent(2, DAY),
            position(3, DAY, 1200),
            category(7, DAY, 1),
        ]);
        const { here, seen } = firstReading(account);
        expect(read(account, here, seen).entries).toEqual([]);
        expect(read(account, here).entries).toEqual([]);
    });

    it('keeps both sides, the latest of each title', () => {
        const { here } = firstReading(
            xtream([
                favorite(1, DAY),
                position(3, DAY + 2 * HOUR, 5000),
                position(4, DAY, 100),
            ])
        );
        const { entries } = read(
            xtream([
                favorite(2, DAY + HOUR),
                position(3, DAY + HOUR, 1200),
                position(4, DAY + HOUR, 900),
            ]),
            here
        );
        const { userState } = onlyXtream(entries);
        expect(ids(userState.favorites)).toEqual([2, 1]);
        expect(
            userState.playbackPositions.map(
                ({ contentXtreamId, positionSeconds }) => [
                    contentXtreamId,
                    positionSeconds,
                ]
            )
        ).toEqual([
            [3, 5000],
            [4, 900],
        ]);
    });

    it('takes a title off only when the phone has an older one', () => {
        const { here } = firstReading(
            xtream([favorite(1, DAY), favorite(2, DAY + 2 * HOUR)])
        );
        const undated = changed<XtreamPlaylistBackupEntry>(here, {
            favorites: [
                ...onlyXtream(here).userState.favorites,
                { contentType: 'movie', xtreamId: 3 },
            ],
        });
        const { entries } = read(
            xtream([
                takenOff('favorite', 1, DAY + HOUR),
                takenOff('favorite', 2, DAY + HOUR),
                takenOff('favorite', 3, DAY + HOUR),
            ]),
            undated
        );
        expect(ids(onlyXtream(entries).userState.favorites)).toEqual([2, 3]);
    });

    it('leaves off what the phone took off, until the PC touches it again', () => {
        const account = xtream([favorite(1, DAY), favorite(2, DAY)]);
        const { here, seen } = firstReading(account);
        const without = changed<XtreamPlaylistBackupEntry>(here, {
            favorites: onlyXtream(here).userState.favorites.filter(
                ({ xtreamId }) => xtreamId !== 1
            ),
        });
        const again = read(account, without, seen);
        expect(again.entries).toEqual([]);
        // Still known at the reading after, and the one after that.
        expect(read(account, without, again.seen).entries).toEqual([]);

        const { entries } = read(
            xtream([favorite(1, DAY + HOUR), favorite(2, DAY)]),
            without,
            again.seen
        );
        expect(ids(onlyXtream(entries).userState.favorites)).toEqual([1, 2]);
    });

    it('still leaves it off after a reading that could not open it, or its account', () => {
        const account = xtream([favorite(1, DAY), favorite(2, DAY)]);
        const { here, seen } = firstReading(account);
        const without = changed<XtreamPlaylistBackupEntry>(here, {
            favorites: onlyXtream(here).userState.favorites.filter(
                ({ xtreamId }) => xtreamId !== 1
            ),
        });
        for (const damaged of [[], [xtream([favorite(2, DAY)])]]) {
            const torn = read(damaged, without, seen);
            expect(torn.entries).toEqual([]);
            expect(read(account, without, torn.seen).entries).toEqual([]);
        }
    });

    it('comes back whole once deleted from the phone', () => {
        const account = xtream([favorite(1, DAY), recent(2, DAY)]);
        const { seen } = firstReading(account);
        const { userState } = onlyXtream(read(account, [], seen).entries);
        expect(ids(userState.favorites)).toEqual([1]);
        expect(ids(userState.recentlyViewed)).toEqual([2]);
    });

    it('brings a password changed on the PC, and leaves the phone its own else', () => {
        const { here, seen } = firstReading(xtream());
        const own = onlyXtream(here);
        const typedHere: PlaylistBackupEntry[] = [
            {
                ...own,
                title: 'À moi',
                connection: { ...own.connection, password: 'typed-here' },
            },
        ];
        expect(read(xtream(), typedHere, seen).entries).toEqual([]);

        const newer = xtream([], { at: DAY + HOUR });
        const { entries } = read(
            { ...newer, value: { ...newer.value, password: 'changed' } },
            typedHere,
            seen
        );
        expect(onlyXtream(entries)).toMatchObject({
            exportedId: 'phone-0',
            title: 'Compte 1',
            connection: { password: 'changed' },
        });
    });

    it('adds a second account of the PC to the one the phone has for both', () => {
        const second = xtream([favorite(2, DAY + HOUR)], { id: 'other-id' });
        const { entries } = read([xtream([favorite(1, DAY)]), second]);
        expect(ids(onlyXtream(entries).userState.favorites)).toEqual([2, 1]);
    });

    it('shows again a category the PC shows again', () => {
        const { here, seen } = firstReading(
            xtream([category(7, DAY, 1), category(8, DAY, 1)])
        );
        const { entries } = read(
            xtream([category(7, DAY + HOUR, 0), category(8, DAY, 1)]),
            here,
            seen
        );
        expect(onlyXtream(entries).userState.hiddenCategories).toEqual([
            { categoryType: 'live', xtreamId: 8 },
        ]);
    });

    it('never undoes a category chosen on the phone with what the PC said already (4.5)', () => {
        const { here, seen } = firstReading(
            xtream([category(7, DAY, 1), category(8, DAY, 1)])
        );
        // Since, on the phone: 7 shown again, 9 hidden.
        const own = onlyXtream(here);
        const chosen: PlaylistBackupEntry[] = [
            {
                ...own,
                userState: { ...own.userState, hiddenCategories: live(8, 9) },
            },
        ];
        const same = xtream([category(7, DAY, 1), category(8, DAY, 1)]);
        expect(read(same, chosen, seen).entries).toEqual([]);

        // Hidden anew on the PC: its word is the latest.
        const { entries } = read(
            xtream([category(7, DAY + HOUR, 1), category(8, DAY, 1)]),
            chosen,
            seen
        );
        expect(onlyXtream(entries).userState.hiddenCategories).toEqual(
            live(8, 9, 7)
        );
    });
});

describe('An M3U list of the backup', () => {
    it('comes with its channels, its favourites and its hidden groups', () => {
        const entry = onlyM3u(
            read(m3u([channel(1)], [watched(2, DAY)])).entries
        );
        expect(entry.source).toMatchObject({
            kind: 'url',
            url: 'http://list.example/tv.m3u',
            rawM3u:
                '#EXTM3U\n' +
                '#EXTINF:-1,Une\nhttp://tv.example/1\n' +
                '#EXTINF:-1,Deux\nhttp://tv.example/2',
        });
        expect(entry.userState).toEqual({
            favorites: [channel(1)],
            recentlyViewed: [watched(2, DAY)],
            hiddenGroupTitles: ['Adultes'],
        });
    });

    it('is not written again when nothing changed, memory or not', () => {
        const account = m3u([channel(1)], [watched(2, DAY)]);
        const { here, seen } = firstReading(account);
        expect(read(account, here, seen).entries).toEqual([]);
        expect(read(account, here).entries).toEqual([]);
    });

    it('keeps the channels the phone refreshed itself', () => {
        const { here } = firstReading(m3u([channel(1)]));
        const own = onlyM3u(here);
        const refreshed: PlaylistBackupEntry[] = [
            { ...own, source: { ...own.source, rawM3u: '#EXTM3U\nfresh' } },
        ];
        const { entries } = read(m3u([channel(1), channel(2)]), refreshed);
        expect(onlyM3u(entries).source.rawM3u).toBe('#EXTM3U\nfresh');
    });

    it('keeps both sides at the first reading', () => {
        const { here } = firstReading(m3u([channel(1)], [watched(1, DAY)]));
        const { entries } = read(
            m3u([channel(2)], [watched(2, DAY + HOUR)]),
            here
        );
        const { favorites, recentlyViewed } = onlyM3u(entries).userState;
        expect(favorites).toEqual([channel(1), channel(2)]);
        // The latest first.
        expect(recentlyViewed.map(({ url }) => url)).toEqual([
            channel(2),
            channel(1),
        ]);
    });

    it('leaves off what either side took off since', () => {
        const { here, seen } = firstReading(
            m3u([channel(1), channel(2), channel(3)])
        );
        const without1 = changed<M3uPlaylistBackupEntry>(here, {
            favorites: [channel(2), channel(3), channel(4)],
        });
        const { entries } = read(m3u([channel(1), channel(3)]), without1, seen);
        expect(onlyM3u(entries).userState.favorites).toEqual([
            channel(3),
            channel(4),
        ]);
    });

    it('takes nothing off for a damaged place, and still knows it after', () => {
        const account = m3u([channel(1), channel(2)], [watched(1, DAY)]);
        const { here, seen } = firstReading(account);
        const without2 = changed<M3uPlaylistBackupEntry>(here, {
            favorites: [channel(1)],
        });
        const torn = read({ ...account, lists: 'damaged' }, without2, seen);
        expect(torn.entries).toEqual([]);
        // The place repaired: what the phone took off is still off.
        expect(read(account, without2, torn.seen).entries).toEqual([]);

        const unreadable = { favorites: '[broken', recently_viewed: '{}' };
        expect(
            read({ ...account, lists: unreadable }, without2, seen).entries
        ).toEqual([]);
    });

    it('takes the lists of an older backup, kept in the account itself', () => {
        const payload = {
            ...JSON.parse(M3U_VALUE.payload),
            favorites: [channel(2)],
        };
        const { entries } = read(
            m3u([], [], {
                lists: null,
                value: { ...M3U_VALUE, payload: JSON.stringify(payload) },
            })
        );
        expect(onlyM3u(entries).userState.favorites).toEqual([channel(2)]);
    });
});

describe('A Stalker portal of the backup', () => {
    it('keeps two titles of two kinds that share one id', () => {
        const film = { id: 5, favoriteContentType: 'vod', title: 'Film' };
        const show = { id: 5, favoriteContentType: 'itv', title: 'Chaîne' };
        const portal = (favorites: readonly unknown[]): PhoneBackupAccount => ({
            id: 'portal-1',
            at: DAY,
            value: {
                name: 'Portail',
                type: 'stalker',
                url: 'http://portal.example/c/',
                macAddress: '00:1A:79:00:00:01',
            },
            lists: {
                favorites: JSON.stringify(favorites),
                recently_viewed: '[]',
            },
            children: [position(9, DAY, 300)],
        });
        const { here, seen } = firstReading(portal([film]));
        expect(only<StalkerPlaylistBackupEntry>(here)).toMatchObject({
            portalType: 'stalker',
            connection: {
                portalUrl: 'http://portal.example/c/',
                macAddress: '00:1A:79:00:00:01',
            },
            userState: { playbackPositions: [{ positionSeconds: 300 }] },
        });
        const { entries } = read(portal([film, show]), here, seen);
        expect(
            only<StalkerPlaylistBackupEntry>(entries).userState.favorites
        ).toEqual([film, show]);
    });
});

describe('What he does on the phone, to send to the backup (5.1)', () => {
    const NOW = DAY + 10 * HOUR;
    const PHONE = 'phone-0';
    const { favorites, recentItems, collectionItems, playbackPositions } =
        XTREAM_USER_DATA_KEYS;
    const edit = (
        key: string,
        before: unknown,
        after?: unknown
    ): XtreamUserDataEdit => ({
        key,
        before: { [PHONE]: before },
        after: after === undefined ? {} : { [PHONE]: after },
    });
    const noted = (it: XtreamUserDataEdit) =>
        notesOf(it, NOW).map(({ op, kind, type, id, at }) =>
            [op, kind, type, id, at].join(' ')
        );

    beforeEach(() => localStorage.clear());

    it('is what a write added, dated anew or took off, title by title', () => {
        const both = ['movie:1', 'live:2'];
        expect(noted(edit(favorites, both, both))).toEqual([]);
        expect(noted(edit(favorites, both, ['movie:1']))).toEqual([
            `delete favorite live 2 ${NOW}`,
        ]);
        // An older build's bare number: which title it was, nobody knows.
        expect(noted(edit(favorites, [12], [12, 'series:3']))).toEqual([
            `put favorite series 3 ${NOW}`,
        ]);
        expect(noted(edit(favorites, [12], []))).toEqual([]);

        const resume = (at: number) => [
            { contentType: 'vod', contentXtreamId: 3, updatedAt: iso(at) },
        ];
        expect(
            noted(edit(playbackPositions, resume(DAY), resume(DAY + HOUR)))
        ).toEqual([`put position vod 3 ${DAY + HOUR}`]);
        expect(noted(edit(collectionItems, [], ['movie:1']))).toEqual([]);
        // A category shown again is said so, as on the PC: never deleted.
        expect(
            noted(edit(PHONE_CATEGORIES_KEY, live(7, 8), live(8, 9)))
        ).toEqual([`put category live 9 ${NOW}`, `put category live 7 ${NOW}`]);
    });

    it('takes no title off for the 51st watched, nor for an account that leaves the phone', () => {
        const views = Array.from({ length: 50 }, (_, i) => ({
            id: `movie:${i + 1}`,
            viewedAt: iso(DAY - i),
        }));
        const last = { id: 'movie:99', viewedAt: iso(NOW) };
        expect(
            noted(edit(recentItems, views, [last, ...views.slice(0, 49)]))
        ).toEqual([`put recent movie 99 ${NOW}`]);
        // « Effacer l'historique » is his gesture, for each of them.
        const cleared = notesOf(edit(recentItems, views), NOW);
        expect(cleared).toHaveLength(50);
        expect(cleared.every(({ op }) => op === 'delete')).toBe(true);

        const told: string[] = [];
        listenToXtreamUserDataEdits(({ key }) => void told.push(key));
        try {
            const write = (
                options?: Parameters<typeof writeXtreamUserDataMap>[3]
            ) => writeXtreamUserDataMap(localStorage, favorites, {}, options);
            write({ accountLeaves: true });
            write({ userEdit: false });
            expect(told).toEqual([]);
            write();
            expect(told).toEqual([favorites]);
        } finally {
            listenToXtreamUserDataEdits(null);
        }
    });

    it('waits as one gesture a title, the last one, for one backup at a time', () => {
        const waiting = (owner: string) =>
            waitingGestures(owner).map(({ op, id }) => `${op} ${id}`);
        const adds = edit(favorites, [], ['movie:1']);
        expect(noteGestures('his', adds, NOW)).toBe(true);
        const first = waitingGestures('his');
        noteGestures('his', edit(favorites, ['movie:1'], []), NOW + 1);
        // The first one has just been sent: the one that came since stays.
        clearGestures('his', first);
        expect(waiting('his')).toEqual(['delete 1']);
        clearGestures('his', waitingGestures('his'));
        expect(waiting('his')).toEqual([]);

        noteGestures('his', adds, NOW);
        expect(waiting('other')).toEqual([]);
        noteGestures('other', edit(favorites, [], ['movie:2']), NOW);
        expect(waiting('other')).toEqual(['put 2']);
        expect(waiting('his')).toEqual([]);

        // A list of his is one gesture too, whatever moved in it.
        expect(noteLists('other', [], NOW)).toBe(false);
        expect(noteLists('other', ['homeHidden'], NOW)).toBe(true);
        noteLists('other', ['homeHidden', 'titleLists'], NOW + 1);
        expect(waiting('other')).toEqual([
            'put 2',
            'put homeHidden',
            'put titleLists',
        ]);
    });

    it('is, after a reading, what is newer here to the second, or nowhere there', () => {
        const { here } = firstReading(xtream());
        const film = { contentType: 'movie' as const };
        const seen = (xtreamId: number, at: number) => ({
            ...film,
            xtreamId,
            viewedAt: iso(at),
        });
        const stopped = (contentXtreamId: number) => ({
            contentType: 'vod' as const,
            contentXtreamId,
            positionSeconds: 60,
            updatedAt: iso(DAY + HOUR),
        });
        const own = changed<XtreamPlaylistBackupEntry>(here, {
            favorites: [
                { ...film, xtreamId: 1 },
                { ...film, xtreamId: 2 },
                { ...film, xtreamId: 3, addedAt: iso(DAY + HOUR) },
                { ...film, xtreamId: 4 },
            ],
            recentlyViewed: [
                seen(5, DAY + HOUR),
                seen(6, DAY + 400),
                seen(7, DAY + HOUR),
            ],
            playbackPositions: [stopped(8), stopped(9)],
        });
        const account = xtream([
            favorite(1, DAY),
            takenOff('favorite', 3, DAY),
            takenOff('favorite', 4, DAY),
            recent(5, DAY),
            recent(6, DAY),
            takenOff('recent', 7, DAY + 2 * HOUR),
            position(8, DAY + 2 * HOUR, 90),
        ]);
        const compared = (...accounts: readonly PhoneBackupAccount[]) => {
            const { later, dated } = comparePhoneTitles(
                phoneTwins(accounts, own),
                {},
                NOW
            );
            const said = (titles: typeof later) =>
                titles.map(({ playlistId, kind, type, id, at }) => {
                    expect(playlistId).toBe(PHONE);
                    return `${kind} ${type} ${id} ${at}`;
                });
            return { later: said(later), dated: said(dated) };
        };
        const others = [
            `favorite movie 2 ${NOW}`,
            `favorite movie 3 ${DAY + HOUR}`,
        ];
        const ninth = `position vod 9 ${DAY + HOUR}`;
        expect(compared(account)).toEqual({
            later: [...others, `recent movie 5 ${DAY + HOUR}`, ninth],
            dated: [`favorite movie 1 ${DAY}`],
        });
        // Two accounts of the PC are one here: the last word of both.
        const second = xtream([recent(5, DAY + HOUR)], { id: 'other-id' });
        expect(compared(account, second).later).toEqual([...others, ninth]);
    });

    it('is a category he hides here too, unless a PC showed it since', () => {
        const account = xtream([category(7, DAY, 0), category(8, DAY, 1)]);
        const { here, seen } = firstReading(account);
        const own = changed<XtreamPlaylistBackupEntry>(here, {
            hiddenCategories: live(7, 8, 9),
        });
        const later = (there: PhoneBackupAccount, before: SeenAccounts) =>
            comparePhoneTitles(phoneTwins([there], own), before, NOW).later.map(
                ({ kind, type, id, at }) => [kind, type, id, at].join(' ')
            );
        const [seventh, ninth] = [7, 9].map(
            (id) => `category live ${id} ${NOW}`
        );
        expect(later(account, seen)).toEqual([seventh, ninth]);
        const anew = xtream([category(7, DAY + HOUR, 0), category(8, DAY, 1)]);
        expect(later(anew, seen)).toEqual([ninth]);
        // Never read here: nothing says who spoke last.
        expect(later(account, {})).toEqual([ninth]);
        // Shown here, hidden there: this phone may never have taken it.
        const none = changed<XtreamPlaylistBackupEntry>(here, {
            hiddenCategories: [],
        });
        expect(
            comparePhoneTitles(phoneTwins([account], none), seen, NOW).later
        ).toEqual([]);
    });

    it('leaves by the names and in the values of the PC’s own rows', () => {
        const lists: Record<string, unknown> = {
            [favorites]: { [PHONE]: ['movie:1', 'movie:2'] },
            [recentItems]: {
                [PHONE]: [
                    {
                        id: 'movie:1',
                        viewedAt: iso(DAY + HOUR),
                        collectionItem: {
                            title: 'Vu',
                            poster_url: 'http://img.example/1.jpg',
                        },
                    },
                ],
            },
            [playbackPositions]: {
                [PHONE]: [
                    {
                        contentType: 'episode',
                        contentXtreamId: 5,
                        seriesXtreamId: 50,
                        seasonNumber: 1,
                        episodeNumber: 2,
                        positionSeconds: 90.7,
                        durationSeconds: 1400,
                        updatedAt: iso(DAY),
                    },
                ],
            },
            [collectionItems]: {
                [PHONE]: {
                    'movie:1': {
                        type: 'movie',
                        xtream_id: 1,
                        title: 'Film 1',
                        original_title: '',
                        poster_url: 'http://img.example/1.jpg',
                        tmdb_id: 603,
                        release_year: null,
                        rating: '8',
                    },
                },
            },
            [PHONE_CATEGORIES_KEY]: {
                [PHONE]: { live: { hidden: [7], shownByHand: [8] } },
            },
        };
        const valueOf = phoneValues({
            getItem: (key) => JSON.stringify(lists[key]) ?? null,
        });
        const gesture = (
            kind: PhoneGesture['kind'],
            type: string,
            id: string
        ): PhoneGesture => ({
            ...{ key: id, op: 'put', seq: 1, playlistId: PHONE },
            ...{ kind, type, id, changedAt: DAY },
        });
        expect(valueOf(gesture('favorite', 'movie', '1'))).toEqual({
            type: 'movie',
            xtream_id: 1,
            title: 'Film 1',
            poster_url: 'http://img.example/1.jpg',
            tmdb_id: 603,
            identity_conflict: 0,
            added_at: sqlite(DAY),
            position: 0,
        });
        // A PC refuses a favourite without its name: it waits for it.
        expect(valueOf(gesture('favorite', 'movie', '2'))).toBe('waits');
        expect(valueOf(gesture('favorite', 'movie', '3'))).toBeNull();
        expect(valueOf(gesture('recent', 'movie', '1'))).toEqual({
            type: 'movie',
            xtream_id: 1,
            title: 'Vu',
            viewed_at: sqlite(DAY + HOUR),
        });
        expect(valueOf(gesture('position', 'episode', '5'))).toEqual({
            content_type: 'episode',
            content_xtream_id: 5,
            series_xtream_id: 50,
            season_number: 1,
            episode_number: 2,
            position_seconds: 90,
            duration_seconds: 1400,
            updated_at: sqlite(DAY),
        });
        expect(valueOf(gesture('position', 'vod', '5'))).toBeNull();
        // Shown again, it is written as such.
        for (const [id, hidden] of [
            [7, 1],
            [8, 0],
        ])
            expect(valueOf(gesture('category', 'live', String(id)))).toEqual({
                type: 'live',
                xtream_id: id,
                hidden,
            });
    });
});

describe('What the phone remembers of a reading', () => {
    it('holds no address, no name and no password', () => {
        const { seen } = read([
            xtream([favorite(1, DAY, 'Alien')]),
            m3u([channel(1)], [watched(2, DAY)]),
        ]);
        expect(Object.keys(seen)).toEqual([
            accountSeenKey(XTREAM_ID),
            accountSeenKey('list-1'),
        ]);
        const kept = JSON.stringify(seen);
        for (const secret of [
            'secret',
            'hugo',
            'example',
            'http',
            'Compte',
            'Alien',
            'Chaîne',
            'Adultes',
        ])
            expect(kept).not.toContain(secret);
    });
});
