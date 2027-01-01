import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule } from '@ngx-translate/core';
import {
    DownloadItem,
    DownloadPlaceService,
    DownloadsService,
} from '@iptvnator/services';
import {
    PlayingAnywhereService,
    PlayingStreamsService,
} from '@iptvnator/ui/playback';
import {
    PLAYBACK_PAUSE_ARM_TIMEOUT_MS,
    PLAYBACK_PAUSE_RELEASE_DELAY_MS,
    PlaybackDownloadPauseService,
} from './playback-download-pause.service';

// C226 b (Hugo, 30 Nov 2026 at 15:24: « Sinon B »): on a one-place plan, a
// channel and a download of the same account cut each other — the image froze
// ~38 s in (measured in the exe on 30 Nov at 11:55). The download pauses
// while the player reads, then resumes by itself.

const ACCOUNT = { _id: 'mine', username: 'u', password: 'p' };
const CHANNEL = 'http://x.example/live/u/p/1.ts';
const NEXT_CHANNEL = 'http://x.example/live/u/p/2.ts';
const ELSEWHERE = 'http://x.example/live/someone/else/1.ts';
const ONE_PLACE = { max_connections: '1' };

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

function setup(list: DownloadItem[]) {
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
    const open = jest.fn();
    TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot()],
        providers: [
            {
                provide: DownloadsService,
                useValue: { downloads, pauseDownload, resumeDownload },
            },
            { provide: MatSnackBar, useValue: { open } },
        ],
    });
    const service = TestBed.inject(PlaybackDownloadPauseService);
    const streams = TestBed.inject(PlayingStreamsService);
    TestBed.tick();
    return {
        service,
        streams,
        downloads,
        setStatus,
        pauseDownload,
        resumeDownload,
        open,
    };
}

describe('PlaybackDownloadPauseService (C226 b)', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        jest.useRealTimers();
        TestBed.resetTestingModule();
    });

    it('pauses the download on a one-place plan, says so once, and resumes it once the player has stopped', () => {
        const t = setup([item(1, 'downloading')]);
        expect(t.service.pausedForPlayback(1)).toBe(false);
        t.service.beforeStart(ACCOUNT, ONE_PLACE);
        expect(t.pauseDownload).toHaveBeenCalledWith(1);
        // Idea 146: the player's bar says that it waits, never « Reprendre ».
        expect(t.service.pausedForPlayback(1)).toBe(true);
        expect(t.service.pausedForPlayback(2)).toBe(false);
        expect(t.open).toHaveBeenCalledTimes(1);
        expect(t.open.mock.calls[0][0]).toBe(
            'XTREAM.ACCOUNT_FULL.DOWNLOAD_PAUSED_FOR_PLAYBACK'
        );

        const stop = t.streams.begin(CHANNEL);
        TestBed.tick();
        jest.advanceTimersByTime(PLAYBACK_PAUSE_ARM_TIMEOUT_MS * 2);
        expect(t.resumeDownload).not.toHaveBeenCalled();

        stop();
        TestBed.tick();
        jest.advanceTimersByTime(PLAYBACK_PAUSE_RELEASE_DELAY_MS - 1);
        expect(t.resumeDownload).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(t.resumeDownload).toHaveBeenCalledWith(1);
        expect(t.service.pausedForPlayback(1)).toBe(false);
        expect(t.open).toHaveBeenCalledTimes(1);
    });

    // Idea 132: a download waiting for room on the disk starts again on its
    // own, and only this service knows that a film plays.
    it('tells that the place is taken from the click until the player is gone, whatever it plays', () => {
        const t = setup([]);
        const { taken } = TestBed.inject(DownloadPlaceService);
        expect(taken()).toBe(false);

        t.service.beforeStart(ACCOUNT, ONE_PLACE);
        expect(taken()).toBe(true);
        const stop = t.streams.begin(CHANNEL);
        TestBed.tick();
        stop();
        TestBed.tick();
        jest.advanceTimersByTime(PLAYBACK_PAUSE_RELEASE_DELAY_MS - 1);
        expect(taken()).toBe(true);
        jest.advanceTimersByTime(1);
        expect(taken()).toBe(false);

        // No plan read, no hold: the player alone says it.
        const stopOther = t.streams.begin(ELSEWHERE);
        TestBed.tick();
        expect(taken()).toBe(true);
        stopOther();
        TestBed.tick();
        expect(taken()).toBe(false);
    });

    it('leaves the downloads alone when the plan has room, or when it could not be read', () => {
        const two = setup([item(1, 'downloading')]);
        two.service.beforeStart(ACCOUNT, { max_connections: '2' });
        expect(two.pauseDownload).not.toHaveBeenCalled();
        TestBed.resetTestingModule();

        const unknown = setup([item(1, 'downloading')]);
        unknown.service.beforeStart(ACCOUNT, null);
        unknown.service.beforeStart(ACCOUNT, { max_connections: '' });
        expect(unknown.pauseDownload).not.toHaveBeenCalled();
        expect(unknown.open).not.toHaveBeenCalled();
    });

    // 3R-PAUSE-TELECHARGEMENT-AUTRE-APPAREIL-F1 (the 1st window, 16 Dec
    // 2026, seen by the e2e of « Compte plein »): two places, one held by
    // another device — « Lancer quand même » paused nothing, and the provider
    // counted three streams for two places.
    it('leaves someone else’s places to them: on two places, one held elsewhere, the download pauses', () => {
        const t = setup([item(1, 'downloading'), item(2, 'queued')]);
        t.service.beforeStart(ACCOUNT, { max_connections: '2' }, 1);
        expect(t.pauseDownload.mock.calls.map(([id]) => id).sort()).toEqual([
            1, 2,
        ]);
        expect(t.open).toHaveBeenCalledTimes(1);
        TestBed.resetTestingModule();

        // Three places: the player and the download fit beside the other.
        const room = setup([item(1, 'downloading')]);
        room.service.beforeStart(ACCOUNT, { max_connections: '3' }, 1);
        expect(room.pauseDownload).not.toHaveBeenCalled();
        TestBed.resetTestingModule();

        // A newer start's read replaces the older one's.
        const newer = setup([item(1, 'downloading')]);
        newer.service.beforeStart(ACCOUNT, { max_connections: '2' }, 0);
        expect(newer.pauseDownload).not.toHaveBeenCalled();
        newer.service.beforeStart(ACCOUNT, { max_connections: '2' }, 1);
        expect(newer.pauseDownload).toHaveBeenCalledWith(1);
        TestBed.resetTestingModule();

        // A count that means nothing leaves nobody else.
        const odd = setup([item(1, 'downloading')]);
        odd.service.beforeStart(ACCOUNT, { max_connections: '2' }, NaN);
        odd.service.beforeStart(ACCOUNT, { max_connections: '2' }, -3);
        expect(odd.pauseDownload).not.toHaveBeenCalled();
    });

    it('on one place, holds the queued one too; another account’s download goes on', () => {
        const t = setup([
            item(1, 'downloading'),
            item(2, 'queued'),
            item(3, 'downloading', 'other'),
        ]);
        t.service.beforeStart(ACCOUNT, ONE_PLACE);
        expect(t.pauseDownload.mock.calls.map(([id]) => id).sort()).toEqual([
            1, 2,
        ]);
    });

    it('pauses a download started during the playback', () => {
        const t = setup([]);
        t.service.beforeStart(ACCOUNT, ONE_PLACE);
        t.streams.begin(CHANNEL);
        TestBed.tick();
        expect(t.pauseDownload).not.toHaveBeenCalled();

        t.downloads.set([item(5, 'downloading')]);
        TestBed.tick();
        expect(t.pauseDownload).toHaveBeenCalledWith(5);
    });

    it('never pauses twice what the user resumed, nor resumes what the user cancelled', () => {
        const t = setup([item(1, 'downloading'), item(2, 'downloading')]);
        t.service.beforeStart(ACCOUNT, ONE_PLACE);
        const stop = t.streams.begin(CHANNEL);
        TestBed.tick();
        expect(t.pauseDownload).toHaveBeenCalledTimes(2);

        t.setStatus(1, 'downloading');
        t.setStatus(2, 'canceled');
        TestBed.tick();
        expect(t.pauseDownload).toHaveBeenCalledTimes(2);

        stop();
        TestBed.tick();
        jest.advanceTimersByTime(PLAYBACK_PAUSE_RELEASE_DELAY_MS);
        expect(t.resumeDownload).not.toHaveBeenCalled();
    });

    it('resumes after 20 s when no player of the account came', () => {
        const t = setup([item(1, 'downloading')]);
        t.service.beforeStart(ACCOUNT, ONE_PLACE);
        t.streams.begin(ELSEWHERE);
        TestBed.tick();
        jest.advanceTimersByTime(PLAYBACK_PAUSE_ARM_TIMEOUT_MS - 1);
        expect(t.resumeDownload).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(t.resumeDownload).toHaveBeenCalledWith(1);
    });

    // DEFAUT-PC-VLC-PERD-LA-PLACE-F5 (31 Dec 2026): no player of the page
    // came, and the download cut VLC 20 s after it had opened.
    it('holds for a film handed to VLC: not in its long pause, again once he plays it, no more once it is closed', () => {
        const film = 'http://x.example/movie/u/p/9.mkv';
        const t = setup([item(1, 'downloading')]);
        const { taken } = TestBed.inject(DownloadPlaceService);
        const { otherPlayer } = TestBed.inject(PlayingAnywhereService);
        const vlc = (playing: string[], resting: string[] = []) => {
            otherPlayer.set({ playing, resting });
            TestBed.tick();
            jest.advanceTimersByTime(PLAYBACK_PAUSE_ARM_TIMEOUT_MS * 2);
            TestBed.tick();
            return [
                t.pauseDownload.mock.calls.length,
                t.resumeDownload.mock.calls.length,
                taken(),
            ];
        };
        t.service.beforeStart(ACCOUNT, ONE_PLACE);
        expect(vlc([film])).toEqual([1, 0, true]);
        expect(vlc([], [film])).toEqual([1, 1, false]);
        expect(vlc([film])).toEqual([2, 1, true]);
        expect(vlc([], [film])).toEqual([2, 2, false]);
        expect(vlc([])).toEqual([2, 2, false]);
        // Closed: a film of another day holds nothing without its start.
        expect(vlc([film])).toEqual([2, 2, true]);
    });

    it('does not resume on a zap: the place comes back for a moment only', () => {
        const t = setup([item(1, 'downloading')]);
        t.service.beforeStart(ACCOUNT, ONE_PLACE);
        const first = t.streams.begin(CHANNEL);
        TestBed.tick();
        first();
        TestBed.tick();
        jest.advanceTimersByTime(PLAYBACK_PAUSE_RELEASE_DELAY_MS - 1000);
        t.streams.begin(NEXT_CHANNEL);
        TestBed.tick();
        jest.advanceTimersByTime(PLAYBACK_PAUSE_RELEASE_DELAY_MS * 3);
        expect(t.resumeDownload).not.toHaveBeenCalled();
    });

    // IDEE-160 (« Une longue pause rend ta place »): a film asleep closed its
    // connection; each download that goes on asks for the place itself.
    describe('a film asleep in a long pause', () => {
        const FILM = 'http://x.example/movie/u/p/9.mkv';
        const ids = (mock: jest.Mock) => mock.mock.calls.map(([id]) => id);

        /** A film that plays, these downloads paused for it. */
        function watching(...list: DownloadItem[]) {
            const t = setup(list);
            t.service.beforeStart(ACCOUNT, ONE_PLACE);
            const stop = t.streams.begin(FILM);
            TestBed.tick();
            const settles = () => {
                TestBed.tick();
                jest.advanceTimersByTime(PLAYBACK_PAUSE_RELEASE_DELAY_MS);
                TestBed.tick();
            };
            return {
                ...t,
                settles,
                adds: (added: DownloadItem) => {
                    t.downloads.update((all) => [...all, added]);
                    TestBed.tick();
                },
                sleeps: () => {
                    t.streams.placeRested(FILM, Date.now());
                    settles();
                },
                wakes: () => {
                    t.streams.placeBack(FILM);
                    TestBed.tick();
                },
                closes: () => {
                    stop();
                    settles();
                },
            };
        }

        it('lets what it paused go on, and pauses it again once he plays the film', () => {
            const t = watching(item(1, 'downloading'));
            // What a download starting again on its own waits for.
            const { taken } = TestBed.inject(DownloadPlaceService);
            // What the player waits for before it gives the place back.
            expect(t.streams.awaited()).toEqual([FILM]);
            // Resumed by hand, it waits for nothing any more.
            t.setStatus(1, 'downloading');
            TestBed.tick();
            expect(t.streams.awaited()).toEqual([]);
            t.setStatus(1, 'paused');
            TestBed.tick();
            expect(t.streams.awaited()).toEqual([FILM]);
            t.streams.placeRested(FILM, Date.now());
            TestBed.tick();
            jest.advanceTimersByTime(PLAYBACK_PAUSE_RELEASE_DELAY_MS - 1);
            expect(t.resumeDownload).not.toHaveBeenCalled();
            expect(taken()).toBe(true);
            jest.advanceTimersByTime(1);
            TestBed.tick();
            expect(ids(t.resumeDownload)).toEqual([1]);
            expect(taken()).toBe(false);
            expect(t.streams.awaited()).toEqual([]);

            // One he adds meanwhile goes on too.
            t.adds(item(5, 'downloading'));
            t.settles();
            expect(ids(t.pauseDownload)).toEqual([1]);
            expect(ids(t.resumeDownload)).toEqual([1]);

            t.wakes();
            expect(ids(t.pauseDownload)).toEqual([1, 1, 5]);
            expect(taken()).toBe(true);
            expect(t.streams.awaited()).toEqual([FILM]);
            t.closes();
            expect(ids(t.resumeDownload)).toEqual([1, 1, 5]);
            expect(t.streams.awaited()).toEqual([]);
        });

        it('leaves what he resumed or cancelled by hand as he left it', () => {
            const t = watching(
                item(1, 'downloading'),
                item(2, 'downloading'),
                item(3, 'downloading')
            );
            t.setStatus(1, 'downloading');
            t.setStatus(2, 'canceled');
            t.sleeps();
            expect(ids(t.resumeDownload)).toEqual([3]);
            t.wakes();
            expect(ids(t.pauseDownload)).toEqual([1, 2, 3, 3]);
        });

        it('holds nothing more once the film is closed asleep', () => {
            const t = watching(item(1, 'downloading'));
            t.sleeps();
            t.closes();
            t.streams.begin(CHANNEL);
            t.adds(item(5, 'downloading'));
            expect(ids(t.pauseDownload)).toEqual([1]);
            expect(ids(t.resumeDownload)).toEqual([1]);
        });

        // 6.3: the page of the phone sleeps with its app, its queue does not.
        it('on the phone pauses nothing: its own queue is told the accounts with no place left', () => {
            const app = globalThis as { AuroraPhone?: unknown };
            const watches = jest.fn(async (_accounts: string[]) => undefined);
            const told = () =>
                watches.mock.calls[watches.mock.calls.length - 1][0];
            app.AuroraPhone = {
                tell: jest.fn(),
                downloads: { downloadsWatches: watches },
            };
            try {
                const t = watching(item(1, 'queued'));
                expect(told()).toEqual(['mine']);
                expect(t.open).toHaveBeenCalledTimes(1);
                expect(t.streams.awaited()).toEqual([FILM]);
                t.sleeps();
                expect(told()).toEqual([]);
                expect(t.streams.awaited()).toEqual([]);
                t.wakes();
                expect(told()).toEqual(['mine']);
                t.closes();
                expect(told()).toEqual([]);

                // A place is left beside the film.
                t.service.beforeStart(ACCOUNT, { max_connections: '2' });
                expect(told()).toEqual([]);
                expect(ids(t.pauseDownload)).toEqual([]);
                expect(ids(t.resumeDownload)).toEqual([]);
            } finally {
                delete app.AuroraPhone;
            }
        });
    });
});
