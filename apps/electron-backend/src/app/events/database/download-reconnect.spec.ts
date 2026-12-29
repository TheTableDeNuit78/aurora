import { transferWithReconnects } from './download-reconnect';
import type { ReservedPartialDownloadFile } from './download-file-path';
import type { DownloadsDatabase, DownloadTask } from './download-task';
import {
    InterruptedTransferError,
    RefusedTransferError,
    TruncatedTransferError,
} from './download-transfer';
import { toRefusedTransfer } from './download-transfer-errors';
import { WAITS_FOR_PLACE } from './download-place';
import { noteReading } from '../../services/streams-let-go';
import { requestWithValidatedRedirects } from '../../util/validated-axios';

jest.mock('./download-file-path', () => ({
    getPartialDownloadSize: jest.fn(() => 0),
}));
// The account's answers; the film's own requests are `transfer`'s.
jest.mock('../../util/validated-axios', () => ({
    requestWithValidatedRedirects: jest.fn(),
}));
// jest's fake clock leaves this module alone: the wait goes through the
// global timer, which a test can move.
jest.mock('node:timers/promises', () => ({
    setTimeout: (delayMs: number) =>
        new Promise((resolve) => setTimeout(resolve, delayMs)),
}));

import { getPartialDownloadSize } from './download-file-path';

const mockedPartialSize = getPartialDownloadSize as jest.Mock;
const mockedRequest = jest.mocked(requestWithValidatedRedirects);

const db = {} as DownloadsDatabase;
const reservation: ReservedPartialDownloadFile = {
    filename: 'movie.mp4',
    partialPath: '/downloads/movie.mp4.part',
    path: '/downloads/movie.mp4',
};

function createTask(overrides: Partial<DownloadTask> = {}): DownloadTask {
    return {
        directory: '/downloads',
        fileName: 'movie.mp4',
        id: 7,
        url: 'https://example.test/movie.mp4',
        ...overrides,
    };
}

function interrupted(bytesDownloaded: number): InterruptedTransferError {
    return new InterruptedTransferError(
        { bytesDownloaded, totalBytes: 1_000_000 },
        'ECONNRESET'
    );
}

/** Found slow, and relaunched by this app. */
function slowed(bytesDownloaded: number): InterruptedTransferError {
    return new InterruptedTransferError(
        { bytesDownloaded, totalBytes: 1_000_000 },
        'ETIMEDOUT',
        true
    );
}

function refused(bytesDownloaded: number): RefusedTransferError {
    return new RefusedTransferError(
        { bytesDownloaded, totalBytes: 1_000_000 },
        Object.assign(new Error('Request failed with status code 458'), {
            response: { status: 458 },
        })
    );
}

describe('transferWithReconnects', () => {
    let consoleWarn: jest.SpyInstance;

    beforeEach(() => {
        mockedPartialSize.mockReturnValue(0);
        consoleWarn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
    });

    afterEach(() => {
        consoleWarn.mockRestore();
        jest.clearAllMocks();
    });

    it('returns the first successful transfer without reconnecting', async () => {
        const transfer = jest
            .fn()
            .mockResolvedValue({ bytesDownloaded: 10, totalBytes: 10 });

        const progress = await transferWithReconnects(
            db,
            createTask(),
            reservation,
            { delayMs: 0, transfer }
        );

        expect(progress).toEqual({ bytesDownloaded: 10, totalBytes: 10 });
        expect(transfer).toHaveBeenCalledTimes(1);
    });

    it('reconnects through progressing interruptions until the transfer completes', async () => {
        const transfer = jest
            .fn()
            .mockRejectedValueOnce(interrupted(200_000))
            .mockRejectedValueOnce(interrupted(500_000))
            .mockResolvedValue({
                bytesDownloaded: 1_000_000,
                totalBytes: 1_000_000,
            });

        const progress = await transferWithReconnects(
            db,
            createTask(),
            reservation,
            { delayMs: 0, transfer }
        );

        expect(progress.bytesDownloaded).toBe(1_000_000);
        expect(transfer).toHaveBeenCalledTimes(3);
    });

    it('reconnects through a clean short response the same way', async () => {
        const transfer = jest
            .fn()
            .mockRejectedValueOnce(
                new TruncatedTransferError({
                    bytesDownloaded: 300_000,
                    totalBytes: 1_000_000,
                })
            )
            .mockResolvedValue({
                bytesDownloaded: 1_000_000,
                totalBytes: 1_000_000,
            });

        await transferWithReconnects(db, createTask(), reservation, {
            delayMs: 0,
            transfer,
        });

        expect(transfer).toHaveBeenCalledTimes(2);
    });

    it('surfaces the interruption after consecutive attempts without progress', async () => {
        const transfer = jest.fn().mockRejectedValue(interrupted(0));

        await expect(
            transferWithReconnects(db, createTask(), reservation, {
                delayMs: 0,
                transfer,
            })
        ).rejects.toBeInstanceOf(InterruptedTransferError);
        // The first interruption earns a reconnect unconditionally; the next
        // three burn the stall budget.
        expect(transfer).toHaveBeenCalledTimes(4);
    });

    it('resets the stall budget whenever an attempt makes real progress', async () => {
        const transfer = jest
            .fn()
            .mockRejectedValueOnce(interrupted(100_000))
            .mockRejectedValueOnce(interrupted(100_000))
            .mockRejectedValueOnce(interrupted(300_000))
            .mockRejectedValueOnce(interrupted(300_000))
            .mockRejectedValueOnce(interrupted(300_000))
            .mockRejectedValue(interrupted(300_000));

        await expect(
            transferWithReconnects(db, createTask(), reservation, {
                delayMs: 0,
                transfer,
            })
        ).rejects.toBeInstanceOf(InterruptedTransferError);
        // First attempt free, 100k stall, 300k progress resets, 3 stalls.
        expect(transfer).toHaveBeenCalledTimes(6);
    });

    it('ignores sub-threshold progress when counting stalled attempts', async () => {
        const transfer = jest
            .fn()
            .mockRejectedValueOnce(interrupted(10_000))
            .mockRejectedValueOnce(interrupted(20_000))
            .mockRejectedValue(interrupted(30_000));

        await expect(
            transferWithReconnects(db, createTask(), reservation, {
                delayMs: 0,
                transfer,
            })
        ).rejects.toBeInstanceOf(InterruptedTransferError);
        expect(transfer).toHaveBeenCalledTimes(4);
    });

    it('opens a fresh epoch when the transfer reports a restart', async () => {
        // Overlap mismatch truncated the partial mid-loop: the rebuilt file
        // regresses below the discarded file's size but genuinely progresses.
        const task = createTask();
        const transfer = jest
            .fn()
            .mockRejectedValueOnce(interrupted(500_000))
            .mockImplementationOnce(async () => {
                task.transferRestarts = (task.transferRestarts ?? 0) + 1;
                throw interrupted(100_000);
            })
            .mockRejectedValueOnce(interrupted(400_000))
            .mockResolvedValue({
                bytesDownloaded: 1_000_000,
                totalBytes: 1_000_000,
            });

        const progress = await transferWithReconnects(db, task, reservation, {
            delayMs: 0,
            transfer,
        });

        expect(progress.bytesDownloaded).toBe(1_000_000);
        expect(transfer).toHaveBeenCalledTimes(4);
    });

    it('treats a rebuild landing near the old byte count as a fresh epoch, not a stall', async () => {
        // After two stalls, the restarted transfer rebuilds from zero to just
        // past the previous attempt's count. Byte comparison would read that
        // as the third stall; the explicit restart signal must not.
        const task = createTask();
        const transfer = jest
            .fn()
            .mockRejectedValueOnce(interrupted(500_000))
            .mockRejectedValueOnce(interrupted(500_000))
            .mockRejectedValueOnce(interrupted(500_000))
            .mockImplementationOnce(async () => {
                task.transferRestarts = (task.transferRestarts ?? 0) + 1;
                throw interrupted(520_000);
            })
            .mockResolvedValue({
                bytesDownloaded: 1_000_000,
                totalBytes: 1_000_000,
            });

        const progress = await transferWithReconnects(db, task, reservation, {
            delayMs: 0,
            transfer,
        });

        expect(progress.bytesDownloaded).toBe(1_000_000);
        expect(transfer).toHaveBeenCalledTimes(5);
    });

    it('grants the rebuilt file its full stall budget', async () => {
        const task = createTask();
        const transfer = jest
            .fn()
            .mockRejectedValueOnce(interrupted(500_000))
            .mockImplementationOnce(async () => {
                task.transferRestarts = (task.transferRestarts ?? 0) + 1;
                throw interrupted(100_000);
            })
            .mockRejectedValueOnce(interrupted(120_000))
            .mockRejectedValueOnce(interrupted(140_000))
            .mockRejectedValue(interrupted(160_000));

        await expect(
            transferWithReconnects(db, task, reservation, {
                delayMs: 0,
                transfer,
            })
        ).rejects.toBeInstanceOf(InterruptedTransferError);
        // free, restart epoch (free), then three sub-threshold stalls.
        expect(transfer).toHaveBeenCalledTimes(5);
    });

    it('gives up after too many reported restarts', async () => {
        const task = createTask();
        const restartThen = (bytes: number) => async () => {
            task.transferRestarts = (task.transferRestarts ?? 0) + 1;
            throw interrupted(bytes);
        };
        const transfer = jest
            .fn()
            .mockRejectedValueOnce(interrupted(500_000))
            .mockImplementationOnce(restartThen(100_000))
            .mockImplementationOnce(restartThen(90_000))
            .mockImplementation(restartThen(80_000));

        await expect(
            transferWithReconnects(db, task, reservation, {
                delayMs: 0,
                transfer,
            })
        ).rejects.toBeInstanceOf(InterruptedTransferError);
        // Two restarts are tolerated; the third surfaces the failure.
        expect(transfer).toHaveBeenCalledTimes(4);
    });

    it('treats an unsignalled byte regression as an ordinary stall', async () => {
        const transfer = jest
            .fn()
            .mockRejectedValueOnce(interrupted(500_000))
            .mockRejectedValue(interrupted(100_000));

        await expect(
            transferWithReconnects(db, createTask(), reservation, {
                delayMs: 0,
                transfer,
            })
        ).rejects.toBeInstanceOf(InterruptedTransferError);
        // free, then three no-progress attempts with no restart reported.
        expect(transfer).toHaveBeenCalledTimes(4);
    });

    it('rethrows immediately when cancel or pause was requested', async () => {
        const task = createTask();
        const transfer = jest.fn().mockImplementation(async () => {
            task.cancelRequested = true;
            throw interrupted(500_000);
        });

        await expect(
            transferWithReconnects(db, task, reservation, {
                delayMs: 0,
                transfer,
            })
        ).rejects.toBeInstanceOf(InterruptedTransferError);
        expect(transfer).toHaveBeenCalledTimes(1);
    });

    it('rethrows non-network errors without reconnecting', async () => {
        const transfer = jest
            .fn()
            .mockRejectedValue(
                new Error('Server returned an invalid resume range')
            );

        await expect(
            transferWithReconnects(db, createTask(), reservation, {
                delayMs: 0,
                transfer,
            })
        ).rejects.toThrow('Server returned an invalid resume range');
        expect(transfer).toHaveBeenCalledTimes(1);
    });

    // 3R-TELECHARGEMENT-REFUS-A-LA-REPRISE-EFFACE-F5: a provider may count
    // the connection that was just cut for some seconds more.
    it('asks again when a film that was coming is refused, then goes on', async () => {
        const transfer = jest
            .fn()
            .mockRejectedValueOnce(interrupted(200_000))
            .mockRejectedValueOnce(refused(200_000))
            .mockResolvedValue({
                bytesDownloaded: 1_000_000,
                totalBytes: 1_000_000,
            });

        await expect(
            transferWithReconnects(db, createTask(), reservation, {
                delayMs: 0,
                transfer,
            })
        ).resolves.toMatchObject({ bytesDownloaded: 1_000_000 });
        expect(transfer).toHaveBeenCalledTimes(3);
    });

    it('waits longer after a cut or a refusal, and hears a pause meanwhile', async () => {
        jest.useFakeTimers();
        try {
            const task = createTask();
            const transfer = jest
                .fn()
                // The server's own cap, then this app's own relaunch: nobody
                // took the place.
                .mockRejectedValueOnce(
                    new TruncatedTransferError({
                        bytesDownloaded: 100_000,
                        totalBytes: 1_000_000,
                    })
                )
                .mockRejectedValueOnce(slowed(200_000))
                .mockRejectedValueOnce(interrupted(300_000))
                .mockRejectedValue(refused(300_000));
            // Read, never awaited: a pause not heard fails here, not in a hang.
            let outcome: unknown;
            void transferWithReconnects(db, task, reservation, {
                transfer,
            }).catch((error) => (outcome = error));

            await jest.advanceTimersByTimeAsync(1_000);
            expect(transfer).toHaveBeenCalledTimes(2);
            await jest.advanceTimersByTimeAsync(1_000);
            expect(transfer).toHaveBeenCalledTimes(3);
            for (const attempts of [3, 4]) {
                await jest.advanceTimersByTimeAsync(4_750);
                expect(transfer).toHaveBeenCalledTimes(attempts);
                await jest.advanceTimersByTimeAsync(250);
                expect(transfer).toHaveBeenCalledTimes(attempts + 1);
            }

            task.pauseRequested = true;
            await jest.advanceTimersByTimeAsync(250);
            expect(outcome).toBeInstanceOf(RefusedTransferError);
            expect(transfer).toHaveBeenCalledTimes(5);
        } finally {
            jest.useRealTimers();
        }
    });

    it('never says a refused film is whole: a retry would take it as it is', () => {
        const kept = (bytes: number, total: number | null) =>
            toRefusedTransfer(new Error('refused'), bytes, total)?.progress;

        expect(kept(40, 100)?.totalBytes).toBe(100);
        expect(kept(100, 100)).toEqual({
            bytesDownloaded: 100,
            totalBytes: null,
        });
    });

    it('gives a refusal back, with its bytes, once the attempts are spent', async () => {
        const transfer = jest
            .fn()
            .mockRejectedValueOnce(interrupted(200_000))
            .mockRejectedValue(refused(200_000));

        await expect(
            transferWithReconnects(db, createTask(), reservation, {
                delayMs: 0,
                transfer,
            })
        ).rejects.toMatchObject({
            message: expect.stringContaining('DOWNLOAD_REFUSED (458)'),
            progress: { bytesDownloaded: 200_000, totalBytes: 1_000_000 },
        });
        expect(transfer).toHaveBeenCalledTimes(4);
    });

    it('converts a refused reconnect into a retained interruption instead of losing the partial', async () => {
        mockedPartialSize.mockReturnValue(400_000);
        const refused = new Error(
            'connect ECONNREFUSED'
        ) as NodeJS.ErrnoException;
        refused.code = 'ECONNREFUSED';
        const transfer = jest.fn().mockRejectedValue(refused);

        await expect(
            transferWithReconnects(
                db,
                createTask({ totalBytes: 1_000_000 }),
                reservation,
                { delayMs: 0, transfer }
            )
        ).rejects.toMatchObject({
            message: expect.stringContaining(
                'DOWNLOAD_NETWORK_INTERRUPTED (ECONNREFUSED)'
            ),
        });
        expect(transfer).toHaveBeenCalledTimes(4);
    });

    it('retains an unknown-length partial on a request-phase failure', async () => {
        // Retention needs no total or range evidence: the next attempt can
        // safely prove, resume, or restart over any retained partial.
        mockedPartialSize.mockReturnValue(400_000);
        const refused = new Error(
            'connect ECONNREFUSED'
        ) as NodeJS.ErrnoException;
        refused.code = 'ECONNREFUSED';
        const transfer = jest.fn().mockRejectedValue(refused);

        await expect(
            transferWithReconnects(
                db,
                createTask({ totalBytes: null }),
                reservation,
                { delayMs: 0, transfer }
            )
        ).rejects.toMatchObject({
            message: expect.stringContaining(
                'DOWNLOAD_NETWORK_INTERRUPTED (ECONNREFUSED)'
            ),
        });
        expect(transfer).toHaveBeenCalledTimes(4);
    });

    it('does not convert a request failure when nothing is on disk yet', async () => {
        mockedPartialSize.mockReturnValue(0);
        const refused = new Error(
            'connect ECONNREFUSED'
        ) as NodeJS.ErrnoException;
        refused.code = 'ECONNREFUSED';
        const transfer = jest.fn().mockRejectedValue(refused);

        await expect(
            transferWithReconnects(
                db,
                createTask({ totalBytes: 1_000_000 }),
                reservation,
                { delayMs: 0, transfer }
            )
        ).rejects.toBe(refused);
        expect(transfer).toHaveBeenCalledTimes(1);
    });

    // DEFAUT-TELECHARGEMENT-ATTEND-LE-COMPTE (Hugo, 24 Dec 2026: « je pourrais
    // dl meme si quelqu'un estdessus »): only a film of his own, here or on
    // his phone, makes a download wait (C226 b).
    describe('cut, it waits only for the film Hugo watches', () => {
        const film = (id = 7) => `http://panel.example/movie/u/p/${id}.mkv`;
        /** One is on the account; how many the plan allows. */
        const allows = (places: unknown) =>
            ({
                data: {
                    user_info: { active_cons: '1', max_connections: places },
                },
                status: 200,
            }) as never;
        const whole = { bytesDownloaded: 1_000_000, totalBytes: 1_000_000 };
        const cutOnce = () =>
            jest
                .fn()
                .mockRejectedValueOnce(interrupted(200_000))
                .mockResolvedValue(whole);
        /**
         * What the row is told, in order, and the address it has by now;
         * without one, it cannot be read.
         */
        const rowOf = (address?: () => string) => {
            const told: unknown[] = [];
            const rowDb = {
                select:
                    address &&
                    (() => ({
                        from: () => ({
                            where: () => ({
                                limit: async () => [{ url: address() }],
                            }),
                        }),
                    })),
                update: () => ({
                    set: (row: { errorMessage: unknown; status: unknown }) => {
                        told.push([row.status, row.errorMessage]);
                        return { where: async () => undefined };
                    },
                }),
            } as unknown as DownloadsDatabase;
            return { rowDb, told };
        };

        beforeEach(() => mockedRequest.mockReset());
        afterEach(() => {
            noteReading('pc', []);
            noteReading('phone', []);
        });

        it('goes on without a question when somebody else is on the account', async () => {
            mockedRequest.mockResolvedValue(allows('1'));
            // His film on another account holds nothing here.
            noteReading('pc', ['http://panel.example/movie/a/b/8.mkv']);
            const { rowDb, told } = rowOf();
            const transfer = cutOnce();

            await expect(
                transferWithReconnects(
                    rowDb,
                    createTask({ url: film() }),
                    reservation,
                    { delayMs: 0, transfer }
                )
            ).resolves.toBe(whole);

            expect(transfer).toHaveBeenCalledTimes(2);
            expect(mockedRequest).not.toHaveBeenCalled();
            // Out of its place until it is back: a film he starts meanwhile
            // must not take that place for this download's.
            expect(told).toEqual([
                ['queued', null],
                ['downloading', null],
            ]);
        });

        it('cut by his film, waits for it, says so, then goes on', async () => {
            jest.useFakeTimers();
            try {
                mockedRequest
                    .mockResolvedValueOnce(allows('1'))
                    .mockResolvedValueOnce({
                        data: '<html>',
                        status: 200,
                    } as never)
                    .mockRejectedValueOnce(new Error('no answer'))
                    .mockResolvedValue(allows('1'));
                const { rowDb, told } = rowOf();
                const transfer = cutOnce();
                const task = createTask({ url: film() });
                let outcome: unknown;
                void transferWithReconnects(rowDb, task, reservation, {
                    transfer,
                }).then((progress) => (outcome = progress));

                // His phone says what it reads a little after the cut.
                await jest.advanceTimersByTimeAsync(4_000);
                expect(told).toEqual([['queued', null]]);
                noteReading('phone', [film(8)]);
                await jest.advanceTimersByTimeAsync(1_000);
                expect(mockedRequest.mock.calls.map(([url]) => url)).toEqual([
                    'http://panel.example/player_api.php?username=u&password=p',
                ]);
                expect(told.slice(1)).toEqual([['queued', WAITS_FOR_PLACE]]);
                expect(task.waitsForPlace).toBe(true);

                // Asked every 30 s; no answer never costs him his film.
                await jest.advanceTimersByTimeAsync(29_750);
                expect(mockedRequest).toHaveBeenCalledTimes(1);
                await jest.advanceTimersByTimeAsync(60_250);
                expect(mockedRequest).toHaveBeenCalledTimes(4);
                expect(transfer).toHaveBeenCalledTimes(1);

                noteReading('phone', []);
                await jest.advanceTimersByTimeAsync(30_000);
                expect(mockedRequest).toHaveBeenCalledTimes(4);
                expect(transfer).toHaveBeenCalledTimes(2);
                expect(outcome).toBe(whole);
                expect(told.slice(2)).toEqual([['downloading', null]]);
                expect(task.waitsForPlace).toBe(false);
            } finally {
                jest.useRealTimers();
            }
        });

        // DEFAUT-TELECHARGEMENT-EN-FILE-ANCIENNE-ADRESSE
        it('he changes his account meanwhile: waits for his film there, then asks the new address, its bytes to compare', async () => {
            jest.useFakeTimers();
            try {
                let address = film();
                const { rowDb } = rowOf(() => address);
                const task = createTask({
                    resumeValidator: '"v1"',
                    url: film(),
                });
                const asked: unknown[] = [];
                const transfer = jest.fn(async () => {
                    asked.push([task.url, task.resumeValidator]);
                    if (asked.length === 1) throw interrupted(200_000);
                    return whole;
                });
                mockedRequest.mockResolvedValue(allows('1'));
                noteReading('pc', [film(8)]);
                let outcome: unknown;
                void transferWithReconnects(rowDb, task, reservation, {
                    transfer,
                }).then((progress) => (outcome = progress));
                await jest.advanceTimersByTimeAsync(5_000);

                address = 'http://new.example/movie/u/q/7.mkv';
                noteReading('pc', ['http://new.example/movie/u/q/8.mkv']);
                await jest.advanceTimersByTimeAsync(30_000);
                expect(mockedRequest.mock.calls.map(([url]) => url)).toEqual([
                    'http://panel.example/player_api.php?username=u&password=p',
                    'http://new.example/player_api.php?username=u&password=q',
                ]);
                expect(transfer).toHaveBeenCalledTimes(1);

                noteReading('pc', []);
                await jest.advanceTimersByTimeAsync(30_000);
                expect(outcome).toBe(whole);
                expect(asked).toEqual([
                    [film(), '"v1"'],
                    [address, null],
                ]);
            } finally {
                jest.useRealTimers();
            }
        });

        it.each([
            ['the plan has another place', allows('2')],
            ['the plan does not say its places', allows(null)],
        ])('goes on beside his film when %s', async (_label, answer) => {
            noteReading('pc', [film(8)]);
            mockedRequest.mockResolvedValue(answer);
            const { rowDb, told } = rowOf();
            const transfer = cutOnce();

            await transferWithReconnects(
                rowDb,
                createTask({ url: film() }),
                reservation,
                { delayMs: 0, transfer }
            );

            expect(mockedRequest).toHaveBeenCalledTimes(1);
            expect(transfer).toHaveBeenCalledTimes(2);
            expect(told.at(-1)).toEqual(['downloading', null]);
        });

        it('hears a pause while it waits', async () => {
            jest.useFakeTimers();
            try {
                noteReading('pc', [film(8)]);
                mockedRequest.mockResolvedValue(allows('1'));
                const transfer = cutOnce();
                const task = createTask({ url: film() });
                // Read, never awaited: a pause not heard fails, not hangs.
                let outcome: unknown;
                void transferWithReconnects(rowOf().rowDb, task, reservation, {
                    transfer,
                }).catch((error) => (outcome = error));
                await jest.advanceTimersByTimeAsync(6_000);
                expect(task.waitsForPlace).toBe(true);
                expect(outcome).toBeUndefined();

                task.pauseRequested = true;
                await jest.advanceTimersByTimeAsync(250);
                expect(outcome).toBeInstanceOf(InterruptedTransferError);
                expect(transfer).toHaveBeenCalledTimes(1);
            } finally {
                jest.useRealTimers();
            }
        });
    });
});
