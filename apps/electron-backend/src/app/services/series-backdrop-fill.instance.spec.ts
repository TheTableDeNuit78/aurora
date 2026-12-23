import { XTREAM_CLIENT_USER_AGENT } from '@iptvnator/shared/interfaces';

jest.mock('./database-worker-client', () => ({
    databaseWorkerClient: { request: jest.fn() },
}));
jest.mock('../util/validated-axios', () => ({
    requestWithValidatedRedirects: jest.fn(),
}));
jest.mock('./game/game-mode', () => ({ whenGameOver: jest.fn() }));

import { requestWithValidatedRedirects } from '../util/validated-axios';
import { databaseWorkerClient } from './database-worker-client';
import { whenGameOver } from './game/game-mode';
import {
    fillStartDelayMs,
    startSeriesBackdropFill,
    stopSeriesBackdropFill,
} from './series-backdrop-fill.instance';
import { seriesListUrl } from './series-backdrop-fill.service';

const request = databaseWorkerClient.request as jest.Mock;
const fetchList = requestWithValidatedRedirects as jest.Mock;
const gameOver = jest.mocked(whenGameOver);

const ACCOUNT = {
    playlistId: 'pl-1',
    serverUrl: 'http://synthetic.example:8080/',
    username: ' synthetic-user ',
    password: 'synthetic-pass',
    userAgent: null,
};
const OTHER = {
    ...ACCOUNT,
    playlistId: 'pl-2',
    userAgent: 'Synthetic Agent/1.0',
};

const calls = (operation: string) =>
    request.mock.calls.filter(([name]) => name === operation);

describe('the fill of the series list backdrops (C158 a)', () => {
    const savedEnv = { ...process.env };

    beforeEach(() => {
        jest.useFakeTimers();
        request.mockReset();
        fetchList.mockReset();
        gameOver.mockReset().mockResolvedValue(false);
        delete process.env['IPTVNATOR_E2E_DATA_DIR'];
        delete process.env['AURORA_SERIES_BACKDROP_FILL_START_MS'];
        request.mockImplementation(async (operation: string) =>
            operation === 'DB_SERIES_BACKDROP_FILL_ACCOUNTS'
                ? [ACCOUNT, OTHER]
                : { filled: 3, done: true }
        );
        fetchList.mockResolvedValue({
            status: 200,
            data: new TextEncoder().encode('[]').buffer,
        });
    });

    afterEach(() => {
        stopSeriesBackdropFill();
        jest.useRealTimers();
        process.env = { ...savedEnv };
    });

    it('waits a minute in the app; the e2e runs and the speed benches leave it off unless they set its delay', () => {
        // Hugo's app: no variable.
        expect(fillStartDelayMs({})).toBe(60_000);
        // The e2e runs and the benches (pass.sh sets IPTVNATOR_E2E_DATA_DIR).
        expect(
            fillStartDelayMs({ IPTVNATOR_E2E_DATA_DIR: 'C:/e2e' })
        ).toBeNull();
        // Its own e2e: both set.
        expect(
            fillStartDelayMs({
                IPTVNATOR_E2E_DATA_DIR: 'C:/e2e',
                AURORA_SERIES_BACKDROP_FILL_START_MS: '0',
            })
        ).toBe(0);
        expect(
            fillStartDelayMs({ AURORA_SERIES_BACKDROP_FILL_START_MS: 'soon' })
        ).toBe(60_000);
        expect(
            fillStartDelayMs({ AURORA_SERIES_BACKDROP_FILL_START_MS: '-5' })
        ).toBe(60_000);
    });

    it('asks each account once, a minute after the start, one at a time, and hands the bytes to the worker', async () => {
        startSeriesBackdropFill();
        startSeriesBackdropFill(); // once only
        await jest.advanceTimersByTimeAsync(59_999);
        expect(request).not.toHaveBeenCalled();
        expect(fetchList).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(1);
        expect(calls('DB_SERIES_BACKDROP_FILL_ACCOUNTS')).toHaveLength(1);
        expect(
            fetchList.mock.calls.map(([url, config]) => [
                url,
                config.headers['User-Agent'],
                config.responseType,
            ])
        ).toEqual([
            [seriesListUrl(ACCOUNT), XTREAM_CLIENT_USER_AGENT, 'arraybuffer'],
            [seriesListUrl(OTHER), 'Synthetic Agent/1.0', 'arraybuffer'],
        ]);
        expect(seriesListUrl(ACCOUNT)).toBe(
            'http://synthetic.example:8080/player_api.php?username=synthetic-user&password=synthetic-pass&action=get_series'
        );
        const fills = calls('DB_FILL_SERIES_BACKDROPS');
        expect(fills.map(([, payload]) => payload.playlistId)).toEqual([
            'pl-1',
            'pl-2',
        ]);
        expect(fills[0][1].list).toBeInstanceOf(Uint8Array);
        expect(new TextDecoder().decode(fills[0][1].list)).toBe('[]');

        // One pass per launch.
        await jest.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
        expect(calls('DB_SERIES_BACKDROP_FILL_ACCOUNTS')).toHaveLength(1);
    });

    it('waits for the end of a game (idea 148)', async () => {
        let over: (waited: boolean) => void = () => undefined;
        gameOver.mockReturnValue(
            new Promise<boolean>((resolve) => (over = resolve))
        );
        startSeriesBackdropFill();
        await jest.advanceTimersByTimeAsync(10 * 60_000);
        expect(request).not.toHaveBeenCalled();

        over(true);
        await jest.advanceTimersByTimeAsync(0);
        expect(calls('DB_SERIES_BACKDROP_FILL_ACCOUNTS')).toHaveLength(1);
    });

    it('a failing account is left for the next start and does not stop the next one', async () => {
        fetchList
            .mockRejectedValueOnce(new Error('timeout of 120000ms exceeded'))
            .mockResolvedValueOnce({
                status: 200,
                data: new Uint8Array([0x5b, 0x5d]),
            });
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        startSeriesBackdropFill();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(
            calls('DB_FILL_SERIES_BACKDROPS').map(
                ([, payload]) => payload.playlistId
            )
        ).toEqual(['pl-2']);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('pl-1'),
            expect.any(Error)
        );
        warn.mockRestore();
    });

    it('an answer the server refuses is not handed on', async () => {
        fetchList.mockResolvedValue({ status: 404, data: new Uint8Array() });
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        startSeriesBackdropFill();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(calls('DB_FILL_SERIES_BACKDROPS')).toHaveLength(0);
        expect(warn).toHaveBeenCalledTimes(2);
        warn.mockRestore();
    });

    it('stays off in the e2e runs and the benches, and asks nothing once stopped', async () => {
        process.env['IPTVNATOR_E2E_DATA_DIR'] = 'C:/e2e';
        startSeriesBackdropFill();
        await jest.advanceTimersByTimeAsync(2 * 60_000);
        expect(request).not.toHaveBeenCalled();

        delete process.env['IPTVNATOR_E2E_DATA_DIR'];
        startSeriesBackdropFill();
        stopSeriesBackdropFill();
        await jest.advanceTimersByTimeAsync(2 * 60_000);
        expect(request).not.toHaveBeenCalled();
    });

    it('a stop while the list comes leaves it unwritten: nothing lands on a closed database', async () => {
        let answer: (value: unknown) => void = () => undefined;
        fetchList.mockImplementation(
            () => new Promise((resolve) => (answer = resolve))
        );
        startSeriesBackdropFill();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(fetchList).toHaveBeenCalledTimes(1);
        stopSeriesBackdropFill();
        answer({ status: 200, data: new Uint8Array([0x5b, 0x5d]) });
        await jest.advanceTimersByTimeAsync(0);
        expect(calls('DB_FILL_SERIES_BACKDROPS')).toHaveLength(0);
        expect(fetchList).toHaveBeenCalledTimes(1);
    });
});
