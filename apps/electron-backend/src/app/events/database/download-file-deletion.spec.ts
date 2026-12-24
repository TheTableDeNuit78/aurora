import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { getTableColumns, type Table } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import {
    lstat,
    mkdir,
    mkdtemp,
    readFile,
    rm,
    unlink,
    writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as schema from '../../database/schema';
import {
    type DeletableDownload,
    type DownloadFileDeletionDeps,
    deleteDownloadFile,
    deleteDownloadFiles,
} from './download-file-deletion';

/**
 * C66 3 B (Hugo, 18 Nov 2026 at 12:55): « Retirer du disque » deletes the
 * chosen files. Every file here lives in a throw-away folder made for the
 * test and removed after it.
 */

const FILE_BYTES = 2000;
let folder: string;

beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'aurora-retirer-du-disque-'));
});

afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
});

async function mediaFile(name: string, bytes = FILE_BYTES): Promise<string> {
    const path = join(folder, name);
    await writeFile(path, Buffer.alloc(bytes, 7));
    return path;
}

function row(
    filePath: string | null,
    overrides: Partial<DeletableDownload> = {}
): DeletableDownload {
    return {
        id: 1,
        status: 'completed',
        filePath,
        expectedBytes: FILE_BYTES,
        shared: false,
        busy: false,
        ...overrides,
    };
}

function realDisk(
    removeRow: DownloadFileDeletionDeps['removeRow'] = jest.fn(async () => ({
        success: true,
    }))
): DownloadFileDeletionDeps & { removeRow: jest.Mock } {
    return { lstat, unlink, removeRow: removeRow as jest.Mock };
}

function errno(code: string): NodeJS.ErrnoException {
    return Object.assign(new Error(code), { code });
}

describe('deleteDownloadFile — one file, every check', () => {
    it('deletes a finished, exclusive media file of the recorded size, then takes its row out', async () => {
        const path = await mediaFile('Orbite Basse.mp4');
        const deps = realDisk(
            jest.fn(async () => {
                // The file goes first, the row after.
                expect(existsSync(path)).toBe(false);
                return { success: true };
            })
        );

        await expect(deleteDownloadFile(row(path), 1, deps)).resolves.toEqual({
            id: 1,
            deleted: true,
            bytes: FILE_BYTES,
        });
        expect(existsSync(path)).toBe(false);
        expect(deps.removeRow).toHaveBeenCalledWith(1);
    });

    it.each([
        [
            'not-finished',
            'a download that did not finish',
            { status: 'failed' },
        ],
        ['not-finished', 'a row without a path', { filePath: null }],
        [
            'busy',
            'a download a retry or a re-download runs for',
            { busy: true },
        ],
        [
            'shared-path',
            'a path another download or a recording claims',
            { shared: true },
        ],
        [
            'size-unknown',
            'a download that never knew its size',
            { expectedBytes: null },
        ],
        ['size-unknown', 'a size of zero', { expectedBytes: 0 }],
        [
            'size-changed',
            'a file replaced since (other size)',
            { expectedBytes: FILE_BYTES - 1 },
        ],
    ] as const)(
        'keeps the file and says %s for %s',
        async (reason, _what, overrides) => {
            const path = await mediaFile('Haute Marée.mkv');
            const deps = realDisk();

            await expect(
                deleteDownloadFile(
                    row(
                        'filePath' in overrides ? overrides.filePath : path,
                        overrides
                    ),
                    1,
                    deps
                )
            ).resolves.toEqual({ id: 1, deleted: false, reason });
            expect(await readFile(path)).toHaveLength(FILE_BYTES);
            expect(deps.removeRow).not.toHaveBeenCalled();
        }
    );

    it('never deletes what is not a media file', async () => {
        const path = await mediaFile('notes.txt');
        const deps = realDisk();

        await expect(deleteDownloadFile(row(path), 1, deps)).resolves.toEqual({
            id: 1,
            deleted: false,
            reason: 'not-media',
        });
        expect(existsSync(path)).toBe(true);
    });

    it('never deletes a folder that bears a media name', async () => {
        const path = join(folder, 'Sous la Glace.mp4');
        await mkdir(path);
        await writeFile(join(path, 'inside.mp4'), 'x');
        const deps = realDisk();

        await expect(deleteDownloadFile(row(path), 1, deps)).resolves.toEqual({
            id: 1,
            deleted: false,
            reason: 'not-a-file',
        });
        expect(existsSync(join(path, 'inside.mp4'))).toBe(true);
    });

    it('never follows a link: the link and its target stay', async () => {
        const fakeUnlink = jest.fn(async () => undefined);
        const deps: DownloadFileDeletionDeps = {
            lstat: async () => ({
                isFile: () => false,
                isSymbolicLink: () => true,
                size: FILE_BYTES,
            }),
            unlink: fakeUnlink,
            removeRow: jest.fn(),
        };

        await expect(
            deleteDownloadFile(row(join(folder, 'lien.mp4')), 1, deps)
        ).resolves.toMatchObject({ deleted: false, reason: 'not-a-file' });
        expect(fakeUnlink).not.toHaveBeenCalled();
    });

    it('says « missing » for a file already gone, and keeps its row', async () => {
        const deps = realDisk();

        await expect(
            deleteDownloadFile(row(join(folder, 'parti.mp4')), 1, deps)
        ).resolves.toEqual({ id: 1, deleted: false, reason: 'missing' });
        expect(deps.removeRow).not.toHaveBeenCalled();
    });

    it.each([
        ['EBUSY', 'in-use'],
        ['EPERM', 'in-use'],
        ['EACCES', 'in-use'],
        ['ENOENT', 'missing'],
        ['EIO', 'failed'],
    ] as const)(
        'a delete refused with %s keeps the row and says %s',
        async (code, reason) => {
            const path = await mediaFile('Les Cartographes.mp4');
            const deps: DownloadFileDeletionDeps = {
                lstat,
                unlink: async () => {
                    throw errno(code);
                },
                removeRow: jest.fn(),
            };

            await expect(
                deleteDownloadFile(row(path), 1, deps)
            ).resolves.toEqual({ id: 1, deleted: false, reason });
            expect(deps.removeRow).not.toHaveBeenCalled();
            expect(existsSync(path)).toBe(true);
        }
    );

    it('a delete that hangs (a lost network drive) gives up and says « timeout »', async () => {
        const path = await mediaFile('Réseau.mp4');
        const deps: DownloadFileDeletionDeps = {
            lstat,
            unlink: () => new Promise<void>(() => undefined),
            removeRow: jest.fn(),
            timeoutMs: 20,
        };

        await expect(deleteDownloadFile(row(path), 1, deps)).resolves.toEqual({
            id: 1,
            deleted: false,
            reason: 'timeout',
        });
        expect(deps.removeRow).not.toHaveBeenCalled();
    });

    it.each([
        ['answers a failure', async () => ({ success: false })],
        [
            'throws',
            async () => {
                throw new Error('database locked');
            },
        ],
    ])(
        'a row that cannot go after its file (removeRow %s) still counts the freed bytes',
        async (_what, removeRow) => {
            const path = await mediaFile('Ligne gardée.mp4');

            await expect(
                deleteDownloadFile(row(path), 1, realDisk(jest.fn(removeRow)))
            ).resolves.toEqual({
                id: 1,
                deleted: true,
                bytes: FILE_BYTES,
                rowKept: true,
            });
            expect(existsSync(path)).toBe(false);
        }
    );
});

describe('deleteDownloadFiles — the chosen files', () => {
    it('takes each id once, one delete at a time, and adds up what it freed', async () => {
        const first = await mediaFile('Un.mp4', 3000);
        const second = await mediaFile('Deux.mp4', 1000);
        const rows = new Map<number, DeletableDownload>([
            [1, row(first, { id: 1, expectedBytes: 3000 })],
            [2, row(second, { id: 2, expectedBytes: 1000 })],
        ]);
        let running = 0;
        let mostAtOnce = 0;
        const deps: DownloadFileDeletionDeps = {
            lstat,
            unlink: async (path) => {
                running++;
                mostAtOnce = Math.max(mostAtOnce, running);
                await new Promise((resolve) => setTimeout(resolve, 5));
                await unlink(path);
                running--;
            },
            removeRow: jest.fn(async () => ({ success: true })),
        };

        const result = await deleteDownloadFiles([2, 1, 2, 99], rows, deps);

        expect(result).toEqual({
            success: true,
            freedBytes: 4000,
            results: [
                { id: 2, deleted: true, bytes: 1000 },
                { id: 1, deleted: true, bytes: 3000 },
                { id: 99, deleted: false, reason: 'not-found' },
            ],
        });
        expect(mostAtOnce).toBe(1);
        expect(deps.removeRow).toHaveBeenCalledTimes(2);
    });
});

describe('deleteDownloadFilesRequest — against SQLite', () => {
    let sqlite: Database.Database;
    let busyIds: Set<number>;
    let archiveSize: number | null;
    let removeDownloadRequest: jest.Mock;
    let broadcastDownloadUpdate: jest.Mock;

    function createTable(table: Table, name: string): void {
        const columns = Object.values(getTableColumns(table))
            .map(
                (column) =>
                    `"${column.name}" ${column.getSQLType()}${column.primary ? ' PRIMARY KEY' : ''}`
            )
            .join(', ');
        sqlite.exec(`CREATE TABLE ${name} (${columns});`);
    }

    function addDownload(values: {
        id: number;
        filePath: string | null;
        status?: string;
        contentType?: string;
        bytesDownloaded?: number | null;
        totalBytes?: number | null;
    }): void {
        sqlite
            .prepare(
                `INSERT INTO downloads (id, status, file_path, content_type, bytes_downloaded, total_bytes)
                 VALUES (?, ?, ?, ?, ?, ?)`
            )
            .run(
                values.id,
                values.status ?? 'completed',
                values.filePath,
                values.contentType ?? 'vod',
                values.bytesDownloaded === undefined
                    ? FILE_BYTES
                    : values.bytesDownloaded,
                values.totalBytes === undefined ? FILE_BYTES : values.totalBytes
            );
    }

    function rowIds(): number[] {
        return (
            sqlite.prepare('SELECT id FROM downloads ORDER BY id').all() as {
                id: number;
            }[]
        ).map((entry) => entry.id);
    }

    async function load() {
        jest.resetModules();
        const db = drizzle(sqlite, { schema });
        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-runtime', () => ({
            broadcastDownloadUpdate,
            hasRuntimeDownload: (id: number) => busyIds.has(id),
            isDownloadCommitting: () => false,
        }));
        jest.doMock('./download-removal-requests', () => ({
            removeDownloadRequest,
        }));
        const asked: string[] = [];
        jest.doMock('./download-disk-asleep', () => ({
            ...jest.requireActual('./download-disk-asleep'),
            askDisk: async (paths: string[]) => void asked.push(...paths),
        }));
        jest.doMock('./download-catchup-journal', () => ({
            readArchiveFinalizations: jest.fn(async () => new Map()),
            // In one go: a disk asleep would hold the app, unless asked before
            // (5-DISQUE-ENDORMI-BLOQUE-LE-MOTEUR-F4).
            verifiedArchiveSize: jest.fn((path: string) => {
                expect(asked).toContain(path);
                return archiveSize;
            }),
        }));
        return (await import('./download-file-deletion'))
            .deleteDownloadFilesRequest;
    }

    beforeEach(() => {
        sqlite = new Database(':memory:');
        createTable(schema.downloads, 'downloads');
        createTable(schema.recordings, 'recordings');
        busyIds = new Set();
        archiveSize = null;
        broadcastDownloadUpdate = jest.fn();
        removeDownloadRequest = jest.fn(async (id: number) => {
            sqlite.prepare('DELETE FROM downloads WHERE id = ?').run(id);
            return { success: true };
        });
    });

    afterEach(() => {
        sqlite.close();
        jest.resetModules();
    });

    it('deletes the exclusive files and keeps the ones another row claims, whatever the case of its path', async () => {
        const alone = await mediaFile('Orbite Basse.mp4');
        const sharedAscii = await mediaFile('Haute Marée.mp4');
        const sharedAccent = await mediaFile('Été indien.mp4');
        addDownload({ id: 1, filePath: alone });
        addDownload({ id: 2, filePath: sharedAscii });
        // The same file under other capitals: Windows sees one file.
        addDownload({
            id: 3,
            filePath: sharedAscii.replace('Haute', 'HAUTE'),
            status: 'failed',
        });
        addDownload({ id: 4, filePath: sharedAccent });
        sqlite
            .prepare(
                `INSERT INTO recordings (id, status, file_path, channel_name, started_at)
                 VALUES (1, 'completed', ?, 'Canal', '2026-11-19')`
            )
            .run(sharedAccent);
        const request = await load();

        const result = await request([1, 2, 4]);

        expect(result.results).toEqual([
            { id: 1, deleted: true, bytes: FILE_BYTES },
            { id: 2, deleted: false, reason: 'shared-path' },
            { id: 4, deleted: false, reason: 'shared-path' },
        ]);
        expect(result.freedBytes).toBe(FILE_BYTES);
        expect(existsSync(alone)).toBe(false);
        expect(existsSync(sharedAscii)).toBe(true);
        expect(existsSync(sharedAccent)).toBe(true);
        expect(rowIds()).toEqual([2, 3, 4]);
        expect(broadcastDownloadUpdate).toHaveBeenCalledTimes(1);
    });

    it('measures each kind by its own size and leaves a running download alone', async () => {
        const counted = await mediaFile('Compteur.mp4');
        const totalOnly = await mediaFile('Total seul.mp4');
        const running = await mediaFile('En cours.mp4');
        const archive = await mediaFile('Replay.ts');
        const unprovenArchive = await mediaFile('Replay sans preuve.ts');
        addDownload({ id: 1, filePath: counted, totalBytes: 999_999 });
        addDownload({
            id: 2,
            filePath: totalOnly,
            bytesDownloaded: 0,
            totalBytes: FILE_BYTES,
        });
        addDownload({ id: 3, filePath: running });
        addDownload({
            id: 4,
            filePath: archive,
            contentType: 'catchup',
            bytesDownloaded: 1,
        });
        busyIds.add(3);
        archiveSize = FILE_BYTES;
        let request = await load();

        const result = await request([1, 2, 3, 4]);

        expect(result.results).toEqual([
            { id: 1, deleted: true, bytes: FILE_BYTES },
            { id: 2, deleted: true, bytes: FILE_BYTES },
            { id: 3, deleted: false, reason: 'busy' },
            // A TV archive: the journal's verified size, not the counter.
            { id: 4, deleted: true, bytes: FILE_BYTES },
        ]);
        expect(existsSync(running)).toBe(true);

        addDownload({
            id: 5,
            filePath: unprovenArchive,
            contentType: 'catchup',
        });
        archiveSize = null;
        request = await load();
        await expect(request([5])).resolves.toMatchObject({
            results: [{ id: 5, deleted: false, reason: 'size-unknown' }],
            freedBytes: 0,
        });
        expect(existsSync(unprovenArchive)).toBe(true);
    });

    it('takes only whole numbers from the renderer', async () => {
        const path = await mediaFile('Seul.mp4');
        addDownload({ id: 7, filePath: path });
        const request = await load();

        await expect(request('7')).resolves.toEqual({
            success: true,
            results: [],
            freedBytes: 0,
        });
        await expect(request([7.5, Number.NaN, '7', null])).resolves.toEqual({
            success: true,
            results: [],
            freedBytes: 0,
        });
        expect(existsSync(path)).toBe(true);
        expect(broadcastDownloadUpdate).not.toHaveBeenCalled();
    });
});
