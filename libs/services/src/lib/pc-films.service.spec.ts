import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import type { AuroraPcFilm } from '@iptvnator/shared/interfaces';
import { NEVER, of, throwError, type Observable } from 'rxjs';
import { PcFilmsService } from './pc-films.service';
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
    const http = { get: jest.fn(() => get), post: jest.fn(() => post) };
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

describe('PcFilmsService (idea 137)', () => {
    beforeEach(() => {
        (sourceConnection as jest.Mock).mockReturnValue({ apiUrl: API });
        (isSourceBackendRequest as jest.Mock).mockReturnValue(true);
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.resetAllMocks();
    });

    it("lists what the phone's PC has, asked once for the screens that ask together", async () => {
        const { films, http } = setUp({
            get: of([FILM, { ...FILM, id: 'x' }, null, EPISODE]),
        });
        expect(films.films()).toEqual([]);

        await Promise.all([films.refresh(), films.refresh()]);

        expect(http.get.mock.calls).toEqual([[LIST]]);
        // A row that is not one is dropped.
        expect(films.films()).toEqual([FILM, EPISODE]);
        await films.refresh();
        expect(http.get).toHaveBeenCalledTimes(2);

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

            await films.refresh();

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
            await films.refresh();
            expect(films.films()).toHaveLength(2);
            http.get.mockReturnValue(failing);

            const opening = films.open(FILM);
            const asking = films.refresh();
            await jest.advanceTimersByTimeAsync(10_000);

            await expect(opening).resolves.toBeNull();
            await asking;
            expect(films.films()).toEqual([]);
        }
    );
});
