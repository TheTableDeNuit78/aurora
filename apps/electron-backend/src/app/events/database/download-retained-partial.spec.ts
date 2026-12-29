import { PassThrough, Readable, Writable } from 'node:stream';
import type { DownloadTask } from './download-task';
import { createTask, waitForStatus } from './download.test-helpers';
import {
    setupResumeHarness,
    waitForStatus as waitForResumeStatus,
    type ResumeHarness,
    type ResumeHarnessOptions,
} from './download-resume.test-helpers';

describe('retained completed partials', () => {
    it('finalizes a retained completed partial without another HTTP request', async () => {
        jest.resetModules();

        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            update: jest.fn(() => ({ set })),
        };
        const requestWithValidatedRedirects = jest.fn();
        const link = jest.fn(async () => undefined);
        const unlink = jest.fn(async () => undefined);

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('../../util/validated-axios', () => ({
            requestWithValidatedRedirects,
        }));
        jest.doMock('node:fs', () => ({
            ...jest.requireActual('node:fs'),
            createWriteStream: jest.fn(() => new PassThrough()),
            existsSync: jest.fn((filePath: string) =>
                filePath.endsWith('.part')
            ),
        }));
        jest.doMock('node:fs/promises', () => ({
            copyFile: jest.fn(async () => undefined),
            link,
            stat: jest.fn(async () => ({ size: 4 })),
            unlink,
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadPath: (filePath: string) => `${filePath}.part`,
            getPartialDownloadSize: jest.fn(() => 4),
            removePartialDownloadFile: jest.fn(),
            reserveAvailablePartialDownloadFile: jest.fn(),
        }));

        const runtime = await import('./download-runtime');
        runtime.setMainWindow({
            isDestroyed: () => false,
            webContents: { send: jest.fn() },
        } as never);

        runtime.enqueueDownload({
            ...createTask(),
            filePath: '/downloads/movie.mp4',
            totalBytes: 4,
        });
        await waitForStatus(set, 'completed');

        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
        expect(link).toHaveBeenCalledWith(
            '/downloads/movie.mp4.part',
            '/downloads/movie.mp4'
        );
        expect(unlink).toHaveBeenCalledWith('/downloads/movie.mp4.part');
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                bytesDownloaded: 4,
                filePath: '/downloads/movie.mp4',
                status: 'completed',
                totalBytes: 4,
            })
        );
    });

    it('finalizes a retained completed partial beside an occupied destination without touching it', async () => {
        jest.resetModules();

        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            update: jest.fn(() => ({ set })),
        };
        const requestWithValidatedRedirects = jest.fn();
        const link = jest.fn(async () => undefined);
        const unlink = jest.fn(async () => undefined);
        const occupied = new Set([
            '/downloads/movie.mp4',
            '/downloads/movie.mp4.part',
        ]);
        const rename = jest.fn(async (from: string, to: string) => {
            occupied.delete(from);
            occupied.add(to);
        });

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('../../util/validated-axios', () => ({
            requestWithValidatedRedirects,
        }));
        jest.doMock('node:fs', () => ({
            ...jest.requireActual('node:fs'),
            createWriteStream: jest.fn(() => new PassThrough()),
            existsSync: jest.fn((filePath: string) => occupied.has(filePath)),
        }));
        jest.doMock('node:fs/promises', () => ({
            copyFile: jest.fn(async () => undefined),
            link,
            rename,
            stat: jest.fn(async () => ({ size: 4 })),
            unlink,
        }));
        jest.doMock('./download-file-path', () => ({
            findAvailableFinalPath: jest.fn(() => ({
                filename: 'movie (1).mp4',
                path: '/downloads/movie (1).mp4',
            })),
            getPartialDownloadPath: (filePath: string) => `${filePath}.part`,
            getPartialDownloadSize: jest.fn(() => 4),
            removePartialDownloadFile: jest.fn(),
            reserveAvailablePartialDownloadFile: jest.fn(),
        }));

        const runtime = await import('./download-runtime');
        runtime.setMainWindow({
            isDestroyed: () => false,
            webContents: { send: jest.fn() },
        } as never);

        runtime.enqueueDownload({
            ...createTask(),
            filePath: '/downloads/movie.mp4',
            totalBytes: 4,
        });
        await waitForStatus(set, 'completed');

        // The occupied destination is never unlinked or overwritten; the
        // retained partial moves aside and finalizes under a numbered name.
        expect(requestWithValidatedRedirects).not.toHaveBeenCalled();
        expect(unlink).not.toHaveBeenCalledWith('/downloads/movie.mp4');
        expect(rename).toHaveBeenCalledWith(
            '/downloads/movie.mp4.part',
            '/downloads/movie (1).mp4.part'
        );
        expect(link).toHaveBeenCalledWith(
            '/downloads/movie (1).mp4.part',
            '/downloads/movie (1).mp4'
        );
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                bytesDownloaded: 4,
                fileName: 'movie (1).mp4',
                filePath: '/downloads/movie (1).mp4',
                status: 'completed',
                totalBytes: 4,
            })
        );
    });
});

// 3R-TELECHARGEMENT-DISQUE-PLEIN-EFFACE-F2: a disk that fills up (or goes
// away) mid-film used to delete everything already downloaded.
describe('partials kept when the disk refuses the writing', () => {
    let consoleError: jest.SpyInstance;

    beforeEach(() => {
        consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
    });
    afterEach(() => consoleError.mockRestore());

    /** A disk that takes `accepted` chunks, then refuses with `code`. */
    function refusingDisk(code: string, accepted: number): Writable {
        let taken = 0;
        const disk = new Writable({
            write(chunk: Buffer, _encoding, done) {
                if (taken++ < accepted) {
                    (
                        disk as unknown as { bytesWritten: number }
                    ).bytesWritten += chunk.length;
                    done();
                    return;
                }
                const refusal = new Error(
                    `${code}: write`
                ) as NodeJS.ErrnoException;
                refusal.code = code;
                refusal.syscall = 'write';
                setTimeout(() => done(refusal), 5);
            },
        });
        return Object.assign(disk, { bytesWritten: 0 });
    }

    /** Chunks of 10 bytes, then a clean end. */
    const bytes = (chunks: number) =>
        Readable.from(
            Array.from({ length: chunks }, () => Buffer.alloc(10, 'r')),
            { objectMode: false }
        );
    /** A film of 100 bytes begun earlier, and the answer that continues it. */
    const begun: Partial<DownloadTask> = {
        filePath: '/downloads/movie.mp4',
        resumeValidator: '"etag-disk"',
        totalBytes: 100,
    };
    const rest = () => ({
        data: bytes(6),
        headers: {
            'content-range': 'bytes 40-99/100',
            // The rest of a film is never taken for a page, whatever its label.
            'content-type': 'text/html',
            etag: '"etag-disk"',
        },
        status: 206,
    });

    async function downloadOnto(
        disk: Writable,
        options: Partial<ResumeHarnessOptions>,
        task: Partial<DownloadTask> = {},
        /** The disk was unplugged: what reading its file answers then. */
        sizeOnceUnplugged?: () => number
    ): Promise<{ failed: Record<string, unknown>; harness: ResumeHarness }> {
        const harness = await setupResumeHarness({
            finalSize: 'enoent',
            partialSize: 0,
            response: {
                data: bytes(10),
                headers: { 'content-length': '100', etag: '"etag-disk"' },
                status: 200,
            },
            ...options,
        });
        harness.createWriteStream.mockReturnValue(disk);
        const fs = await import('node:fs');
        (fs.existsSync as jest.Mock).mockImplementation(
            (path: string) => !sizeOnceUnplugged && path === '/downloads'
        );
        if (sizeOnceUnplugged) {
            const paths = await import('./download-file-path');
            (paths.getPartialDownloadSize as jest.Mock).mockImplementation(
                sizeOnceUnplugged
            );
        }
        harness.runtime.enqueueDownload({ ...createTask(), ...task });
        await waitForResumeStatus(harness.set, 'failed');
        const failed = harness.set.mock.calls
            .map(([value]) => value)
            .find((value) => value.status === 'failed');
        return { failed, harness };
    }

    it.each([
        ['ENOSPC', 'DOWNLOAD_DISK_FULL (ENOSPC)', '"etag-disk"'],
        ['EDQUOT', 'DOWNLOAD_DISK_FULL (EDQUOT)', '"etag-disk"'],
        // Any other refusal keeps the bytes too, but not the shortcut that
        // would continue them unread: the tail is compared first.
        ['EIO', 'DOWNLOAD_DISK_WRITE_FAILED (EIO)', null],
        ['UNKNOWN', 'DOWNLOAD_DISK_WRITE_FAILED (UNKNOWN)', null],
    ])(
        'keeps what is already written when the disk answers %s',
        async (code, message, resumeValidator) => {
            const { failed, harness } = await downloadOnto(
                refusingDisk(code, 2),
                { partialSizeAfterTransferError: 20 }
            );

            expect(harness.removePartialDownloadFile).not.toHaveBeenCalled();
            expect(failed).toMatchObject({
                bytesDownloaded: 20,
                errorMessage: expect.stringContaining(message),
                filePath: '/downloads/movie.mp4',
                resumeValidator,
                totalBytes: 100,
            });
            // The disk would refuse the next byte too: no reconnect.
            expect(harness.requestWithValidatedRedirects).toHaveBeenCalledTimes(
                1
            );
        }
    );

    it('keeps it when only the last bytes are refused, the response already ended', async () => {
        const { failed, harness } = await downloadOnto(
            refusingDisk('ENOSPC', 9),
            { partialSizeAfterTransferError: 90 }
        );

        expect(harness.removePartialDownloadFile).not.toHaveBeenCalled();
        expect(failed).toMatchObject({
            bytesDownloaded: 90,
            errorMessage: expect.stringContaining('DOWNLOAD_DISK_FULL'),
            filePath: '/downloads/movie.mp4',
            totalBytes: 100,
        });
    });

    it('keeps what an earlier attempt wrote when the disk takes nothing more', async () => {
        const { failed, harness } = await downloadOnto(
            refusingDisk('ENOSPC', 0),
            { partialSize: 40, response: rest() },
            begun
        );

        expect(harness.removePartialDownloadFile).not.toHaveBeenCalled();
        expect(failed).toMatchObject({
            bytesDownloaded: 40,
            filePath: '/downloads/movie.mp4',
            resumeValidator: '"etag-disk"',
            totalBytes: 100,
        });
    });

    it.each([
        ['is not found any more', () => 0],
        [
            'cannot be read any more',
            () => {
                throw new Error('EIO: lstat');
            },
        ],
    ])(
        'keeps the path of an unplugged disk, whose file %s',
        async (_label, sizeAfter) => {
            const { failed, harness } = await downloadOnto(
                refusingDisk('EIO', 3),
                { partialSize: 40, response: rest() },
                begun,
                sizeAfter
            );

            expect(harness.removePartialDownloadFile).not.toHaveBeenCalled();
            expect(failed).toMatchObject({
                bytesDownloaded: 70,
                errorMessage: expect.stringContaining(
                    'DOWNLOAD_DISK_WRITE_FAILED'
                ),
                filePath: '/downloads/movie.mp4',
                resumeValidator: null,
                totalBytes: 100,
            });
        }
    );

    it('writes no total the bytes have reached: a retry would take the film as whole', async () => {
        const { failed } = await downloadOnto(refusingDisk('EIO', 9), {
            partialSizeAfterTransferError: 100,
        });

        expect(failed).toMatchObject({
            bytesDownloaded: 100,
            filePath: '/downloads/movie.mp4',
            totalBytes: null,
        });
    });

    // 3R-TELECHARGEMENT-REFUS-A-LA-REPRISE-EFFACE-F5: a refusal says nothing
    // about the bytes on the disk, yet it used to delete them.
    it.each([
        [458, 'DOWNLOAD_REFUSED (458)'],
        [503, 'DOWNLOAD_REFUSED (503)'],
        [404, 'DOWNLOAD_REFUSED (404)'],
        [undefined, 'certificate has expired'],
    ])(
        'keeps a film begun earlier when the provider answers %s to its retry',
        async (status, message) => {
            const refusal = Object.assign(
                new Error(
                    status
                        ? `Request failed with status code ${status}`
                        : 'certificate has expired'
                ),
                status
                    ? { code: 'ERR_BAD_REQUEST', response: { status } }
                    : { code: 'CERT_HAS_EXPIRED' }
            );
            const { failed, harness } = await downloadOnto(
                refusingDisk('ENOSPC', 0),
                { partialSize: 40, response: { requestError: refusal } },
                begun
            );

            expect(harness.removePartialDownloadFile).not.toHaveBeenCalled();
            expect(failed).toMatchObject({
                bytesDownloaded: 40,
                errorMessage: expect.stringContaining(message),
                filePath: '/downloads/movie.mp4',
                resumeValidator: '"etag-disk"',
                totalBytes: 100,
            });
            // Refused at once: the provider is not asked again and again.
            expect(harness.requestWithValidatedRedirects).toHaveBeenCalledTimes(
                1
            );
        }
    );

    it('takes no network failure for a refusal: asked again, the film kept', async () => {
        const cut = Object.assign(new Error('connect ECONNREFUSED'), {
            code: 'ECONNREFUSED',
        });
        const { failed, harness } = await downloadOnto(
            refusingDisk('ENOSPC', 0),
            { partialSize: 40, response: { requestError: cut } },
            begun
        );

        expect(failed).toMatchObject({
            bytesDownloaded: 40,
            errorMessage: expect.stringContaining(
                'DOWNLOAD_NETWORK_INTERRUPTED (ECONNREFUSED)'
            ),
            filePath: '/downloads/movie.mp4',
        });
        expect(harness.requestWithValidatedRedirects).toHaveBeenCalledTimes(4);
    });

    it('keeps nothing of a film refused before its first byte', async () => {
        const refusal = new Error('Request failed with status code 458');
        const { failed } = await downloadOnto(refusingDisk('ENOSPC', 0), {
            response: { requestError: refusal },
        });

        expect(failed).toMatchObject({
            errorMessage: 'Request failed with status code 458',
            filePath: null,
        });
    });

    it('says a provider that cannot be reached, and keeps its address to itself', async () => {
        const unreachable = Object.assign(
            new Error('connect ECONNREFUSED 203.0.113.7:8080'),
            { code: 'ECONNREFUSED' }
        );
        const { failed } = await downloadOnto(refusingDisk('ENOSPC', 0), {
            response: { requestError: unreachable },
        });

        expect(failed).toMatchObject({
            errorMessage:
                'DOWNLOAD_UNREACHABLE (ECONNREFUSED): Check the connection, then Retry',
            filePath: null,
        });
    });

    // 3R-TELECHARGEMENT-PAGE-A-LA-PLACE-DU-FILM-F5: « account expired », said
    // by a page and a 200, was saved as the film, over the one begun earlier.
    // Each part comes on its own, as from the network: given as a list,
    // Readable.from buffers them all before the first is read.
    async function* arriving(parts: (Buffer | string)[]) {
        for (const part of parts) {
            await new Promise((resolve) => setImmediate(resolve));
            yield Buffer.from(part);
        }
    }
    const answer = (type: string, ...parts: (Buffer | string)[]) => ({
        data: Readable.from(arriving(parts), { objectMode: false }),
        headers: { 'content-type': type, etag: '"etag-page"' },
        status: 200,
    });
    const soundDisk = () => refusingDisk('ENOSPC', Infinity);
    const expired = () =>
        answer('text/html; charset=UTF-8', '<p>\r\n', 'Compte expiré</p>');

    it.each([
        ['a page', '"etag-disk"', expired],
        // Without it, the film on the disk was emptied to start again.
        ['a page, the film having no validator,', null, expired],
        ['an empty page', '"etag-disk"', () => answer('text/html')],
        [
            'a message in JSON',
            '"etag-disk"',
            () => answer('application/json', '{"user_info":{"auth":0}}'),
        ],
        [
            'a playlist',
            '"etag-disk"',
            () => answer('application/vnd.apple.mpegurl', '#EXTM3U\n'),
        ],
    ])(
        'keeps a film begun earlier when %s comes in its place',
        async (_label, resumeValidator, response) => {
            const { failed, harness } = await downloadOnto(
                soundDisk(),
                { partialSize: 40, response: response() },
                { ...begun, resumeValidator }
            );

            expect(harness.createWriteStream).not.toHaveBeenCalled();
            expect(harness.truncate).not.toHaveBeenCalled();
            expect(harness.removePartialDownloadFile).not.toHaveBeenCalled();
            expect(failed).toMatchObject({
                bytesDownloaded: 40,
                errorMessage: expect.stringContaining('DOWNLOAD_NOT_A_FILM'),
                filePath: '/downloads/movie.mp4',
                resumeValidator,
                totalBytes: 100,
            });
            expect(harness.requestWithValidatedRedirects).toHaveBeenCalledTimes(
                1
            );
        }
    );

    it('never saves a page as the film', async () => {
        const { failed, harness } = await downloadOnto(soundDisk(), {
            response: expired(),
        });

        expect(harness.createWriteStream).not.toHaveBeenCalled();
        expect(failed).toMatchObject({
            errorMessage: expect.stringContaining('DOWNLOAD_NOT_A_FILM'),
            filePath: null,
        });
    });

    it.each([
        [
            'a real film the provider labels as a page',
            'movie.mp4',
            'text/html',
            [Buffer.concat([Buffer.from('G@'), Buffer.alloc(700, 0)])],
        ],
        [
            'the same, short and in small pieces',
            'movie.avi',
            'text/html',
            ['RIFF', Buffer.from([16, 0, 0, 0]), 'AVI LIST'],
        ],
        [
            'a playlist, when it is the file asked for',
            'movie.m3u8',
            'application/vnd.apple.mpegurl',
            ['#EXTM3U\n', '#EXTINF:6,\n', 'https://example.test/1.ts\n'],
        ],
    ])('still saves %s', async (_label, fileName, type, parts) => {
        const film = Buffer.concat(parts.map((part) => Buffer.from(part)));
        const harness = await setupResumeHarness({
            finalSize: film.length,
            partialSize: 0,
            response: answer(type, ...parts),
        });
        harness.runtime.enqueueDownload({ ...createTask(), fileName });
        await waitForResumeStatus(harness.set, 'completed');

        expect(Buffer.concat(harness.writtenChunks)).toEqual(film);
    });

    it('leaves no empty file behind, and still says the disk is full', async () => {
        const { failed, harness } = await downloadOnto(
            refusingDisk('ENOSPC', 0),
            {}
        );

        expect(harness.removePartialDownloadFile).toHaveBeenCalledWith(
            '/downloads/movie.mp4'
        );
        expect(failed).toMatchObject({
            errorMessage: expect.stringContaining('DOWNLOAD_DISK_FULL'),
            filePath: null,
        });
    });
});
