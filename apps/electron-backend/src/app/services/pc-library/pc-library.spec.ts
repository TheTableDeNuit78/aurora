import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { KeptJson } from './kept-json';
import { PcLibrary } from './pc-library';
import { keptPcLibrary } from './pc-library-kept';
import type { DiskReading, FileOnDisk } from './pc-library-scan';

let mockData = '';
let mockDownloads: string[] = [];
jest.mock('electron', () => ({ app: { getPath: () => mockData } }));
jest.mock('../../events/pc-library.events', () => ({
    tellPcLibraryChanged: jest.fn(),
}));
jest.mock('../../database/connection', () => ({
    getDatabase: async () => ({
        select: () => ({
            from: () => ({
                where: async () => mockDownloads.map((path) => ({ path })),
            }),
        }),
    }),
}));

/**
 * « Mes fichiers » (Hugo, 25 Dec 2026 at 16:08): the folders he chose, what
 * the disk holds, and where each film was left. The reading of the disk is
 * its own module, with its own tests.
 */
const FILMS = resolve('/disque/Films');
const SERIES = resolve('/disque/Séries');

const film = (name: string, folder = FILMS): FileOnDisk => ({
    id: name.toLowerCase(),
    kind: 'film',
    modifiedAt: 1,
    path: join(folder, `${name}.mkv`),
    sizeBytes: 1_000,
    subtitles: [],
    title: name,
});

describe('« Mes fichiers », on this PC', () => {
    let folder: string;
    let disk: DiskReading;
    let gone: string[];
    let changed: jest.Mock;
    let scan: jest.Mock;

    const start = () =>
        new PcLibrary({
            ...keptPcLibrary(() => folder),
            address: async (path) => `http://127.0.0.1:1/film/${path.length}`,
            changed,
            scan,
            there: async (path) => !gone.includes(path),
        });

    const fileOf = (kept: string) => join(folder, `pc-library-${kept}.json`);

    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

    const titles = async (library: PcLibrary) =>
        (await library.contents()).files.map(({ title }) => title);

    beforeEach(async () => {
        folder = await mkdtemp(join(tmpdir(), 'pc-library-'));
        disk = { files: [film('Dune'), film('Alien')], missingRoots: [] };
        gone = [];
        changed = jest.fn();
        scan = jest.fn(async () => disk);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        return rm(folder, { force: true, recursive: true });
    });

    it('shows nothing before he chooses a folder, then what it holds, without its path', async () => {
        const library = start();
        scan.mockResolvedValueOnce({ files: [], missingRoots: [] });
        expect((await library.rescan()).files).toEqual([]);

        const beside = {
            subtitles: [{ forced: false, path: join(FILMS, 'Dune.fr.srt') }],
        };
        disk = {
            files: [{ ...film('Dune'), ...beside }, film('Alien')],
            missingRoots: [],
        };
        const { files, folders } = await library.addFolder(FILMS);

        expect(folders).toEqual([{ missing: false, path: FILMS }]);
        expect(files.map(({ title }) => title)).toEqual(['Dune', 'Alien']);
        expect(files[0]).toMatchObject({ id: 'dune', playsHere: true });
        expect(JSON.stringify(files)).not.toContain('disque');
    });

    it('keeps a folder chosen twice once, and says what our player cannot read', async () => {
        disk = {
            files: [
                { ...film('Vieux'), path: join(FILMS, 'Vieux.avi') },
                { ...film('Dune'), posterPath: join(FILMS, 'poster.jpg') },
            ],
            missingRoots: [],
        };
        const library = start();
        await library.addFolder(FILMS);
        const { files, folders } = await library.addFolder(FILMS.toUpperCase());

        expect(folders).toHaveLength(1);
        expect(files[0].playsHere).toBe(false);
        expect(files[1].posterUrl).toMatch(/^http:\/\/127\.0\.0\.1/);
    });

    it('opens again on the last reading at once, while the disk is read', async () => {
        await start().addFolder(FILMS);
        let wake: (reading: DiskReading) => void = () => undefined;
        scan.mockReturnValueOnce(
            new Promise<DiskReading>((done) => (wake = done))
        );

        const library = start();
        const first = await library.contents();
        expect(first.reading).toBe(true);
        expect(first.files).toHaveLength(2);

        changed.mockClear();
        wake({ files: [film('Dune')], missingRoots: [] });
        await library.rescan();
        expect(changed).toHaveBeenCalled();
    });

    it('says an unplugged disk, hides its films, and finds them again with it', async () => {
        const library = start();
        await library.addFolder(FILMS);
        disk = { files: [film('Dark', SERIES)], missingRoots: [FILMS] };
        const away = await library.addFolder(SERIES);

        expect(away.folders).toEqual([
            { missing: true, path: FILMS },
            { missing: false, path: SERIES },
        ]);
        expect(away.files.map(({ title }) => title)).toEqual(['Dark']);

        disk = {
            files: [film('Dune'), film('Dark', SERIES)],
            missingRoots: [],
        };
        await library.rescan();
        expect(await titles(library)).toEqual(['Dune', 'Dark']);
    });

    it('takes the files of a folder off the list, and leaves the disk alone', async () => {
        const library = start();
        await library.addFolder(FILMS);
        disk = { files: [], missingRoots: [] };

        const { files, folders } = await library.removeFolder(FILMS);

        expect(folders).toEqual([]);
        expect(files).toEqual([]);
    });

    it('keeps where a film was left, for this file alone, after a restart too', async () => {
        const library = start();
        await library.addFolder(FILMS);
        const place = { durationSeconds: 7200, positionSeconds: 600 };
        await Promise.all([
            library.savePlace('dune', place, 5),
            library.savePlace('alien', { ...place, positionSeconds: 60 }, 6),
            library.savePlace('pas-un-fichier', place),
            library.savePlace('dune', { ...place, positionSeconds: NaN }),
        ]);

        const { files } = await start().contents();
        expect(files.map((file) => file.place)).toEqual([
            { ...place, at: 5 },
            { at: 6, durationSeconds: 7200, positionSeconds: 60 },
        ]);
        expect(
            Object.keys(JSON.parse(await readFile(fileOf('places'), 'utf-8')))
        ).toEqual(['dune', 'alien']);
    });

    it('opens only a file of its list, while the disk has it', async () => {
        const library = start();
        await library.addFolder(FILMS);
        expect(await library.pathOf('dune')).toBe(join(FILMS, 'Dune.mkv'));
        expect(await library.pathOf('C:/Windows/notepad.exe')).toBeNull();

        gone = [join(FILMS, 'Dune.mkv')];
        expect(await library.pathOf('dune')).toBeNull();
        expect(await library.pathOf('alien')).not.toBeNull();
    });

    it('reads the disk again when a page asks later, not at each answer', async () => {
        const library = start();
        await library.addFolder(FILMS);
        disk = { files: [film('Dune'), film('Neuf')], missingRoots: [] };
        await wait(30);

        expect(await titles(library)).toEqual(['Dune', 'Alien']);
        expect(scan).toHaveBeenCalledTimes(1);
        // He comes back from the Explorer.
        expect((await library.contents(10)).reading).toBe(true);
        await wait(50);
        expect(scan).toHaveBeenCalledTimes(2);
        expect(await titles(library)).toEqual(['Dune', 'Neuf']);
    });

    it('shows a folder just added while its films are looked for', async () => {
        const library = start();
        const told: Promise<unknown>[] = [];
        changed.mockImplementation(() => {
            if (told.length < 5) told.push(library.contents());
        });
        await library.addFolder(FILMS);

        const [first, last] = await Promise.all(told);
        expect(told).toHaveLength(2);
        expect(first).toMatchObject({
            files: [],
            folders: [{ missing: false, path: FILMS }],
            reading: true,
        });
        expect(last).toMatchObject({ reading: false });
    });

    it('leaves out what is not of its shape in what it kept, and that alone', async () => {
        const place = { at: 6, durationSeconds: 7200, positionSeconds: 60 };
        const kept = {
            folders: [3, FILMS],
            places: { alien: place, dune: { at: 'hier' } },
            reading: {
                files: [null, { id: 'nu' }, film('Dune'), film('Alien')],
                missingRoots: 'E:',
            },
        };
        for (const [name, value] of Object.entries(kept)) {
            await writeFile(fileOf(name), JSON.stringify(value));
        }

        const { files, folders } = await start().contents();
        expect(folders).toEqual([{ missing: false, path: FILMS }]);
        expect(files.map(({ id, place }) => [id, place])).toEqual([
            ['dune', undefined],
            ['alien', place],
        ]);
    });

    it('is the app’s own on a real folder, without the downloads of Aurora', async () => {
        const series = join(folder, 'Séries');
        await mkdir(series);
        for (const name of ['Dark.S01E01.mkv', 'Dark.S01E02.mkv']) {
            await writeFile(join(series, name), 'film');
        }
        mockData = folder;
        // Windows gives one name in any case.
        mockDownloads = [join(series, 'dark.s01e02.MKV')];
        const { pcLibrary } = await import('./pc-library.instance');

        const { files, folders } = await pcLibrary.addFolder(series);
        expect(folders).toEqual([{ missing: false, path: series }]);
        expect(files.map(({ episode }) => episode)).toEqual([1]);

        const file = join(series, 'Dark.S01E01.mkv');
        expect(await pcLibrary.pathOf(files[0].id)).toBe(file);
        await rm(file);
        expect(await pcLibrary.pathOf(files[0].id)).toBeNull();
    });

    it('asks a disk that refuses, or is slow, once: the page asks again at its end', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const library = start();
        changed.mockImplementation(() => {
            if (scan.mock.calls.length < 4) void library.contents(20);
        });
        scan.mockImplementation(async () => {
            await wait(40);
            throw new Error('EIO');
        });

        expect((await library.contents(20)).files).toEqual([]);
        await wait(200);
        expect(scan).toHaveBeenCalledTimes(1);
        await expect(library.rescan()).rejects.toThrow('EIO');
    });

    it('never takes a file the disk refuses for an empty one', async () => {
        const kept = new KeptJson<readonly string[]>(
            // A folder at its place: read, it is an error, not an absence.
            () => folder,
            (value) => (value as string[]) ?? []
        );
        await expect(kept.update(() => ['écrasé'])).rejects.toThrow();

        await writeFile(join(folder, 'cut.json'), '["a');
        const cut = new KeptJson<readonly string[]>(
            () => join(folder, 'cut.json'),
            (value) => (value as string[]) ?? []
        );
        expect(await cut.update((value) => [...value, 'b'])).toEqual(['b']);
    });
});
