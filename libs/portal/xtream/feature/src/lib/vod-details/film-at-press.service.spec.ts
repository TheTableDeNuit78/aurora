import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import {
    XtreamPositionsAhead,
    XtreamFilmSheetAhead,
    type XtreamPlaylistData,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadsService, VodSourcePinService } from '@iptvnator/services';
import type {
    PlaybackPositionData,
    XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import { FilmAhead } from '@iptvnator/ui/playback';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import { ACCOUNT_AHEAD_FRESH_MS } from '../account-full/account-place-ahead';
import { FilmAtPressService } from './film-at-press.service';

const PLAYLIST = {
    id: 'mine',
    name: 'Mon compte',
    serverUrl: 'http://x.example',
    username: 'u',
    password: 'p',
    type: 'xtream',
} as XtreamPlaylistData;

const FILM = {
    info: {
        name: 'The Matrix',
        releasedate: '1999-03-31',
        plot: 'A hacker.',
        tmdb_id: 603,
    },
    movie_data: { stream_id: 42, name: 'x', container_extension: 'mkv' },
    xtream_id: 42,
} as unknown as XtreamVodDetails;

const row = (positionSeconds: number): PlaybackPositionData => ({
    contentXtreamId: 42,
    contentType: 'vod',
    positionSeconds,
    durationSeconds: 8000,
    playlistId: 'mine',
});

// 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4
describe('FilmAtPressService', () => {
    const drop = jest.fn();
    const press = jest.fn();
    const takesKnownPlace = jest.fn();
    const get = jest.fn();
    let known: XtreamVodDetails | null;
    /** Its TMDB merge. */
    let whole: Promise<void>;
    let listRead: boolean;
    let onDisk: string | null;
    let service: FilmAtPressService;

    beforeEach(() => {
        jest.resetAllMocks();
        known = FILM;
        whole = Promise.resolve();
        listRead = true;
        onDisk = null;
        press.mockReturnValue(drop);
        get.mockResolvedValue(null);
        TestBed.configureTestingModule({
            providers: [
                provideRouter([{ path: '**', children: [] }]),
                {
                    provide: XtreamFilmSheetAhead,
                    useValue: {
                        known: (_: unknown, id: string) =>
                            id === '42' ? known : null,
                        answered: async () => undefined,
                        whole: () => whole,
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: {
                        hasAuthoritativeDownloadList: () => listRead,
                        isDownloaded: () => onDisk === 'done',
                        isDownloading: () => onDisk === 'coming',
                    },
                },
                { provide: VodSourcePinService, useValue: { get } },
                {
                    provide: AccountFullCheckService,
                    useValue: { takesKnownPlace },
                },
                {
                    provide: FilmAhead,
                    useValue: { prepare: jest.fn(), press },
                },
            ],
        });
        service = TestBed.inject(FilmAtPressService);
        TestBed.inject(XtreamPositionsAhead).keep('mine', 42, null);
    });

    // Each button pressed is let go: what waits for it never hears the next one's.
    afterEach(async () => {
        jest.useRealTimers();
        window.dispatchEvent(new Event('pointerup'));
        await new Promise((settled) => setTimeout(settled));
    });

    it('asks the film its sheet would start, from the same second, its place the last thing taken', async () => {
        await service.look(PLAYLIST, 42);
        // The keys its sheet looks the pin up under, its TMDB one first.
        expect(get.mock.calls).toEqual([
            [['tmdb:603', 'title:the matrix:1999', 'title:the matrix:']],
        ]);
        service.press(PLAYLIST, '42');
        const [playback, free] = press.mock.calls[0];
        expect(playback).toMatchObject({
            streamUrl: 'http://x.example/movie/u/p/42.mkv',
            contentInfo: { contentXtreamId: 42, playlistId: 'mine' },
        });
        expect(playback).not.toHaveProperty('startTime');
        expect(takesKnownPlace).not.toHaveBeenCalled();
        takesKnownPlace.mockReturnValue(true);
        expect(free()).toBe(true);
        expect(takesKnownPlace.mock.calls).toEqual([
            [PLAYLIST, 'http://x.example/movie/u/p/42.mkv'],
        ]);

        // Left in the middle: from there. Seen to the end: from its start.
        const positions = TestBed.inject(XtreamPositionsAhead);
        positions.keep('mine', 42, row(1200));
        service.press(PLAYLIST, 42);
        expect(press.mock.calls[1][0].startTime).toBe(1200);
        positions.keep('mine', 42, row(7990));
        service.press(PLAYLIST, 42);
        expect(press.mock.calls[2][0]).not.toHaveProperty('startTime');
    });

    it.each<[string, () => unknown]>([
        ['its detail is not here', () => (known = null)],
        [
            'where it was left was never read',
            () =>
                jest
                    .spyOn(TestBed.inject(XtreamPositionsAhead), 'peek')
                    .mockReturnValue(undefined),
        ],
        ['a copy is on this PC', () => (onDisk = 'done')],
        ['a copy is coming', () => (onDisk = 'coming')],
        ['the downloads are not read yet', () => (listRead = false)],
        [
            'its sheet would name it otherwise since',
            () =>
                (known = {
                    ...FILM,
                    info: { ...FILM.info, name: 'Matrix' },
                } as XtreamVodDetails),
        ],
        [
            'it was looked at too long ago',
            () =>
                jest
                    .spyOn(Date, 'now')
                    .mockReturnValue(Date.now() + ACCOUNT_AHEAD_FRESH_MS),
        ],
    ])('leaves it to the click when %s', async (_, change) => {
        await service.look(PLAYLIST, 42);
        change();
        service.press(PLAYLIST, 42);
        jest.restoreAllMocks();
        expect(press).not.toHaveBeenCalled();
    });

    it('leaves it to the click when another copy is pinned, or before that is known', async () => {
        service.press(PLAYLIST, 42);
        get.mockResolvedValueOnce({
            matchKey: 'tmdb:603',
            playlistId: 'other',
            contentId: 7,
            portalType: 'xtream',
        });
        await service.look(PLAYLIST, 42);
        service.press(PLAYLIST, 42);
        expect(press).not.toHaveBeenCalled();

        // Unpinned since, and looked at again.
        await service.look(PLAYLIST, 42);
        service.press(PLAYLIST, 42);
        expect(press).toHaveBeenCalledTimes(1);
    });

    it('asks it while its TMDB merge is still on its way, and under its new name once merged', async () => {
        const info = { ...FILM.info, tmdb_id: undefined };
        const merged = FILM;
        known = { ...FILM, info } as unknown as XtreamVodDetails;
        let merge!: () => void;
        whole = new Promise((resolve) => (merge = resolve));
        const looked = service.look(PLAYLIST, 42);
        await new Promise((settled) => setTimeout(settled));
        service.press(PLAYLIST, 42);
        expect(press).toHaveBeenCalledTimes(1);

        known = merged;
        merge();
        await looked;
        service.press(PLAYLIST, 42);
        expect(press).toHaveBeenCalledTimes(2);
        expect(get.mock.calls).toEqual([
            [['title:the matrix:1999', 'title:the matrix:']],
            [['tmdb:603', 'title:the matrix:1999', 'title:the matrix:']],
        ]);
    });

    it('lets the film go when the button is let go without its click, never when its sheet opens', async () => {
        await service.look(PLAYLIST, 42);
        jest.useFakeTimers();
        const letGo = () => {
            window.dispatchEvent(new Event('pointerup'));
            jest.runOnlyPendingTimers();
        };
        service.press(PLAYLIST, 42);
        expect(drop).not.toHaveBeenCalled();
        letGo();
        expect(drop).toHaveBeenCalledTimes(1);
        // Once: a later button is not its own.
        letGo();
        expect(drop).toHaveBeenCalledTimes(1);

        service.press(PLAYLIST, 42);
        window.dispatchEvent(new Event('pointerup'));
        const opened = TestBed.inject(Router).navigateByUrl('/fiche');
        await jest.runOnlyPendingTimersAsync();
        await opened;
        expect(drop).toHaveBeenCalledTimes(1);

        // Enter: its sheet opens as the key goes down, before its film is asked.
        const entered = TestBed.inject(Router).navigateByUrl('/clavier');
        service.press(PLAYLIST, 42);
        window.dispatchEvent(new Event('keyup'));
        await jest.runOnlyPendingTimersAsync();
        await entered;
        expect(press).toHaveBeenCalledTimes(3);
        expect(drop).toHaveBeenCalledTimes(1);
    });
});
