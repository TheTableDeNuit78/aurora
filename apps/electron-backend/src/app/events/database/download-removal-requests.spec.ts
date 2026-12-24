import {
    createDownloadRow,
    getHandler,
    mockBroadcastDownloadUpdate,
    mockDownloadRow,
    mockLstat,
    mockLstatSync,
    mockRemoveDownloadFromRuntime,
    mockRemovePartialDownloadFile,
    mockTerminalRows,
    setupDownloadsEventsHarness,
} from './downloads.test-helpers';

/** `lstatSync` sees these paths as real files on the disk. */
function filesOnDisk(...paths: string[]): void {
    mockLstatSync.mockImplementation((path: string) => {
        if (!paths.includes(path)) {
            throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        }
        return { isFile: () => true, isSymbolicLink: () => false };
    });
}

// C214 a (Hugo, 29 Nov 2026 at 20:41): a finished download stays in « Sur le
// disque » while its file is there; only « Retirer du disque » takes it out.
// « Effacer les échoués » clears every row at once, so the main skips them;
// one row's removal keeps its contract (the page asks it only for a row that
// is no file on the disk: `downloads.component.spec.ts`).
describe('downloads events: « Effacer les échoués » never takes a file on the disk', () => {
    beforeEach(async () => {
        await setupDownloadsEventsHarness();
    });

    it('removes one row when asked, its file left where it is', async () => {
        const { deleteWhere } = mockDownloadRow(createDownloadRow('completed'));
        filesOnDisk('/downloads/resume.mp4');

        await expect(getHandler('DOWNLOADS_REMOVE')(null, 42)).resolves.toEqual(
            { success: true }
        );
        expect(mockRemoveDownloadFromRuntime).toHaveBeenCalledWith(42);
        expect(deleteWhere).toHaveBeenCalledTimes(1);
    });

    it('removes the row of a finished file that left the disk', async () => {
        const { deleteWhere } = mockDownloadRow(createDownloadRow('completed'));
        filesOnDisk();

        await expect(getHandler('DOWNLOADS_REMOVE')(null, 42)).resolves.toEqual(
            { success: true }
        );
        expect(deleteWhere).toHaveBeenCalledTimes(1);
    });

    it.each(['failed', 'canceled', 'paused', 'queued'])(
        'still removes a %s download whose piece is on the disk',
        async (status) => {
            const { deleteWhere } = mockDownloadRow(createDownloadRow(status));
            filesOnDisk('/downloads/resume.mp4');

            await expect(
                getHandler('DOWNLOADS_REMOVE')(null, 42)
            ).resolves.toEqual({ success: true });
            expect(deleteWhere).toHaveBeenCalledTimes(1);
        }
    );

    it('« Effacer les échoués » keeps every finished file on the disk', async () => {
        const { deleteWhere } = mockTerminalRows([
            { filePath: '/downloads/done.mp4', status: 'completed' },
            { filePath: '/downloads/also-done.mkv', status: 'completed' },
        ]);
        filesOnDisk('/downloads/done.mp4', '/downloads/also-done.mkv');

        await expect(
            getHandler('DOWNLOADS_CLEAR_COMPLETED')(null)
        ).resolves.toEqual({ success: true });

        expect(mockRemovePartialDownloadFile).not.toHaveBeenCalled();
        expect(deleteWhere).not.toHaveBeenCalled();
        expect(mockBroadcastDownloadUpdate).not.toHaveBeenCalled();
    });

    it('« Effacer les échoués » clears the failed, the canceled and the files gone', async () => {
        const { deleteWhere } = mockTerminalRows([
            { filePath: '/downloads/done.mp4', status: 'completed' },
            { filePath: '/downloads/gone.mp4', status: 'completed' },
            { filePath: '/downloads/failed.mp4', status: 'failed' },
            { filePath: '/downloads/canceled.mp4', status: 'canceled' },
        ]);
        filesOnDisk('/downloads/done.mp4');

        await expect(
            getHandler('DOWNLOADS_CLEAR_COMPLETED')(null)
        ).resolves.toEqual({ success: true });

        // Each row that goes has its leftover piece cleaned; the file on the
        // disk is never touched.
        expect(mockRemovePartialDownloadFile.mock.calls).toEqual([
            ['/downloads/gone.mp4'],
            ['/downloads/failed.mp4'],
            ['/downloads/canceled.mp4'],
        ]);
        expect(deleteWhere).toHaveBeenCalledTimes(1);
        expect(mockBroadcastDownloadUpdate).toHaveBeenCalledTimes(1);
    });

    // 5-DISQUE-ENDORMI-BLOQUE-LE-MOTEUR-F4: asked in one go, it held the app.
    it.each(['DOWNLOADS_REMOVE', 'DOWNLOADS_CLEAR_COMPLETED'])(
        '%s waits for a disk asleep without holding the app, then reads the row',
        async (channel) => {
            const row = createDownloadRow('failed');
            const { db } =
                channel === 'DOWNLOADS_REMOVE'
                    ? mockDownloadRow(row)
                    : mockTerminalRows([row]);
            let wake!: () => void;
            mockLstat.mockReturnValue(
                new Promise<void>((resolve) => {
                    wake = resolve;
                })
            );

            const answer = getHandler(channel)(null, 42);
            await new Promise((resolve) => setImmediate(resolve));

            // One file at a time, and nothing in one go yet.
            expect(mockLstat.mock.calls).toEqual([['/downloads/resume.mp4']]);
            expect(mockRemovePartialDownloadFile).not.toHaveBeenCalled();
            expect(db.select).toHaveBeenCalledTimes(1);

            wake();
            await expect(answer).resolves.toEqual({ success: true });
            expect(mockLstat).toHaveBeenLastCalledWith(
                '/downloads/resume.mp4.part'
            );
            expect(db.select).toHaveBeenCalledTimes(2);
            expect(mockRemovePartialDownloadFile).toHaveBeenCalledWith(
                '/downloads/resume.mp4'
            );
        }
    );
});
