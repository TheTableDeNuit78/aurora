import { effect, signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule } from '@ngx-translate/core';
import {
    RELEASED_STREAM_GRACE_MS,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import {
    DownloadItem,
    DownloadsService,
    StreamProbeService,
} from '@iptvnator/services';
import {
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_LOST_GLOBAL,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    AURORA_ELSEWHERE_SEEN_GLOBAL,
    AURORA_ELSEWHERE_STOPPED_GLOBAL,
    AURORA_OTHERS_SEEN_MS,
    AURORA_PLAYING_STOPPED_MS,
    type AuroraOthersSeen,
} from '@iptvnator/shared/interfaces';
import {
    OTHERS_SEEN_ELSEWHERE_KEY,
    OTHERS_SEEN_KEY,
    PlayingAnywhereService,
    PlayingStreamsService,
    SeenThisEveningService,
} from '@iptvnator/ui/playback';
import { of } from 'rxjs';
import {
    ACCOUNT_FULL_CHECK_TIMEOUT_MS,
    AccountFullCheckService,
    PC_LOSSES_WAIT_MS,
} from './account-full-check.service';
import { AccountFullSheetComponent } from './account-full-sheet.component';
import { ACCOUNT_AHEAD_FRESH_MS } from './account-place-ahead';
import { CONNECTION_AHEAD_FRESH_MS } from './connection-ahead';
import { OTHERS_SEEN_DOUBTS_KEY } from './others-seen.service';
import { PlaybackDownloadPauseService } from './playback-download-pause.service';

const ACCOUNT = {
    _id: 'mine',
    serverUrl: 'http://x.example',
    username: 'u',
    password: 'p',
};
const MY_FILM = 'http://x.example/movie/u/p/9.mp4';
const OTHER_ACCOUNT_CHANNEL = 'http://x.example/live/someone/else/1.ts';
const DOWNLOADING: DownloadItem = {
    id: 3,
    playlistId: 'mine',
    xtreamId: 3,
    contentType: 'vod',
    title: 'Le film',
    url: 'http://x.example/movie/u/p/3.mp4',
    status: 'downloading',
};
/** The app's list of downloads becomes `rows`. */
const downloadsBecome = (rows: DownloadItem[]) => {
    TestBed.tick();
    const list = TestBed.inject(DownloadsService).downloads as WritableSignal<
        DownloadItem[]
    >;
    list.set(rows);
    TestBed.tick();
};

function setup(
    userInfo: unknown,
    answer: boolean | undefined = false,
    downloads: DownloadItem[] = [],
    /** What the last run left on disk. */
    leftOnDisk: () => void = () => undefined
) {
    // C319 b: the stream service reads the stops on disk when it is made —
    // each setup is an app that knows nothing yet, not the previous one
    // reopened (that case: playing-streams.service.spec.ts).
    localStorage.removeItem('aurora-stopped-streams');
    localStorage.removeItem(OTHERS_SEEN_KEY);
    localStorage.removeItem(OTHERS_SEEN_ELSEWHERE_KEY);
    localStorage.removeItem(OTHERS_SEEN_DOUBTS_KEY);
    leftOnDisk();
    const getAccountInfo = jest.fn().mockResolvedValue({
        user_info: userInfo,
    });
    const open = jest.fn().mockReturnValue({ afterClosed: () => of(answer) });
    // C226 b: a start that goes ahead may pause a download (its own spec).
    const pauseDownload = jest.fn().mockResolvedValue({ success: true });
    TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot()],
        providers: [
            { provide: XtreamApiService, useValue: { getAccountInfo } },
            {
                provide: DownloadsService,
                useValue: {
                    downloads: signal(downloads),
                    pauseDownload,
                    resumeDownload: jest.fn(),
                },
            },
            { provide: MatDialog, useValue: { open } },
            { provide: MatSnackBar, useValue: { open: jest.fn() } },
        ],
    });
    return {
        service: TestBed.inject(AccountFullCheckService),
        streams: TestBed.inject(PlayingStreamsService),
        getAccountInfo,
        open,
        pauseDownload,
    };
}

const FULL = { active_cons: '1', max_connections: '1' };

const page = window as unknown as Record<string, unknown>;
/** What the PC's main process sets when the phone reports (C407 D). */
const phoneSays = (
    reads: string[],
    stopped: { url: string; at: number }[],
    lost: string[] = [],
    seen: AuroraOthersSeen[] = []
) => {
    page[AURORA_ELSEWHERE_PLAYING_GLOBAL] = reads;
    page[AURORA_ELSEWHERE_STOPPED_GLOBAL] = stopped;
    page[AURORA_ELSEWHERE_LOST_GLOBAL] = lost;
    page[AURORA_ELSEWHERE_SEEN_GLOBAL] = seen;
    window.dispatchEvent(new CustomEvent(AURORA_ELSEWHERE_PLAYING_EVENT));
};

/** Idea 172: the connections the page asks its browser to open ahead. */
const hints = () =>
    Array.from(
        document.head.querySelectorAll<HTMLLinkElement>(
            'link[rel="preconnect"]'
        )
    );

describe('AccountFullCheckService (compte plein)', () => {
    afterEach(() => {
        jest.useRealTimers();
        delete page[AURORA_ELSEWHERE_SEEN_GLOBAL];
        // Every fiche looked at leaves one in the page, whatever the group:
        // the tests that count them hold in any order (--randomize).
        hints().forEach((hint) => hint.remove());
        TestBed.resetTestingModule();
    });

    it('starts at once while a place is free, without a sheet', async () => {
        const { service, open, getAccountInfo } = setup({
            active_cons: '0',
            max_connections: '1',
        });
        await expect(service.confirmStart(ACCOUNT)).resolves.toBe(true);
        expect(open).not.toHaveBeenCalled();
        expect(getAccountInfo).toHaveBeenCalledWith(
            {
                serverUrl: 'http://x.example',
                username: 'u',
                password: 'p',
                userAgent: undefined,
            },
            expect.objectContaining({ suppressErrorLog: true })
        );
    });

    it('after a refusal, tells whether somebody else fills the account (4.29)', async () => {
        const playlist = { ...ACCOUNT, id: ACCOUNT._id };
        const other = setup(FULL);
        await expect(other.service.afterRefusal(playlist)).resolves.toEqual({
            userInfo: FULL,
            full: true,
        });
        expect(other.open).not.toHaveBeenCalled();

        // The film he just closed, which the provider still counts: his own.
        TestBed.resetTestingModule();
        const own = setup(FULL);
        own.streams.begin(MY_FILM)();
        await expect(own.service.afterRefusal(playlist)).resolves.toEqual({
            userInfo: FULL,
            full: false,
        });

        // The film that just failed, its player still open: his own too.
        TestBed.resetTestingModule();
        const failed = setup(FULL);
        failed.streams.begin(MY_FILM);
        await expect(failed.service.afterRefusal(playlist)).resolves.toEqual({
            userInfo: FULL,
            full: false,
        });
    });

    it('asks nothing while a player of this app reads from the account', async () => {
        const { service, streams, getAccountInfo, open } = setup(FULL);
        expect(service.holds(ACCOUNT)).toBe(false);
        streams.begin(MY_FILM);
        expect(service.holds(ACCOUNT)).toBe(true);
        await expect(service.confirmStart(ACCOUNT)).resolves.toBe(true);
        expect(getAccountInfo).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
    });

    it('still asks the provider while the player reads another account', async () => {
        const { service, streams, getAccountInfo } = setup(FULL);
        streams.begin(OTHER_ACCOUNT_CHANNEL);
        expect(service.holds(ACCOUNT)).toBe(false);
        await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
    });

    it('opens the sheet when someone else holds the place, and follows the answer', async () => {
        const cancel = setup(FULL, false);
        await expect(cancel.service.confirmStart(ACCOUNT)).resolves.toBe(false);
        expect(cancel.open).toHaveBeenCalledWith(
            AccountFullSheetComponent,
            expect.objectContaining({ data: { kind: 'other-device' } })
        );
        TestBed.resetTestingModule();
        const anyway = setup(FULL, true);
        await expect(anyway.service.confirmStart(ACCOUNT)).resolves.toBe(true);
        TestBed.resetTestingModule();
        // Escape or a click outside: no start.
        const escaped = setup(FULL, undefined);
        await expect(escaped.service.confirmStart(ACCOUNT)).resolves.toBe(
            false
        );
    });

    it('opens no sheet for a copy that follows a failure: a free place, or no start', async () => {
        const unasked = { still: () => true, unasked: true };
        const full = setup(FULL, true);
        await expect(full.service.confirmStart(ACCOUNT, unasked)).resolves.toBe(
            false
        );
        expect(full.open).not.toHaveBeenCalled();
        TestBed.resetTestingModule();
        const free = setup({ active_cons: '0', max_connections: '1' });
        await expect(free.service.confirmStart(ACCOUNT, unasked)).resolves.toBe(
            true
        );
    });

    it('names this app’s download that holds a place', async () => {
        const { service, open } = setup(
            { active_cons: '2', max_connections: '2' },
            false,
            [
                {
                    id: 3,
                    playlistId: 'mine',
                    xtreamId: 3,
                    contentType: 'vod',
                    title: "L'Hiver à Ouessant",
                    url: 'http://x.example/movie/u/p/3.mp4',
                    status: 'downloading',
                    posterUrl: 'http://img.example/3.jpg',
                },
            ]
        );
        await service.confirmStart(ACCOUNT);
        expect(open.mock.calls[0][1].data).toEqual({
            kind: 'download',
            title: "L'Hiver à Ouessant",
            image: 'http://img.example/3.jpg',
        });
    });

    it('does not take the film just stopped for another device, for six minutes', async () => {
        const just = setup(FULL);
        just.streams.begin(MY_FILM)();
        await expect(just.service.confirmStart(ACCOUNT)).resolves.toBe(true);
        expect(just.open).not.toHaveBeenCalled();
        TestBed.resetTestingModule();

        // Stopped longer ago than the provider keeps it: someone else's.
        const old = setup(FULL);
        old.streams.begin(
            MY_FILM,
            () => Date.now() - RELEASED_STREAM_GRACE_MS - 1
        )();
        await expect(old.service.confirmStart(ACCOUNT)).resolves.toBe(false);
        TestBed.resetTestingModule();

        // Another account's stop changes nothing here.
        const other = setup(FULL);
        other.streams.begin(OTHER_ACCOUNT_CHANNEL)();
        await expect(other.service.confirmStart(ACCOUNT)).resolves.toBe(false);
    });

    // 3R-COMPTE-PLEIN-MUET-APRES-COUPURE-F1 (Hugo, 22 Dec 2026 at 21:35: « il
    // y avait une deuxième personne sur le compte […] j'ai pas eu la notif »).
    it('takes the film the provider cut for somebody else’s place: open, then closed', async () => {
        const { service, streams, open } = setup(FULL);
        const close = streams.begin(MY_FILM);
        streams.placeLost(MY_FILM);
        expect(service.holds(ACCOUNT)).toBe(false);
        // The next episode, from the page of the cut one.
        await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
        close();
        await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
        expect(open).toHaveBeenCalledTimes(2);
        expect(open).toHaveBeenLastCalledWith(
            AccountFullSheetComponent,
            expect.objectContaining({ data: { kind: 'other-device' } })
        );
    });

    // 3R-PLACE-PERDUE-ARRETS-D-AVANT-F1: a film closed three minutes before the
    // cut hid whoever cut the next one, and the start after it cut them.
    it('takes no stop from before a cut for the place counted since', async () => {
        const { service, streams, open } = setup(FULL);
        streams.begin(MY_FILM, () => Date.now() - 3 * 60_000)();
        await expect(service.confirmStart(ACCOUNT)).resolves.toBe(true);

        const next = 'http://x.example/series/u/p/10.mkv';
        const close = streams.begin(next);
        streams.placeLost(next);
        close();
        await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
        expect(open).toHaveBeenCalledTimes(1);

        // He starts anyway, then closes: his own place, for ten seconds;
        // whoever cut him may be back after that.
        streams.begin(MY_FILM, () => Date.now() + 1)();
        await expect(service.confirmStart(ACCOUNT)).resolves.toBe(true);
        expect(open).toHaveBeenCalledTimes(1);
        jest.useFakeTimers({ now: Date.now() + 11_000 });
        await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
    });

    // DEFAUT-PARENT-COUPE-SIX-MINUTES (C655 = 3, Hugo, 23 Dec 2026; C684 = A,
    // 24 Dec at 20:41): he closes a film, a parent starts one, he starts
    // another within six minutes: the parent was cut without a word.
    describe('somebody else seen on the account in the last three hours', () => {
        const NOBODY = { active_cons: '0', max_connections: '1' };
        const playlist = {
            id: ACCOUNT._id,
            serverUrl: ACCOUNT.serverUrl,
            username: ACCOUNT.username,
            password: ACCOUNT.password,
        };
        /** Somebody watches now; then the evening goes on, `laterMs` later. */
        const seenThen = async (laterMs: number) => {
            jest.useFakeTimers();
            const app = setup(FULL);
            await expect(app.service.confirmStart(ACCOUNT)).resolves.toBe(
                false
            );
            jest.setSystemTime(Date.now() + laterMs);
            app.open.mockClear();
            return app;
        };
        /** His film closed `agoMs` ago. */
        const closed = (streams: PlayingStreamsService, agoMs: number) =>
            streams.begin(MY_FILM, () => Date.now() - agoMs)();
        /** On the PC, a fiche only looked at. */
        const looksAt = async (service: AccountFullCheckService) => {
            const before = window.electron;
            window.electron = {} as typeof window.electron;
            try {
                service.askAhead(playlist);
                await jest.advanceTimersByTimeAsync(0);
            } finally {
                window.electron = before;
            }
        };

        it('asks before a start even after his own film closed two minutes ago', async () => {
            const { service, streams, open } = await seenThen(2 * 60 * 60_000);
            closed(streams, 2 * 60_000);
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
            expect(open).toHaveBeenCalledWith(
                AccountFullSheetComponent,
                expect.objectContaining({ data: { kind: 'other-device' } })
            );
        });

        it('asks nothing for his film closed a few seconds ago: nobody had the time to come', async () => {
            const { service, streams, open } = await seenThen(60_000);
            closed(streams, 5_000);
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(true);
            // Nor for a download cancelled a few seconds ago; a minute, yes.
            jest.setSystemTime(Date.now() + 60_000);
            downloadsBecome([DOWNLOADING]);
            downloadsBecome([]);
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(true);
            expect(open).not.toHaveBeenCalled();
            jest.setSystemTime(Date.now() + 60_000);
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
        });

        it('asks nothing more after three hours, however often he starts films meanwhile', async () => {
            const { service, streams, open } = await seenThen(
                AURORA_OTHERS_SEEN_MS - 60_000
            );
            // His own place, asked about: not somebody seen again.
            closed(streams, 2 * 60_000);
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
            jest.setSystemTime(Date.now() + 60_000);
            open.mockClear();
            closed(streams, 2 * 60_000);
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(true);
            expect(open).not.toHaveBeenCalled();
        });

        it('knows it again once Aurora is closed and opened, and not on another account', async () => {
            const kept = await seenThen(60_000);
            // The user name alone, never the password.
            const written = localStorage.getItem(OTHERS_SEEN_KEY) ?? '';
            expect(JSON.parse(written)).toEqual({ u: expect.any(Number) });
            const reopened = TestBed.runInInjectionContext(
                () => new SeenThisEveningService()
            );
            expect(reopened.lately(ACCOUNT)).toBe(true);
            kept.streams.begin(
                OTHER_ACCOUNT_CHANNEL,
                () => Date.now() - 2 * 60_000
            )();
            await expect(
                kept.service.confirmStart({
                    ...ACCOUNT,
                    username: 'someone',
                    password: 'else',
                })
            ).resolves.toBe(true);
        });

        // Seen by one device alone, somebody was cut by the other.
        it('asks on the PC when his phone saw somebody there, not on another account', async () => {
            jest.useFakeTimers();
            const { service, streams, open } = setup(FULL);
            const at = Date.now() - 60 * 60_000;
            closed(streams, 2 * 60_000);
            phoneSays([], [], [], [{ username: 'someone', at }]);
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(true);
            closed(streams, 2 * 60_000);
            phoneSays([], [], [], [{ username: ACCOUNT.username, at }]);
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
            expect(open).toHaveBeenCalledTimes(1);
        });

        // His own dead connection is forgotten by then: his phone is told.
        it('is sure at once of somebody still counted five and a half minutes after a cut', async () => {
            jest.useFakeTimers();
            const { service, streams } = setup(FULL);
            const close = streams.begin(MY_FILM);
            streams.placeLost(MY_FILM);
            close();
            jest.setSystemTime(Date.now() + 5.6 * 60_000);
            await looksAt(service);
            expect(streams.othersSeen.seenHere()).toEqual([
                { username: ACCOUNT.username, at: Date.now() },
            ]);
        });

        it('sees somebody on a fiche only looked at, on the PC', async () => {
            jest.useFakeTimers();
            const { service, streams, open } = setup(FULL);
            await looksAt(service);
            expect(open).not.toHaveBeenCalled();
            jest.setSystemTime(Date.now() + 60 * 60_000);
            closed(streams, 2 * 60_000);
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
        });

        // Cut because his internet went: what the fiche finds counted may be
        // his own dead connection.
        it.each([
            ['nobody', NOBODY, true],
            ['somebody', FULL, false],
        ])(
            'waits for the next fiche to be sure just after a cut: %s there',
            async (_, answer, starts) => {
                jest.useFakeTimers();
                const { service, streams, getAccountInfo } = setup(FULL);
                const close = streams.begin(MY_FILM);
                streams.placeLost(MY_FILM);
                close();
                await looksAt(service);
                jest.setSystemTime(Date.now() + 5.2 * 60_000);
                getAccountInfo.mockResolvedValue({ user_info: answer });
                await looksAt(service);
                getAccountInfo.mockResolvedValue({ user_info: FULL });
                jest.setSystemTime(Date.now() + 60 * 60_000);
                closed(streams, 2 * 60_000);
                await expect(service.confirmStart(ACCOUNT)).resolves.toBe(
                    starts
                );
            }
        );

        it('sees nobody in what is his: a film just closed, a download, his phone', async () => {
            jest.useFakeTimers();
            const { service, streams, getAccountInfo } = setup(FULL, false);
            const nobodySeen = async (starts: boolean) => {
                await looksAt(service);
                await expect(service.confirmStart(ACCOUNT)).resolves.toBe(
                    starts
                );
                expect(localStorage.getItem(OTHERS_SEEN_KEY)).toBeNull();
                expect(localStorage.getItem(OTHERS_SEEN_DOUBTS_KEY)).toBeNull();
                jest.setSystemTime(Date.now() + RELEASED_STREAM_GRACE_MS);
            };
            closed(streams, 60_000);
            await nobodySeen(true);
            downloadsBecome([DOWNLOADING]);
            downloadsBecome([{ ...DOWNLOADING, status: 'completed' }]);
            await nobodySeen(true);
            phoneSays([MY_FILM], []);
            await nobodySeen(false);
            phoneSays([], []);
            getAccountInfo.mockResolvedValue({ user_info: NOBODY });
            await nobodySeen(true);
        });
    });

    // DEFAUT-COMPTE-PLEIN-APRES-TELECHARGEMENT: the provider counts a finished
    // download as long as a film closed.
    it.each(['completed', 'paused', 'cancelled'] as const)(
        'does not take a download just %s for another device, for six minutes',
        async (end) => {
            jest.useFakeTimers();
            const { service, open } = setup(FULL, false, [DOWNLOADING]);
            // A cancelled one leaves the list.
            downloadsBecome(
                end === 'cancelled' ? [] : [{ ...DOWNLOADING, status: end }]
            );
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(true);
            expect(open).not.toHaveBeenCalled();
            jest.setSystemTime(Date.now() + RELEASED_STREAM_GRACE_MS);
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
        }
    );

    // DEFAUT-COMPTE-PLEIN-TELECHARGEMENT-PUIS-REOUVERT.
    it.each([
        ['ended', true],
        ['running', true],
        ['nothing', false],
    ] as const)(
        'Aurora closed and opened again a minute after a download (%s): his own place, no sheet',
        async (download, starts) => {
            // What the last run left on disk, read by the PC's page alone.
            const host = window as unknown as { electron?: unknown };
            host.electron = {
                hostedServerPcStops: () => Promise.resolve(undefined),
            };
            try {
                const at = Date.now() - 60_000;
                const { service, open } = setup(FULL, false, [], () => {
                    sessionStorage.clear();
                    if (download === 'nothing') return;
                    localStorage.setItem(
                        'aurora-stopped-streams',
                        JSON.stringify([{ url: DOWNLOADING.url, at, download }])
                    );
                });
                await expect(service.confirmStart(ACCOUNT)).resolves.toBe(
                    starts
                );
                expect(open).toHaveBeenCalledTimes(starts ? 0 : 1);
            } finally {
                TestBed.resetTestingModule();
                delete host.electron;
            }
        }
    );

    it('takes the place of a download the provider cut for somebody else’s', async () => {
        const { service } = setup(FULL, false, [DOWNLOADING]);
        // It waits for its place, or gave up.
        for (const status of ['queued', 'failed'] as const) {
            downloadsBecome([{ ...DOWNLOADING, status }]);
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
        }
    });

    describe('the place Hugo’s phone just let go (C407 D)', () => {
        afterEach(() => {
            delete page[AURORA_ELSEWHERE_LOST_GLOBAL];
            delete page[AURORA_ELSEWHERE_PLAYING_GLOBAL];
            delete page[AURORA_ELSEWHERE_STOPPED_GLOBAL];
        });

        it('does not take the film the phone just closed for another device, for six minutes', async () => {
            const just = setup(FULL);
            phoneSays([], [{ url: MY_FILM, at: Date.now() - 2 * 60_000 }]);
            await expect(just.service.confirmStart(ACCOUNT)).resolves.toBe(
                true
            );
            expect(just.open).not.toHaveBeenCalled();
            TestBed.resetTestingModule();

            const old = setup(FULL);
            phoneSays(
                [],
                [{ url: MY_FILM, at: Date.now() - RELEASED_STREAM_GRACE_MS }]
            );
            await expect(old.service.confirmStart(ACCOUNT)).resolves.toBe(
                false
            );
            TestBed.resetTestingModule();

            const other = setup(FULL);
            phoneSays([], [{ url: OTHER_ACCOUNT_CHANNEL, at: Date.now() }]);
            await expect(other.service.confirmStart(ACCOUNT)).resolves.toBe(
                false
            );
        });

        it('still takes the phone that reads for someone else, as the provider does — and says it is his phone', async () => {
            const reading = setup(FULL);
            phoneSays([MY_FILM], []);
            await expect(reading.service.confirmStart(ACCOUNT)).resolves.toBe(
                false
            );
            // 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (C560 point 1 B).
            expect(reading.open).toHaveBeenCalledWith(
                AccountFullSheetComponent,
                expect.objectContaining({ data: { kind: 'phone' } })
            );
        });

        it('says somebody else, not his phone, for the film cut on the phone (3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1)', async () => {
            const { service, open } = setup(FULL);
            phoneSays([MY_FILM], [], [MY_FILM]);
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
            expect(open).toHaveBeenCalledWith(
                AccountFullSheetComponent,
                expect.objectContaining({ data: { kind: 'other-device' } })
            );
        });

        it('keeps « un autre appareil » when the phone reads another account, or a stranger holds a place too', async () => {
            const elsewhere = setup(FULL);
            phoneSays([OTHER_ACCOUNT_CHANNEL], []);
            await expect(elsewhere.service.confirmStart(ACCOUNT)).resolves.toBe(
                false
            );
            expect(elsewhere.open).toHaveBeenCalledWith(
                AccountFullSheetComponent,
                expect.objectContaining({ data: { kind: 'other-device' } })
            );
            TestBed.resetTestingModule();

            const stranger = setup({ active_cons: '2', max_connections: '2' });
            phoneSays([MY_FILM], []);
            await expect(stranger.service.confirmStart(ACCOUNT)).resolves.toBe(
                false
            );
            expect(stranger.open).toHaveBeenCalledWith(
                AccountFullSheetComponent,
                expect.objectContaining({ data: { kind: 'other-device' } })
            );
        });

        it('counts each stop: this app’s and the phone’s of the same film are two places', async () => {
            // The provider still counts both, over the one-place plan.
            const both = setup({ active_cons: '2', max_connections: '1' });
            both.streams.begin(MY_FILM)();
            phoneSays([], [{ url: MY_FILM, at: Date.now() }]);
            await expect(both.service.confirmStart(ACCOUNT)).resolves.toBe(
                true
            );
            expect(both.open).not.toHaveBeenCalled();
        });

        it('the server keeps a said stop as long as this app keeps its own', () => {
            expect(AURORA_PLAYING_STOPPED_MS).toBeGreaterThanOrEqual(
                RELEASED_STREAM_GRACE_MS
            );
        });
    });

    describe('on the phone, the place Hugo’s PC just let go (C407 D, the other way)', () => {
        /** The phone's read of its PC's server: what it brings, if it answers. */
        const pcSays = (answers: boolean, stopped: string[] = []) => {
            const anywhere = TestBed.inject(PlayingAnywhereService);
            const said = jest
                .spyOn(anywhere, 'elsewhereStoppedWithin')
                .mockReturnValue([]);
            const refresh = jest
                .spyOn(anywhere, 'refreshElsewhereStops')
                .mockImplementation(async () => {
                    if (answers) said.mockReturnValue(stopped);
                });
            return refresh;
        };

        it('asks the PC only when the sheet would show, then weighs it again', async () => {
            const free = setup({ active_cons: '0', max_connections: '1' });
            const unasked = pcSays(true, [MY_FILM]);
            await expect(free.service.confirmStart(ACCOUNT)).resolves.toBe(
                true
            );
            expect(unasked).not.toHaveBeenCalled();
            TestBed.resetTestingModule();

            const full = setup(FULL);
            const asked = pcSays(true, [MY_FILM]);
            await expect(full.service.confirmStart(ACCOUNT)).resolves.toBe(
                true
            );
            expect(asked).toHaveBeenCalledTimes(1);
            expect(full.open).not.toHaveBeenCalled();
        });

        it('shows the sheet as before when the PC stopped nothing of the account, or does not answer', async () => {
            const other = setup(FULL);
            pcSays(true, [OTHER_ACCOUNT_CHANNEL]);
            await expect(other.service.confirmStart(ACCOUNT)).resolves.toBe(
                false
            );
            expect(other.open).toHaveBeenCalledTimes(1);
            TestBed.resetTestingModule();

            const silent = setup(FULL);
            pcSays(false, [MY_FILM]);
            await expect(silent.service.confirmStart(ACCOUNT)).resolves.toBe(
                false
            );
            expect(silent.open).toHaveBeenCalledTimes(1);
        });

        // A film closed on the phone, one opened on the PC, cut by a parent:
        // the phone's stop hid the parent, and its next start cut them.
        it('asks the PC with the account when stops alone would let it start: a place it lost shows the sheet (3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1)', async () => {
            const { _id: id, ...credentials } = ACCOUNT;
            const playlist = { ...credentials, id };
            for (const lost of [false, true])
                for (const ahead of [false, true]) {
                    const app = setup(FULL);
                    app.streams.begin(MY_FILM, () => Date.now() - 60_000)();
                    const anywhere = TestBed.inject(PlayingAnywhereService);
                    const said = jest
                        .spyOn(anywhere, 'elsewhereStoppedWithin')
                        .mockReturnValue([]);
                    const asked = jest
                        .spyOn(anywhere, 'refreshElsewhereStops')
                        .mockImplementation(async () => {
                            // Its own stop, in the same answer: the account
                            // read ahead still counts. None from before a
                            // place it lost, as the real read gives them.
                            said.mockReturnValue(lost ? [] : [MY_FILM]);
                            if (lost)
                                app.streams.noteLoss(
                                    'http://x.example/series/u/p/10.mkv',
                                    Date.now() - 30_000
                                );
                        });
                    if (ahead) {
                        app.service.askAhead(playlist);
                        expect(asked).toHaveBeenCalledTimes(1);
                        await new Promise((resolve) => setTimeout(resolve));
                    }
                    const start = app.service.beforeStart(playlist, MY_FILM);
                    // At once with the provider's read, never after it.
                    expect(asked).toHaveBeenCalledTimes(1);
                    // Read ahead, nothing lost: no wait at all, as before.
                    if (ahead && !lost) expect(start).toBe(true);
                    expect(await start).toBe(!lost);
                    expect(app.open).toHaveBeenCalledTimes(lost ? 1 : 0);
                    TestBed.resetTestingModule();
                }
        });

        // DEFAUT-PARENT-COUPE-SIX-MINUTES: seen by his PC at eight, unknown
        // to his phone at nine, whose next start cut them.
        it.each([false, true])(
            'asks when its PC saw somebody there this evening: %s',
            async (saw) => {
                const { service, streams, open } = setup(FULL);
                streams.begin(MY_FILM, () => Date.now() - 60_000)();
                const at = Date.now() - 60 * 60_000;
                pcSays(true).mockImplementation(async () =>
                    TestBed.inject(SeenThisEveningService).learn(
                        saw ? [{ username: ACCOUNT.username, at }] : []
                    )
                );
                await expect(service.confirmStart(ACCOUNT)).resolves.toBe(!saw);
                expect(open).toHaveBeenCalledTimes(saw ? 1 : 0);
            }
        );

        // Out on 4G, his PC is not there: a film started a minute after
        // another one waited two seconds for it.
        it('waits 300 ms at most for a PC that does not answer, not at all on a free place (3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1)', async () => {
            jest.useFakeTimers();
            const free = { active_cons: '0', max_connections: '1' };
            for (const [places, waited] of [
                [FULL, PC_LOSSES_WAIT_MS],
                [free, 0],
            ] as const) {
                const { service, streams, open } = setup(places);
                streams.begin(MY_FILM, () => Date.now() - 60_000)();
                jest.spyOn(
                    TestBed.inject(PlayingAnywhereService),
                    'refreshElsewhereStops'
                ).mockReturnValue(new Promise(() => undefined));
                let went = false;
                void service.confirmStart(ACCOUNT).then((go) => (went = go));
                await jest.advanceTimersByTimeAsync(Math.max(0, waited - 1));
                expect(went).toBe(waited === 0);
                await jest.advanceTimersByTimeAsync(1);
                expect(went).toBe(true);
                expect(open).not.toHaveBeenCalled();
                TestBed.resetTestingModule();
            }
        });

        /** The sheet the phone shows when its PC's answer says it reads `reads` (null: no answer). */
        const sheetWhenPcReads = async (
            userInfo: unknown,
            reads: readonly string[] | null
        ) => {
            const { service, open } = setup(userInfo);
            const anywhere = TestBed.inject(PlayingAnywhereService);
            const pc = jest.spyOn(anywhere, 'pcReadingNow').mockReturnValue([]);
            pcSays(reads !== null).mockImplementation(async () => {
                if (reads) pc.mockReturnValue(reads);
            });
            await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
            const sheet = (open.mock.calls[0]?.[1] as { data?: unknown })?.data;
            TestBed.resetTestingModule();
            return sheet;
        };

        // 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2, C560 point 1 B).
        it('says « ton PC » when what its PC reads holds the place — read in the same answer, never a PC not heard', async () => {
            expect(await sheetWhenPcReads(FULL, [MY_FILM])).toEqual({
                kind: 'pc',
            });
            // Another account, a stranger too, or no answer: as before.
            for (const [userInfo, reads] of [
                [FULL, [OTHER_ACCOUNT_CHANNEL]],
                [{ active_cons: '2', max_connections: '2' }, [MY_FILM]],
                [FULL, null],
            ] as const)
                expect(await sheetWhenPcReads(userInfo, reads)).toEqual({
                    kind: 'other-device',
                });
        });

        it('drops a start left while the PC was asked: no sheet on the page he went to', async () => {
            const left = setup(FULL);
            let still = true;
            pcSays(false).mockImplementation(async () => {
                still = false;
            });
            await expect(
                left.service.confirmStart(ACCOUNT, { still: () => still })
            ).resolves.toBe(false);
            expect(left.open).not.toHaveBeenCalled();
        });
    });

    // Moved here from the spec of our own probe's wait, gone with that probe
    // (3R-ENLEVER-NE-REPONDENT-PAS): he left Direct, stopped or clicked
    // elsewhere while the account was read (3R-ROND-ATTENTE-MOT-QUITTE).
    it('opens no sheet and pauses no download when the start was dropped while the account was read', async () => {
        for (const read of [FULL, { active_cons: '0', max_connections: '1' }]) {
            const { service, open } = setup(read, true);
            const pauses = jest.spyOn(
                TestBed.inject(PlaybackDownloadPauseService),
                'beforeStart'
            );
            const dropped = new AbortController();
            const asking = service.confirmStart(ACCOUNT, {
                still: () => true,
                dropped: dropped.signal,
            });
            dropped.abort();
            await expect(asking).resolves.toBe(false);
            expect(open).not.toHaveBeenCalled();
            expect(pauses).not.toHaveBeenCalled();
            TestBed.resetTestingModule();
        }
    });

    // 3R-ENLEVER-NE-REPONDENT-PAS (Hugo, 18 Dec 2026 at 23:19): nothing asks
    // the channels on its own any more, so nothing of ours is waited out: the
    // account is read once, and the sheet comes at once.
    it('reads a full account once, then shows the sheet at once', async () => {
        jest.useFakeTimers();
        const { service, getAccountInfo, open } = setup(FULL);
        await expect(service.confirmStart(ACCOUNT)).resolves.toBe(false);
        // Past the 90 s the app's own probes were once waited out.
        await jest.advanceTimersByTimeAsync(120_000);
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledTimes(1);
    });

    it('does not take the failed title’s ask of a moment ago for another device (R4-compte-plein-faux)', async () => {
        // A film that failed was just asked for its first bytes
        // (`injectTitleFailureCheck`); the provider still counts it.
        const host = window as unknown as { electron?: unknown };
        host.electron = {
            probeStreamUrl: jest
                .fn()
                .mockResolvedValue({ status: 200, url: 'u', emptyBody: false }),
        };
        try {
            const probed = setup(FULL);
            await TestBed.inject(StreamProbeService).probe(
                'http://x.example/live/u/p/7.ts',
                'GET',
                {},
                { detectEmptyBody: true }
            );
            await expect(probed.service.confirmStart(ACCOUNT)).resolves.toBe(
                true
            );
            expect(probed.open).not.toHaveBeenCalled();
            TestBed.resetTestingModule();

            // A probe of another account's stream changes nothing here.
            const other = setup(FULL);
            await TestBed.inject(StreamProbeService).probe(
                OTHER_ACCOUNT_CHANNEL,
                'GET',
                {},
                { detectEmptyBody: true }
            );
            await expect(other.service.confirmStart(ACCOUNT)).resolves.toBe(
                false
            );
        } finally {
            delete host.electron;
        }
    });

    it('lets a fiche start at once, or asks, from the store’s playlist', async () => {
        const { service, streams, getAccountInfo, open } = setup(FULL, true);
        const { _id: id, ...credentials } = ACCOUNT;
        const playlist = { ...credentials, id };
        // No playlist, or another provider's copy: nothing to ask.
        expect(service.beforeStart(null, MY_FILM)).toBe(true);
        expect(service.beforeStart(playlist, OTHER_ACCOUNT_CHANNEL)).toBe(true);
        expect(getAccountInfo).not.toHaveBeenCalled();
        // This account, nothing of it playing: the provider, then the sheet.
        const asked = service.beforeStart(playlist, MY_FILM);
        expect(asked).toBeInstanceOf(Promise);
        await expect(asked).resolves.toBe(true);
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledTimes(1);
        expect(open.mock.calls[0][1].data).toEqual({ kind: 'other-device' });
        // This app reads from it: `true` itself, not a promise — no wait.
        streams.begin('http://x.example/series/u/p/12.mkv');
        expect(service.beforeStart(playlist, MY_FILM)).toBe(true);
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
    });

    it('starts anyway when the provider fails or is too slow', async () => {
        const failing = setup(FULL);
        failing.getAccountInfo.mockRejectedValue(new Error('down'));
        await expect(failing.service.confirmStart(ACCOUNT)).resolves.toBe(true);
        TestBed.resetTestingModule();

        jest.useFakeTimers();
        const slow = setup(FULL);
        let aborted = false;
        slow.getAccountInfo.mockImplementation(
            (_c: unknown, options: { signal: AbortSignal }) =>
                new Promise((_resolve, reject) =>
                    options.signal.addEventListener('abort', () => {
                        aborted = true;
                        reject(new Error('aborted'));
                    })
                )
        );
        const started = slow.service.confirmStart(ACCOUNT);
        jest.advanceTimersByTime(ACCOUNT_FULL_CHECK_TIMEOUT_MS);
        await expect(started).resolves.toBe(true);
        expect(aborted).toBe(true);
        expect(slow.open).not.toHaveBeenCalled();
    });

    // C226 b (Hugo, 30 Nov 2026 at 15:24: « Sinon B »): the plan read before
    // a start that goes ahead pauses what has no room beside the player.
    it('pauses this app’s download when a start goes ahead on a one-place plan, never when it is cancelled (C226 b)', async () => {
        const download: DownloadItem = {
            id: 3,
            playlistId: 'mine',
            xtreamId: 3,
            contentType: 'vod',
            title: 'Le film',
            url: 'http://x.example/movie/u/p/3.mp4',
            status: 'downloading',
        };
        const ahead = setup(FULL, false, [download]);
        await expect(ahead.service.confirmStart(ACCOUNT)).resolves.toBe(true);
        expect(ahead.open).not.toHaveBeenCalled();
        expect(ahead.pauseDownload).toHaveBeenCalledWith(3);
        TestBed.resetTestingModule();

        const cancel = setup(
            { active_cons: '2', max_connections: '1' },
            false,
            [download]
        );
        await expect(cancel.service.confirmStart(ACCOUNT)).resolves.toBe(false);
        expect(cancel.open).toHaveBeenCalled();
        expect(cancel.pauseDownload).not.toHaveBeenCalled();
    });

    // 3R-PAUSE-TELECHARGEMENT-AUTRE-APPAREIL-F1 (the 1st window, 16 Dec 2026,
    // seen by the e2e of « Compte plein »): the pause weighed the plan against
    // this app's players alone — on two places, one held by another device and
    // one by this app's download, « Lancer quand même » paused nothing, and
    // the provider counted three streams for two places.
    describe('the places someone else holds, left to them by the pause', () => {
        const download: DownloadItem = {
            id: 3,
            playlistId: 'mine',
            xtreamId: 3,
            contentType: 'vod',
            title: 'Le film',
            url: 'http://x.example/movie/u/p/3.mp4',
            status: 'downloading',
        };
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => {
            delete page[AURORA_ELSEWHERE_PLAYING_GLOBAL];
            delete page[AURORA_ELSEWHERE_STOPPED_GLOBAL];
        });

        it('« Lancer quand même » on two places, one held elsewhere, pauses the download', async () => {
            const anyway = setup(
                { active_cons: '2', max_connections: '2' },
                true,
                [download]
            );
            await expect(anyway.service.confirmStart(ACCOUNT)).resolves.toBe(
                true
            );
            expect(anyway.open).toHaveBeenCalled();
            expect(anyway.pauseDownload).toHaveBeenCalledWith(3);
        });

        it('three places, one held elsewhere: the player and the download fit beside it', async () => {
            const room = setup(
                { active_cons: '2', max_connections: '3' },
                false,
                [download]
            );
            await expect(room.service.confirmStart(ACCOUNT)).resolves.toBe(
                true
            );
            room.streams.begin(MY_FILM);
            TestBed.tick();
            expect(room.pauseDownload).not.toHaveBeenCalled();
        });

        it('counts the phone once: among the pause’s players, never also as someone else', async () => {
            // Three places: the phone and the download read, the PC starts —
            // three streams, the plan's three.
            const phone = setup(
                { active_cons: '2', max_connections: '3' },
                false,
                [download]
            );
            phoneSays(['http://x.example/live/u/p/7.ts'], []);
            await expect(phone.service.confirmStart(ACCOUNT)).resolves.toBe(
                true
            );
            expect(phone.open).not.toHaveBeenCalled();
            phone.streams.begin(MY_FILM);
            TestBed.tick();
            expect(phone.pauseDownload).not.toHaveBeenCalled();
            TestBed.resetTestingModule();

            // Someone else besides: no room left for the download.
            const crowd = setup(
                { active_cons: '3', max_connections: '3' },
                true,
                [download]
            );
            phoneSays(['http://x.example/live/u/p/7.ts'], []);
            await expect(crowd.service.confirmStart(ACCOUNT)).resolves.toBe(
                true
            );
            crowd.streams.begin(MY_FILM);
            TestBed.tick();
            expect(crowd.pauseDownload).toHaveBeenCalledWith(3);
        });
    });

    // 5-LECTEUR-F5 (window 4, 22 Dec 2026): the click on « Lire » waited for
    // the provider's answer, 2 s at most, before it asked for the film.
    describe('the account read ahead of the click (5-LECTEUR-F5)', () => {
        const FREE = { active_cons: '0', max_connections: '1' };
        const { _id: id, ...credentials } = ACCOUNT;
        const PLAYLIST = { ...credentials, id };
        const download: DownloadItem = {
            id: 3,
            playlistId: 'mine',
            xtreamId: 3,
            contentType: 'vod',
            title: 'Le film',
            url: 'http://x.example/movie/u/p/3.mp4',
            status: 'downloading',
        };
        const downloadsList = () =>
            TestBed.inject(DownloadsService).downloads as WritableSignal<
                DownloadItem[]
            >;
        beforeEach(() => jest.useFakeTimers());
        /** A fiche looked at, its account's answer there. */
        const looked = async (...args: Parameters<typeof setup>) => {
            const app = setup(...args);
            app.service.askAhead(PLAYLIST);
            await jest.advanceTimersByTimeAsync(0);
            expect(app.getAccountInfo).toHaveBeenCalledTimes(1);
            return app;
        };

        it('starts in the same tick on a free place, asked once however often the fiche asks', async () => {
            const { service, getAccountInfo, open } = await looked(FREE);
            service.askAhead(PLAYLIST);
            await jest.advanceTimersByTimeAsync(ACCOUNT_AHEAD_FRESH_MS - 1);
            // `true` itself, not a promise — no wait.
            expect(service.beforeStart(PLAYLIST, MY_FILM)).toBe(true);
            expect(getAccountInfo).toHaveBeenCalledTimes(1);
            expect(open).not.toHaveBeenCalled();
        });

        it('lets one start go: the next one asks, the place may be taken (his TV)', async () => {
            const { service, getAccountInfo } = await looked(FREE);
            expect(service.beforeStart(PLAYLIST, MY_FILM)).toBe(true);
            getAccountInfo.mockResolvedValue({ user_info: FULL });
            await expect(service.beforeStart(PLAYLIST, MY_FILM)).resolves.toBe(
                false
            );
            expect(getAccountInfo).toHaveBeenCalledTimes(2);
        });

        // 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4
        it('gives the known place to the film of a button going down, and never asks for one', async () => {
            const { service, streams, getAccountInfo } = await looked(FREE);
            expect(
                service.takesKnownPlace(PLAYLIST, OTHER_ACCOUNT_CHANNEL)
            ).toBe(false);
            expect(service.takesKnownPlace(PLAYLIST, MY_FILM)).toBe(true);
            // Taken: that read lets no other start go.
            expect(service.takesKnownPlace(PLAYLIST, MY_FILM)).toBe(false);
            // On its way, the provider counts it: its sheet asks nothing,
            // or it would take that very film for somebody else's.
            const stop = streams.beginAhead(MY_FILM);
            service.askAhead(PLAYLIST);
            expect(service.beforeStart(PLAYLIST, MY_FILM)).toBe(true);
            expect(getAccountInfo).toHaveBeenCalledTimes(1);

            // Let go without its click, it is still this app's a while.
            stop();
            getAccountInfo.mockResolvedValue({ user_info: FULL });
            service.askAhead(PLAYLIST);
            await jest.advanceTimersByTimeAsync(0);
            expect(service.beforeStart(PLAYLIST, MY_FILM)).toBe(true);
        });

        it('gives no place to a button going down while somebody else fills the account, or once the read is too old', async () => {
            const full = await looked(FULL);
            expect(full.service.takesKnownPlace(PLAYLIST, MY_FILM)).toBe(false);
            expect(full.open).not.toHaveBeenCalled();
            TestBed.resetTestingModule();

            const old = await looked(FREE);
            await jest.advanceTimersByTimeAsync(ACCOUNT_AHEAD_FRESH_MS);
            expect(old.service.takesKnownPlace(PLAYLIST, MY_FILM)).toBe(false);
            expect(old.getAccountInfo).toHaveBeenCalledTimes(1);
        });

        it('never believes a full account: the click asks again, then shows the sheet or starts', async () => {
            const full = await looked(FULL);
            const asked = full.service.beforeStart(PLAYLIST, MY_FILM);
            expect(asked).toBeInstanceOf(Promise);
            await expect(asked).resolves.toBe(false);
            expect(full.getAccountInfo).toHaveBeenCalledTimes(2);
            expect(full.open).toHaveBeenCalledTimes(1);
            TestBed.resetTestingModule();

            // The other device let go meanwhile.
            const freed = await looked(FULL);
            freed.getAccountInfo.mockResolvedValue({ user_info: FREE });
            await expect(
                freed.service.beforeStart(PLAYLIST, MY_FILM)
            ).resolves.toBe(true);
            expect(freed.open).not.toHaveBeenCalled();
        });

        it('joins the question still on its way: one in all, its sheet included', async () => {
            const { service, getAccountInfo, open } = setup(FULL);
            service.askAhead(PLAYLIST);
            await expect(service.beforeStart(PLAYLIST, MY_FILM)).resolves.toBe(
                false
            );
            expect(getAccountInfo).toHaveBeenCalledTimes(1);
            expect(open).toHaveBeenCalledTimes(1);
        });

        it('asks again once the answer is too old, says nothing, or is another account’s', async () => {
            const old = await looked(FREE);
            await jest.advanceTimersByTimeAsync(ACCOUNT_AHEAD_FRESH_MS);
            await old.service.beforeStart(PLAYLIST, MY_FILM);
            expect(old.getAccountInfo).toHaveBeenCalledTimes(2);
            TestBed.resetTestingModule();

            const silent = await looked(null);
            const asked = silent.service.beforeStart(PLAYLIST, MY_FILM);
            expect(asked).toBeInstanceOf(Promise);
            await asked;
            expect(silent.getAccountInfo).toHaveBeenCalledTimes(2);
            TestBed.resetTestingModule();

            const other = await looked(FREE);
            await other.service.confirmStart({ ...ACCOUNT, username: 'w' });
            expect(other.getAccountInfo).toHaveBeenCalledTimes(2);
        });

        it('asks again when what this app holds has changed: a film stopped, a download started', async () => {
            const stopped = await looked(FREE);
            stopped.streams.begin(MY_FILM)();
            await stopped.service.beforeStart(PLAYLIST, MY_FILM);
            expect(stopped.getAccountInfo).toHaveBeenCalledTimes(2);
            TestBed.resetTestingModule();

            const pulling = await looked(FREE);
            downloadsList().set([download]);
            await pulling.service.beforeStart(PLAYLIST, MY_FILM);
            expect(pulling.getAccountInfo).toHaveBeenCalledTimes(2);
            TestBed.resetTestingModule();

            // On the PC, a film his phone lets go: said after the read.
            const before = window.electron;
            window.electron = {} as typeof window.electron;
            try {
                const pc = await looked(FREE);
                phoneSays([], [{ url: MY_FILM, at: Date.now() }]);
                await pc.service.beforeStart(PLAYLIST, MY_FILM);
                expect(pc.getAccountInfo).toHaveBeenCalledTimes(2);
            } finally {
                window.electron = before;
                phoneSays([], []);
            }
        });

        it('asks nothing without an account, nor while a player of this app reads from it', () => {
            const { service, streams, getAccountInfo } = setup(FREE);
            service.askAhead(null);
            expect(service.askChannelAhead(null)).toBe(false);
            streams.begin(MY_FILM);
            service.askAhead(PLAYLIST);
            expect(service.askChannelAhead(PLAYLIST)).toBe(false);
            expect(getAccountInfo).not.toHaveBeenCalled();
            expect(hints()).toEqual([]);
        });

        it('lets a channel go without waiting too, its connection left to its engine (5-DIRECT-1RE-CHAINE-PLACE-AVANT-F4)', async () => {
            const { service, getAccountInfo } = setup(FREE);
            expect(service.askChannelAhead(PLAYLIST)).toBe(true);
            await jest.advanceTimersByTimeAsync(0);
            expect(hints()).toEqual([]);
            // Direct's own start: the provider, had it to answer, never would.
            getAccountInfo.mockReturnValue(new Promise(() => undefined));
            const start = service.confirmStart({
                ...PLAYLIST,
                _id: PLAYLIST.id,
            });
            await expect(start).resolves.toBe(true);
            expect(getAccountInfo).toHaveBeenCalledTimes(1);
        });

        it('opens the connection to the provider too, the account not named; again before it closes, or for another provider (idea 172)', () => {
            const { service } = setup(FREE);
            /** The connection asked for once a fiche of this provider is looked at. */
            const looksAt = (serverUrl: string) => {
                service.askAhead({ ...PLAYLIST, serverUrl });
                // One in the page: those before it ask nothing more.
                expect(hints()).toHaveLength(1);
                return hints()[0];
            };
            const mine = ' http://u:p@x.example:8080/get.php?username=u ';
            const first = looksAt(mine);
            expect(first.href).toBe('http://x.example:8080/');

            jest.advanceTimersByTime(CONNECTION_AHEAD_FRESH_MS - 1);
            expect(looksAt(mine)).toBe(first);
            jest.advanceTimersByTime(1);
            const second = looksAt(mine);
            expect(second).not.toBe(first);
            expect(second.href).toBe(first.href);

            const other = looksAt('https://y.example');
            expect(other.href).toBe('https://y.example/');
            // The PC's clock set back an hour: that one is not kept for it.
            jest.setSystemTime(Date.now() - 3_600_000);
            expect(looksAt('https://y.example')).not.toBe(other);

            // Nothing to connect to: the last one stays.
            const last = hints()[0];
            expect(looksAt('file:///C:/film.mp4')).toBe(last);
            expect(looksAt('no address')).toBe(last);
        });

        it('pauses this app’s download as a start that asked does (C226 b)', async () => {
            const { service, pauseDownload, open } = await looked(FULL, false, [
                download,
            ]);
            expect(pauseDownload).not.toHaveBeenCalled();
            expect(service.beforeStart(PLAYLIST, MY_FILM)).toBe(true);
            expect(pauseDownload).toHaveBeenCalledWith(3);
            expect(open).not.toHaveBeenCalled();
        });

        it('never makes the effect that starts a title follow the downloads', async () => {
            const { service } = await looked(FREE);
            const starts: unknown[] = [];
            TestBed.runInInjectionContext(() =>
                effect(() => {
                    starts.push(service.beforeStart(PLAYLIST, MY_FILM));
                })
            );
            TestBed.tick();
            downloadsList().set([download]);
            TestBed.tick();
            expect(starts).toEqual([true]);
        });
    });
});
