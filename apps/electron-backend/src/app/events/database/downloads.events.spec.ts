import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    createDownloadRow,
    getHandler,
    mockBroadcastDownloadUpdate,
    mockDownloadRow,
    mockGetDatabase,
    mockRemoveDownloadFromRuntime,
    mockIsDownloadCommitting,
    mockHasRuntimeDownload,
    mockPrepareArchiveRemoval,
    mockRemoveJournaledPartial,
    mockArchiveProofs,
    mockVerifiedArchiveSize,
    mockRecordArchiveCleanupPath,
    mockRemovePartialDownloadFile,
    mockTerminalRows,
    setupDownloadsEventsHarness,
} from './downloads.test-helpers';

describe('downloads events: partial-file cleanup', () => {
    beforeEach(async () => {
        await setupDownloadsEventsHarness();
    });

    it.each(['remove', 'clear'])(
        'returns a recoverable path and retains the row on %s',
        async (action) => {
            const { ArchiveRecoveryRequiredError } =
                await import('./download-catchup-capture');
            const row = {
                ...createDownloadRow('failed'),
                contentType: 'catchup',
            };
            const { deleteWhere } =
                action === 'remove'
                    ? mockDownloadRow(row)
                    : mockTerminalRows([row]);
            const recoveryPath = '/downloads/.iptvnator-cleanup-test/entry';
            mockRemoveJournaledPartial.mockImplementation(() => {
                throw new ArchiveRecoveryRequiredError(recoveryPath);
            });
            const consoleError = jest
                .spyOn(console, 'error')
                .mockImplementation(() => undefined);
            try {
                const result =
                    action === 'remove'
                        ? await getHandler('DOWNLOADS_REMOVE')(null, 42)
                        : await getHandler('DOWNLOADS_CLEAR_COMPLETED')(null);
                expect(result).toMatchObject({ success: false, recoveryPath });
                expect(deleteWhere).not.toHaveBeenCalled();
                expect(mockRemoveDownloadFromRuntime).not.toHaveBeenCalled();
            } finally {
                consoleError.mockRestore();
            }
        }
    );

    it('waits for active archive cancellation before reading or deleting the row', async () => {
        const { db, deleteWhere } = mockDownloadRow(
            createDownloadRow('canceled')
        );
        let release!: (ready: boolean) => void;
        mockPrepareArchiveRemoval.mockReturnValue(
            new Promise<boolean>((resolve) => {
                release = resolve;
            })
        );
        const remove = getHandler('DOWNLOADS_REMOVE')(null, 42);
        expect(db.select).not.toHaveBeenCalled();
        expect(deleteWhere).not.toHaveBeenCalled();
        release(true);
        await expect(remove).resolves.toEqual({ success: true });
    });

    it('rejects Remove before reading storage when completion already owns the task', async () => {
        const { db, deleteWhere } = mockDownloadRow(
            createDownloadRow('downloading')
        );
        mockPrepareArchiveRemoval.mockResolvedValue(false);
        await expect(
            getHandler('DOWNLOADS_REMOVE')(null, 42)
        ).resolves.toMatchObject({ success: false });
        expect(db.select).not.toHaveBeenCalled();
        expect(deleteWhere).not.toHaveBeenCalled();
    });

    it('keeps a new archive attempt that starts while Remove reads storage', async () => {
        const { deleteWhere } = mockDownloadRow({
            ...createDownloadRow('failed'),
            contentType: 'catchup',
        });
        mockHasRuntimeDownload.mockReturnValue(true);
        await expect(
            getHandler('DOWNLOADS_REMOVE')(null, 42)
        ).resolves.toMatchObject({ success: false });
        expect(mockRemoveJournaledPartial).not.toHaveBeenCalled();
        expect(deleteWhere).not.toHaveBeenCalled();
    });

    it('preserves completed archive media when removing its library row', async () => {
        mockDownloadRow({
            ...createDownloadRow('completed'),
            contentType: 'catchup',
        });
        await expect(getHandler('DOWNLOADS_REMOVE')(null, 42)).resolves.toEqual(
            { success: true }
        );
        expect(mockRemoveJournaledPartial).toHaveBeenCalledWith(
            '/downloads/resume.mp4',
            undefined,
            expect.any(Function),
            false
        );
    });

    it.each([false, true])(
        'retries settled archive cleanup despite a failed cancellation status write (locked=%s)',
        async (locked) => {
            const { deleteWhere } = mockDownloadRow({
                ...createDownloadRow('downloading'),
                contentType: 'catchup',
            });
            const proof = {
                version: 1,
                phase: 'transfer',
                partialCleanupPath: '/downloads/.iptvnator-cleanup-test/entry',
            };
            mockArchiveProofs.mockResolvedValue(new Map([[42, proof]]));
            if (locked)
                mockRemoveJournaledPartial.mockImplementation(() => {
                    throw new Error('EACCES');
                });
            await expect(
                getHandler('DOWNLOADS_REMOVE')(null, 42)
            ).resolves.toMatchObject({ success: !locked });
            expect(mockRemoveJournaledPartial).toHaveBeenCalledWith(
                '/downloads/resume.mp4',
                proof,
                expect.any(Function),
                true
            );
            if (locked) expect(deleteWhere).not.toHaveBeenCalled();
            else expect(deleteWhere).toHaveBeenCalled();
        }
    );

    it.each(['remove', 'clear'])(
        'preserves a proven completed archive after failed status writes on %s',
        async (action) => {
            const proof = { version: 1, phase: 'finalization', size: 188 };
            const id = action === 'remove' ? 42 : 1;
            const row = {
                ...createDownloadRow(
                    action === 'remove' ? 'downloading' : 'failed'
                ),
                contentType: 'catchup',
            };
            if (action === 'remove') mockDownloadRow(row);
            else mockTerminalRows([row]);
            mockArchiveProofs.mockResolvedValue(new Map([[id, proof]]));
            mockVerifiedArchiveSize.mockReturnValue(188);
            const result =
                action === 'remove'
                    ? getHandler('DOWNLOADS_REMOVE')(null, id)
                    : getHandler('DOWNLOADS_CLEAR_COMPLETED')(null);
            await expect(result).resolves.toEqual({ success: true });
            expect(mockVerifiedArchiveSize).toHaveBeenCalledWith(
                row.filePath,
                proof
            );
            expect(mockRemoveJournaledPartial).toHaveBeenCalledWith(
                row.filePath,
                proof,
                expect.any(Function),
                false
            );
        }
    );

    it('keeps a committing archive row and journal intact on Remove', async () => {
        const { deleteWhere } = mockDownloadRow(
            createDownloadRow('downloading')
        );
        mockIsDownloadCommitting.mockReturnValue(true);
        await expect(getHandler('DOWNLOADS_REMOVE')(null, 42)).resolves.toEqual(
            {
                success: false,
                error: 'Download is completing; try again shortly',
            }
        );
        expect(mockRemovePartialDownloadFile).not.toHaveBeenCalled();
        expect(mockRemoveDownloadFromRuntime).not.toHaveBeenCalled();
        expect(deleteWhere).not.toHaveBeenCalled();
    });

    it('skips completion commits when clearing terminal rows', async () => {
        const { deleteWhere } = mockTerminalRows([
            createDownloadRow('completed'),
        ]);
        mockHasRuntimeDownload.mockReturnValue(true);
        await expect(
            getHandler('DOWNLOADS_CLEAR_COMPLETED')(null)
        ).resolves.toEqual({ success: true });
        expect(mockRemovePartialDownloadFile).not.toHaveBeenCalled();
        expect(deleteWhere).not.toHaveBeenCalled();
    });

    it('routes archive Remove through durable cleanup instead of pathname unlink', async () => {
        const { deleteWhere } = mockDownloadRow({
            ...createDownloadRow('failed'),
            contentType: 'catchup',
        });
        const proof = { version: 1, phase: 'transfer' };
        mockRemoveJournaledPartial.mockImplementation((_path, _proof, record) =>
            record('/downloads/.iptvnator-cleanup-test/entry', 'partial')
        );
        mockArchiveProofs.mockResolvedValue(new Map([[42, proof]]));
        await expect(getHandler('DOWNLOADS_REMOVE')(null, 42)).resolves.toEqual(
            { success: true }
        );
        expect(mockRemoveJournaledPartial).toHaveBeenCalledWith(
            '/downloads/resume.mp4',
            proof,
            expect.any(Function),
            true
        );
        expect(mockRemovePartialDownloadFile).not.toHaveBeenCalled();
        expect(mockRecordArchiveCleanupPath).toHaveBeenCalledWith(
            expect.anything(),
            42,
            proof,
            '/downloads/.iptvnator-cleanup-test/entry',
            'partial'
        );
        expect(deleteWhere).toHaveBeenCalled();
    });

    it('routes archive Clear completed through durable cleanup', async () => {
        mockTerminalRows([
            { ...createDownloadRow('canceled'), contentType: 'catchup' },
        ]);
        const proof = { version: 1, phase: 'transfer' };
        mockRemoveJournaledPartial.mockImplementation((_path, _proof, record) =>
            record('/downloads/.iptvnator-cleanup-test/entry', 'partial')
        );
        mockArchiveProofs.mockResolvedValue(new Map([[1, proof]]));
        await expect(
            getHandler('DOWNLOADS_CLEAR_COMPLETED')(null)
        ).resolves.toEqual({ success: true });
        expect(mockRemoveJournaledPartial).toHaveBeenCalledWith(
            '/downloads/resume.mp4',
            proof,
            expect.any(Function),
            true
        );
        expect(mockRecordArchiveCleanupPath).toHaveBeenCalledWith(
            expect.anything(),
            1,
            proof,
            '/downloads/.iptvnator-cleanup-test/entry',
            'partial'
        );
        expect(mockRemovePartialDownloadFile).not.toHaveBeenCalled();
    });

    it('removes queued resumed partial files before deleting the row', async () => {
        const { deleteWhere } = mockDownloadRow(createDownloadRow('queued'));

        await expect(getHandler('DOWNLOADS_REMOVE')(null, 42)).resolves.toEqual(
            {
                success: true,
            }
        );

        expect(mockRemoveDownloadFromRuntime).toHaveBeenCalledWith(42);
        expect(mockRemovePartialDownloadFile).toHaveBeenCalledWith(
            '/downloads/resume.mp4'
        );
        expect(
            mockRemovePartialDownloadFile.mock.invocationCallOrder[0]
        ).toBeLessThan(
            mockRemoveDownloadFromRuntime.mock.invocationCallOrder[0]
        );
        expect(
            mockRemovePartialDownloadFile.mock.invocationCallOrder[0]
        ).toBeLessThan(deleteWhere.mock.invocationCallOrder[0]);
        expect(mockBroadcastDownloadUpdate).toHaveBeenCalledTimes(1);
    });

    it('removes completed partial files before deleting the row', async () => {
        const { deleteWhere } = mockDownloadRow(createDownloadRow('completed'));

        await expect(getHandler('DOWNLOADS_REMOVE')(null, 42)).resolves.toEqual(
            {
                success: true,
            }
        );

        expect(mockRemovePartialDownloadFile).toHaveBeenCalledWith(
            '/downloads/resume.mp4'
        );
        expect(
            mockRemovePartialDownloadFile.mock.invocationCallOrder[0]
        ).toBeLessThan(deleteWhere.mock.invocationCallOrder[0]);
    });

    it('keeps the queued runtime entry and row when partial cleanup fails', async () => {
        const cleanupError = new Error('permission denied');
        const { deleteWhere } = mockDownloadRow(createDownloadRow('queued'));
        mockRemovePartialDownloadFile.mockImplementation(() => {
            throw cleanupError;
        });
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const consoleLog = jest
            .spyOn(console, 'log')
            .mockImplementation(() => undefined);

        try {
            // The row and its .part must survive, but the renderer gets a
            // structured failure it can surface instead of an IPC rejection.
            await expect(
                getHandler('DOWNLOADS_REMOVE')(null, 42)
            ).resolves.toEqual({
                error: 'Could not delete the partial file',
                success: false,
            });
        } finally {
            consoleError.mockRestore();
            consoleLog.mockRestore();
        }

        expect(deleteWhere).not.toHaveBeenCalled();
        expect(mockRemoveDownloadFromRuntime).not.toHaveBeenCalled();
    });

    it('removes completed, failed, and canceled partial files before clearing terminal downloads', async () => {
        const { deleteWhere } = mockTerminalRows([
            { filePath: '/downloads/done.mp4', status: 'completed' },
            { filePath: '/downloads/failed.mp4', status: 'failed' },
            { filePath: '/downloads/canceled.mp4', status: 'canceled' },
        ]);

        await expect(
            getHandler('DOWNLOADS_CLEAR_COMPLETED')(null)
        ).resolves.toEqual({ success: true });

        expect(mockRemovePartialDownloadFile).toHaveBeenCalledTimes(3);
        expect(mockRemovePartialDownloadFile).toHaveBeenNthCalledWith(
            1,
            '/downloads/done.mp4'
        );
        expect(mockRemovePartialDownloadFile).toHaveBeenNthCalledWith(
            2,
            '/downloads/failed.mp4'
        );
        expect(mockRemovePartialDownloadFile).toHaveBeenNthCalledWith(
            3,
            '/downloads/canceled.mp4'
        );
        expect(
            mockRemovePartialDownloadFile.mock.invocationCallOrder[0]
        ).toBeLessThan(deleteWhere.mock.invocationCallOrder[0]);
        expect(mockBroadcastDownloadUpdate).toHaveBeenCalledTimes(1);
    });

    it('retains only downloads whose partial cleanup fails when clearing terminal downloads', async () => {
        const cleanupError = new Error('permission denied');
        const { deleteWhere } = mockTerminalRows([
            { filePath: '/downloads/done.mp4', status: 'completed' },
            { filePath: '/downloads/failed.mp4', status: 'failed' },
        ]);
        mockRemovePartialDownloadFile.mockImplementation((filePath) => {
            if (filePath !== '/downloads/failed.mp4') {
                return;
            }
            throw cleanupError;
        });
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        try {
            await expect(
                getHandler('DOWNLOADS_CLEAR_COMPLETED')(null)
            ).resolves.toEqual({ success: true });
        } finally {
            consoleError.mockRestore();
        }

        expect(deleteWhere).toHaveBeenCalledTimes(1);
        expect(mockBroadcastDownloadUpdate).toHaveBeenCalledTimes(1);
    });

    it('removes the row once a previously locked partial becomes deletable', async () => {
        const { deleteWhere } = mockDownloadRow(createDownloadRow('paused'));
        mockRemovePartialDownloadFile
            .mockImplementationOnce(() => {
                throw new Error('EPERM: locked');
            })
            .mockImplementation(() => true);
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const consoleLog = jest
            .spyOn(console, 'log')
            .mockImplementation(() => undefined);

        try {
            await expect(
                getHandler('DOWNLOADS_REMOVE')(null, 42)
            ).resolves.toEqual({
                error: 'Could not delete the partial file',
                success: false,
            });
            expect(deleteWhere).not.toHaveBeenCalled();

            // Retry after the lock is released: cleanup and delete succeed.
            await expect(
                getHandler('DOWNLOADS_REMOVE')(null, 42)
            ).resolves.toEqual({ success: true });
        } finally {
            consoleError.mockRestore();
            consoleLog.mockRestore();
        }

        expect(mockRemovePartialDownloadFile).toHaveBeenCalledTimes(2);
        expect(deleteWhere).toHaveBeenCalledTimes(1);
    });
});

// 3R-SAUVEGARDE-DOSSIER-TELECHARGEMENT (Hugo, 7 Dec 2026 at 03:14): a backup
// file's `downloadFolder` setting is restored only when it is a folder on this
// PC — only the setting: downloads still go to the folder the main authorized.
describe('downloads events: a backup download folder on this PC', () => {
    let root = '';

    beforeEach(async () => {
        await setupDownloadsEventsHarness();
        root = await mkdtemp(join(tmpdir(), 'backup-download-folder-'));
    });

    afterEach(async () => {
        if (root) await rm(root, { recursive: true, force: true });
        root = '';
    });

    it('says true only for a folder that exists, false for anything else', async () => {
        const handler = getHandler('DOWNLOADS_FOLDER_EXISTS');
        const existingFolder = join(root, 'Films');
        const missingFolder = join(root, 'Absent');
        const aFile = join(root, 'film.mp4');
        await mkdir(existingFolder);
        await writeFile(aFile, 'image');

        expect(await handler(null, existingFolder)).toBe(true);
        expect(await handler(null, missingFolder)).toBe(false);
        expect(await handler(null, aFile)).toBe(false);
        expect(await handler(null, '')).toBe(false);
        expect(await handler(null, 42)).toBe(false);
        expect(await handler(null, Buffer.from(existingFolder))).toBe(false);
    });

    it('refuses a path without its drive letter, even to a folder that exists', async () => {
        const handler = getHandler('DOWNLOADS_FOLDER_EXISTS');
        const existingFolder = join(root, 'Films');
        await mkdir(existingFolder);
        // `\Users\…\Films` (drive letter dropped) reaches the same folder
        // through the current drive: path.isAbsolute takes it, the probe must
        // not.
        const withoutDrive = existingFolder.slice(2);
        // The premise: this path really reaches the folder, so `false` can only
        // come from the probe's refusal.
        expect((await stat(withoutDrive)).isDirectory()).toBe(true);

        expect(await handler(null, withoutDrive)).toBe(false);
    });

    it('answers both callers when the same folder is asked twice at once', async () => {
        const handler = getHandler('DOWNLOADS_FOLDER_EXISTS');
        const existingFolder = join(root, 'Films');
        await mkdir(existingFolder);

        const answers = await Promise.all([
            handler(null, existingFolder),
            handler(null, existingFolder),
        ]);
        expect(answers).toEqual([true, true]);
    });

    it('takes nothing but the folder from the renderer', async () => {
        const handler = getHandler('DOWNLOADS_FOLDER_EXISTS');
        const existingFolder = join(root, 'Films');
        await mkdir(existingFolder);
        // The probe takes a `stat` and a delay of its own, for its tests: none
        // of them crosses the channel.
        const fakeStat = jest.fn(async () => ({ isDirectory: () => false }));
        expect(await handler(null, existingFolder, { stat: fakeStat })).toBe(
            true
        );
        expect(fakeStat).not.toHaveBeenCalled();
    });

    it('never authorizes the folder it finds', async () => {
        // The fake Electron's folders go under this test's folder: a wrong
        // authorization would write there, never elsewhere on the disk.
        const { app } = jest.requireMock('electron') as {
            app: { getPath: jest.Mock<string, [string]> };
        };
        app.getPath.mockImplementation((name) => join(root, name));
        const existingFolder = join(root, 'Films');
        await mkdir(existingFolder);
        const preferred = getHandler('DOWNLOADS_GET_DEFAULT_FOLDER');
        const before = await preferred(null);
        expect(before).toBe(join(root, 'downloads'));
        expect(before).not.toBe(existingFolder);

        const exists = getHandler('DOWNLOADS_FOLDER_EXISTS');
        expect(await exists(null, existingFolder)).toBe(true);
        expect(await preferred(null)).toBe(before);
        await expect(
            stat(
                join(root, 'userData', 'download-directory-authorization.json')
            )
        ).rejects.toMatchObject({ code: 'ENOENT' });
    });
});

// Idea 132: the page asks, and resumes only what fits again.
describe('downloads events: the room on the disk', () => {
    let root = '';

    beforeEach(async () => {
        await setupDownloadsEventsHarness();
        root = await mkdtemp(join(tmpdir(), 'download-disk-space-'));
    });

    afterEach(async () => {
        if (root) await rm(root, { recursive: true, force: true });
        root = '';
    });

    it('answers the free bytes and the waiting rows whose own disk has room again, in queue order', async () => {
        const { app } = jest.requireMock('electron') as {
            app: { getPath: jest.Mock<string, [string]> };
        };
        app.getPath.mockImplementation((name) => join(root, name));
        await mkdir(join(root, 'downloads'));
        const row = (id: number, needed: number, filePath: string | null) => ({
            errorMessage: `DOWNLOAD_WAITS_FOR_SPACE (${needed}): Free some`,
            filePath,
            id,
            status: 'paused',
        });
        const orderBy = jest.fn(async () => [
            row(7, 1, null),
            row(3, 1, join(root, 'begun.mp4')),
            row(4, Number.MAX_SAFE_INTEGER, null),
            // Its disk is unplugged: it cannot tell, the film goes on waiting.
            row(5, 1, join(root, 'gone', 'film.mp4')),
            { ...row(6, 1, null), errorMessage: null },
        ]);
        mockGetDatabase.mockResolvedValue({
            select: () => ({ from: () => ({ where: () => ({ orderBy }) }) }),
        });

        const answer = (await getHandler('DOWNLOADS_DISK_SPACE')(null)) as {
            freeBytes: number;
            ready: number[];
        };
        expect(answer.freeBytes).toBeGreaterThan(0);
        expect(answer.ready).toEqual([7, 3]);

        // No folder there: the page says nothing rather than something wrong.
        await rm(join(root, 'downloads'), { recursive: true });
        await expect(getHandler('DOWNLOADS_DISK_SPACE')(null)).resolves.toEqual(
            { freeBytes: null, ready: [3] }
        );
    });
});

// 3R-SAUVEGARDE-DOSSIER-CHOISIR (Hugo, 7 Dec 2026 at 03:14): after a restore,
// « Choose this folder » opens the native dialog on the backup's folder — only
// a starting point, and only a folder on this PC. The dialog here always
// cancels: an accepted one would write the choice under '/user-data'.
describe('downloads events: the folder dialog opens on a backup folder', () => {
    let root = '';

    beforeEach(async () => {
        await setupDownloadsEventsHarness();
        root = await mkdtemp(join(tmpdir(), 'aurora-choisir-'));
    });

    afterEach(async () => {
        if (root) await rm(root, { recursive: true, force: true });
        root = '';
    });

    /** The harness's fake dialog, the one downloads.events calls. */
    async function cancellingDialog() {
        const { dialog } = await import('electron');
        const showOpenDialog = jest.mocked(dialog.showOpenDialog);
        showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
        return showOpenDialog;
    }

    it('opens on a folder that exists on this PC', async () => {
        const films = join(root, 'Films');
        await mkdir(films);
        const showOpenDialog = await cancellingDialog();

        await expect(
            getHandler('DOWNLOADS_SELECT_FOLDER')(null, films)
        ).resolves.toBeNull();
        expect(showOpenDialog).toHaveBeenLastCalledWith(
            expect.objectContaining({
                defaultPath: films,
                properties: ['openDirectory', 'createDirectory'],
            })
        );
    });

    it('opens on a folder written with / as Windows writes it', async () => {
        const films = join(root, 'Films');
        await mkdir(films);
        const showOpenDialog = await cancellingDialog();

        await expect(
            getHandler('DOWNLOADS_SELECT_FOLDER')(
                null,
                films.split('\\').join('/')
            )
        ).resolves.toBeNull();
        expect(showOpenDialog).toHaveBeenLastCalledWith(
            expect.objectContaining({ defaultPath: films })
        );
    });

    it.each<[string, (dir: string) => Promise<unknown>]>([
        ['no start', async () => undefined],
        ['a folder that does not exist', async (dir) => join(dir, 'Absent')],
        ['a network share', async () => '\\\\NAS\\Films'],
        ['a name without a path', async () => 'Films'],
        ['an empty text', async () => ''],
        ['a number', async () => 42],
        [
            'a file that exists',
            async (dir) => {
                const aFile = join(dir, 'film.mkv');
                await writeFile(aFile, '');
                expect((await stat(aFile)).isFile()).toBe(true);
                return aFile;
            },
        ],
        [
            'a folder that exists, named without its drive letter',
            async (dir) => {
                const films = join(dir, 'Films');
                await mkdir(films);
                // As in « refuses a path without its drive letter ».
                const withoutDrive = films.slice(2);
                expect((await stat(withoutDrive)).isDirectory()).toBe(true);
                return withoutDrive;
            },
        ],
    ])(
        'opens on the system Downloads folder for %s',
        async (_name, makeStart) => {
            const start = await makeStart(root);
            const showOpenDialog = await cancellingDialog();

            await expect(
                getHandler('DOWNLOADS_SELECT_FOLDER')(null, start)
            ).resolves.toBeNull();
            expect(showOpenDialog).toHaveBeenLastCalledWith(
                expect.objectContaining({ defaultPath: '/downloads' })
            );
            expect(showOpenDialog).toHaveBeenCalledTimes(1);
        }
    );

    it('opens on the Downloads folder when called without one after a backup folder', async () => {
        const films = join(root, 'Films');
        await mkdir(films);
        const showOpenDialog = await cancellingDialog();
        const handler = getHandler('DOWNLOADS_SELECT_FOLDER');

        await expect(handler(null, films)).resolves.toBeNull();
        await expect(handler(null, undefined)).resolves.toBeNull();
        expect(showOpenDialog).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({ defaultPath: films })
        );
        expect(showOpenDialog).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ defaultPath: '/downloads' })
        );
        expect(showOpenDialog).toHaveBeenCalledTimes(2);
    });
});
