import { existsSync } from 'node:fs';
import {
    lstat,
    mkdir,
    mkdtemp,
    readFile,
    rename,
    rm,
    writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { DeletableDownload } from './download-file-deletion';
import {
    type SheetDiskDeps,
    redownloadSheetFile,
    removeDownloadFileRequest,
    removeSheetFile,
} from './download-file-sheet';

jest.mock('electron', () => ({ shell: { trashItem: jest.fn() } }));

/**
 * S2-15 (C118 F4 and F5, Hugo, 24 Nov 2026): the film sheet's « Supprimer du
 * disque » — to the recycle bin or for good, nothing erased when the bin
 * refuses — and « Retélécharger » — the old file to the bin, then the queue.
 * Every file lives in a throw-away folder; the « recycle bin » here is a
 * folder of it, never Hugo's.
 */

const FILE_BYTES = 2000;
let folder: string;
let bin: string;

beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'aurora-fiche-disque-'));
    bin = join(folder, 'corbeille');
    await mkdir(bin);
});

afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
});

async function mediaFile(name: string): Promise<string> {
    const path = join(folder, name);
    await writeFile(path, Buffer.alloc(FILE_BYTES, 7));
    return path;
}

function row(
    filePath: string,
    overrides: Partial<DeletableDownload> = {}
): DeletableDownload {
    return {
        id: 4,
        status: 'completed',
        filePath,
        expectedBytes: FILE_BYTES,
        shared: false,
        busy: false,
        ...overrides,
    };
}

/** A recycle bin that takes the file into `bin`, as Windows' would. */
function disk(trash?: SheetDiskDeps['trash']) {
    return {
        lstat,
        unlink: jest.fn(async () => {
            throw new Error('the sheet erased a file it was not told to');
        }),
        removeRow: jest.fn(async () => ({ success: true })),
        trash: jest.fn(
            trash ??
                (async (path: string) => {
                    await rename(path, join(bin, basename(path)));
                })
        ),
        timeoutMs: 200,
    };
}

describe('removeSheetFile — « Supprimer du disque », to the recycle bin', () => {
    it('moves the checked file to the bin, then takes its row out', async () => {
        const path = await mediaFile('Orbite Basse.mp4');
        const deps = disk();

        await expect(
            removeSheetFile(row(path), 4, 'trash', deps)
        ).resolves.toEqual({
            outcome: 'removed',
            mode: 'trash',
            bytes: FILE_BYTES,
        });
        expect(existsSync(path)).toBe(false);
        expect(await readFile(join(bin, 'Orbite Basse.mp4'))).toHaveLength(
            FILE_BYTES
        );
        expect(deps.trash).toHaveBeenCalledWith(path);
        expect(deps.removeRow).toHaveBeenCalledWith(4);
        expect(deps.unlink).not.toHaveBeenCalled();
    });

    it('a bin Windows refuses erases nothing: the file and its row stay', async () => {
        const path = await mediaFile('Haute Marée.mkv');
        const deps = disk(async () => {
            throw new Error('Failed to move item to trash');
        });

        await expect(
            removeSheetFile(row(path), 4, 'trash', deps)
        ).resolves.toEqual({ outcome: 'kept', reason: 'trash-refused' });
        expect(await readFile(path)).toHaveLength(FILE_BYTES);
        expect(deps.unlink).not.toHaveBeenCalled();
        expect(deps.removeRow).not.toHaveBeenCalled();
    });

    it('a bin that says yes but left the file says « refused », and erases nothing', async () => {
        const path = await mediaFile('Été indien.mp4');
        const deps = disk(async () => undefined);

        await expect(
            removeSheetFile(row(path), 4, 'trash', deps)
        ).resolves.toEqual({ outcome: 'kept', reason: 'trash-refused' });
        expect(await readFile(path)).toHaveLength(FILE_BYTES);
        expect(deps.unlink).not.toHaveBeenCalled();
        expect(deps.removeRow).not.toHaveBeenCalled();
    });

    it('a bin that hangs (a lost network drive) gives up and says « timeout »', async () => {
        const path = await mediaFile('Bruine.mp4');
        const deps = disk(() => new Promise<void>(() => undefined));

        await expect(
            removeSheetFile(row(path), 4, 'trash', deps)
        ).resolves.toEqual({ outcome: 'kept', reason: 'timeout' });
        expect(deps.unlink).not.toHaveBeenCalled();
        expect(deps.removeRow).not.toHaveBeenCalled();
    });

    it('passes through every check of « Retirer du disque » first', async () => {
        const path = await mediaFile('Ressac.mp4');
        const deps = disk();

        await expect(
            removeSheetFile(row(path, { shared: true }), 4, 'trash', deps)
        ).resolves.toEqual({ outcome: 'kept', reason: 'shared-path' });
        await expect(
            removeSheetFile(
                row(path, { expectedBytes: FILE_BYTES - 1 }),
                4,
                'trash',
                deps
            )
        ).resolves.toEqual({ outcome: 'kept', reason: 'size-changed' });
        await expect(
            removeSheetFile(undefined, 4, 'trash', deps)
        ).resolves.toEqual({ outcome: 'kept', reason: 'not-found' });
        expect(deps.trash).not.toHaveBeenCalled();
        expect(await readFile(path)).toHaveLength(FILE_BYTES);
    });

    it('a row that cannot go after its file says so (« fichier absent »)', async () => {
        const path = await mediaFile('Marée Basse.mp4');
        const deps = disk();
        deps.removeRow.mockResolvedValueOnce({ success: false });

        await expect(
            removeSheetFile(row(path), 4, 'trash', deps)
        ).resolves.toEqual({
            outcome: 'removed',
            mode: 'trash',
            bytes: FILE_BYTES,
            rowKept: true,
        });
    });
});

describe('removeSheetFile — « Supprimer du disque », for good', () => {
    it('erases the checked file, never through the bin, then takes its row out', async () => {
        const path = await mediaFile('Orbite Basse.mp4');
        const { unlink } =
            jest.requireActual<typeof import('node:fs/promises')>(
                'node:fs/promises'
            );
        const deps = { ...disk(), unlink: jest.fn(unlink) };

        await expect(
            removeSheetFile(row(path), 4, 'permanent', deps)
        ).resolves.toEqual({
            outcome: 'removed',
            mode: 'permanent',
            bytes: FILE_BYTES,
        });
        expect(existsSync(path)).toBe(false);
        expect(existsSync(join(bin, 'Orbite Basse.mp4'))).toBe(false);
        expect(deps.trash).not.toHaveBeenCalled();
        expect(deps.removeRow).toHaveBeenCalledWith(4);
    });
});

describe('redownloadSheetFile — « Retélécharger »', () => {
    it('moves the old file to the bin, keeps the row, then queues the film again', async () => {
        const path = await mediaFile('Orbite Basse.mp4');
        const deps = disk();
        const fileWent = jest.fn();
        const requeue = jest.fn(async () => {
            // The « fichier absent » path only queues a file that is gone.
            expect(existsSync(path)).toBe(false);
            expect(fileWent).toHaveBeenCalled();
            return { success: true };
        });

        await expect(
            redownloadSheetFile(row(path), 4, deps, requeue, fileWent)
        ).resolves.toEqual({ outcome: 'requeued' });
        expect(requeue).toHaveBeenCalledWith(4);
        expect(await readFile(join(bin, 'Orbite Basse.mp4'))).toHaveLength(
            FILE_BYTES
        );
        expect(deps.removeRow).not.toHaveBeenCalled();
        expect(deps.unlink).not.toHaveBeenCalled();
    });

    it('a bin Windows refuses changes nothing: the file stays and nothing is queued', async () => {
        const path = await mediaFile('Haute Marée.mkv');
        const deps = disk(async () => {
            throw new Error('Failed to move item to trash');
        });
        const requeue = jest.fn(async () => ({ success: true }));

        await expect(
            redownloadSheetFile(row(path), 4, deps, requeue)
        ).resolves.toEqual({ outcome: 'kept', reason: 'trash-refused' });
        expect(requeue).not.toHaveBeenCalled();
        expect(await readFile(path)).toHaveLength(FILE_BYTES);
    });

    it('a busy download is never touched', async () => {
        const path = await mediaFile('Bruine.mp4');
        const deps = disk();
        const requeue = jest.fn(async () => ({ success: true }));

        await expect(
            redownloadSheetFile(row(path, { busy: true }), 4, deps, requeue)
        ).resolves.toEqual({ outcome: 'kept', reason: 'busy' });
        expect(deps.trash).not.toHaveBeenCalled();
        expect(requeue).not.toHaveBeenCalled();
    });

    it.each([
        [
            'refuses',
            async () => ({
                success: false,
                error: 'Download folder is unavailable',
            }),
            'Download folder is unavailable',
        ],
        [
            'finds the file again',
            async () => ({ success: true, recovered: true }),
            undefined,
        ],
        [
            'throws',
            async () => {
                throw new Error('Blocked URL');
            },
            'Blocked URL',
        ],
    ])(
        'a queue that %s says « requeue-failed »: the old file stays in the bin',
        async (_what, requeue, error) => {
            const path = await mediaFile('Ressac.mp4');
            const deps = disk();

            await expect(
                redownloadSheetFile(row(path), 4, deps, requeue)
            ).resolves.toEqual({ outcome: 'requeue-failed', error });
            expect(await readFile(join(bin, 'Ressac.mp4'))).toHaveLength(
                FILE_BYTES
            );
        }
    );
});

describe('removeDownloadFileRequest — what the renderer sends', () => {
    it.each([
        ['a non-integer id', 4.5, 'trash', 'not-found'],
        ['a string id', '4', 'trash', 'not-found'],
        ['an unknown mode', 4, 'shred', 'failed'],
        ['no mode', 4, undefined, 'failed'],
    ])('touches nothing for %s', async (_what, id, mode, reason) => {
        await expect(removeDownloadFileRequest(id, mode)).resolves.toEqual({
            outcome: 'kept',
            reason,
        });
    });
});
