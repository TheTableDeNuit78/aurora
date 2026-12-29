import {
    HEARD_FRENCH_CHANGED_EVENT,
    XTREAM_CLIENT_USER_AGENT,
} from '@iptvnator/shared/interfaces';

const mockSend = jest.fn();
/** The database worker of its own the choice is asked to, and its end. */
const mockOwn = { request: jest.fn(), shutdown: jest.fn() };
const mockWindow = {
    isDestroyed: () => false,
    webContents: { send: mockSend },
};
jest.mock('../app', () => ({
    __esModule: true,
    default: { mainWindow: null as unknown },
}));
jest.mock('./database-worker-client', () => ({
    databaseWorkerClient: { request: jest.fn() },
    DatabaseWorkerClient: class {
        request = (...asked: unknown[]) => mockOwn.request(...asked);
        shutdown = () => mockOwn.shutdown();
    },
}));
jest.mock('../util/validated-axios', () => ({
    requestWithValidatedRedirects: jest.fn(),
}));
jest.mock('./tmdb-original-language', () => ({
    tmdbOriginalLanguage: jest.fn(),
}));
jest.mock('./game/game-mode', () => ({ whenGameOver: jest.fn() }));

import App from '../app';
import { requestWithValidatedRedirects } from '../util/validated-axios';
import { databaseWorkerClient } from './database-worker-client';
import { setFrenchContentOnlySetting } from './french-content-only-setting';
import {
    signalAccountsRemoved,
    signalCatalogImported,
} from './catalog-imported-signal';
import {
    AFTER_IMPORT_MS,
    firstPassDelayMs,
    startFrenchAudioListening,
    stopFrenchAudioListening,
} from './french-audio-listening.instance';
import { whenGameOver } from './game/game-mode';
import { tmdbOriginalLanguage } from './tmdb-original-language';

const request = databaseWorkerClient.request as jest.Mock;
const fetchSheet = requestWithValidatedRedirects as jest.Mock;
const gameOver = jest.mocked(whenGameOver);

const ACCOUNT = {
    playlistId: 'pl-1',
    serverUrl: 'http://synthetic.example:8080',
    username: 'synthetic-user',
    password: 'synthetic-pass',
    userAgent: null,
    heard: {},
    candidates: [
        { type: 'movie', xtreamId: 12, title: 'NL - Synthetic', step: 2 },
    ],
    copiesChanged: false,
};

/** The workers' answers: these accounts' candidates, and their rows while they are in the base. */
function answer(accounts: (typeof ACCOUNT)[], present = new Set(['pl-1'])) {
    mockOwn.request.mockResolvedValue(accounts);
    request.mockImplementation(
        async (operation: string, payload?: { playlistId?: string }) =>
            operation === 'DB_GET_PLAYLIST' &&
            present.has(payload?.playlistId ?? '')
                ? { id: payload?.playlistId }
                : null
    );
}

const candidateCalls = () => mockOwn.request.mock.calls;

describe('the French-sound listening of the app (C142 a)', () => {
    const savedEnv = { ...process.env };

    beforeEach(() => {
        jest.useFakeTimers();
        request.mockReset();
        mockOwn.request.mockReset().mockResolvedValue([]);
        mockOwn.shutdown.mockReset().mockResolvedValue(undefined);
        fetchSheet.mockReset();
        gameOver.mockReset().mockResolvedValue(false);
        mockSend.mockReset();
        (App as { mainWindow: unknown }).mainWindow = mockWindow;
        delete process.env['IPTVNATOR_E2E_DATA_DIR'];
        delete process.env['AURORA_FRENCH_AUDIO_START_MS'];
        setFrenchContentOnlySetting(true);
    });

    afterEach(() => {
        stopFrenchAudioListening();
        jest.useRealTimers();
        process.env = { ...savedEnv };
    });

    it('waits a minute after the start; the e2e runs leave it off unless they set the delay', () => {
        expect(firstPassDelayMs({})).toBe(60_000);
        expect(
            firstPassDelayMs({ IPTVNATOR_E2E_DATA_DIR: 'C:/e2e' })
        ).toBeNull();
        expect(
            firstPassDelayMs({
                IPTVNATOR_E2E_DATA_DIR: 'C:/e2e',
                AURORA_FRENCH_AUDIO_START_MS: '0',
            })
        ).toBe(0);
        expect(firstPassDelayMs({ AURORA_FRENCH_AUDIO_START_MS: 'soon' })).toBe(
            60_000
        );
        expect(firstPassDelayMs({ AURORA_FRENCH_AUDIO_START_MS: '-5' })).toBe(
            60_000
        );
    });

    it('listens a minute after the start, then every hour, at once when ticked again, never once stopped', async () => {
        startFrenchAudioListening();
        startFrenchAudioListening(); // once only
        await jest.advanceTimersByTimeAsync(59_999);
        expect(candidateCalls()).toHaveLength(0);

        await jest.advanceTimersByTimeAsync(1);
        expect(candidateCalls()).toHaveLength(1);
        // No hour: a title is read once, again only renamed (3R-ECOUTE-NEUFS-RENOMMES).
        expect(candidateCalls()[0]).toEqual(['DB_FRENCH_AUDIO_CANDIDATES', {}]);

        await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
        expect(candidateCalls()).toHaveLength(2);

        // Off: the hourly pass asks nothing; ticked again: at once.
        setFrenchContentOnlySetting(false);
        await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
        expect(candidateCalls()).toHaveLength(2);
        setFrenchContentOnlySetting(true);
        await jest.advanceTimersByTimeAsync(0);
        expect(candidateCalls()).toHaveLength(3);

        stopFrenchAudioListening();
        setFrenchContentOnlySetting(false);
        setFrenchContentOnlySetting(true);
        await jest.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
        expect(candidateCalls()).toHaveLength(3);
    });

    it('listens to a new or refreshed account 10 s after its last import, not an hour later', async () => {
        startFrenchAudioListening();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(candidateCalls()).toHaveLength(1);

        // Films, then series 5 s later: one pass, 10 s after the series.
        signalCatalogImported();
        await jest.advanceTimersByTimeAsync(5_000);
        signalCatalogImported();
        await jest.advanceTimersByTimeAsync(AFTER_IMPORT_MS - 1);
        expect(candidateCalls()).toHaveLength(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(candidateCalls()).toHaveLength(2);
        expect(AFTER_IMPORT_MS).toBe(10_000);

        // Stopped: an import asks nothing.
        stopFrenchAudioListening();
        signalCatalogImported();
        await jest.advanceTimersByTimeAsync(AFTER_IMPORT_MS);
        expect(candidateCalls()).toHaveLength(2);
    });

    it('3R-ECOUTE-COMPTE-SUPPRIME: an account deleted on the PC is read no more, from its next sheet', async () => {
        process.env['AURORA_FRENCH_AUDIO_START_MS'] = '0';
        const present = new Set(['pl-1']);
        answer(
            [
                {
                    ...ACCOUNT,
                    candidates: [12, 13, 14].map((xtreamId) => ({
                        type: 'movie',
                        xtreamId,
                        title: `NL - ${xtreamId}`,
                        step: 2,
                    })),
                },
            ],
            present
        );
        fetchSheet.mockImplementation(async () => {
            // Deleted while its first sheet is read: the delete handler
            // signals it once the worker is done.
            present.delete('pl-1');
            signalAccountsRemoved();
            return { status: 200, data: { info: {} } };
        });

        startFrenchAudioListening();
        await jest.advanceTimersByTimeAsync(5_000);

        expect(fetchSheet).toHaveBeenCalledTimes(1);
        expect(
            request.mock.calls.some(
                ([operation]) => operation === 'DB_WRITE_HEARD_FRENCH'
            )
        ).toBe(false);
    });

    it('waits for the end of a game, before a pass and between two titles (idea 148)', async () => {
        const waiting: ((waited: boolean) => void)[] = [];
        gameOver.mockImplementation(
            () => new Promise((resolve) => waiting.push(resolve))
        );
        const endGame = () =>
            waiting.splice(0).forEach((resolve) => resolve(true));
        answer([
            {
                ...ACCOUNT,
                candidates: [12, 13, 14, 15].map((xtreamId) => ({
                    type: 'movie',
                    xtreamId,
                    title: `NL - ${xtreamId}`,
                    step: 2,
                })),
            },
        ]);
        fetchSheet.mockResolvedValue({ status: 200, data: { info: {} } });

        startFrenchAudioListening();
        await jest.advanceTimersByTimeAsync(5 * 60_000);
        expect(candidateCalls()).toHaveLength(0);

        endGame();
        await jest.advanceTimersByTimeAsync(5 * 60_000);
        expect(candidateCalls()).toHaveLength(1);
        // Another game: each of the two lanes ends its own sheet.
        expect(fetchSheet).toHaveBeenCalledTimes(2);

        endGame();
        await jest.advanceTimersByTimeAsync(5 * 60_000);
        expect(fetchSheet).toHaveBeenCalledTimes(4);
    });

    it('starts nothing in an e2e run', async () => {
        process.env['IPTVNATOR_E2E_DATA_DIR'] = 'C:/e2e';
        startFrenchAudioListening();
        await jest.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
        expect(request).not.toHaveBeenCalled();
        expect(mockOwn.request).not.toHaveBeenCalled();
    });

    it('5-BASE-TRAVAUX-DE-FOND-A-PART: the choice reads the whole catalog in a worker of its own, never in the one the clicks wait for', async () => {
        process.env['AURORA_FRENCH_AUDIO_START_MS'] = '0';
        let choose: (accounts: unknown[]) => void = () => undefined;
        mockOwn.request.mockReturnValue(
            new Promise((resolve) => (choose = resolve))
        );

        startFrenchAudioListening();
        await jest.advanceTimersByTimeAsync(5_000);
        // Still choosing: the app's worker was asked nothing.
        expect(candidateCalls()).toEqual([['DB_FRENCH_AUDIO_CANDIDATES', {}]]);
        expect(request).not.toHaveBeenCalled();
        expect(mockOwn.shutdown).not.toHaveBeenCalled();

        // Chosen: that worker goes, and with the same French copies as before
        // the app's one has nothing to read again.
        choose([{ ...ACCOUNT, candidates: [] }]);
        await jest.advanceTimersByTimeAsync(0);
        expect(mockOwn.shutdown).toHaveBeenCalledTimes(1);
        expect(request).not.toHaveBeenCalled();
        expect(mockSend).not.toHaveBeenCalled();
    });

    it('other French copies: the app’s worker reads them again, then the window is told', async () => {
        process.env['AURORA_FRENCH_AUDIO_START_MS'] = '0';
        const order: string[] = [];
        mockOwn.request.mockResolvedValue([
            { ...ACCOUNT, candidates: [], copiesChanged: false },
            { ...ACCOUNT, candidates: [], copiesChanged: true },
        ]);
        request.mockImplementation(async (operation: string) => {
            order.push(operation);
        });
        mockSend.mockImplementation((channel: string) => order.push(channel));

        startFrenchAudioListening();
        await jest.advanceTimersByTimeAsync(1_000);

        expect(order).toEqual([
            'DB_RELOAD_HEARD_FRENCH',
            HEARD_FRENCH_CHANGED_EVENT,
        ]);
    });

    it('reads a sheet outside the connectivity guard, writes the verdict through the worker, then tells the window', async () => {
        process.env['AURORA_FRENCH_AUDIO_START_MS'] = '0';
        answer([ACCOUNT]);
        fetchSheet.mockResolvedValue({
            status: 200,
            data: { info: { audio: { index: 1, tags: { language: 'fre' } } } },
        });

        startFrenchAudioListening();
        await jest.advanceTimersByTimeAsync(1_000);

        expect(fetchSheet).toHaveBeenCalledTimes(1);
        const [url, config, policy] = fetchSheet.mock.calls[0];
        expect(new URL(url).searchParams.get('action')).toBe('get_vod_info');
        expect(config).toEqual({
            method: 'GET',
            headers: {
                'User-Agent': XTREAM_CLIENT_USER_AGENT,
                Accept: 'application/json',
            },
            timeout: 15_000,
            validateStatus: expect.any(Function),
        });
        expect(policy).toEqual({ allowPrivateNetworks: true });

        // One row per title now (3R-ECOUTE-TOUT): the batch, never the
        // account's whole app-state row.
        const writes = request.mock.calls.filter(
            ([operation]) => operation === 'DB_WRITE_HEARD_FRENCH'
        );
        expect(writes).toHaveLength(1);
        expect(writes[0][1].playlistId).toBe('pl-1');
        expect(writes[0][1].entries).toEqual([
            ['movie:12', expect.objectContaining({ f: true, v: 'french' })],
        ]);
        expect(
            request.mock.calls.some(
                ([operation]) => operation === 'DB_SET_APP_STATE'
            )
        ).toBe(false);
        expect(mockSend).toHaveBeenCalledWith(HEARD_FRENCH_CHANGED_EVENT);
    });

    it('a sheet without a country has its original language asked of TMDB (3R-PISTES-LANGUE-ORIGINE-TMDB)', async () => {
        process.env['AURORA_FRENCH_AUDIO_START_MS'] = '0';
        answer([ACCOUNT]);
        fetchSheet.mockResolvedValue({
            status: 200,
            data: { info: { tmdb_id: '101' } },
        });
        (tmdbOriginalLanguage as jest.Mock).mockResolvedValue('fr');

        startFrenchAudioListening();
        await jest.advanceTimersByTimeAsync(1_000);

        expect((tmdbOriginalLanguage as jest.Mock).mock.calls).toEqual([
            ['movie', 101],
        ]);
        expect(
            request.mock.calls.find(
                ([operation]) => operation === 'DB_WRITE_HEARD_FRENCH'
            )?.[1].entries
        ).toEqual([
            ['movie:12', expect.objectContaining({ f: false, likely: true })],
        ]);
    });

    it('a sheet the server refuses counts as a failure, and a closed window is not told', async () => {
        process.env['AURORA_FRENCH_AUDIO_START_MS'] = '0';
        answer([ACCOUNT]);
        fetchSheet.mockResolvedValue({ status: 404, data: 'Not found' });

        startFrenchAudioListening();
        await jest.advanceTimersByTimeAsync(1_000);
        expect(
            request.mock.calls.some(
                ([operation]) => operation === 'DB_WRITE_HEARD_FRENCH'
            )
        ).toBe(false);

        stopFrenchAudioListening();
        (App as { mainWindow: unknown }).mainWindow = {
            isDestroyed: () => true,
            webContents: { send: mockSend },
        };
        fetchSheet.mockResolvedValue({
            status: 200,
            data: { info: { audio: { index: 1, tags: { language: 'fre' } } } },
        });
        startFrenchAudioListening();
        await jest.advanceTimersByTimeAsync(1_000);
        expect(
            request.mock.calls.some(
                ([operation]) => operation === 'DB_WRITE_HEARD_FRENCH'
            )
        ).toBe(true);
        expect(mockSend).not.toHaveBeenCalled();
    });
});
