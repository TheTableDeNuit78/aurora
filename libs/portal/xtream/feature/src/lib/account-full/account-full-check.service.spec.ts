import { signal } from '@angular/core';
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
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    AURORA_ELSEWHERE_STOPPED_GLOBAL,
    AURORA_PLAYING_STOPPED_MS,
} from '@iptvnator/shared/interfaces';
import {
    PlayingAnywhereService,
    PlayingStreamsService,
} from '@iptvnator/ui/playback';
import { of } from 'rxjs';
import {
    ACCOUNT_FULL_CHECK_TIMEOUT_MS,
    AccountFullCheckService,
} from './account-full-check.service';
import { AccountFullSheetComponent } from './account-full-sheet.component';

const ACCOUNT = {
    _id: 'mine',
    serverUrl: 'http://x.example',
    username: 'u',
    password: 'p',
};
const MY_FILM = 'http://x.example/movie/u/p/9.mp4';
const OTHER_ACCOUNT_CHANNEL = 'http://x.example/live/someone/else/1.ts';

function setup(
    userInfo: unknown,
    answer: boolean | undefined = false,
    downloads: DownloadItem[] = []
) {
    // C319 b: the stream service reads the stops on disk when it is made —
    // each setup is an app that knows nothing yet, not the previous one
    // reopened (that case: playing-streams.service.spec.ts).
    localStorage.removeItem('aurora-stopped-streams');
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

describe('AccountFullCheckService (compte plein)', () => {
    afterEach(() => {
        jest.useRealTimers();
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

    describe('the place Hugo’s phone just let go (C407 D)', () => {
        const page = window as unknown as Record<string, unknown>;
        /** What the PC's main process sets when the phone reports. */
        const phoneSays = (
            reads: string[],
            stopped: { url: string; at: number }[]
        ) => {
            page[AURORA_ELSEWHERE_PLAYING_GLOBAL] = reads;
            page[AURORA_ELSEWHERE_STOPPED_GLOBAL] = stopped;
            window.dispatchEvent(
                new CustomEvent(AURORA_ELSEWHERE_PLAYING_EVENT)
            );
        };
        afterEach(() => {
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

        it('still takes the phone that reads for someone else, as the provider does', async () => {
            const reading = setup(FULL);
            phoneSays([MY_FILM], []);
            await expect(reading.service.confirmStart(ACCOUNT)).resolves.toBe(
                false
            );
            expect(reading.open).toHaveBeenCalled();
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

    it('does not take the ⚠’s probe of a moment ago for another device (R4-compte-plein-faux)', async () => {
        // The ⚠'s background probe (Accueil, Direct) opened one of the
        // account's channels a moment ago; the provider still counts it.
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
});
