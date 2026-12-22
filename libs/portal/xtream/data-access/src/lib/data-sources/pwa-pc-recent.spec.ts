import { HttpErrorResponse, type HttpClient } from '@angular/common/http';
import {
    isSourceBackendRequest,
    sourceConnection,
} from '@iptvnator/services/source-sync/connection';
import { NEVER, of, throwError } from 'rxjs';
import {
    PC_RECENT_TIMEOUT_MS,
    fetchPcRecentlyAdded,
    pcRecentUrl,
} from './pwa-pc-recent';

jest.mock('@iptvnator/services/source-sync/connection', () => ({
    sourceConnection: jest.fn(),
    isSourceBackendRequest: jest.fn(),
}));

const URL = 'http://192.168.1.20:4334/api/v1/aurora/recent';
const title = (id: number, type: 'movie' | 'series') => ({
    playlist_id: 'remote-1',
    xtream_id: id,
    title: `FR - Titre ${id}`,
    type,
});
const DOCUMENT = {
    version: 'v1',
    french: { movies: [title(1, 'movie')], series: [title(2, 'series')] },
    all: {
        movies: [title(1, 'movie'), title(3, 'movie')],
        series: [title(2, 'series'), title(4, 'series')],
    },
};
const httpAnswering = (answer: ReturnType<HttpClient['get']>) => {
    const get = jest.fn(() => answer);
    return { http: { get } as unknown as Pick<HttpClient, 'get'>, get };
};

afterEach(() => {
    jest.useRealTimers();
    jest.resetAllMocks();
});

describe('pcRecentUrl (3R-TEL-ACCUEIL-NOUVEAUTES-F5)', () => {
    it("is the PC's server's, when this page speaks to one", () => {
        (sourceConnection as jest.Mock).mockReturnValue({
            apiUrl: 'http://192.168.1.20:4334/api',
        });
        (isSourceBackendRequest as jest.Mock).mockReturnValue(true);
        expect(pcRecentUrl()).toBe(URL);
        expect(isSourceBackendRequest).toHaveBeenCalledWith(URL);
    });

    it('is none for a plain web page, Electron, or a connection that throws', () => {
        (sourceConnection as jest.Mock).mockReturnValue(null);
        expect(pcRecentUrl()).toBeNull();
        (sourceConnection as jest.Mock).mockReturnValue({
            apiUrl: 'http://192.168.1.20:4334/api',
        });
        (isSourceBackendRequest as jest.Mock).mockReturnValue(false);
        expect(pcRecentUrl()).toBeNull();
        (sourceConnection as jest.Mock).mockImplementation(() => {
            throw new Error('storage refused');
        });
        expect(pcRecentUrl()).toBeNull();
    });
});

describe('fetchPcRecentlyAdded (3R-TEL-ACCUEIL-NOUVEAUTES-F5)', () => {
    it("gives the pair the phone's box says: French ticked, or all", async () => {
        const { http, get } = httpAnswering(of(DOCUMENT));
        expect(await fetchPcRecentlyAdded(http, true, URL)).toEqual(
            DOCUMENT.french
        );
        expect(await fetchPcRecentlyAdded(http, false, URL)).toEqual(
            DOCUMENT.all
        );
        expect(get).toHaveBeenCalledWith(URL);
    });

    it('asks nothing without a PC to ask', async () => {
        const { http, get } = httpAnswering(of(DOCUMENT));
        (sourceConnection as jest.Mock).mockReturnValue(null);
        expect(await fetchPcRecentlyAdded(http, true)).toBeNull();
        expect(await fetchPcRecentlyAdded(http, true, null)).toBeNull();
        expect(get).not.toHaveBeenCalled();
    });

    it.each([
        [
            'nothing put yet',
            throwError(() => new HttpErrorResponse({ status: 404 })),
        ],
        ['the PC away', throwError(() => new HttpErrorResponse({ status: 0 }))],
        ['a body that is not the document', of({ version: 'v1' })],
        ['an empty body', of(null)],
    ])('answers null for %s, never a throw', async (_label, answer) => {
        const { http } = httpAnswering(answer as ReturnType<HttpClient['get']>);
        await expect(fetchPcRecentlyAdded(http, true, URL)).resolves.toBeNull();
    });

    it(`gives up after ${PC_RECENT_TIMEOUT_MS / 1000} s without an answer`, async () => {
        jest.useFakeTimers();
        const { http } = httpAnswering(NEVER);
        const answer = fetchPcRecentlyAdded(http, true, URL);
        await jest.advanceTimersByTimeAsync(PC_RECENT_TIMEOUT_MS - 1);
        let settled = false;
        void answer.then(() => (settled = true));
        await Promise.resolve();
        expect(settled).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        await expect(answer).resolves.toBeNull();
    });
});
