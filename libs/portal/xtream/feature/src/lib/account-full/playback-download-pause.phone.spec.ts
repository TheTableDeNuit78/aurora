import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule } from '@ngx-translate/core';
import { provideMockStore } from '@ngrx/store/testing';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { DownloadItem, DownloadsService } from '@iptvnator/services';
import {
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
} from '@iptvnator/shared/interfaces';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import {
    PLAYBACK_PAUSE_RELEASE_DELAY_MS,
    PlaybackDownloadPauseService,
} from './playback-download-pause.service';

// 3R-T3-tel-pendant-telechargement: Hugo's phone (T3) reads from the account
// this PC downloads from — on a one-place plan the provider keeps the most
// recent connection, so the two would cut each other, as this app's player
// and its download did before C226 b. The download pauses while the phone
// reads, then resumes by itself.

const ACCOUNT = {
    _id: 'mine',
    title: 'Mon compte',
    serverUrl: 'http://x.example',
    username: 'u',
    password: 'p',
};
const OTHER = {
    _id: 'other',
    title: 'Un autre',
    serverUrl: 'http://y.example',
    username: 'v',
    password: 'q',
};
const PHONE = 'http://x.example/live/u/p/1.ts';
const PHONE_NEXT = 'http://x.example/live/u/p/2.ts';
const HERE = 'http://x.example/movie/u/p/9.mp4';

function item(
    id: number,
    status: DownloadItem['status'],
    playlistId = 'mine'
): DownloadItem {
    return {
        id,
        playlistId,
        xtreamId: id,
        contentType: 'vod',
        title: `Film ${id}`,
        url: `http://x.example/movie/u/p/${id}.mp4`,
        status,
    };
}

/** The PC's server says what the phone reads (`hosted-playing-relay.ts`). */
function tell(urls: string[]): void {
    (window as unknown as Record<string, unknown>)[
        AURORA_ELSEWHERE_PLAYING_GLOBAL
    ] = urls;
    window.dispatchEvent(new CustomEvent(AURORA_ELSEWHERE_PLAYING_EVENT));
    TestBed.tick();
}

/** The plan's answer, then the hold it starts. */
async function settle(): Promise<void> {
    for (let i = 0; i < 4; i++) await Promise.resolve();
    TestBed.tick();
}

function setup(list: DownloadItem[], maxConnections: string | null = '1') {
    const downloads = signal<DownloadItem[]>(list);
    const setStatus = (id: number, status: DownloadItem['status']) =>
        downloads.update((all) =>
            all.map((d) => (d.id === id ? { ...d, status } : d))
        );
    const pauseDownload = jest.fn(async (id: number) => {
        setStatus(id, 'paused');
        return { success: true };
    });
    const resumeDownload = jest.fn(async (id: number) => {
        setStatus(id, 'downloading');
        return { success: true };
    });
    // The real parameters (credentials, options): the test reads the
    // credentials the service sent.
    const getAccountInfo = jest.fn<
        Promise<{ user_info: { max_connections: string } }>,
        Parameters<XtreamApiService['getAccountInfo']>
    >(async () => {
        if (maxConnections === null) throw new Error('no answer');
        return { user_info: { max_connections: maxConnections } };
    });
    const open = jest.fn();
    TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot()],
        providers: [
            {
                provide: DownloadsService,
                useValue: { downloads, pauseDownload, resumeDownload },
            },
            { provide: MatSnackBar, useValue: { open } },
            { provide: XtreamApiService, useValue: { getAccountInfo } },
            provideMockStore({
                selectors: [
                    {
                        selector: selectAllPlaylistsMeta,
                        value: [ACCOUNT, OTHER],
                    },
                ],
            }),
        ],
    });
    const service = TestBed.inject(PlaybackDownloadPauseService);
    const streams = TestBed.inject(PlayingStreamsService);
    service.followElsewhere();
    TestBed.tick();
    return {
        service,
        streams,
        downloads,
        pauseDownload,
        resumeDownload,
        getAccountInfo,
        open,
    };
}

describe('PlaybackDownloadPauseService — the phone reads (3R-T3)', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        delete (window as unknown as Record<string, unknown>)[
            AURORA_ELSEWHERE_PLAYING_GLOBAL
        ];
        jest.useRealTimers();
        TestBed.resetTestingModule();
    });

    it('pauses the download of the account the phone reads from on a one-place plan, says so once, and resumes it once the phone has stopped', async () => {
        const t = setup([item(1, 'downloading'), item(2, 'queued')]);
        tell([PHONE]);
        await settle();
        expect(t.getAccountInfo).toHaveBeenCalledTimes(1);
        expect(t.getAccountInfo.mock.calls[0][0]).toMatchObject({
            serverUrl: 'http://x.example',
            username: 'u',
            password: 'p',
        });
        expect(t.pauseDownload.mock.calls.map(([id]) => id).sort()).toEqual([
            1, 2,
        ]);
        expect(t.open).toHaveBeenCalledTimes(1);

        tell([]);
        jest.advanceTimersByTime(PLAYBACK_PAUSE_RELEASE_DELAY_MS - 1);
        expect(t.resumeDownload).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(t.resumeDownload.mock.calls.map(([id]) => id).sort()).toEqual([
            1, 2,
        ]);
        expect(t.open).toHaveBeenCalledTimes(1);
    });

    it('asks nothing and pauses nothing when this PC downloads nothing from the phone’s account', async () => {
        const t = setup([
            item(3, 'downloading', 'other'),
            item(4, 'completed'),
        ]);
        tell([PHONE]);
        await settle();
        expect(t.getAccountInfo).not.toHaveBeenCalled();
        expect(t.pauseDownload).not.toHaveBeenCalled();
    });

    it('a plan that cannot be read, or that has room, pauses nothing', async () => {
        const unread = setup([item(1, 'downloading')], null);
        tell([PHONE]);
        await settle();
        expect(unread.getAccountInfo).toHaveBeenCalledTimes(1);
        expect(unread.pauseDownload).not.toHaveBeenCalled();
        TestBed.resetTestingModule();

        const two = setup([item(1, 'downloading')], '2');
        tell([PHONE]);
        await settle();
        expect(two.pauseDownload).not.toHaveBeenCalled();
    });

    it('a zap on the phone keeps the hold: nothing resumes, the plan is not asked again', async () => {
        const t = setup([item(1, 'downloading')]);
        tell([PHONE]);
        await settle();
        expect(t.pauseDownload).toHaveBeenCalledWith(1);
        tell([PHONE_NEXT]);
        await settle();
        jest.advanceTimersByTime(PLAYBACK_PAUSE_RELEASE_DELAY_MS * 3);
        expect(t.resumeDownload).not.toHaveBeenCalled();
        expect(t.getAccountInfo).toHaveBeenCalledTimes(1);
    });

    it('two places, a player here and the phone: no room left, the download pauses', async () => {
        const t = setup([item(1, 'downloading')], '2');
        t.service.beforeStart(ACCOUNT, { max_connections: '2' });
        t.streams.begin(HERE);
        TestBed.tick();
        expect(t.pauseDownload).not.toHaveBeenCalled();

        tell([PHONE]);
        await settle();
        expect(t.pauseDownload).toHaveBeenCalledWith(1);
    });
});
