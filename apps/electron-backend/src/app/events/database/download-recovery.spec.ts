import type { SQL } from 'drizzle-orm';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';

type StatSyncStub = (path: string) => { isFile: () => boolean; size: number };
let statSyncOverride: StatSyncStub | null = null;
jest.mock('node:fs', () => ({
    ...jest.requireActual('node:fs'),
    statSync: (path: string) =>
        statSyncOverride
            ? statSyncOverride(path)
            : jest.requireActual('node:fs').statSync(path),
}));

/** What the disk was asked without holding the app, and what it has. */
const asked: string[] = [];
let onDisk: string[] = [];
jest.mock('node:fs/promises', () => ({
    ...jest.requireActual('node:fs/promises'),
    lstat: async (path: string) => {
        asked.push(path);
        if (!onDisk.includes(path)) {
            throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        }
        return {};
    },
}));

/** The finished downloads whose name another one took: path, then number. */
const claimed = new Map<string, number>();
jest.mock('./download-path-claimed', () => ({
    isPathClaimed: async (path: string, exceptId: number) =>
        claimed.get(path) === exceptId,
}));

/** The rows a request asks for: by their state, and their number if it says. */
function rowsAskedFor<T extends { id: number; status: string }>(
    rows: T[],
    which: SQL
): T[] {
    const { params } = new SQLiteSyncDialect().sqlToQuery(which);
    const ids = params.filter((param) => typeof param === 'number');
    return rows.filter(
        (row) =>
            params.includes(row.status) &&
            (ids.length === 0 || ids.includes(row.id))
    );
}

beforeEach(() => {
    asked.length = 0;
    onDisk = [];
    claimed.clear();
});

describe('resetStaleDownloads', () => {
    it('keeps interrupted partial downloads as paused and pauses queued rows', async () => {
        jest.resetModules();

        const staleDownloads = [
            {
                filePath: '/downloads/movie.mp4',
                id: 1,
                status: 'downloading',
                totalBytes: 100,
            },
            {
                filePath: null,
                id: 2,
                status: 'queued',
                totalBytes: null,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(staleDownloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const removePartialDownloadFile = jest.fn();

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            // Read in one go: its disk, which may sleep, was asked before
            // without holding the app (5-DISQUE-ENDORMI-BLOQUE-LE-MOTEUR-F4).
            getPartialDownloadSize: jest.fn((path: string) =>
                asked.includes(`${path}.part`) ? 64 : 0
            ),
            removePartialDownloadFile,
        }));

        const { resetStaleDownloads } = await import('./download-recovery');

        await resetStaleDownloads();

        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                bytesDownloaded: 64,
                status: 'paused',
            })
        );
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                bytesDownloaded: 0,
                status: 'paused',
            })
        );
        expect(set).not.toHaveBeenCalledWith(
            expect.objectContaining({ status: 'failed' })
        );
        expect(removePartialDownloadFile).not.toHaveBeenCalled();
    });

    it('commits a finalized download whose completion was interrupted', async () => {
        jest.resetModules();

        // Crash happened after finalizePartialDownload() (final file on disk,
        // .part gone) but before persistCompletion() flipped the row.
        const staleDownloads = [
            {
                filePath: '/downloads/movie.mp4',
                id: 9,
                status: 'downloading',
                totalBytes: 100,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(staleDownloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const removePartialDownloadFile = jest.fn();

        statSyncOverride = () => ({ isFile: () => true, size: 100 });
        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(() => 0),
            removePartialDownloadFile,
        }));

        try {
            const recovery = await import('./download-recovery');
            await recovery.resetStaleDownloads();
        } finally {
            statSyncOverride = null;
        }

        expect(set).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                bytesDownloaded: 100,
                errorMessage: null,
                status: 'completed',
            })
        );
        // Any leftover .part from the interrupted commit is cleaned up, and
        // the final file's path is never cleared or deleted.
        expect(removePartialDownloadFile).toHaveBeenCalledWith(
            '/downloads/movie.mp4'
        );
        expect(set).not.toHaveBeenCalledWith(
            expect.objectContaining({ status: 'failed' })
        );
    });

    it('keeps the retained partial of a resumed download that was still queued', async () => {
        jest.resetModules();

        const staleDownloads = [
            {
                filePath: '/downloads/resumed.mp4',
                id: 7,
                status: 'queued',
                totalBytes: 1000,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(staleDownloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const removePartialDownloadFile = jest.fn();

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(() => 900),
            removePartialDownloadFile,
        }));

        const { resetStaleDownloads } = await import('./download-recovery');

        await resetStaleDownloads();

        expect(removePartialDownloadFile).not.toHaveBeenCalled();
        expect(set).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                bytesDownloaded: 900,
                errorMessage: null,
                status: 'paused',
                totalBytes: 1000,
            })
        );
    });

    it('removes non-recoverable interrupted partial files before clearing the persisted path', async () => {
        jest.resetModules();

        const staleDownloads = [
            {
                filePath: '/downloads/empty.mp4',
                id: 1,
                status: 'downloading',
                totalBytes: 100,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(staleDownloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const removePartialDownloadFile = jest.fn();

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(() => 0),
            removePartialDownloadFile,
        }));

        const { resetStaleDownloads } = await import('./download-recovery');

        await resetStaleDownloads();

        expect(removePartialDownloadFile).toHaveBeenCalledWith(
            '/downloads/empty.mp4'
        );
        expect(
            removePartialDownloadFile.mock.invocationCallOrder[0]
        ).toBeLessThan(set.mock.invocationCallOrder[0]);
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                errorMessage: 'Download interrupted by application restart',
                filePath: null,
                status: 'failed',
            })
        );
    });

    it('keeps the persisted path when non-recoverable partial cleanup fails', async () => {
        jest.resetModules();

        const staleDownloads = [
            {
                filePath: '/downloads/locked.mp4',
                id: 1,
                status: 'downloading',
                totalBytes: 100,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(staleDownloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const deleteError = new Error('permission denied');
        const removePartialDownloadFile = jest.fn(() => {
            throw deleteError;
        });
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(() => 0),
            removePartialDownloadFile,
        }));

        const { resetStaleDownloads } = await import('./download-recovery');

        try {
            await resetStaleDownloads();

            expect(removePartialDownloadFile).toHaveBeenCalledWith(
                '/downloads/locked.mp4'
            );
            const failedUpdate = (set.mock.calls as unknown[][]).find(
                ([value]) =>
                    (value as { status?: string } | undefined)?.status ===
                    'failed'
            )?.[0] as Record<string, unknown> | undefined;
            expect(failedUpdate).toEqual(
                expect.objectContaining({
                    errorMessage: 'Download interrupted by application restart',
                    status: 'failed',
                })
            );
            expect(failedUpdate).not.toHaveProperty('filePath');
            expect(consoleError).toHaveBeenCalledWith(
                '[Downloads] Failed to delete interrupted partial file:',
                '/downloads/locked.mp4',
                deleteError
            );
        } finally {
            consoleError.mockRestore();
        }
    });

    it('removes leftover partial files for completed downloads without changing their status', async () => {
        jest.resetModules();

        const downloads = [1, 2, 3, 4].map((id) => ({
            filePath: `/downloads/movie-${id}.mp4`,
            id,
            status: 'completed',
        }));
        // The second left none: its disk is never asked in one go for it.
        onDisk = [1, 3, 4].map((id) => `/downloads/movie-${id}.mp4.part`);
        // The fourth's film was erased, and another download took its name.
        claimed.set('/downloads/movie-4.mp4', 4);
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => {
                // The third is asked for anew while the disk answers.
                if (asked.length > 0) downloads[2].status = 'queued';
                return {
                    from: jest.fn(() => ({
                        where: async (which: SQL) =>
                            rowsAskedFor(downloads, which),
                    })),
                };
            }),
            update: jest.fn(() => ({ set })),
        };
        const removePartialDownloadFile = jest.fn();

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(),
            removePartialDownloadFile,
        }));

        const { removeLeftPartials } = await import('./download-recovery');

        await removeLeftPartials();

        expect(removePartialDownloadFile.mock.calls).toEqual([
            ['/downloads/movie-1.mp4'],
        ]);
        expect(set).not.toHaveBeenCalled();
    });

    it('keeps completed downloads completed when leftover partial cleanup still fails', async () => {
        jest.resetModules();

        const downloads = [
            {
                filePath: '/downloads/movie.mp4',
                id: 1,
                status: 'completed',
                totalBytes: 100,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(downloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        onDisk = ['/downloads/movie.mp4.part'];
        const cleanupError = new Error('locked');
        const removePartialDownloadFile = jest.fn(() => {
            throw cleanupError;
        });
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(),
            removePartialDownloadFile,
        }));

        const { removeLeftPartials } = await import('./download-recovery');

        try {
            await removeLeftPartials();

            expect(removePartialDownloadFile).toHaveBeenCalledWith(
                '/downloads/movie.mp4'
            );
            expect(set).not.toHaveBeenCalled();
            expect(consoleError).toHaveBeenCalledWith(
                '[Downloads] Failed to delete completed partial file:',
                '/downloads/movie.mp4',
                cleanupError
            );
        } finally {
            consoleError.mockRestore();
        }
    });

    // 4-40: what the startup resume receives (download-startup-resume.ts).
    it('hands over only the downloads the restart cut off: not a failed one, not a finished one', async () => {
        jest.resetModules();

        const rows = [
            {
                filePath: '/downloads/cut.mp4',
                id: 1,
                status: 'downloading',
                totalBytes: null,
            },
            { filePath: null, id: 2, status: 'queued', totalBytes: null },
            {
                filePath: '/downloads/gone.mp4',
                id: 3,
                status: 'downloading',
                totalBytes: 100,
            },
            {
                filePath: '/downloads/done.mp4',
                id: 4,
                status: 'completed',
                totalBytes: 100,
            },
            // Cut off too, then started again by hand while the disk woke.
            { filePath: null, id: 5, status: 'queued', totalBytes: null },
        ];
        const newOne = { ...rows[4], id: 6 };
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => {
                // Asked for by hand while the disk woke.
                if (asked.length > 0 && !rows.includes(newOne)) {
                    rows.push(newOne);
                }
                return {
                    from: jest.fn(() => ({
                        where: async (which: SQL) => rowsAskedFor(rows, which),
                    })),
                };
            }),
            update: jest.fn(() => ({ set })),
        };

        statSyncOverride = () => {
            throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        };
        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn((path: string) =>
                path === '/downloads/cut.mp4' ? 64 : 0
            ),
            removePartialDownloadFile: jest.fn(),
        }));

        let handed: number[];
        try {
            const { resetStaleDownloads } = await import('./download-recovery');
            handed = await resetStaleDownloads((id) => id === 5);
        } finally {
            statSyncOverride = null;
        }

        expect(handed).toEqual([1, 2]);
        // The one whose partial is gone still fails, as before.
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'failed' })
        );
    });

    it('hands over nothing when the pass itself fails', async () => {
        jest.resetModules();
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockRejectedValue(new Error('locked')),
        }));

        try {
            const { resetStaleDownloads } = await import('./download-recovery');
            expect(await resetStaleDownloads()).toEqual([]);
        } finally {
            consoleError.mockRestore();
        }
    });
});
