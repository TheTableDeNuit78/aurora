import { startDuringGame } from './download-game';
import { moveDownloadRequest } from './download-move-request';
import { readWaitingDownloads, writeQueueOrder } from './download-queue-order';
import { resumeDownloadRequest } from './download-resume-requests';
import {
    broadcastDownloadUpdate,
    yieldActiveDownloadTo,
} from './download-runtime';

jest.mock('../../database/connection', () => ({
    getDatabase: jest.fn(async () => ({ synthetic: true })),
}));
jest.mock('./download-game', () => ({ startDuringGame: jest.fn() }));
jest.mock('./download-queue-order', () => ({
    ...jest.requireActual('./download-queue-order'),
    readWaitingDownloads: jest.fn(),
    writeQueueOrder: jest.fn(),
}));
jest.mock('./download-resume-requests', () => ({
    resumeDownloadRequest: jest.fn(),
}));
jest.mock('./download-runtime', () => ({
    broadcastDownloadUpdate: jest.fn(),
    yieldActiveDownloadTo: jest.fn(),
}));

const readWaiting = jest.mocked(readWaitingDownloads);
const writeOrder = jest.mocked(writeQueueOrder);
const resume = jest.mocked(resumeDownloadRequest);
const yieldActive = jest.mocked(yieldActiveDownloadTo);
const broadcast = jest.mocked(broadcastDownloadUpdate);
const duringGame = jest.mocked(startDuringGame);
const authorizer = {} as never;

// 4-22, monter ou descendre un téléchargement (Hugo, 9 Dec 2026 at 20:29:
// « Ordonner la file des téléchargements, ouais. Et quand je mets un premier,
// il se télécharge avant le deuxième. »; C553 A, A, A).
describe('moveDownloadRequest', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // 7 runs; 10, 20 (paused), 30 wait.
        readWaiting.mockResolvedValue([
            { id: 10, status: 'queued' },
            { id: 20, status: 'paused' },
            { id: 30, status: 'queued' },
        ]);
        yieldActive.mockReturnValue({ activeId: 7, yielded: true });
        resume.mockResolvedValue({ success: true });
    });

    it('refuses a wrong id or placement before reading anything', async () => {
        for (const [id, placement] of [
            [0, { position: 'first' }],
            ['10', { position: 'first' }],
            [10, { position: 'last' }],
            [10, { position: 'before', targetId: 0 }],
        ]) {
            await expect(
                moveDownloadRequest(id, placement, '/downloads', authorizer)
            ).resolves.toEqual({
                error: 'Invalid download move',
                success: false,
            });
        }
        expect(readWaiting).not.toHaveBeenCalled();
        expect(writeOrder).not.toHaveBeenCalled();
    });

    it('refuses a download that does not wait (running, finished, gone)', async () => {
        await expect(
            moveDownloadRequest(7, { position: 'first' }, '', authorizer)
        ).resolves.toEqual({
            error: 'Download is not waiting in the queue',
            success: false,
        });
        expect(writeOrder).not.toHaveBeenCalled();
        expect(yieldActive).not.toHaveBeenCalled();
    });

    it('moves up or down among the waiting ones, the running one untouched', async () => {
        await expect(
            moveDownloadRequest(
                30,
                { position: 'before', targetId: 20 },
                '',
                authorizer
            )
        ).resolves.toEqual({ success: true });
        expect(writeOrder).toHaveBeenLastCalledWith(
            { synthetic: true },
            [10, 30, 20]
        );

        await moveDownloadRequest(
            10,
            { position: 'after', targetId: 20 },
            '',
            authorizer
        );
        expect(writeOrder).toHaveBeenLastCalledWith(
            { synthetic: true },
            [20, 10, 30]
        );

        expect(yieldActive).not.toHaveBeenCalled();
        expect(resume).not.toHaveBeenCalled();
        expect(duringGame).not.toHaveBeenCalled();
        expect(broadcast).toHaveBeenCalledTimes(2);
    });

    it('puts one first: the running one steps aside, written just behind it', async () => {
        await expect(
            moveDownloadRequest(30, { position: 'first' }, '', authorizer)
        ).resolves.toEqual({ success: true });

        expect(writeOrder.mock.calls.map(([, order]) => order)).toEqual([
            [30, 10, 20],
            [30, 7, 10, 20],
        ]);
        expect(yieldActive).toHaveBeenCalledWith(30);
        expect(resume).not.toHaveBeenCalled();
        expect(broadcast).toHaveBeenCalledTimes(1);
    });

    it('puts a paused one first: it resumes, with the folder, then the running one steps aside', async () => {
        await moveDownloadRequest(
            20,
            { position: 'first' },
            '/downloads',
            authorizer
        );

        expect(resume).toHaveBeenCalledWith(20, '/downloads', authorizer);
        // Idea 148: known before it is queued again, or it would wait for
        // the end of his game.
        expect(duringGame.mock.calls).toEqual([[20]]);
        expect(duringGame.mock.invocationCallOrder[0]).toBeLessThan(
            resume.mock.invocationCallOrder[0]
        );
        expect(resume.mock.invocationCallOrder[0]).toBeLessThan(
            yieldActive.mock.invocationCallOrder[0]
        );
        expect(writeOrder).toHaveBeenLastCalledWith(
            { synthetic: true },
            [20, 7, 10, 30]
        );
    });

    it('a paused one that cannot resume stays put first, and nothing steps aside', async () => {
        resume.mockResolvedValue({
            error: 'Download folder is not authorized',
            success: false,
        });

        await expect(
            moveDownloadRequest(20, { position: 'first' }, '', authorizer)
        ).resolves.toEqual({
            error: 'Download folder is not authorized',
            success: false,
        });
        expect(writeOrder).toHaveBeenCalledTimes(1);
        expect(yieldActive).not.toHaveBeenCalled();
        expect(broadcast).toHaveBeenCalledTimes(1);
    });

    it('a running one whose server cannot resume finishes first, and says so', async () => {
        yieldActive.mockReturnValue({ activeId: 7, yielded: false });

        await expect(
            moveDownloadRequest(30, { position: 'first' }, '', authorizer)
        ).resolves.toEqual({ startsAfterActive: true, success: true });
        expect(writeOrder).toHaveBeenCalledTimes(1);
        expect(writeOrder).toHaveBeenLastCalledWith(
            { synthetic: true },
            [30, 10, 20]
        );
    });

    it('nothing running: put first, it is simply next', async () => {
        yieldActive.mockReturnValue({ activeId: null, yielded: false });

        await expect(
            moveDownloadRequest(30, { position: 'first' }, '', authorizer)
        ).resolves.toEqual({ success: true });
        expect(writeOrder).toHaveBeenCalledTimes(1);
    });
});
