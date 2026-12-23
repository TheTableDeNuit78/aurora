import Database from 'better-sqlite3';
import { getTableColumns, type Table } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { appendFileSync, existsSync } from 'node:fs';
import {
    appendFile,
    mkdir,
    mkdtemp,
    readdir,
    readFile,
    rename,
    rm,
    stat,
    statfs,
    unlink,
    writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as schema from '../../database/schema';
import { localFilms } from '../../services/local-film/local-film.server';
import { recordArchiveFinalization } from './download-catchup-journal';
import { readArchiveStats } from './download-catchup-stats';
import { readDeletableRows } from './download-file-deletion';
import { findFileRequest } from './download-find-file';
import {
    relocateFilesRequest,
    type RelocationAsk,
    stopRelocation,
} from './download-relocate-files';
import { settleLeftMoves } from './download-relocate-journal';

/**
 * Idea 145: « Déplacer vers… » and « Retrouver le fichier… », on a real disk —
 * throw-away folders made for each test — and a real SQLite. « Another disk »
 * is a folder Windows refuses to rename into (EXDEV), as it does.
 */

const mockState = {
    home: '',
    db: undefined as unknown,
    running: new Set<number>(),
};

jest.mock('electron', () => ({ app: { getPath: () => mockState.home } }));
jest.mock('../../database/connection', () => ({
    getDatabase: async () => mockState.db,
}));
jest.mock('./download-broadcast', () => ({
    broadcastDownloadUpdate: jest.fn(),
}));
jest.mock('./download-runtime', () => ({
    broadcastDownloadUpdate: jest.fn(),
    hasRuntimeDownload: (id: number) => mockState.running.has(id),
    isDownloadCommitting: () => false,
}));
jest.mock('./download-removal-requests', () => ({
    removeDownloadRequest: jest.fn(),
}));
jest.mock('node:fs/promises', () => {
    const real = jest.requireActual('node:fs/promises');
    return {
        ...real,
        rename: jest.fn(real.rename),
        stat: jest.fn(real.stat),
        statfs: jest.fn(real.statfs),
        unlink: jest.fn(real.unlink),
    };
});
const real =
    jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');

const FILM_BYTES = 6 * 1024 ** 2;
let sqlite: Database.Database;
let old: string;
let arrival: string;

function createTable(table: Table, name: string): void {
    const columns = Object.values(getTableColumns(table))
        .map(
            (column) =>
                `"${column.name}" ${column.getSQLType()}${column.primary ? ' PRIMARY KEY' : ''}`
        )
        .join(', ');
    sqlite.exec(`CREATE TABLE ${name} (${columns});`);
}

function errno(code: string): NodeJS.ErrnoException {
    return Object.assign(new Error(code), { code });
}

async function fileAt(path: string, bytes: number, fill = 7): Promise<string> {
    await writeFile(path, Buffer.alloc(bytes, fill));
    return path;
}

/** A finished download, its film on the disk, « <film>.fr.srt » beside it. */
async function download(
    id: number,
    name: string,
    { bytes = FILM_BYTES, subtitle = false, contentType = 'vod' } = {}
): Promise<string> {
    const path = await fileAt(join(old, `${name}.mkv`), bytes, id);
    const written = subtitle
        ? [
              {
                  path: await fileAt(join(old, `${name}.fr.srt`), 40),
                  bytes: 40,
              },
          ]
        : [];
    sqlite
        .prepare(
            `INSERT INTO downloads (id, status, file_path, file_name, content_type, bytes_downloaded, total_bytes, subtitles, updated_at)
             VALUES (?, 'completed', ?, ?, ?, ?, ?, ?, '2026-12-01 10:00:00')`
        )
        .run(
            id,
            path,
            `${name}.mkv`,
            contentType,
            bytes,
            bytes,
            subtitle ? JSON.stringify({ requested: [], written }) : null
        );
    return path;
}

function rowOf(id: number) {
    const row = sqlite
        .prepare(
            'SELECT file_path, file_name, subtitles, updated_at FROM downloads WHERE id = ?'
        )
        .get(id) as Record<string, string | null>;
    return {
        path: row.file_path,
        name: row.file_name,
        subtitles: (
            JSON.parse(row.subtitles ?? '{"written":[]}') as {
                written: { path: string }[];
            }
        ).written.map(({ path }) => path),
        updatedAt: row.updated_at,
    };
}

/** What `old`, then the arrival, hold. */
const places = async (): Promise<string[][]> => [
    (await readdir(old)).sort(),
    (await readdir(arrival)).sort(),
];

const journal = () => join(mockState.home, 'download-relocations.json');

/** Where the player jumps in a film « Lire ici » gave it (idea 130). */
async function jumpIn(address: string): Promise<[number, number]> {
    const answer = await fetch(address, { headers: { Range: 'bytes=5-5' } });
    return [answer.status, Buffer.from(await answer.arrayBuffer())[0]];
}

/** The arrival is on another disk, with that much room. */
function onAnotherDisk(freeBytes = 100 * 1024 ** 3): void {
    jest.mocked(rename).mockImplementation(async (from, to) => {
        if (dirname(String(from)) !== dirname(String(to))) throw errno('EXDEV');
        return real.rename(from, to);
    });
    jest.mocked(stat).mockImplementation((async (path: string) => {
        const stats = await real.stat(path);
        return path === arrival ? { ...stats, dev: stats.dev + 1 } : stats;
    }) as unknown as typeof stat);
    jest.mocked(statfs).mockImplementation((async () => ({
        bavail: freeBytes / 4096,
        blocks: 1024 ** 4 / 4096,
        bsize: 4096,
    })) as unknown as typeof statfs);
}

const asking = (more: Partial<RelocationAsk> = {}): RelocationAsk => ({
    chooseFolder: jest.fn(async () => arrival),
    onProgress: jest.fn(),
    ...more,
});

beforeEach(async () => {
    mockState.home = await mkdtemp(join(tmpdir(), 'aurora-deplacer-'));
    old = join(mockState.home, 'Vidéos');
    arrival = join(mockState.home, 'Films');
    await mkdir(old);
    await mkdir(arrival);
    sqlite = new Database(':memory:');
    createTable(schema.downloads, 'downloads');
    createTable(schema.recordings, 'recordings');
    createTable(
        schema.downloadArchiveFinalizations,
        'download_archive_finalizations'
    );
    mockState.db = drizzle(sqlite, { schema });
    mockState.running.clear();
    jest.mocked(rename).mockImplementation(real.rename);
    jest.mocked(stat).mockImplementation(real.stat);
    jest.mocked(statfs).mockImplementation(real.statfs);
    jest.mocked(unlink).mockImplementation(real.unlink);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
    localFilms.shutdown();
    sqlite.close();
    jest.restoreAllMocks();
    await rm(mockState.home, { recursive: true, force: true });
});

describe('« Déplacer vers… »', () => {
    it('takes the film and its subtitle to the chosen folder, its row follows, nothing there is replaced', async () => {
        await download(1, 'Orbite', { subtitle: true });
        // « Orbite » is taken there, by a subtitle alone; « Orbite (1) » by one on its way.
        await writeFile(join(arrival, 'Orbite.fr.srt'), 'à toi');
        await writeFile(join(arrival, 'Orbite (1).fr.srt.part'), 'à toi');
        const ask = asking();

        await expect(relocateFilesRequest([1], ask)).resolves.toEqual({
            outcome: 'done',
            folder: arrival,
            results: [{ id: 1, moved: true }],
        });

        expect(ask.chooseFolder).toHaveBeenCalledWith(old);
        expect(await places()).toEqual([
            [],
            [
                'Orbite (1).fr.srt.part',
                'Orbite (2).fr.srt',
                'Orbite (2).mkv',
                'Orbite.fr.srt',
            ],
        ]);
        expect(await readFile(join(arrival, 'Orbite.fr.srt'), 'utf8')).toBe(
            'à toi'
        );
        expect(rowOf(1)).toEqual({
            path: join(arrival, 'Orbite (2).mkv'),
            name: 'Orbite (2).mkv',
            subtitles: [join(arrival, 'Orbite (2).fr.srt')],
            // The date of the download, not of the move.
            updatedAt: '2026-12-01 10:00:00',
        });
        expect(existsSync(journal())).toBe(false);
        // Renamed: nothing was copied, there is nothing to show.
        expect(ask.onProgress).not.toHaveBeenCalled();
    });

    it('copies to another disk, and deletes the old film only once its row says the new place', async () => {
        const path = await download(1, 'Orbite', { subtitle: true });
        const before = await real.stat(path);
        const address = await localFilms.open(path);
        const playing = await fetch(address);
        onAnotherDisk();
        const seen: string[] = [];
        jest.mocked(unlink).mockImplementation(async (gone) => {
            if (gone === path) seen.push(`row: ${rowOf(1).path}`);
            return real.unlink(gone);
        });
        const duringTheCopy: unknown[] = [];
        const ask = asking({
            onProgress: jest.fn(() => {
                duringTheCopy.push(readDeletableRows([1]));
            }),
        });

        await expect(relocateFilesRequest([1], ask)).resolves.toMatchObject({
            results: [{ id: 1, moved: true }],
        });

        const film = join(arrival, 'Orbite.mkv');
        expect(seen).toEqual([`row: ${film}`]);
        expect(await places()).toEqual([[], ['Orbite.fr.srt', 'Orbite.mkv']]);
        expect((await readFile(film)).equals(Buffer.alloc(FILM_BYTES, 1))).toBe(
            true
        );
        expect((await real.stat(film)).mtime).toEqual(before.mtime);
        expect(jest.mocked(ask.onProgress).mock.calls.at(-1)).toEqual([
            {
                downloadId: 1,
                movedBytes: FILM_BYTES + 40,
                totalBytes: FILM_BYTES + 40,
            },
        ]);
        // Played meanwhile: read to its end, then where the player jumps.
        const read = Buffer.from(await playing.arrayBuffer());
        expect(read.equals(Buffer.alloc(FILM_BYTES, 1))).toBe(true);
        expect(await jumpIn(address)).toEqual([206, 1]);
        // On its way, nothing else may take it: not « Retirer du disque ».
        const [rows] = (await Promise.all(duringTheCopy)) as Awaited<
            ReturnType<typeof readDeletableRows>
        >[];
        expect(rows.get(1)?.busy).toBe(true);
        expect((await readDeletableRows([1])).get(1)?.busy).toBe(false);
    });

    it('keeps the old film when it changed during its copy', async () => {
        const path = await download(1, 'Orbite');
        onAnotherDisk();

        await expect(
            relocateFilesRequest(
                [1],
                asking({ onProgress: () => appendFileSync(path, 'suite') })
            )
        ).resolves.toMatchObject({
            results: [{ id: 1, moved: false, reason: 'failed' }],
        });
        expect(await places()).toEqual([['Orbite.mkv'], []]);
        expect(rowOf(1).path).toBe(path);
    });

    it('« Arrêter »: the film on its way goes back, the one before stays moved, the next one never leaves', async () => {
        await download(1, 'Un');
        const second = await download(2, 'Deux', { subtitle: true });
        await download(3, 'Trois');
        onAnotherDisk();
        const told: number[] = [];

        await expect(
            relocateFilesRequest(
                [1, 2, 3],
                asking({
                    onProgress: ({ downloadId }) => {
                        told.push(downloadId);
                        if (downloadId === 2) stopRelocation();
                    },
                })
            )
        ).resolves.toMatchObject({
            outcome: 'done',
            results: [
                { id: 1, moved: true },
                { id: 2, moved: false, reason: 'stopped' },
                { id: 3, moved: false, reason: 'stopped' },
            ],
        });
        expect(await places()).toEqual([
            ['Deux.fr.srt', 'Deux.mkv', 'Trois.mkv'],
            ['Un.mkv'],
        ]);
        expect(rowOf(2).path).toBe(second);
        // Stopped between two pieces, not once the whole film was copied.
        expect(told).toEqual([1, 1, 2]);
        expect(existsSync(journal())).toBe(false);
    });

    it('moves nothing without the room for all of them, and says how much it takes', async () => {
        await download(1, 'Un');
        await download(2, 'Deux', { subtitle: true });
        const reserve = 512 * 1024 ** 2;
        const freeBytes = 2 * FILM_BYTES + reserve;
        onAnotherDisk(freeBytes);

        await expect(relocateFilesRequest([1, 2], asking())).resolves.toEqual({
            outcome: 'no-room',
            neededBytes: 2 * FILM_BYTES + 40 + reserve,
            freeBytes,
        });
        expect((await places())[1]).toEqual([]);
        // The same disk needs none.
        jest.mocked(stat).mockImplementation(real.stat);
        jest.mocked(rename).mockImplementation(real.rename);
        await expect(
            relocateFilesRequest([1, 2], asking())
        ).resolves.toMatchObject({ outcome: 'done' });
    });

    it('says why a film stays, never opens Windows for nothing, and moves one lot at a time', async () => {
        const running = await download(1, 'Un');
        await download(2, 'Deux');
        mockState.running.add(1);
        const nothing = asking();
        await expect(relocateFilesRequest([1, 9], nothing)).resolves.toEqual({
            outcome: 'done',
            folder: '',
            results: [
                { id: 1, moved: false, reason: 'busy' },
                { id: 9, moved: false, reason: 'not-found' },
            ],
        });
        expect(nothing.chooseFolder).not.toHaveBeenCalled();

        await expect(
            relocateFilesRequest(
                [2],
                asking({ chooseFolder: async () => null })
            )
        ).resolves.toEqual({ outcome: 'canceled' });
        await expect(
            relocateFilesRequest([2], asking({ chooseFolder: async () => old }))
        ).resolves.toMatchObject({
            results: [{ id: 2, moved: false, reason: 'same-folder' }],
        });
        await expect(
            relocateFilesRequest(
                [2],
                asking({
                    chooseFolder: async () => join(mockState.home, 'absent'),
                })
            )
        ).resolves.toEqual({ outcome: 'folder-refused' });

        let choose: (folder: string) => void = () => undefined;
        const chosen = new Promise<string>((resolve) => {
            choose = resolve;
        });
        const first = relocateFilesRequest(
            [2],
            asking({ chooseFolder: () => chosen })
        );
        await expect(relocateFilesRequest([2], asking())).resolves.toEqual({
            outcome: 'busy',
        });
        choose(arrival);
        await expect(first).resolves.toMatchObject({
            results: [{ id: 2, moved: true }],
        });
        expect(existsSync(running)).toBe(true);
    });

    it('tells an old film a player still holds, and deletes it at the next start', async () => {
        const path = await download(1, 'Orbite');
        onAnotherDisk();
        jest.mocked(unlink).mockImplementation(async (gone) => {
            if (gone === path) throw errno('EBUSY');
            return real.unlink(gone);
        });
        await expect(
            relocateFilesRequest([1], asking())
        ).resolves.toMatchObject({
            results: [{ id: 1, moved: true, leftover: true }],
        });
        expect(await places()).toEqual([['Orbite.mkv'], ['Orbite.mkv']]);

        jest.mocked(unlink).mockImplementation(real.unlink);
        await settleLeftMoves();
        expect(await places()).toEqual([[], ['Orbite.mkv']]);
        expect(existsSync(journal())).toBe(false);
    });

    it('ends at the next start the moves the PC cut: one place each, the one its row says', async () => {
        const [before, after, gone, last] = [
            await download(1, 'Avant'),
            await download(2, 'Après'),
            await download(3, 'Sans ligne'),
            await download(4, 'Dernier'),
        ];
        const to = (name: string) => join(arrival, `${name}.mkv`);
        // Cut before the row changed (a whole copy, another half made) …
        await fileAt(to('Avant'), FILM_BYTES);
        await fileAt(`${to('Avant')}.part`, 5);
        // … after it did …
        await fileAt(to('Après'), FILM_BYTES);
        const point = sqlite.prepare(
            'UPDATE downloads SET file_path = ? WHERE id = ?'
        );
        point.run(to('Après'), 2);
        // … the old one gone, the new one still under its provisional name …
        await real.rename(last, `${to('Dernier')}.part`);
        point.run(to('Dernier'), 4);
        // … and a row he took off the list since: it proves nothing.
        await fileAt(to('Sans ligne'), FILM_BYTES);
        sqlite.prepare('DELETE FROM downloads WHERE id = 3').run();
        const move = (id: number, from: string, name: string) => ({
            id,
            files: [{ from, to: to(name), bytes: FILM_BYTES }],
        });
        await writeFile(
            journal(),
            JSON.stringify([
                move(1, before, 'Avant'),
                move(2, after, 'Après'),
                move(3, gone, 'Sans ligne'),
                move(4, last, 'Dernier'),
            ])
        );

        await settleLeftMoves();

        expect(await places()).toEqual([
            ['Avant.mkv', 'Sans ligne.mkv'],
            ['Après.mkv', 'Dernier.mkv', 'Sans ligne.mkv'],
        ]);
        expect(existsSync(journal())).toBe(false);
    });

    it('moves a TV archive with the proof that it is ours', async () => {
        const path = await download(1, 'Journal', { contentType: 'catchup' });
        const identity = await readArchiveStats(path);
        await recordArchiveFinalization(
            mockState.db as Parameters<typeof recordArchiveFinalization>[0],
            1,
            {
                version: 1,
                filePath: path,
                size: FILM_BYTES,
                partialIdentity: identity,
                finalIdentity: identity,
            }
        );
        onAnotherDisk();

        await expect(
            relocateFilesRequest([1], asking())
        ).resolves.toMatchObject({ results: [{ id: 1, moved: true }] });
        // Without it, « Retirer du disque » would refuse the file for ever.
        expect((await readDeletableRows([1])).get(1)).toMatchObject({
            filePath: join(arrival, 'Journal.mkv'),
            expectedBytes: FILM_BYTES,
        });
    });
});

describe('« Retrouver le fichier… »', () => {
    /** He moved it himself, in Windows. */
    const movedByHand = (name: string) =>
        real.rename(join(old, name), join(arrival, name));

    it('takes the file he shows, its subtitle, and the episodes that left with it', async () => {
        const addresses = [
            await localFilms.open(
                await download(1, 'S01E01', { subtitle: true })
            ),
            await localFilms.open(await download(2, 'S01E02')),
        ];
        const still = await download(3, 'S01E03');
        const other = await download(4, 'S01E04');
        for (const name of [
            'S01E01.mkv',
            'S01E01.fr.srt',
            'S01E02.mkv',
            'S01E04.mkv',
        ])
            await movedByHand(name);
        // Not the same film under that name, and one that never left.
        await appendFile(join(arrival, 'S01E04.mkv'), 'autre');
        await fileAt(join(arrival, 'S01E03.mkv'), FILM_BYTES);
        const choose = jest.fn(async () => join(arrival, 'S01E01.mkv'));

        await expect(findFileRequest(1, choose)).resolves.toEqual({
            outcome: 'found',
            count: 2,
        });

        expect(choose).toHaveBeenCalledWith(join(old, 'S01E01.mkv'));
        expect(rowOf(1)).toMatchObject({
            path: join(arrival, 'S01E01.mkv'),
            subtitles: [join(arrival, 'S01E01.fr.srt')],
            updatedAt: '2026-12-01 10:00:00',
        });
        expect(rowOf(2).path).toBe(join(arrival, 'S01E02.mkv'));
        // Their player had lost them: « Réessayer » finds each.
        expect(await Promise.all(addresses.map(jumpIn))).toEqual([
            [206, 1],
            [206, 2],
        ]);
        expect(rowOf(3).path).toBe(still);
        expect(rowOf(4).path).toBe(other);
    });

    it('refuses a file that is not the lost one, and says why', async () => {
        const lost = await download(1, 'Orbite');
        const taken = await download(2, 'Autre film');
        await movedByHand('Orbite.mkv');
        const show = (path: string | null) =>
            findFileRequest(1, async () => path);

        await expect(
            show(await fileAt(join(arrival, 'court.mkv'), 10))
        ).resolves.toEqual({ outcome: 'refused', reason: 'size-changed' });
        await expect(show(taken)).resolves.toEqual({
            outcome: 'refused',
            reason: 'shared-path',
        });
        await expect(
            show(await fileAt(join(arrival, 'notes.txt'), FILM_BYTES))
        ).resolves.toEqual({ outcome: 'refused', reason: 'not-media' });
        await expect(show(null)).resolves.toEqual({ outcome: 'canceled' });
        await expect(findFileRequest('1', async () => lost)).resolves.toEqual({
            outcome: 'refused',
            reason: 'not-found',
        });
        expect(rowOf(1).path).toBe(lost);
    });
});
