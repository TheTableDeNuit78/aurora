import {
    mkdirSync,
    mkdtempSync,
    rmSync,
    truncateSync,
    utimesSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { readNfo } from './pc-library-nfo';
import { type FileOnDisk, scanPcLibrary } from './pc-library-scan';

const FILM = 11 * 1024 * 1024;
const NOTHING_OWN = { isOwn: () => false };

describe('scanPcLibrary', () => {
    let disk: string;

    beforeEach(() => {
        disk = mkdtempSync(join(tmpdir(), 'pc-library-'));
    });

    afterEach(() => {
        rmSync(disk, { force: true, recursive: true });
    });

    /** `size`: of a file full of nothing; a text is written as it is. */
    function put(path: string, content: number | string = FILM): string {
        const file = join(disk, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, typeof content === 'string' ? content : '');
        if (typeof content === 'number') truncateSync(file, content);
        return file;
    }

    const paths = (files: readonly FileOnDisk[]) =>
        files
            .map(({ path }) => relative(disk, path).replace(/\\/g, '/'))
            .sort();

    async function scan(...roots: string[]) {
        return scanPcLibrary(
            roots.length > 0 ? roots.map((root) => join(disk, root)) : [disk],
            NOTHING_OWN
        );
    }

    it('rend un film avec son affiche, ses sous-titres et ce que dit son .nfo', async () => {
        const path = put('Films/Dune.2021.1080p.mkv');
        put(
            'Films/Dune.2021.1080p.nfo',
            '<movie><title>Dune : Première partie</title><tmdbid>438631</tmdbid></movie>'
        );
        const poster = put('Films/dune.2021.1080p-poster.JPG', 'x');
        const fr = put('Films/Dune.2021.1080p.fre.forced.srt', 'x');
        const br = put('Films/Dune.2021.1080p.pt-br2.SRT', 'x');
        utimesSync(path, new Date(2026, 0, 2), new Date(2026, 0, 2));

        const { files, missingRoots } = await scan();

        expect(missingRoots).toEqual([]);
        expect(files).toEqual([
            {
                id: expect.stringMatching(/^[a-z0-9]{20}$/),
                kind: 'film',
                modifiedAt: new Date(2026, 0, 2).getTime(),
                path,
                posterPath: poster,
                sizeBytes: FILM,
                subtitles: expect.arrayContaining([
                    { forced: true, language: 'fr', path: fr },
                    { forced: false, language: 'pt-BR', path: br },
                ]),
                title: 'Dune : Première partie',
                tmdbId: 438631,
                year: 2021,
            },
        ]);
        expect(files[0].subtitles).toHaveLength(2);
    });

    it('range les épisodes sous leur série, dont le dossier parle pour ses saisons', async () => {
        put(
            'Lost (2004)/tvshow.nfo',
            '<tvshow><title>Lost, les disparus</title><uniqueid type="tmdb">4607</uniqueid></tvshow>'
        );
        const poster = put('Lost (2004)/poster.jpg', 'x');
        put('Lost (2004)/Saison 1/01.mkv');
        put(
            'Lost (2004)/Saison 1/01.nfo',
            '<episodedetails><title>Le Réveil</title><uniqueid type="tmdb">334055</uniqueid></episodedetails>'
        );
        put('Lost (2004)/Saison 1/Lost.S01E02.MULTi.mkv', 1024);

        const { files } = await scan();

        expect(
            files.map(({ episode, title }) => [episode, title]).sort()
        ).toEqual([
            [1, 'Le Réveil'],
            [2, ''],
        ]);
        for (const file of files) {
            expect(file).toMatchObject({
                kind: 'episode',
                posterPath: poster,
                season: 1,
                seriesTitle: 'Lost, les disparus',
                // The series', never the episode's own.
                tmdbId: 4607,
                year: 2004,
            });
        }
    });

    it('laisse de côté ce qui n’est pas un film', async () => {
        put('Film.mkv');
        put('clip.mp4', 9 * 1024 * 1024);
        put('vide.mkv', 0);
        put('Film-sample.mkv');
        put('Film bande-annonce.mp4');
        put('notes.txt');
        put('FR - FRANCE 3 HEVC - 2026-09-20 20h37.ts');
        put('Jeu/steamapps/common/cinematique.mp4');
        put('Film.mp4.hls/000001.ts');
        put('.cache/Autre.mkv');
        put('Film/Extras/Entretien.mkv');
        put('Caché/.ignore', '');
        put('Caché/Secret.mkv');

        expect(paths((await scan()).files)).toEqual(['Film.mkv']);
    });

    it('ne prend ni les téléchargements d’Aurora, ni deux fois le même fichier', async () => {
        const own = put('Aurora/Pris.mkv');
        put('Films/Même.mkv');
        put('Sauvegarde/MÊME.mkv');
        put('Sauvegarde/Même.mkv.bak/Même.mkv', FILM + 1);

        const { files } = await scanPcLibrary(
            // The same folder again, and one inside it.
            [join(disk, 'Films'), disk, disk],
            { isOwn: (path) => path === own }
        );

        expect(files).toHaveLength(2);
        expect(new Set(files.map(({ sizeBytes }) => sizeBytes)).size).toBe(2);
    });

    it('garde son numéro quand le fichier change de dossier', async () => {
        put('A/Film.mkv');
        put('B/film.MKV');
        const [first] = (await scan('A')).files;
        const [moved] = (await scan('B')).files;
        expect(moved.id).toBe(first.id);
    });

    it('dit le dossier absent, et lit les autres', async () => {
        put('Films/Film.mkv');
        const { files, missingRoots } = await scan('Débranché', 'Films');
        expect(missingRoots).toEqual([join(disk, 'Débranché')]);
        expect(paths(files)).toEqual(['Films/Film.mkv']);

        // Unplugged while it is read: absent too, not emptied.
        const usb = join(disk, 'USB');
        put('USB/Film.mkv');
        const unplugged = await scanPcLibrary([usb], {
            isOwn: () => {
                rmSync(usb, { recursive: true });
                return false;
            },
        });
        expect(unplugged).toEqual({ files: [], missingRoots: [usb] });
    });

    it('ne donne à un film que ce qui est à lui', async () => {
        put('Films/folder.jpg', 'x');
        put('Films/Film.mkv');
        put('Films/Film.Extended.mkv');
        put('Films/Film.Extended.fr.srt', 'x');
        put('Films/Dune.2021.1080p-GRP/abc123.mkv');
        const cover = put('Films/Dune.2021.1080p-GRP/cover.png', 'x');
        put('Films/Dark.S01.1080p/Dark.S01E01.mkv');
        put(
            'Films/Dark.S01.1080p/Dark.S01E01.nfo',
            '<episodedetails><uniqueid type="tmdb">1339318</uniqueid></episodedetails>'
        );

        const { files } = await scan();
        const of = (name: string) =>
            files.find(({ path }) => path.endsWith(name));

        // One picture for a whole folder is nobody's.
        expect(of('Film.mkv')).toMatchObject({ subtitles: [], title: 'Film' });
        expect(of('Film.mkv')?.posterPath).toBeUndefined();
        expect(of('Film.Extended.mkv')?.subtitles).toHaveLength(1);
        // Alone in a folder that names it better.
        expect(of('abc123.mkv')).toMatchObject({
            posterPath: cover,
            title: 'Dune',
            year: 2021,
        });
        expect(of('Dark.S01E01.mkv')).toMatchObject({ seriesTitle: 'Dark' });
        expect(of('Dark.S01E01.mkv')?.posterPath).toBeUndefined();
        // The episode's number, never given as its series'.
        expect(of('Dark.S01E01.mkv')?.tmdbId).toBeUndefined();
    });
});

describe('readNfo', () => {
    it.each<[string, string, object]>([
        [
            'le CDATA et les entités',
            '<?xml version="1.0"?>\n<movie><title><![CDATA[Tom & Jerry]]></title><year>1992</year></movie>',
            { kind: 'film', title: 'Tom & Jerry', year: 1992 },
        ],
        [
            'jamais le nom d’un acteur ou d’une saga',
            '<movie><set><title>Saga</title></set><actor><title>X</title></actor><originaltitle>Up</originaltitle><premiered>2009-05-28</premiered></movie>',
            { kind: 'film', title: 'Up', year: 2009 },
        ],
        [
            'le premier de deux épisodes',
            '<episodedetails><title>Un</title><showtitle>Lost</showtitle><season>0</season><episode>1</episode></episodedetails><episodedetails><title>Deux</title><episode>2</episode></episodedetails>',
            {
                episode: 1,
                kind: 'episode',
                season: 0,
                seriesTitle: 'Lost',
                title: 'Un',
            },
        ],
        [
            'une adresse seule',
            'https://www.themoviedb.org/movie/27205-inception',
            { kind: 'film', tmdbId: 27205 },
        ],
        [
            'un fichier coupé',
            '<movie><title>Up</title><plot>Il',
            { kind: 'film', title: 'Up' },
        ],
        ['le dessin d’une équipe', '░▒▓ GRP <3 presents ▓▒░', {}],
    ])('%s', (_what, text, facts) => {
        expect(readNfo(text)).toEqual(facts);
    });
});
