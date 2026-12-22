import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import {
    RELEASED_STREAM_GRACE_MS,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadItem, DownloadsService } from '@iptvnator/services';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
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
    const getAccountInfo = jest.fn().mockResolvedValue({
        user_info: userInfo,
    });
    const open = jest.fn().mockReturnValue({ afterClosed: () => of(answer) });
    TestBed.configureTestingModule({
        providers: [
            { provide: XtreamApiService, useValue: { getAccountInfo } },
            {
                provide: DownloadsService,
                useValue: { downloads: signal(downloads) },
            },
            { provide: MatDialog, useValue: { open } },
        ],
    });
    return {
        service: TestBed.inject(AccountFullCheckService),
        streams: TestBed.inject(PlayingStreamsService),
        getAccountInfo,
        open,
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
});
