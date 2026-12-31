import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    observeContentLanguageChanges,
    PlaylistsService,
    XTREAM_USER_DATA_KEYS,
} from '@iptvnator/services';
import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import { PHONE_CATEGORIES_KEY } from '@iptvnator/services/xtream-phone-categories';
import {
    BackupCryptoError,
    type FirebaseSession,
} from '@iptvnator/shared/firebase-backup';
import type {
    PhoneBackup,
    PhoneBackupAccount,
    PhoneHeardTitle,
    PhoneReader,
} from '@iptvnator/shared/firebase-backup/phone';
import {
    AURORA_HIDDEN_TITLES_STORAGE_KEY,
    AURORA_HOME_HIDDEN_STORAGE_KEY,
    AURORA_LIVE_VERSIONS_STORAGE_KEY,
    AURORA_SHEET_CHOICE_KEY_PREFIX,
    AURORA_TITLE_LISTS_STORAGE_KEY,
    AURORA_WAITED_SEARCHES_STORAGE_KEY,
    HEARD_FRENCH_PREFIX,
    PHONE_LISTENED_PREFIX,
    type HeardFrenchEntry,
    type XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';
import {
    auroraHomeHiddenMark,
    auroraTitleListsText,
    setAuroraListedTitle,
} from '@iptvnator/shared/interfaces/aurora-sync';
import { of } from 'rxjs';
import type { PhoneFirebaseConnection } from './phone-firebase';
import {
    account,
    again,
    backup,
    connect,
    connected,
    DAY,
    eachOnAFreshPhone,
    favorite,
    favoritesHeld,
    held,
    hold,
    importedFile,
    importText,
    KEY,
    listenToNewTitles,
    readBackup,
    readHeard,
    replied,
    restored,
    send,
    sendLists,
    sendMarks,
    SIGN_IN,
} from './test-stubs/phone-backup-reading.stub';

/**
 * From the sign-in to the app holding the backup (the mobile app, 4.2): what
 * is asked of Firebase, what the import is given, what is remembered. The
 * seal has its own test, against the PC's real code (electron-backend,
 * `phone-backup-read.spec.ts`); what is joined, in `phone-backup-*.spec.ts`.
 */

const { forgetPhoneFirebase, rereadPhoneFirebase } =
    await import('./phone-firebase');
const { readHeardOfTheDay } = await import('./phone-heard');
const {
    clearGestures,
    gesturesOwner,
    noteGestures,
    noteLists,
    waitingGestures,
} = await import('./phone-gestures');
const { PhoneSender } = await import('./phone-outgoing');

/** The app's word on its network: what is heavy waits for the Wi-Fi (4.16). */
const onMobileData = (waits: boolean) =>
    Object.assign(globalThis, {
        AuroraPhone: { tell: () => undefined, network: { waits } },
    });

/** The PC window's lists, by their name in the backup (4.6). */
const SHEET = `${AURORA_SHEET_CHOICE_KEY_PREFIX}film-1`;
const LISTS: Record<string, string> = {
    homeHidden: '["movie:1"]',
    hiddenTitles:
        '[{"type":"vod","name":"Dune"},{"type":"live","name":"FR - TF1"}]',
    waitedSearches: '[{"term":"dune"}]',
    liveVersions: '[["fr|tf1","fr - tf1 hd"]]',
    titleLists: auroraTitleListsText(
        setAuroraListedTitle(
            [],
            'later',
            { account: 'acc-1', type: 'movie', id: '1', name: 'Film 1' },
            true,
            DAY
        ) ?? []
    ),
    sheetChoices: JSON.stringify([[SHEET, '{"mode":"provider","at":5}']]),
};

describe('The phone reads its Firebase backup', () => {
    eachOnAFreshPhone();

    it('signs in, reads with the password, and gives it all to the import', async () => {
        readBackup.mockResolvedValue(
            backup({
                settings: [
                    {
                        name: 'app.tmdb',
                        at: DAY,
                        json: '{"enabled":true,"apiKey":"tmdb-key"}',
                    },
                    ...Object.keys(LISTS).map((name) => ({
                        name: `lists.${name}`,
                        at: DAY,
                        json: JSON.stringify(LISTS[name]),
                    })),
                ],
            })
        );
        expect(await connect()).toMatchObject({ ok: true, outcome: 'taken' });
        expect(send).toHaveBeenCalledTimes(1);
        const [url, init] = send.mock.calls[0];
        expect(url).toContain('signInWithPassword');
        expect(JSON.parse(init.body as string)).toMatchObject({
            email: SIGN_IN.email,
            password: SIGN_IN.password,
        });
        expect(readBackup.mock.calls[0][1].uid).toBe('uid-1');
        expect(readBackup.mock.calls[0][2]).toBe(SIGN_IN.password);

        const file = importedFile();
        expect(file.kind).toBe('iptvnator-playlist-backup');
        expect(file.settings).toEqual({
            epgUrls: [],
            values: { tmdb: { enabled: true, apiKey: 'tmdb-key' } },
        });
        expect(file.playlists).toHaveLength(1);
        expect(file.playlists[0]).toMatchObject({
            connection: { password: 'secret' },
        });
        // Taken off his Home, hidden one by one, waited for, the version of a
        // channel, his own lists, and the sheet he chose by hand (4.6, 4.78).
        expect(
            [
                AURORA_HOME_HIDDEN_STORAGE_KEY,
                AURORA_HIDDEN_TITLES_STORAGE_KEY,
                AURORA_WAITED_SEARCHES_STORAGE_KEY,
                AURORA_LIVE_VERSIONS_STORAGE_KEY,
                AURORA_TITLE_LISTS_STORAGE_KEY,
                SHEET,
            ].map((key) => localStorage.getItem(key))
        ).toEqual([
            LISTS['homeHidden'],
            LISTS['hiddenTitles'],
            LISTS['waitedSearches'],
            LISTS['liveVersions'],
            LISTS['titleLists'],
            '{"mode":"provider","at":5}',
        ]);
    });

    it('reads again with the key held, and imports nothing when all is there', async () => {
        const connection = await connected();
        expect(await again(connection)).toMatchObject({
            ok: true,
            outcome: 'same',
        });
        expect(readBackup.mock.calls[1][2]).toBe(KEY);
        // The session is still good: no second sign-in.
        expect(send).toHaveBeenCalledTimes(1);

        // DEFAUT-TELEPHONE-CHAINE-MASQUEE-AU-PC-RESTE-F1 (Hugo, 29 Dec 2026 at
        // 20:32): it had taken an empty list, and refused each one since. A
        // channel hidden on his PC, then shown again, is so here.
        for (const entries of [
            [],
            [{ type: 'live', name: 'FR - TF1', at: 10 }],
            [{ off: 'live', name: 'FR - TF1', at: 20 }],
        ]) {
            const text = JSON.stringify(entries);
            readBackup.mockResolvedValue(
                backup({
                    settings: [
                        {
                            name: 'lists.hiddenTitles',
                            at: DAY,
                            json: JSON.stringify(text),
                        },
                    ],
                })
            );
            expect(await again(connection)).toMatchObject({ outcome: 'same' });
            expect(localStorage.getItem(AURORA_HIDDEN_TITLES_STORAGE_KEY)).toBe(
                text
            );
        }
        expect(importText).toHaveBeenCalledTimes(1);
    });

    it('remembers what it read: a favourite taken off here stays off', async () => {
        readBackup.mockResolvedValue(backup({ accounts: [account(1, 2)] }));
        const connection = await connected();
        const entry = held[0] as XtreamPlaylistBackupEntry;
        hold([
            {
                ...entry,
                userState: {
                    ...entry.userState,
                    favorites: entry.userState.favorites.slice(1),
                },
            },
        ]);
        const left = favoritesHeld();
        expect(await again(connection)).toMatchObject({ outcome: 'same' });
        expect(favoritesHeld()).toEqual(left);

        // Signed out, all is forgotten: the backup comes back whole.
        forgetPhoneFirebase(connection);
        expect(await again(connection)).toMatchObject({ outcome: 'taken' });
        expect(favoritesHeld().sort()).toEqual([1, 2]);
    });

    // 4.65: read at each opening, taken a moment later.
    it('takes only when it may, with what he did meanwhile, and the open pages show it', async () => {
        const connection = await connected();
        const pages = [
            'iptvnator-favorites-changed',
            'iptvnator-history-changed',
        ];
        const told: string[] = [];
        const hear = ({ type }: Event) => told.push(type);
        for (const page of pages) window.addEventListener(page, hear);
        const stop = observeActivityChanges(() => told.push('positions'));
        const mayTake = jest.fn(async () => true);
        const asked = () =>
            rereadPhoneFirebase(
                TestBed.inject(Injector),
                SIGN_IN,
                connection,
                mayTake
            );
        try {
            readBackup.mockResolvedValue(backup({ accounts: [account(1, 2)] }));
            mayTake.mockResolvedValueOnce(false);
            expect(await asked()).toEqual({ ok: false, error: 'not-taken' });
            expect(importText).toHaveBeenCalledTimes(1);

            // The import replaces what the app holds: his own is in it.
            mayTake.mockImplementationOnce(async () => {
                const entry = held[0] as XtreamPlaylistBackupEntry;
                const { favorites } = entry.userState;
                const mine = { ...favorites[0], xtreamId: 3 };
                hold([
                    {
                        ...entry,
                        userState: {
                            ...entry.userState,
                            favorites: [...favorites, mine],
                        },
                    },
                ]);
                return true;
            });
            expect(told).toEqual([]);
            expect(await asked()).toMatchObject({ outcome: 'taken' });
            expect(favoritesHeld().sort()).toEqual([1, 2, 3]);
            expect(importText.mock.calls[1][2]).toEqual({ inPlace: true });
            expect(told).toEqual([...pages, 'positions']);

            // Nothing new: no page reads anything again.
            expect(await asked()).toMatchObject({ outcome: 'same' });
            expect(told).toHaveLength(3);
        } finally {
            stop();
            for (const page of pages) window.removeEventListener(page, hear);
        }
    });

    it('takes the source he pinned for a film on a PC: one pin a film, the latest of both sides (4.34)', async () => {
        const HOUR = 3_600_000;
        const film = 'tmdb:603';
        const pinned = (
            contentId: number,
            at: number,
            playlistId = 'account-1'
        ): PhoneBackup['pins'][number] => ({
            segment: `hash of ${film}`,
            at,
            pin: { matchKey: film, playlistId, contentId },
        });
        const own = (contentId: number, at: number) => ({
            matchKey: film,
            contentId,
            updatedAt: new Date(at).toISOString(),
        });
        const second: PhoneBackupAccount = {
            ...account(2),
            id: 'account-2',
            value: { ...account().value, serverUrl: 'http://other.example' },
        };
        const accounts = [account(1), second];
        const say = (pin: PhoneBackup['pins'][number]) =>
            readBackup.mockResolvedValue(backup({ accounts, pins: [pin] }));
        const entries = () => held as XtreamPlaylistBackupEntry[];
        const urlOf = ({ connection }: XtreamPlaylistBackupEntry) =>
            connection.serverUrl;
        const pinsHeld = () =>
            entries().map(({ userState }) => userState.sourcePins);
        /** The next reading's end, then what each account holds. */
        const after = async (pin: PhoneBackup['pins'][number]) => {
            say(pin);
            const before = entries();
            const answer = await again(connection);
            const written = entries();
            // The import leaves alone an account its file does not name.
            hold(
                before.map(
                    (entry) =>
                        written.find((it) => urlOf(it) === urlOf(entry)) ??
                        entry
                )
            );
            return [answer.ok && answer.outcome, ...pinsHeld()];
        };
        /** His own choice on the phone, between two readings. */
        const choose = (
            place: number,
            ...sourcePins: ReturnType<typeof own>[]
        ) => {
            hold(
                entries().map((entry, i) =>
                    i === place
                        ? {
                              ...entry,
                              userState: { ...entry.userState, sourcePins },
                          }
                        : entry
                )
            );
        };

        // Its account did not come: it waits, and is not remembered.
        say(pinned(501, DAY, 'account-3'));
        const connection = await connected();
        expect(pinsHeld()).toEqual([undefined, undefined]);
        const first = [own(501, DAY)];
        expect(await after(pinned(501, DAY))).toEqual([
            'taken',
            first,
            undefined,
        ]);
        expect(favoritesHeld()).toEqual([1]);
        expect(await after(pinned(501, DAY))).toEqual([
            'same',
            first,
            undefined,
        ]);

        // Pinned here since: an older word of the PC does not undo it, even
        // for the other account; a newer one does, and the first lets it go.
        const mine = [own(777, DAY + 2 * HOUR)];
        choose(0, ...mine);
        const older = pinned(502, DAY + HOUR, 'account-2');
        expect(await after(older)).toEqual(['same', mine, undefined]);
        const newer = pinned(503, DAY + 3 * HOUR, 'account-2');
        const theirs = [own(503, DAY + 3 * HOUR)];
        expect(await after(newer)).toEqual(['taken', [], theirs]);

        // Taken off here: it stays off, until a PC pins it anew.
        choose(1);
        expect(await after(newer)).toEqual(['same', [], []]);
        const anew = pinned(504, DAY + 4 * HOUR, 'account-2');
        const last = [own(504, DAY + 4 * HOUR)];
        expect(await after(anew)).toEqual(['taken', [], last]);

        // Taken off on the PC.
        const off = { ...anew, at: DAY + 5 * HOUR, pin: null };
        expect(await after(off)).toEqual(['taken', [], []]);
    });

    it('remembers nothing of a reading the app could not take whole', async () => {
        importText.mockResolvedValue(restored({ failed: 1 }));
        expect(await connect()).toMatchObject({ ok: true, outcome: 'partly' });
        expect(localStorage.length).toBe(0);
    });

    it('says so when a place of the backup was damaged', async () => {
        readBackup.mockResolvedValue(backup({ damaged: 1 }));
        expect(await connect()).toMatchObject({ ok: true, outcome: 'partly' });
    });

    it('names each failure, and touches nothing in the app', async () => {
        readBackup.mockResolvedValueOnce(null);
        expect(await connect()).toEqual({ ok: false, error: 'no-backup' });
        readBackup.mockRejectedValueOnce(new BackupCryptoError('unreadable'));
        expect(await connect()).toEqual({ ok: false, error: 'unreadable' });
        readBackup.mockRejectedValueOnce(new Error(SIGN_IN.password));
        expect(await connect()).toEqual({ ok: false, error: 'unknown' });
        send.mockImplementationOnce(() =>
            replied(400, { error: { message: 'INVALID_LOGIN_CREDENTIALS' } })
        );
        expect(await connect()).toEqual({
            ok: false,
            error: 'wrong-credentials',
        });
        send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        expect(await connect()).toEqual({ ok: false, error: 'offline' });
        expect(importText).not.toHaveBeenCalled();
        expect(localStorage.length).toBe(0);
    });

    // The mobile app, 4.7: what the PCs listened to, 10 MB of the backup.
    it('takes the titles his PCs heard in French, once a day, on Wi-Fi, once the moment is quiet', async () => {
        const HOUR = 60 * 60 * 1000;
        const title = (id: number, v: string, n: string): PhoneHeardTitle => ({
            id,
            f: v === 'french',
            v,
            n,
            t: id,
        });
        const dune = title(7, 'french', 'EN - Dune (2021)');
        readHeard
            .mockReset()
            .mockImplementation(async (...asked) =>
                asked[3] === 'movie'
                    ? [dune, title(8, 'other', 'DE - Das Boot')]
                    : [title(9, 'unknown', 'EN - Dark (MULTI) (FR)')]
            );
        const row = () =>
            JSON.parse(
                localStorage.getItem(`${HEARD_FRENCH_PREFIX}phone-1`) ?? 'null'
            ) as Record<string, { n: string }> | null;
        let now = Date.now();
        const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
        const told = jest.fn();
        const stop = observeContentLanguageChanges(told);
        try {
            const connection = await connected();
            const quiet = jest.fn(async () => undefined);
            const look = () =>
                readHeardOfTheDay(
                    TestBed.inject(Injector),
                    SIGN_IN,
                    connection,
                    quiet
                );
            onMobileData(true);
            await look();
            // The Wi-Fi left while a film played.
            onMobileData(false);
            quiet.mockImplementationOnce(async () => {
                onMobileData(true);
            });
            await look();
            expect(readHeard).not.toHaveBeenCalled();
            expect(quiet).toHaveBeenCalledTimes(1);

            onMobileData(false);
            await look();
            expect(readHeard.mock.calls.map((call) => call.slice(2))).toEqual([
                ['hash of account-1', 'movie'],
                ['hash of account-1', 'series'],
            ]);
            // Of the account as this phone names it, and only those in French.
            const { id: _, ...kept } = dune;
            expect(row()).toEqual({
                'movie:7': kept,
                'series:9': expect.objectContaining({
                    n: 'EN - Dark (MULTI) (FR)',
                }),
            });
            expect(told).toHaveBeenCalledTimes(1);
            await again(connection);
            await look();
            expect(readHeard).toHaveBeenCalledTimes(2);

            // The day after, the network fails: the titles stay, and it is
            // asked again an hour later, not at each opening.
            now += 24 * HOUR;
            send.mockImplementation(() =>
                replied(200, {
                    user_id: 'uid-1',
                    id_token: 'new-id-token',
                    refresh_token: 'new-refresh-token',
                    expires_in: '86400',
                })
            );
            readHeard.mockRejectedValueOnce(new TypeError('Failed to fetch'));
            await look();
            await look();
            expect(readHeard).toHaveBeenCalledTimes(3);
            now += HOUR;
            await look();
            expect(readHeard).toHaveBeenCalledTimes(5);
            expect(Object.keys(row() ?? {})).toEqual(['movie:7', 'series:9']);
            // The same titles: no screen reads its lists again for nothing.
            expect(told).toHaveBeenCalledTimes(1);

            // Signed out: nothing more is asked, what was taken stays.
            forgetPhoneFirebase(connection);
            now += 24 * HOUR;
            await look();
            expect(readHeard).toHaveBeenCalledTimes(5);
            expect(row()).not.toBeNull();
        } finally {
            stop();
            clock.mockRestore();
            Reflect.deleteProperty(globalThis, 'AuroraPhone');
        }
    });

    // The mobile app, 4.8: what arrived since, his PC off.
    it('then listens itself to the titles arrived since, and keeps what it heard until a PC has', async () => {
        const DAY_MS = 24 * 60 * 60 * 1000;
        let now = Date.now();
        const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
        const told = jest.fn();
        const stop = observeContentLanguageChanges(told);
        const row = (prefix: string) =>
            Object.keys(
                JSON.parse(
                    localStorage.getItem(`${prefix}phone-1`) ?? '{}'
                ) as object
            );
        const said = (
            id: number,
            v: HeardFrenchEntry['v'],
            n = `EN - Film ${id}`
        ): [string, HeardFrenchEntry] => [
            `movie:${id}`,
            { f: v === 'french', v, n, t: now },
        ];
        const heardByPcs = (...entries: [string, HeardFrenchEntry][]) =>
            readHeard.mockReset().mockImplementation(async (...asked) =>
                asked[3] === 'movie'
                    ? entries.map(([key, entry]) => ({
                          id: Number(key.slice('movie:'.length)),
                          ...entry,
                      }))
                    : []
            );
        const knownThen = (call: number) =>
            Object.keys(listenToNewTitles.mock.calls[call][1]);
        try {
            const connection = await connected();
            // A session of a month: Firebase is not what is tested here.
            const session = {
                ...connection.session,
                expiresAt: now + 60 * DAY_MS,
            };
            const look = () =>
                readHeardOfTheDay(
                    TestBed.inject(Injector),
                    SIGN_IN,
                    { ...connection, session },
                    async () => undefined
                );
            heardByPcs(said(7, 'french'), said(8, 'other'));
            const NAMED = 'EN - Film 20 (FR)';
            listenToNewTitles.mockImplementationOnce(
                async (_id, _all, note) => {
                    note([
                        ['movie:20', { f: true, v: 'unknown', n: NAMED, t: 0 }],
                    ]);
                    return async () => {
                        // Its name was enough to show it, before any sheet.
                        expect(told).toHaveBeenCalledTimes(1);
                        expect(row(HEARD_FRENCH_PREFIX)).toEqual([
                            'movie:7',
                            'movie:20',
                        ]);
                        note([
                            said(20, 'other', NAMED),
                            said(21, 'french'),
                            said(22, 'other'),
                        ]);
                    };
                }
            );
            await look();
            // Of the PCs, all they heard: what they read is not read again.
            expect(listenToNewTitles.mock.calls[0][0]).toBe('phone-1');
            expect(knownThen(0)).toEqual(['movie:7', 'movie:8']);
            expect(row(HEARD_FRENCH_PREFIX)).toEqual(['movie:7', 'movie:21']);
            expect(told).toHaveBeenCalledTimes(2);

            // The day after, his PC still off: nothing is lost, nor asked again.
            now += DAY_MS;
            await look();
            expect(knownThen(1).sort()).toEqual([
                'movie:20',
                'movie:21',
                'movie:22',
                'movie:7',
                'movie:8',
            ]);
            expect(row(HEARD_FRENCH_PREFIX)).toEqual(['movie:7', 'movie:21']);
            expect(told).toHaveBeenCalledTimes(2);

            // A PC read one of them: its word alone is kept.
            now += DAY_MS;
            heardByPcs(said(7, 'french'), said(8, 'other'), said(21, 'other'));
            await look();
            expect(row(PHONE_LISTENED_PREFIX)).toEqual([
                'movie:20',
                'movie:22',
            ]);
            expect(row(HEARD_FRENCH_PREFIX)).toEqual(['movie:7']);
            expect(told).toHaveBeenCalledTimes(3);

            // Too old to be asked again: not kept for nothing.
            now += 31 * DAY_MS;
            await look();
            expect(row(PHONE_LISTENED_PREFIX)).toEqual([]);
        } finally {
            stop();
            clock.mockRestore();
        }
    });

    it('renews a session that ended, without asking for the password', async () => {
        const connection = await connected();
        send.mockImplementationOnce(() =>
            replied(200, {
                user_id: 'uid-1',
                id_token: 'new-id-token',
                refresh_token: 'new-refresh-token',
                expires_in: '3600',
            })
        );
        const ended: FirebaseSession = { ...connection.session, expiresAt: 0 };
        const answer = await again({ ...connection, session: ended });
        expect(send).toHaveBeenCalledTimes(2);
        expect(answer).toMatchObject({
            ok: true,
            connection: { session: { idToken: 'new-id-token' } },
        });
    });

    // 5.1: what he does on his PCs comes while the app is on screen.
    it('reads what it heard before the network, and says once the app has it, an account refused too', async () => {
        const connection = await connected();
        const heard: PhoneReader = { read: jest.fn() };
        const taken = jest.fn();
        const asked = (may: boolean) =>
            rereadPhoneFirebase(
                TestBed.inject(Injector),
                SIGN_IN,
                connection,
                async () => may,
                () => ({ client: heard, taken })
            );
        readBackup.mockResolvedValue(backup({ accounts: [account(1, 2)] }));
        await asked(false);
        expect(readBackup.mock.calls[1][0]).toBe(heard);
        expect(taken).not.toHaveBeenCalled();
        importText.mockResolvedValue(restored({ failed: 1 }));
        expect(await asked(true)).toMatchObject({ outcome: 'partly' });
        expect(taken).toHaveBeenCalledTimes(1);
    });

    // 5.1: what he does on this phone leaves for the backup.
    describe('and what he did on this phone', () => {
        type Child = PhoneBackupAccount['children'][number];
        const HOUR = 3_600_000;
        const OWNER = gesturesOwner(SIGN_IN);
        const iso = (at: number): string => new Date(at).toISOString();
        /** As a PC writes it: UTC, to the second. */
        const pcText = (at: number): string =>
            iso(at).slice(0, 19).replace('T', ' ');
        const says = (...children: readonly Child[]) =>
            readBackup.mockResolvedValue(
                backup({ accounts: [{ ...account(), children }] })
            );
        /** Channels hidden by hand at `at`, as the app keeps them. */
        const hiddenText = (at: number, ...names: readonly string[]): string =>
            JSON.stringify(names.map((name) => ({ type: 'live', name, at })));
        const AHEAD = 90_000;
        /** Firebase says its clock, and that his key is the right one. */
        const answers = () =>
            send
                .mockReset()
                .mockImplementation((url) =>
                    replied(
                        200,
                        url.includes('/clock/')
                            ? Date.now() + AHEAD
                            : url.includes('/backupKey/')
                              ? 'the check'
                              : null
                    )
                );
        const change = (
            over: Partial<XtreamPlaylistBackupEntry['userState']>
        ): XtreamPlaylistBackupEntry => {
            const entry = held[0] as XtreamPlaylistBackupEntry;
            hold([{ ...entry, userState: { ...entry.userState, ...over } }]);
            return entry;
        };

        it('keeps off what he took off here, and shown a category he shows again, all still waiting, until a PC says otherwise', async () => {
            const hides = (at: number): Child => ({
                ...{ kind: 'category', type: 'live', id: '7', at },
                value: { type: 'live', xtream_id: 7, hidden: 1 },
            });
            const hiddenHeld = () => change({}).userState.hiddenCategories;
            const seventh = { categoryType: 'live' as const, xtreamId: 7 };
            says(favorite(1), favorite(2), hides(DAY));
            const connection = await connected();
            expect(hiddenHeld()).toEqual([seventh]);
            const { exportedId, userState } = change({});
            change({
                favorites: userState.favorites.filter(
                    ({ xtreamId }) => xtreamId !== 1
                ),
                hiddenCategories: [],
            });
            const did = (
                key: string,
                before: readonly unknown[],
                after: readonly unknown[]
            ) =>
                noteGestures(
                    OWNER,
                    {
                        key,
                        before: { [exportedId]: before },
                        after: { [exportedId]: after },
                    },
                    DAY + 2 * HOUR
                );
            const { favorites } = XTREAM_USER_DATA_KEYS;
            did(favorites, ['movie:1', 'movie:2'], ['movie:2']);
            did(PHONE_CATEGORIES_KEY, [seventh], []);

            // Touched on a PC, but before he did.
            const touched = (at: number) =>
                says({ ...favorite(1), at }, favorite(2), hides(at));
            touched(DAY + HOUR);
            expect(await again(connection)).toMatchObject({ outcome: 'same' });
            expect(favoritesHeld()).toEqual([2]);
            expect(hiddenHeld()).toEqual([]);
            touched(DAY + 3 * HOUR);
            expect(await again(connection)).toMatchObject({ outcome: 'taken' });
            expect(favoritesHeld().sort()).toEqual([1, 2]);
            expect(hiddenHeld()).toEqual([seventh]);

            // Shown again on a PC, then hidden here with no room to note it:
            // the next reading finds it.
            clearGestures(OWNER, waitingGestures(OWNER));
            const shown = { type: 'live', xtream_id: 7, hidden: 0 };
            says(favorite(1), favorite(2), {
                ...hides(DAY + 4 * HOUR),
                value: shown,
            });
            await again(connection);
            expect(hiddenHeld()).toEqual([]);
            change({ hiddenCategories: [seventh] });
            await again(connection);
            expect(waitingGestures(OWNER)).toEqual([
                expect.objectContaining({ kind: 'category', id: '7' }),
            ]);
        });

        it('leaves a list that says more than the backup just read, never than an older reading of it', async () => {
            const connection = await connected();
            const hiddenThere = (...names: readonly string[]) =>
                readBackup.mockResolvedValue(
                    backup({
                        settings: [
                            {
                                name: 'lists.hiddenTitles',
                                at: DAY,
                                json: JSON.stringify(hiddenText(10, ...names)),
                            },
                        ],
                    })
                );
            const waiting = async (kept: boolean) => {
                await rereadPhoneFirebase(
                    TestBed.inject(Injector),
                    SIGN_IN,
                    connection,
                    undefined,
                    (client) => ({ client, kept, taken: () => undefined })
                );
                return waitingGestures(OWNER).map(({ kind, id }) => [kind, id]);
            };
            localStorage.setItem(
                AURORA_HIDDEN_TITLES_STORAGE_KEY,
                hiddenText(10, 'FR - TF1', 'FR - M6')
            );
            hiddenThere('FR - TF1');
            expect(await waiting(true)).toEqual([]);
            expect(await waiting(false)).toEqual([['list', 'hiddenTitles']]);

            // The backup has it all: nothing more to say.
            clearGestures(OWNER, waitingGestures(OWNER));
            hiddenThere('FR - TF1', 'FR - M6', 'FR - W9');
            expect(await waiting(false)).toEqual([]);
            expect(localStorage.getItem(AURORA_HIDDEN_TITLES_STORAGE_KEY)).toBe(
                hiddenText(10, 'FR - TF1', 'FR - M6', 'FR - W9')
            );
            // The sheets he chose here, a key each, leave too.
            localStorage.setItem(SHEET, '{"mode":"provider","at":5}');
            expect(await waiting(false)).toEqual([['list', 'sheetChoices']]);
        });

        it('leaves what the backup has not, or older, at its own date, and only once', async () => {
            const recent = (at: number): Child => ({
                kind: 'recent',
                type: 'movie',
                id: '6',
                at,
                value: { title: 'Film 6', viewed_at: pcText(at) },
            });
            const place: Child = {
                kind: 'position',
                type: 'vod',
                id: '7',
                at: DAY,
                value: { position_seconds: 90, updated_at: pcText(DAY) },
            };
            const waiting = () =>
                waitingGestures(OWNER).map(({ op, kind, id, changedAt }) => [
                    op,
                    kind,
                    id,
                    changedAt,
                ]);
            const VIEWED = DAY + HOUR + 345;
            const connection = await connected();
            change({
                // Added here before this phone knew the backup: no date.
                favorites: [
                    { contentType: 'movie', xtreamId: 1 },
                    { contentType: 'movie', xtreamId: 5 },
                ],
                recentlyViewed: [
                    {
                        contentType: 'movie',
                        xtreamId: 6,
                        viewedAt: iso(VIEWED),
                    },
                ],
                playbackPositions: [
                    {
                        contentType: 'vod',
                        contentXtreamId: 7,
                        positionSeconds: 90,
                        updatedAt: iso(DAY),
                    },
                ],
            });

            says(favorite(1), recent(DAY), place);
            expect(await again(connection)).toMatchObject({ outcome: 'same' });
            expect(waiting()).toEqual([
                ['put', 'favorite', '5', expect.any(Number)],
                ['put', 'recent', '6', VIEWED],
            ]);

            // Sent: the backup says it back, to the second.
            clearGestures(OWNER, waitingGestures(OWNER));
            const added = DAY + 2 * HOUR;
            const fifth: Child = {
                ...favorite(5),
                at: added,
                value: { title: 'Film 5', added_at: pcText(added) },
            };
            says(favorite(1), fifth, recent(VIEWED), place);
            expect(await again(connection)).toMatchObject({ outcome: 'same' });
            expect(waiting()).toEqual([]);

            // Dated since: taken off on a PC, they go here too.
            const off = { at: DAY + 3 * HOUR, value: null };
            says(
                { ...favorite(1), ...off },
                { ...fifth, ...off },
                recent(VIEWED),
                place
            );
            expect(await again(connection)).toMatchObject({ outcome: 'taken' });
            expect(favoritesHeld()).toEqual([]);
            expect(waiting()).toEqual([]);
        });

        it('sends it where the backup has the account, by Firebase’s clock, until he signs out', async () => {
            const connection = await connected();
            const here = [
                { _id: 'phone-1', serverUrl: 'http://srv.example' },
                // Added on this phone: the backup does not know it yet.
                { _id: 'new', serverUrl: 'http://other.example' },
            ].map((one) => ({ ...one, username: 'hugo' }));
            jest.spyOn(
                TestBed.inject(PlaylistsService),
                'getAllPlaylists'
            ).mockReturnValue(of(here) as never);
            answers();
            sendMarks.mockReset();
            let now: PhoneFirebaseConnection | null = connection;
            const refused = jest.fn();
            const sender = new PhoneSender(
                OWNER,
                TestBed.inject(Injector),
                SIGN_IN,
                {
                    connection: () => now,
                    onSession: () => undefined,
                    onRefused: refused,
                    // What his PCs' streams said, while the app is on screen.
                    heard: () => ({
                        read: jest.fn().mockResolvedValue({ value: DAY }),
                    }),
                }
            );
            // Nothing waits: Firebase is asked nothing.
            await sender.flush();
            expect(send).not.toHaveBeenCalled();

            const adds = (playlistId: string, ...ids: readonly number[]) =>
                noteGestures(
                    OWNER,
                    {
                        key: XTREAM_USER_DATA_KEYS.favorites,
                        before: {},
                        after: { [playlistId]: ids.map((id) => `movie:${id}`) },
                    },
                    DAY
                );
            adds('phone-1', 1, 2);
            adds('new', 3);
            adds('left this phone', 4);
            const keep = (key: string, ofPhone: unknown) =>
                localStorage.setItem(
                    key,
                    JSON.stringify({ 'phone-1': ofPhone })
                );
            keep(XTREAM_USER_DATA_KEYS.favorites, ['movie:1', 'movie:2']);
            // The second one's name is not known yet.
            keep(XTREAM_USER_DATA_KEYS.collectionItems, {
                'movie:1': { type: 'movie', xtream_id: 1, title: 'Film 1' },
            });
            const left = () =>
                waitingGestures(OWNER).map(({ playlistId, id }) =>
                    [playlistId, id].join(' ')
                );

            // Judged outside: a send that throws is taken for a failure.
            const told: Record<string, unknown> = {};
            sendMarks.mockImplementationOnce(async (deps) => {
                const marks = deps.marks();
                told['places'] = marks.map(({ account, id }) => [account, id]);
                told['values'] = marks.map((mark) => deps.valueOf(mark));
                told['device'] = deps.deviceId;
                told['clock'] = deps.clockOffsetMs;
                told['there'] = (
                    await deps.client.read(deps.session, [])
                ).value;
                told['key'] = await deps.checkKey?.(deps.session, true);
                const before = deps.stopped?.();
                await deps.clearMarks(marks);
                now = null;
                told['stopped'] = [before, deps.stopped?.()];
                return { sent: 1, skipped: 0, left: false, error: null };
            });
            await sender.flush();
            expect(sendMarks).toHaveBeenCalledTimes(1);
            expect(told).toEqual({
                places: [['hash of account-1', '1']],
                values: [
                    expect.objectContaining({
                        title: 'Film 1',
                        added_at: pcText(DAY),
                    }),
                ],
                device: expect.stringMatching(/^phone-./),
                clock: expect.any(Number),
                there: DAY,
                key: expect.objectContaining({ right: true }),
                stopped: [false, true],
            });
            expect(Math.abs(Number(told['clock']) - AHEAD)).toBeLessThan(5_000);
            expect(left()).toEqual(['phone-1 2', 'new 3']);

            // Signed out: what is left stays here.
            adds('phone-1', 1);
            await sender.flush();
            expect(sendMarks).toHaveBeenCalledTimes(1);

            // His password changed on a PC: said once, and nothing more leaves.
            now = connection;
            sendMarks.mockResolvedValue({
                ...{ sent: 0, skipped: 0, left: true },
                error: 'unreadable',
            });
            await sender.flush();
            expect(refused.mock.calls).toEqual([['unreadable']]);
            await sender.flush();
            expect(sendMarks).toHaveBeenCalledTimes(2);
            expect(left()).toEqual(['phone-1 2', 'new 3', 'phone-1 1']);
        });

        it('then sends his lists, joined with the backup’s, once his titles left', async () => {
            const connection = await connected();
            answers();
            const mine = hiddenText(10, 'FR - TF1');
            localStorage.setItem(AURORA_HIDDEN_TITLES_STORAGE_KEY, mine);
            noteLists(OWNER, ['hiddenTitles'], DAY);
            const done = { sent: 0, skipped: 0, left: false, error: null };
            const order: string[] = [];
            const told: Record<string, unknown> = {};
            sendMarks.mockReset().mockImplementation(async () => {
                order.push('titles');
                return done;
            });
            sendLists.mockReset().mockImplementation(async (deps) => {
                order.push('lists');
                const marks = deps.marks();
                const [mark] = marks;
                told['names'] = marks.map((one) => deps.nameOf(one));
                told['texts'] = [null, hiddenText(5, 'FR - M6'), mine].map(
                    (theirs) => deps.joined(mark, theirs)
                );
                told['sealed'] = deps.key === KEY;
                told['key'] = await deps.checkKey?.(deps.session, true);
                await deps.clearMarks(marks);
                return done;
            });
            const sender = new PhoneSender(
                OWNER,
                TestBed.inject(Injector),
                SIGN_IN,
                {
                    connection: () => connection,
                    onSession: () => undefined,
                    onRefused: () => undefined,
                }
            );
            // The network fell on his titles: his lists wait with them.
            sendMarks.mockResolvedValueOnce({
                ...{ sent: 0, skipped: 0, left: true },
                error: 'offline',
            });
            await sender.flush();
            expect(sendLists).not.toHaveBeenCalled();
            await sender.flush();
            sender.stop();
            expect(order).toEqual(['titles', 'lists']);
            expect(told).toEqual({
                names: ['lists.hiddenTitles'],
                texts: [
                    mine,
                    JSON.stringify([
                        { type: 'live', name: 'FR - M6', at: 5 },
                        { type: 'live', name: 'FR - TF1', at: 10 },
                    ]),
                    null,
                ],
                sealed: true,
                key: expect.objectContaining({ right: true }),
            });
            expect(waitingGestures(OWNER)).toEqual([]);
        });

        // Typed here before « Se connecter », an account has another id than
        // on his PCs: a film put in « À voir plus tard » was on one side only.
        it('names an account in his lists as each side does, and leaves out one the backup has not', async () => {
            const connection = await connected();
            const [ofPc] = held as XtreamPlaylistBackupEntry[];
            const other = {
                ...ofPc.connection,
                serverUrl: 'http://other.example',
            };
            hold([
                { ...ofPc, exportedId: 'phone-1' },
                { ...ofPc, exportedId: 'new', connection: other },
            ]);
            jest.spyOn(
                TestBed.inject(PlaylistsService),
                'getAllPlaylists'
            ).mockReturnValue(
                of([
                    {
                        ...{ _id: 'phone-1', username: 'hugo' },
                        serverUrl: 'http://srv.example',
                    },
                    {
                        ...{ _id: 'new', username: 'hugo' },
                        serverUrl: 'http://other.example',
                    },
                ]) as never
            );
            /** The three lists that name accounts, one film each time. */
            const naming = (
                ...films: readonly (readonly [string, number])[]
            ): Record<string, string> => ({
                homeHidden: JSON.stringify(
                    films.map(([account, id]) =>
                        auroraHomeHiddenMark(account, `movie:${id}`, 1_000 + id)
                    )
                ),
                titleLists: auroraTitleListsText([
                    {
                        ...{ id: 'later', name: '', made: 0, named: 0 },
                        titles: films.map(([account, id]) => ({
                            account,
                            type: 'movie' as const,
                            id: String(id),
                            name: `Film ${id}`,
                            at: 1_000 + id,
                        })),
                    },
                ]),
                waitedSearches: JSON.stringify(
                    films.map(([playlistId, id]) => ({
                        term: `film ${id}`,
                        playlistId,
                        since: 1_000 + id,
                    }))
                ),
            });
            const keys: Record<string, string> = {
                homeHidden: AURORA_HOME_HIDDEN_STORAGE_KEY,
                titleLists: AURORA_TITLE_LISTS_STORAGE_KEY,
                waitedSearches: AURORA_WAITED_SEARCHES_STORAGE_KEY,
            };
            const names = Object.keys(keys);
            /** Whatever the order of a list's entries. */
            const parts = (texts: Record<string, string | null>) =>
                names.map((name) =>
                    (JSON.parse(texts[name] ?? '[]') as unknown[])
                        .map((one) => JSON.stringify(one))
                        .sort()
                );
            const kept = () => {
                const texts: Record<string, string | null> = {};
                for (const name of names)
                    texts[name] = localStorage.getItem(keys[name]);
                return parts(texts);
            };
            const there = naming(['account-1', 1]);
            readBackup.mockResolvedValue(
                backup({
                    settings: names.map((name) => ({
                        name: `lists.${name}`,
                        at: DAY,
                        json: JSON.stringify(there[name]),
                    })),
                })
            );
            await again(connection);
            expect(kept()).toEqual(parts(naming(['phone-1', 1])));
            expect(waitingGestures(OWNER)).toEqual([]);

            // The last two were taken before this, under the PC's id; the
            // second film is here under both.
            const mine = naming(
                ['phone-1', 1],
                ['phone-1', 2],
                ['new', 3],
                ['account-1', 4],
                ['account-1', 2]
            );
            for (const name of names)
                localStorage.setItem(keys[name], mine[name]);
            await again(connection);
            expect(kept()).toEqual(
                parts(
                    naming(
                        ['phone-1', 1],
                        ['phone-1', 2],
                        ['new', 3],
                        ['phone-1', 4]
                    )
                )
            );
            expect(waitingGestures(OWNER).map(({ id }) => id)).toEqual(names);

            answers();
            const done = { sent: 0, skipped: 0, left: false, error: null };
            sendMarks.mockReset().mockResolvedValue(done);
            const texts: Record<string, string | null>[] = [];
            sendLists.mockReset().mockImplementation(async (deps) => {
                const marks = deps.marks();
                const joinedWith = (theirs: Record<string, string | null>) => {
                    const joined: Record<string, string | null> = {};
                    for (const mark of marks) {
                        const name = deps.nameOf(mark).slice('lists.'.length);
                        joined[name] = deps.joined(mark, theirs[name]);
                    }
                    return joined;
                };
                const sent = joinedWith(there);
                texts.push(sent, joinedWith(sent));
                await deps.clearMarks(marks);
                return done;
            });
            const sender = new PhoneSender(
                OWNER,
                TestBed.inject(Injector),
                SIGN_IN,
                {
                    connection: () => connection,
                    onSession: () => undefined,
                    onRefused: () => undefined,
                }
            );
            await sender.flush();
            sender.stop();
            expect(parts(texts[0])).toEqual(
                parts(
                    naming(['account-1', 1], ['account-1', 2], ['account-1', 4])
                )
            );
            // Then the backup says it all: the film of « new » still waits.
            expect(Object.values(texts[1])).toEqual([null, null, null]);
        });
    });
});
