import {
    completeDownloadFromPartial,
    handleDownloadFailure,
} from './download-finalize';
import { finalizePartialDownload } from './download-file-finalize';
import { writeSubtitlesAfterFilm } from './download-subtitles-store';
import type { DownloadsDatabase, DownloadTask } from './download-task';

jest.mock('./download-file-finalize', () => ({
    finalizePartialDownload: jest.fn(),
    getPausedByteCount: jest.fn(),
    removePartialFile: jest.fn(() => true),
}));
jest.mock('./download-subtitles-store', () => ({
    writeSubtitlesAfterFilm: jest.fn(async () => []),
}));
jest.mock('node:fs/promises', () => ({
    ...jest.requireActual('node:fs/promises'),
    stat: jest.fn(async () => ({ size: 4 })),
}));

// 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17: « pour les sous titre a
// part fait le faire »): the end of a film is where its subtitles are
// written — after the film is recorded complete, never instead of it, and
// never for a film that did not end.

const finalize = jest.mocked(finalizePartialDownload);
const writeSubtitles = jest.mocked(writeSubtitlesAfterFilm);

function fakeDb() {
    const set = jest.fn(() => ({ where: jest.fn(async () => undefined) }));
    const db = { update: jest.fn(() => ({ set })) };
    return { db: db as unknown as DownloadsDatabase, set };
}

const task = (over: Partial<DownloadTask> = {}): DownloadTask => ({
    directory: '/downloads',
    fileName: 'Film.mkv',
    id: 42,
    url: 'https://example.test/movie/1.mkv',
    ...over,
});

const reservation = {
    filename: 'Film.mkv',
    partialPath: '/downloads/Film.mkv.part',
    path: '/downloads/Film.mkv',
};

describe('the end of a film writes its subtitles (4-14)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    it('writes them beside the film, once it is recorded complete', async () => {
        finalize.mockResolvedValue(4);
        const { db, set } = fakeDb();
        const film = task();

        await completeDownloadFromPartial(db, film, reservation, {
            bytesDownloaded: 4,
            totalBytes: 4,
        });

        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                filePath: '/downloads/Film.mkv',
                status: 'completed',
            })
        );
        expect(writeSubtitles).toHaveBeenCalledTimes(1);
        expect(writeSubtitles).toHaveBeenCalledWith(
            db,
            film,
            '/downloads/Film.mkv'
        );
        // The film is complete first: its subtitles never hold it back.
        expect(set.mock.invocationCallOrder[0]).toBeLessThan(
            writeSubtitles.mock.invocationCallOrder[0]
        );
    });

    it('writes none when the film could not be finalized', async () => {
        finalize.mockRejectedValue(new Error('disk full'));
        const { db, set } = fakeDb();

        await completeDownloadFromPartial(db, task(), reservation, {
            bytesDownloaded: 4,
            totalBytes: 4,
        });

        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'failed' })
        );
        expect(writeSubtitles).not.toHaveBeenCalled();
    });

    it('writes none for a film cancelled while it was finalized', async () => {
        finalize.mockRejectedValue(new Error('aborted'));
        const { db } = fakeDb();

        await expect(
            completeDownloadFromPartial(
                db,
                task({ cancelRequested: true }),
                reservation,
                { bytesDownloaded: 4, totalBytes: 4 }
            )
        ).rejects.toThrow('aborted');

        expect(writeSubtitles).not.toHaveBeenCalled();
    });

    it('writes them for a film found complete on a retry', async () => {
        const { db, set } = fakeDb();
        const film = task({ filePath: '/downloads/Film.mkv', totalBytes: 4 });

        await handleDownloadFailure(db, film, undefined, new Error('reset'));

        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'completed' })
        );
        expect(writeSubtitles).toHaveBeenCalledWith(
            db,
            film,
            '/downloads/Film.mkv'
        );
    });
});
