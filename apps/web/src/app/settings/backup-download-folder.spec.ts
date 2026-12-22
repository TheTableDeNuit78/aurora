import {
    backupDownloadFolder,
    downloadFolderToOffer,
    sameDownloadFolder,
} from './backup-download-folder';
import { backupFileWithDownloadFolder } from './test-stubs/backup-file.stub';

/** The two bridge calls, as the preload types them. */
function fakeBridge() {
    return {
        downloadsFolderExists: jest.fn<Promise<boolean>, [folder: string]>(
            async () => true
        ),
        downloadsGetDefaultFolder: jest.fn<Promise<string>, []>(
            async () => 'C:\\Users\\hugo\\Downloads'
        ),
    };
}

/**
 * Texts given as a backup file that yield no download folder: none, empty,
 * blank or not a string, or not a backup at all.
 */
const NO_FOLDER: Array<[string, string]> = [
    ['no folder', backupFileWithDownloadFolder(undefined)],
    ['an empty folder', backupFileWithDownloadFolder('')],
    ['blanks', backupFileWithDownloadFolder('   ')],
    ['a number', backupFileWithDownloadFolder(42)],
    ['no settings', '{}'],
    ['an array', '[]'],
    ['null', 'null'],
    ['text that is not JSON', 'pas du json'],
    ['settings without values', JSON.stringify({ settings: { epgUrls: [] } })],
];

describe('backupDownloadFolder', () => {
    it('reads the download folder a backup file carries, as written', () => {
        expect(
            backupDownloadFolder(backupFileWithDownloadFolder('C:\\Films'))
        ).toBe('C:\\Films');
        expect(
            backupDownloadFolder(backupFileWithDownloadFolder('D:/Films/'))
        ).toBe('D:/Films/');
        expect(
            backupDownloadFolder(backupFileWithDownloadFolder(' C:\\Films '))
        ).toBe(' C:\\Films ');
    });

    it.each(NO_FOLDER)('reads nothing from %s', (_case, json) => {
        expect(backupDownloadFolder(json)).toBeNull();
    });
});

describe('sameDownloadFolder', () => {
    it('sees a drive folder written otherwise as the same, root kept', () => {
        expect(sameDownloadFolder('C:\\Films', 'c:/films/')).toBe(true);
        expect(sameDownloadFolder('C:\\', 'c:/')).toBe(true);
        expect(sameDownloadFolder('C:\\Films', 'C:\\Films2')).toBe(false);
        // `c:` alone is the current folder of drive C, not its root.
        expect(sameDownloadFolder('c:\\', 'c:')).toBe(false);
        expect(sameDownloadFolder('C:\\Films', 'C:\\Films\\\\')).toBe(true);
        expect(sameDownloadFolder('C:\\Vidéos', 'c:\\VIDÉOS')).toBe(true);
    });

    it('keeps the case of a POSIX folder, root kept', () => {
        expect(
            sameDownloadFolder('/home/hugo/Films/', '/home/hugo/Films')
        ).toBe(true);
        expect(sameDownloadFolder('/home/hugo/Films', '/home/hugo/films')).toBe(
            false
        );
        expect(sameDownloadFolder('/', '')).toBe(false);
        expect(
            sameDownloadFolder('/home/hugo/Films//', '/home/hugo/Films')
        ).toBe(true);
    });

    it('sees the same folder written with ., .., doubled separators or blanks, as the main resolves it', () => {
        expect(sameDownloadFolder('C:\\Films\\.', 'C:\\Films')).toBe(true);
        expect(sameDownloadFolder('C:\\Series\\..\\Films', 'C:\\Films')).toBe(
            true
        );
        expect(sameDownloadFolder('C:\\\\Films', 'C:\\Films')).toBe(true);
        expect(sameDownloadFolder('C:\\Films ', 'C:\\Films')).toBe(true);
        expect(sameDownloadFolder(' C:\\Films', 'C:\\Films')).toBe(true);
        expect(
            sameDownloadFolder(' /home/hugo/Films ', '/home/hugo/Films')
        ).toBe(true);
        expect(
            sameDownloadFolder('/home/hugo/Series/../Films', '/home/hugo/Films')
        ).toBe(true);
        expect(sameDownloadFolder('/..', '/')).toBe(true);
        expect(sameDownloadFolder('C:\\..', 'C:\\')).toBe(true);
        expect(
            sameDownloadFolder('/home/hugo/./Films', '/home/hugo/Films')
        ).toBe(true);
        expect(
            sameDownloadFolder('/home/hugo//Films', '/home/hugo/Films')
        ).toBe(true);
        expect(sameDownloadFolder('C:\\Films\\..\\Films2', 'C:\\Films')).toBe(
            false
        );
    });
});

describe('downloadFolderToOffer', () => {
    it('offers the file folder when it is on this PC and not the current one', async () => {
        const bridge = fakeBridge();

        await expect(
            downloadFolderToOffer(
                backupFileWithDownloadFolder('C:\\Films'),
                bridge
            )
        ).resolves.toBe('C:\\Films');
        expect(bridge.downloadsFolderExists).toHaveBeenCalledWith('C:\\Films');
    });

    it('offers nothing when this PC lacks the folder or cannot say', async () => {
        const missing = fakeBridge();
        missing.downloadsFolderExists.mockResolvedValue(false);
        // Anything but `true`: a doubt, this PC's folder stays.
        const unclear = fakeBridge();
        unclear.downloadsFolderExists.mockResolvedValue(
            undefined as unknown as boolean
        );
        const failing = fakeBridge();
        failing.downloadsFolderExists.mockRejectedValue(
            new Error('IPC rejects the folder check')
        );
        const truthy = fakeBridge();
        truthy.downloadsFolderExists.mockResolvedValue(
            'true' as unknown as boolean
        );
        const throwing = fakeBridge();
        throwing.downloadsFolderExists.mockImplementation(() => {
            throw new Error('IPC throws on the folder check');
        });

        await expect(
            Promise.all(
                [missing, unclear, failing, truthy, throwing].map((bridge) =>
                    downloadFolderToOffer(
                        backupFileWithDownloadFolder('C:\\Films'),
                        bridge
                    )
                )
            )
        ).resolves.toEqual([null, null, null, null, null]);
    });

    it('offers nothing when downloads already go there, or that is unknown', async () => {
        const same = fakeBridge();
        same.downloadsGetDefaultFolder.mockResolvedValue('c:\\films\\');
        const failing = fakeBridge();
        failing.downloadsGetDefaultFolder.mockRejectedValue(
            new Error('IPC rejects the current folder')
        );
        const throwing = fakeBridge();
        throwing.downloadsGetDefaultFolder.mockImplementation(() => {
            throw new Error('IPC throws on the current folder');
        });
        const unanswered = fakeBridge();
        unanswered.downloadsGetDefaultFolder.mockResolvedValue(
            undefined as unknown as string
        );

        await expect(
            Promise.all(
                [same, failing, throwing, unanswered].map((bridge) =>
                    downloadFolderToOffer(
                        backupFileWithDownloadFolder('C:\\Films'),
                        bridge
                    )
                )
            )
        ).resolves.toEqual([null, null, null, null]);
    });

    it('offers nothing without the bridge or one of its two calls (web version, older preload)', async () => {
        const { downloadsGetDefaultFolder } = fakeBridge();

        await expect(
            downloadFolderToOffer(
                backupFileWithDownloadFolder('C:\\Films'),
                undefined
            )
        ).resolves.toBeNull();
        await expect(
            downloadFolderToOffer(backupFileWithDownloadFolder('C:\\Films'), {
                downloadsGetDefaultFolder,
            })
        ).resolves.toBeNull();
        const { downloadsFolderExists } = fakeBridge();
        await expect(
            downloadFolderToOffer(backupFileWithDownloadFolder('C:\\Films'), {
                downloadsFolderExists,
            })
        ).resolves.toBeNull();
    });

    it.each(NO_FOLDER)('never calls the bridge for %s', async (_case, json) => {
        const bridge = fakeBridge();
        await expect(downloadFolderToOffer(json, bridge)).resolves.toBeNull();
        expect(bridge.downloadsFolderExists).not.toHaveBeenCalled();
        expect(bridge.downloadsGetDefaultFolder).not.toHaveBeenCalled();
    });

    it('asks this PC again on each call, never a remembered answer', async () => {
        const bridge = fakeBridge();
        bridge.downloadsFolderExists.mockResolvedValueOnce(false);
        const file = backupFileWithDownloadFolder('C:\\Films');
        await expect(downloadFolderToOffer(file, bridge)).resolves.toBeNull();
        await expect(downloadFolderToOffer(file, bridge)).resolves.toBe(
            'C:\\Films'
        );
        await expect(downloadFolderToOffer(file, bridge)).resolves.toBe(
            'C:\\Films'
        );
        expect(bridge.downloadsFolderExists).toHaveBeenCalledTimes(3);
        expect(bridge.downloadsGetDefaultFolder).toHaveBeenCalledTimes(2);
        bridge.downloadsGetDefaultFolder.mockResolvedValueOnce('c:\\films');
        await expect(downloadFolderToOffer(file, bridge)).resolves.toBeNull();
    });
});
