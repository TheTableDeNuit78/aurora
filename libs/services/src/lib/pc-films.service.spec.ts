import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import type {
    AuroraPcDownload,
    AuroraPcFilm,
} from '@iptvnator/shared/interfaces';
import { NEVER, of, Subject, throwError, type Observable } from 'rxjs';
import {
    PC_DOWNLOADS_EVERY_MS,
    PcDownloadsService,
} from './pc-downloads.service';
import { PcFilmsService } from './pc-films.service';
import { PcLibraryService } from './pc-library/pc-library.service';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';
import {
    isSourceBackendRequest,
    sourceConnection,
} from './source-sync/source-connection';

jest.mock('./source-sync/source-connection', () => ({
    isSourceBackendRequest: jest.fn(),
    sourceConnection: jest.fn(),
}));

const API = 'http://192.168.1.20:4334/api';
const LIST = `${API}/v1/aurora/pc-films`;
const FILM: AuroraPcFilm = {
    id: 17,
    playlistId: 'remote-1',
    contentType: 'vod',
    xtreamId: 11,
    categoryId: 101,
    title: 'Synthetic Film',
};
const EPISODE: AuroraPcFilm = {
    ...FILM,
    id: 41,
    contentType: 'episode',
    title: 'Synthetic Episode',
    series: { xtreamId: 77, title: 'Synthetic Series' },
};

function setUp({
    get = of([FILM, EPISODE]),
    post = of({ path: '/v1/aurora/pc-films/stream/tok/film.mkv' }),
    supportsDownloads = false,
}: {
    get?: Observable<unknown>;
    post?: Observable<unknown>;
    supportsDownloads?: boolean;
} = {}) {
    const http = {
        get: jest.fn<Observable<unknown>, [string]>(() => get),
        post: jest.fn<Observable<unknown>, [string, unknown]>(() => post),
    };
    TestBed.configureTestingModule({
        providers: [
            { provide: HttpClient, useValue: http },
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsDownloads },
            },
        ],
    });
    return { http, films: TestBed.inject(PcFilmsService) };
}

beforeEach(() => {
    (sourceConnection as jest.Mock).mockReturnValue({ apiUrl: API });
    (isSourceBackendRequest as jest.Mock).mockReturnValue(true);
});

afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    jest.resetAllMocks();
});

describe('PcFilmsService (idea 137)', () => {
    it("lists what the phone's PC has, asked once for the screens that ask together", async () => {
        const { films, http } = setUp({
            get: of([FILM, { ...FILM, id: 'x' }, null, EPISODE]),
        });
        expect(films.films()).toEqual([]);

        await Promise.all([films.refresh(), films.refresh()]);

        expect(http.get.mock.calls).toEqual([[LIST]]);
        // A row that is not one is dropped.
        const read = films.films();
        expect(read).toEqual([FILM, EPISODE]);
        // The same films read again: the row that shows them is not redrawn.
        http.get.mockReturnValue(of([{ ...FILM }, { ...EPISODE }]));
        expect(await films.refresh()).toBe(true);
        expect(http.get).toHaveBeenCalledTimes(2);
        expect(films.films()).toBe(read);
        http.get.mockReturnValue(of([EPISODE, FILM]));
        await films.refresh();
        expect(films.films()).toEqual([EPISODE, FILM]);

        // A film and an episode may have the same number, two accounts too.
        expect(films.find('vod', 11, 'remote-1')).toEqual(FILM);
        expect(films.find('episode', 11, 'remote-1')).toEqual(EPISODE);
        expect(films.find('vod', 11, 'remote-2')).toBeUndefined();
        expect(films.find('vod', 12, 'remote-1')).toBeUndefined();
    });

    it("opens one: the film's address on the PC's server", async () => {
        const { films, http } = setUp();

        expect(await films.open(FILM)).toEqual({
            localFile: 'pc:17',
            streamUrl: `${LIST}/stream/tok/film.mkv`,
        });
        expect(http.post).toHaveBeenCalledWith(`${LIST}/17`, null);
    });

    it.each([
        ['the PC, which has its own downloads', true, true, { apiUrl: API }],
        ['a page no PC serves', false, true, null],
        ['a server that is not this page’s', false, false, { apiUrl: API }],
    ])(
        'asks nothing on %s',
        async (_said, supportsDownloads, ours, connection) => {
            (sourceConnection as jest.Mock).mockReturnValue(connection);
            (isSourceBackendRequest as jest.Mock).mockReturnValue(ours);
            const { films, http } = setUp({ supportsDownloads });

            expect(films.available()).toBe(false);
            expect(await films.refresh()).toBe(false);

            expect(films.films()).toEqual([]);
            expect(await films.open(FILM)).toBeNull();
            expect(http.get).not.toHaveBeenCalled();
            expect(http.post).not.toHaveBeenCalled();
        }
    );

    it.each([
        ['refuses', throwError(() => new HttpErrorResponse({ status: 503 }))],
        ['never answers', NEVER],
    ])(
        'promises nothing more once the PC %s, and never throws',
        async (_said, failing) => {
            jest.useFakeTimers();
            const { films, http } = setUp({ post: failing });
            expect(films.available()).toBe(true);
            await films.refresh();
            expect(films.films()).toHaveLength(2);
            http.get.mockReturnValue(failing);

            const opening = films.open(FILM);
            const asking = films.refresh();
            await jest.advanceTimersByTimeAsync(10_000);

            await expect(opening).resolves.toBeNull();
            expect(await asking).toBe(false);
            expect(films.films()).toEqual([]);
        }
    );
});

describe('« Mes fichiers » of the PC, on its phone', () => {
    const LIBRARY = `${API}/v1/aurora/pc-library`;
    const DUNE = {
        id: 'dune',
        kind: 'film',
        title: 'Dune',
        sizeBytes: 10,
        modifiedAt: 1,
        playsHere: true,
    };

    it('lists, opens and keeps the place of a film by its number, at the PC’s server', async () => {
        const { http } = setUp({
            get: of({
                folders: [{ path: 'D:/Films', missing: false }],
                files: [
                    {
                        ...DUNE,
                        durationSeconds: 9300,
                        path: 'D:/Films/Dune.mkv',
                        posterUrl: '/v1/aurora/pc-library/picture/key/dune',
                    },
                    // An episode its file names by its number alone.
                    {
                        ...DUNE,
                        id: 'e 2',
                        durationSeconds: '1 h',
                        kind: 'episode',
                        title: '',
                    },
                    { ...DUNE, id: 'old', playsHere: false },
                    { ...DUNE, kind: 'song' },
                    null,
                ],
                reading: false,
            }),
        });
        const library = TestBed.inject(PcLibraryService);

        expect(library.available()).toBe(true);
        expect(await library.load()).toBe(true);
        expect(http.get.mock.calls).toEqual([[LIBRARY]]);
        const { files, folders } = library.contents()!;
        expect(folders).toEqual([]);
        expect(files).toEqual([
            {
                ...DUNE,
                durationSeconds: 9300,
                posterUrl: `${LIBRARY}/picture/key/dune`,
            },
            { ...DUNE, id: 'e 2', kind: 'episode', title: '' },
        ]);

        // As the real one, which wants a path under the server's.
        for (const [asked] of (isSourceBackendRequest as jest.Mock).mock.calls)
            expect(asked).toBe(LIBRARY);

        const place = { durationSeconds: 100, positionSeconds: 42 };
        expect(await library.open('e 2')).toBe(`${LIST}/stream/tok/film.mkv`);
        await library.savePlace('dune', place);
        expect(http.post.mock.calls).toEqual([
            [`${LIBRARY}/e%202/open`, null],
            [`${LIBRARY}/dune/place`, place],
        ]);
        http.post.mockReturnValue(of(null));
        expect(await library.open('dune')).toBeNull();
        // What belongs to the PC alone has no button on the phone.
        for (const what of [
            'pcLibraryAddFolder',
            'pcLibraryRemoveFolder',
            'pcLibraryOpenOutside',
            'pcLibraryReveal',
        ] as const)
            expect(library.can(what)).toBe(false);
    });

    it('asks again by itself while the PC reads its disk, no more once it is read or gone', async () => {
        jest.useFakeTimers();
        const reading = of({ files: [], reading: true });
        const { http } = setUp({ get: reading });
        const library = TestBed.inject(PcLibraryService);
        await library.load();
        await jest.advanceTimersByTimeAsync(3_000);
        expect(http.get).toHaveBeenCalledTimes(2);

        http.get.mockReturnValue(of({ files: [DUNE], reading: false }));
        await jest.advanceTimersByTimeAsync(60_000);
        expect(http.get).toHaveBeenCalledTimes(3);
        expect(library.contents()?.files).toHaveLength(1);

        http.get.mockReturnValue(NEVER);
        const asking = library.load();
        await jest.advanceTimersByTimeAsync(10_000);
        await expect(asking).resolves.toBe(false);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(http.get).toHaveBeenCalledTimes(4);
    });

    it.each([
        ['the PC, which reads its own disks', true, true, { apiUrl: API }],
        ['a page no PC serves', false, true, null],
        ['a server that is not this page’s', false, false, { apiUrl: API }],
    ])('has none on %s', async (_said, supportsDownloads, ours, connection) => {
        (sourceConnection as jest.Mock).mockReturnValue(connection);
        (isSourceBackendRequest as jest.Mock).mockReturnValue(ours);
        const { http } = setUp({ supportsDownloads });
        const library = TestBed.inject(PcLibraryService);

        expect(library.available()).toBe(false);
        expect(await library.load()).toBe(false);
        expect(http.get).not.toHaveBeenCalled();
    });
});

describe('PcDownloadsService (idea 143)', () => {
    const DOWNLOADS = `${API}/v1/aurora/pc-downloads`;
    const COMING: AuroraPcDownload = {
        id: 18,
        playlistId: 'remote-1',
        contentType: 'vod',
        xtreamId: 12,
        status: 'downloading',
        percent: 43,
    };
    const ORDER = {
        playlistId: 'remote-1',
        xtreamId: 12,
        contentType: 'vod' as const,
        title: 'Synthetic Film',
        url: 'http://synthetic.invalid/movie/u/p/12.mkv',
    };

    function setUpDownloads(supportsDownloads = false) {
        jest.useFakeTimers();
        const { http, films } = setUp({ supportsDownloads });
        const pc = {
            films: of<unknown>([FILM]) as Observable<unknown>,
            downloads: [COMING] as unknown,
        };
        http.get.mockImplementation((url) =>
            url === LIST ? pc.films : of(pc.downloads)
        );
        http.post.mockReturnValue(of({ success: true }));
        const looksAway = jest
            .spyOn(document, 'hidden', 'get')
            .mockReturnValue(false);
        return {
            films,
            http,
            looksAway,
            pc,
            downloads: TestBed.inject(PcDownloadsService),
            asked: () =>
                http.get.mock.calls.filter(([url]) => url === DOWNLOADS).length,
        };
    }
    const later = (times: number) =>
        jest.advanceTimersByTimeAsync(times * PC_DOWNLOADS_EVERY_MS);

    it('asks how far it is only while something comes down, or waits paused, a sheet shows it and the page is looked at', async () => {
        const { asked, downloads, looksAway, pc } = setUpDownloads();
        const leaveFilm = downloads.watch();
        const leaveSeason = downloads.watch();
        await later(0);
        // Asked once for the two that ask together.
        expect(asked()).toBe(1);
        expect(downloads.find('vod', 12, 'remote-1')).toEqual(COMING);
        expect(downloads.find('episode', 12, 'remote-1')).toBeUndefined();
        expect(downloads.find('vod', 12, 'remote-2')).toBeUndefined();
        await later(1);
        expect(asked()).toBe(2);

        looksAway.mockReturnValue(true);
        await later(4);
        expect(asked()).toBe(2);
        looksAway.mockReturnValue(false);
        document.dispatchEvent(new Event('visibilitychange'));
        await later(0);
        expect(asked()).toBe(3);

        pc.downloads = [{ ...COMING, status: 'paused' }, { id: 'x' }];
        await later(1);
        expect(asked()).toBe(4);
        await later(4);
        expect(asked()).toBe(4);
        // The PC may start it again by itself: asked less often meanwhile.
        await later(1);
        expect(asked()).toBe(5);

        // « Reprendre » : it moves again, and is followed again.
        pc.downloads = [COMING];
        await downloads.resume(18);
        expect(asked()).toBe(6);
        leaveFilm();
        await later(1);
        expect(asked()).toBe(7);
        // Failed: only he can start it again.
        pc.downloads = [{ ...COMING, status: 'failed' }];
        await later(1);
        expect(asked()).toBe(8);
        await later(10);
        expect(asked()).toBe(8);
        await downloads.pause(18);
        expect(asked()).toBe(9);
        leaveSeason();
        document.dispatchEvent(new Event('visibilitychange'));
        await later(10);
        expect(asked()).toBe(9);
    });

    it.each([
        ['coming down', COMING, 1],
        // Started again and finished by the PC between two reads.
        ['paused', { ...COMING, status: 'paused' as const }, 5],
    ])(
        'has the finished film, last seen %s, among the PC’s before it leaves what comes down',
        async (_said, last, reads) => {
            const { downloads, films, pc } = setUpDownloads();
            pc.downloads = [last];
            const leave = downloads.watch();
            await later(0);
            const list = new Subject<unknown>();
            pc.films = list;
            pc.downloads = [];

            await later(reads);
            expect(downloads.find('vod', 12, 'remote-1')).toEqual(last);
            list.next([{ ...FILM, xtreamId: 12 }]);
            list.complete();
            await later(0);

            expect(films.find('vod', 12, 'remote-1')).toBeDefined();
            expect(downloads.find('vod', 12, 'remote-1')).toBeUndefined();
            leave();
        }
    );

    it('sends the PC what its own button would, then each press; the list is new once it answered', async () => {
        const { downloads, http } = setUpDownloads();

        expect(await downloads.start(ORDER)).toEqual({ success: true });
        expect(downloads.find('vod', 12, 'remote-1')).toEqual(COMING);
        await downloads.pause(18);
        await downloads.resume(18);
        // A replay: the phone reads it from the provider alone.
        expect(
            await downloads.start({ ...ORDER, contentType: 'catchup' })
        ).toEqual({ success: false });

        expect(http.post.mock.calls).toEqual([
            [DOWNLOADS, { action: 'start', order: ORDER }],
            [DOWNLOADS, { action: 'pause', id: 18 }],
            [DOWNLOADS, { action: 'resume', id: 18 }],
        ]);
    });

    it.each([
        ['refuses', throwError(() => new HttpErrorResponse({ status: 503 }))],
        ['never answers', NEVER],
    ])(
        'says it was not done when the PC %s, and keeps the list it had',
        async (_said, failing) => {
            const { downloads, http } = setUpDownloads();
            await downloads.start(ORDER);
            http.get.mockReturnValue(failing);
            const reading = downloads.watch();
            await later(4);
            expect(downloads.find('vod', 12, 'remote-1')).toEqual(COMING);
            http.post.mockReturnValue(failing);

            const pressing = downloads.pause(18);
            await jest.advanceTimersByTimeAsync(10_000);

            await expect(pressing).resolves.toBeNull();
            expect(downloads.find('vod', 12, 'remote-1')).toEqual(COMING);
            reading();
        }
    );

    it('asks nothing on the PC, which has its own downloads', async () => {
        const { downloads, http } = setUpDownloads(true);

        expect(downloads.available()).toBe(false);
        downloads.watch()();
        expect(await downloads.start(ORDER)).toBeNull();

        expect(http.get).not.toHaveBeenCalled();
        expect(http.post).not.toHaveBeenCalled();
    });
});
