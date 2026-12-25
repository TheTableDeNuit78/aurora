import {
    mkdir,
    mkdtemp,
    readFile,
    rm,
    truncate,
    writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { hostedPcLibrary } from './hosted-pc-library';
import { KeptJson } from './kept-json';
import { PcLibrary } from './pc-library';
import { keptPcLibrary } from './pc-library-kept';
import type { PcLibraryMeasured } from './pc-library-measures';
import type { DiskReading, FileOnDisk } from './pc-library-scan';

let mockData = '';
let mockDownloads: string[] = [];
jest.mock('electron', () => ({ app: { getPath: () => mockData } }));
jest.mock('../../events/audio-relay.events', () => ({
    audioRelay: {
        inspectDetails: async ({ url }: { url: string }) =>
            url.endsWith('Dune (2021).mkv')
                ? {
                      durationSeconds: 9_312.4,
                      videoSize: { height: 1600, width: 3840 },
                  }
                : { durationSeconds: null },
    },
}));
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

const HD = { height: 800, width: 1920 };
const ULTRA_HD = { height: 1600, width: 3840 };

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
    let measure: jest.Mock;
    let playing: boolean;
    let changed: jest.Mock;
    let scan: jest.Mock;

    const start = () =>
        new PcLibrary({
            ...keptPcLibrary(() => folder),
            address: async (path) => `http://127.0.0.1:1/film/${path.length}`,
            changed,
            measure,
            playing: () => playing,
            scan,
            there: async (path) => !gone.includes(path),
        });

    const fileOf = (kept: string) => join(folder, `pc-library-${kept}.json`);

    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

    /**
     * What must come, however slow the disk (GitHub's took more than 20 ms);
     * then a moment more, for what must not.
     */
    const until = async (come: () => boolean | Promise<boolean>) => {
        for (let turn = 0; turn < 300 && !(await come()); turn += 1) {
            await wait(10);
        }
        await wait(20);
    };

    const titles = async (library: PcLibrary) =>
        (await library.contents()).files.map(({ title }) => title);

    beforeEach(async () => {
        folder = await mkdtemp(join(tmpdir(), 'pc-library-'));
        disk = { files: [film('Dune'), film('Alien')], missingRoots: [] };
        gone = [];
        playing = false;
        measure = jest.fn(async () => ({ durationSeconds: null }));
        changed = jest.fn();
        scan = jest.fn(async () => disk);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        // A reading of the disk may still be writing in it (ENOTEMPTY).
        return rm(folder, {
            force: true,
            maxRetries: 5,
            recursive: true,
            retryDelay: 20,
        });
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

    it('reads how long a film lasts and the size of its picture behind the list, once for good, and nothing while something plays', async () => {
        disk = {
            files: [
                film('Dune'),
                { ...film('Alien'), tmdbId: 348 },
                { ...film('Dark S01E01'), kind: 'episode' },
                film('Gravity'),
                film('Muet'),
                film('Coupé'),
            ],
            missingRoots: [],
        };
        // Before the sizes were read, the app kept the lengths alone.
        await writeFile(fileOf('lengths'), JSON.stringify({ gravity: 5_460 }));
        let say: (measured: PcLibraryMeasured) => void = () => undefined;
        measure.mockImplementation(async (path: string) => {
            switch (basename(path, '.mkv')) {
                case 'Dune':
                    return new Promise((done) => (say = done));
                case 'Coupé':
                    throw new Error();
                case 'Muet':
                    return { durationSeconds: null };
                default:
                    return { durationSeconds: null, videoSize: HD };
            }
        });
        const read = () =>
            measure.mock.calls.map(([path]) => basename(path, '.mkv'));
        const measures = async (of: Pick<PcLibrary, 'contents'>) =>
            (await of.contents()).files.map((file) => [
                file.durationSeconds,
                file.videoSize,
            ]);

        const library = start();
        playing = true;
        await library.addFolder(FILMS);
        await wait(20);
        expect(read()).toEqual([]);

        playing = false;
        // The list does not wait for them.
        expect((await library.rescan()).files[0].durationSeconds).toBe(
            undefined
        );
        await until(() => read().length > 0);
        expect(read()).toEqual(['Dune']);
        changed.mockClear();
        say({ durationSeconds: 9_312.4, videoSize: ULTRA_HD });
        await until(() => changed.mock.calls.length > 0);
        // An episode needs none.
        const films = ['Dune', 'Alien', 'Gravity', 'Muet', 'Coupé'];
        expect(read()).toEqual(films);
        expect(changed).toHaveBeenCalledTimes(1);
        const nothing = [undefined, undefined];
        const known = [
            [9_312, ULTRA_HD],
            [undefined, HD],
            nothing,
            [5_460, HD],
            nothing,
            nothing,
        ];
        expect(await measures(library)).toEqual(known);
        // Its phone finds the same posters, and says the same quality.
        const phone = hostedPcLibrary(library, { open: jest.fn() });
        expect((await phone.contents()).files[0]).toMatchObject({
            durationSeconds: 9_312,
            videoSize: ULTRA_HD,
        });

        await library.rescan();
        await wait(20);
        expect(read()).toHaveLength(films.length);
        // Those that said nothing are asked again at the next start; Alien,
        // whose number is known, needs no length.
        const later = start();
        expect(await measures(later)).toEqual(known);
        await later.rescan();
        await until(() => read().length > films.length + 1);
        expect(read().slice(films.length)).toEqual(['Muet', 'Coupé']);

        // The list is worth more than they are: they cannot be read.
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        for (const name of ['lengths', 'video-sizes']) {
            await rm(fileOf(name));
            await mkdir(fileOf(name));
        }
        expect(await measures(start())).toEqual(known.map(() => nothing));
        await wait(20);
    });

    it('leaves the disk to a film that starts, and tells the lengths it has', async () => {
        disk = {
            files: ['A', 'B', 'C'].map((name) => film(name)),
            missingRoots: [],
        };
        measure.mockImplementation(async () => {
            playing = measure.mock.calls.length === 2;
            return { durationSeconds: 60, videoSize: HD };
        });
        const library = start();
        const lengths = async () =>
            (await library.contents()).files.map(
                (file) => file.durationSeconds
            );
        await library.addFolder(FILMS);
        await until(async () => (await lengths())[1] !== undefined);

        expect(measure).toHaveBeenCalledTimes(2);
        expect(await lengths()).toEqual([60, 60, undefined]);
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
        await until(async () => (await titles(library)).includes('Neuf'));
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
            lengths: { alien: 7_020, dune: 'longue' },
            places: { alien: place, dune: { at: 'hier' } },
            reading: {
                files: [null, { id: 'nu' }, film('Dune'), film('Alien')],
                missingRoots: 'E:',
            },
            'video-sizes': { alien: HD, dune: { height: '1600', width: 3840 } },
        };
        for (const [name, value] of Object.entries(kept)) {
            await writeFile(fileOf(name), JSON.stringify(value));
        }

        const { files, folders } = await start().contents();
        expect(folders).toEqual([{ missing: false, path: FILMS }]);
        expect(
            files.map(({ durationSeconds, id, place, videoSize }) => [
                id,
                place,
                durationSeconds,
                videoSize,
            ])
        ).toEqual([
            ['dune', undefined, undefined, undefined],
            ['alien', place, 7_020, HD],
        ]);
    });

    it('is the app’s own on a real folder, without the downloads of Aurora', async () => {
        const series = join(folder, 'Séries');
        await mkdir(series);
        for (const name of ['Dark.S01E01.mkv', 'Dark.S01E02.mkv']) {
            await writeFile(join(series, name), 'film');
        }
        const dune = join(series, 'Dune (2021).mkv');
        await writeFile(dune, '');
        // Any smaller, a video that says no episode is not a film.
        await truncate(dune, 11 * 1024 * 1024);
        mockData = folder;
        // Windows gives one name in any case.
        mockDownloads = [join(series, 'dark.s01e02.MKV')];
        const { pcLibrary } = await import('./pc-library.instance');

        const { files, folders } = await pcLibrary.addFolder(series);
        expect(folders).toEqual([{ missing: false, path: series }]);
        const [dark, ...others] = files.filter(({ kind }) => kind !== 'film');
        expect(dark.episode).toBe(1);
        expect(others).toEqual([]);
        // Its length and its picture, by the app's own ffmpeg.
        const film = async () =>
            (await pcLibrary.contents()).files.find(
                ({ kind }) => kind === 'film'
            );
        for (let turn = 0; turn < 100; turn += 1) {
            const { durationSeconds, videoSize } = (await film()) ?? {};
            if (durationSeconds && videoSize) break;
            await wait(10);
        }
        expect(await film()).toMatchObject({
            durationSeconds: 9_312,
            title: 'Dune',
            videoSize: ULTRA_HD,
        });

        const file = join(series, 'Dark.S01E01.mkv');
        expect(await pcLibrary.pathOf(dark.id)).toBe(file);
        await rm(file);
        expect(await pcLibrary.pathOf(dark.id)).toBeNull();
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

    it('gives its phone the films our player reads, without their place on the disk (Hugo, 25 Dec 2026 at 16:49)', async () => {
        const at = (name: string) => join(FILMS, name);
        disk = {
            files: [
                { ...film('Dune'), posterPath: at('Dune.jpg') },
                { ...film('Vieux'), path: at('Vieux.avi') },
            ],
            missingRoots: [],
        };
        const library = start();
        await library.addFolder(FILMS);
        const open = jest.fn(
            async () => 'http://127.0.0.1:1/film/key/film.mkv'
        );
        const phone = hostedPcLibrary(library, { open });
        const place = { durationSeconds: 100, positionSeconds: 42 };
        await phone.savePlace('dune', place);

        const told = await phone.contents();
        expect(told.folders).toEqual([]);
        expect(told.files).toEqual([
            expect.objectContaining({
                id: 'dune',
                place: expect.objectContaining(place),
                posterUrl: expect.stringMatching(/^http:\/\/127\.0\.0\.1:1\//),
            }),
        ]);
        expect(JSON.stringify(told)).not.toContain('disque');

        expect(await phone.open('dune')).toBe(
            'http://127.0.0.1:1/film/key/film.mkv'
        );
        // Not in its list, whatever it asks for.
        expect(await phone.open('vieux')).toBeNull();
        expect(await phone.open('C:/Windows/notepad.exe')).toBeNull();
        gone = [at('Dune.mkv')];
        expect(await phone.open('dune')).toBeNull();
        expect(open.mock.calls).toEqual([[at('Dune.mkv')]]);
    });

    it('has the disk read for a phone that comes, not at each question of one that stays', async () => {
        const library = start();
        await library.addFolder(FILMS);
        const phone = hostedPcLibrary(library, { open: jest.fn() });
        let clock = Date.now();
        jest.spyOn(Date, 'now').mockImplementation(() => clock);
        const asks = async (times: number, everySeconds: number) => {
            for (let time = 0; time < times; time += 1) {
                clock += everySeconds * 1_000;
                await phone.contents();
                // Asked so, it reads nothing: it says when the disk is read.
                while ((await library.contents(Infinity)).reading)
                    await wait(1);
            }
            return scan.mock.calls.length;
        };
        scan.mockClear();

        expect(await asks(1, 100)).toBe(1);
        // On its Home for seven minutes, then for eleven.
        expect(await asks(28, 15)).toBe(1);
        expect(await asks(16, 15)).toBe(2);
        // Two minutes in his pocket.
        expect(await asks(1, 120)).toBe(3);
    });
});
