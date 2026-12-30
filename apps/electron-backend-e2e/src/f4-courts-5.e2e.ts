import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { cpus } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import sharp = require('sharp');
import {
    addXtreamPortal,
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    test,
    workspaceRoot,
} from './electron-test-fixtures';
import {
    openAuroraOnceReady,
    waitForXtreamImportCompleted,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';

// ---------------------------------------------------------------------------
// The speed race of the three short passes of the PC's probe, and of the
// app's launch, on GitHub's machines (window 4, 29 Dec 2026, C731; made from
// its race of Direct): the probe itself, tools/aurora-speed/measure.cjs,
// untouched, on the real app opened in turn with each side, over a made-up
// catalog of the size of a real one. A measure played once, never committed.
//
// One build, three copies: C, the app; D, the same files; L, the app slowed on
// purpose, 40 ms of work at a time: at every click, and once as its main
// script is read, for the launch has no click. The judge (juger.cjs) wants
// nothing slower in D, and names what L slows. It reads the numbers of the six
// machines together; a machine is green when it has made them.
//
// With f4-courts-avant.json beside it, the race judges A PAIR the PC has
// already judged: A, the app before the change, takes the place of L; C is the
// app with the change, D the same files again.
// ---------------------------------------------------------------------------

type Side = 'A' | 'C' | 'D' | 'L';
/** The files as the app before had them; null: it did not have the file. */
const BEFORE_FILE = join(__dirname, 'f4-courts-avant.json');
const BEFORE = existsSync(BEFORE_FILE)
    ? (JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) as {
          backend: boolean;
          files: Record<string, string | null>;
      })
    : null;
const THIRD: Side = BEFORE ? 'A' : 'L';
/** Every order once over the six machines, each then played backwards. */
const ORDERS = ['CDL', 'LDC', 'DLC', 'CLD', 'LCD', 'DCL'];
const MACHINE = Number(/-(\d)\.e2e\./.exec(basename(__filename))?.[1] ?? 1);
const ORDER = ORDERS[(MACHINE - 1) % ORDERS.length]
    .replace('L', THIRD)
    .split('') as Side[];
const ROUNDS: Side[][] = [ORDER, [...ORDER].reverse()];

/** One launch of the probe: `option`, its environment word; `still`, without animations. */
interface Part {
    name: string;
    option?: string;
    still: boolean;
}
/**
 * The five launches of a side in each round, as run-speed-locks.sh plays them
 * on the PC: Series first, without the animations; Live first, then Series
 * after a change of the catalog seen from Favorites, with and without. The
 * judge reads the name in front of each gesture.
 */
const PARTS: Part[] = [
    { name: 'S', option: 'MESURE_SERIES_D_ABORD', still: true },
    { name: 'dN', option: 'MESURE_DIRECT_D_ABORD', still: false },
    { name: 'dR', option: 'MESURE_DIRECT_D_ABORD', still: true },
    { name: 'hN', option: 'MESURE_HORS_ACCUEIL', still: false },
    { name: 'hR', option: 'MESURE_HORS_ACCUEIL', still: true },
];

/** A launch is 4 min at most: the last one still ends inside the test's own time. */
const PASS_MS = 240_000;
const LAST_START_MS = 35 * 60_000;
const SLOWER_MS = 40;
/** What L does more, in front of its main script. */
const SLOWED = `{const w=()=>{const t=performance.now();while(performance.now()-t<${SLOWER_MS});};w();addEventListener('click',w,true);}\n`;
const WEB = join(workspaceRoot, 'dist/apps/web');
const SIDES = join(workspaceRoot, 'dist/course');
const TOOLS = join(workspaceRoot, 'tools/aurora-speed');
/** What a side is made of: the page, and the backend when the pair moves it. */
const BUILT: Record<string, string> = {
    web: WEB,
    ...(BEFORE?.backend
        ? { backend: join(workspaceRoot, 'dist/apps/electron-backend') }
        : {}),
};
const ELECTRON = join(
    workspaceRoot,
    'node_modules/electron/dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron'
);
/** The place where the probe looks for the profile of its pass. */
const PROFILE = join(workspaceRoot, '.aurora/profil-mesure-speed-f4');
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

const MEASURES = [
    'contenu',
    'complet',
    'accueilContenu',
    'introPartie',
] as const;
type Times = Partial<Record<(typeof MEASURES)[number], number | null>>;
interface Step extends Times {
    ecran: string;
    erreur?: string;
    tour: number;
}
interface Report {
    demarrage: Times & Record<string, unknown>;
    etapes: Step[];
    prepare?: object;
    vue: object;
}

/** A provider with the catalog of chargement-serveur.cjs, and its posters. */
async function serveCatalog(): Promise<{ origin: string; server: Server }> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { preparer } = require(join(TOOLS, 'chargement-serveur.cjs')) as {
        preparer: (base: string) => Record<string, Buffer>;
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { repondre } = require(join(TOOLS, 'lecteur-serveur.cjs')) as {
        repondre: (action: string, id?: string, extension?: string) => unknown;
    };
    const poster = readFileSync(
        join(
            workspaceRoot,
            'apps/web/src/assets/icons/android-chrome-512x512.png'
        )
    );
    let lists: Record<string, Buffer> = {};
    const send = (
        response: ServerResponse,
        type: string,
        body: Buffer,
        status = 200
    ) => {
        response.writeHead(status, {
            'access-control-allow-headers': '*',
            'access-control-allow-origin': '*',
            'cache-control': type.startsWith('image/')
                ? 'public, max-age=86400'
                : 'no-store',
            'content-length': body.length,
            'content-type': type,
        });
        response.end(body);
    };
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        if (/^\/(affiches|logos|series)\//.test(url.pathname))
            return send(response, 'image/png', poster);
        const json = (value: unknown, status = 200) =>
            send(
                response,
                'application/json',
                Buffer.from(JSON.stringify(value)),
                status
            );
        if (request.method === 'OPTIONS') return json({});
        if (url.pathname !== '/player_api.php') return json({}, 404);
        const action = url.searchParams.get('action') ?? '';
        const list = lists[action];
        if (list) return send(response, 'application/json', list);
        if (action === 'get_series_info')
            return json(series(url.searchParams.get('series_id') ?? '1'));
        if (/epg|table/.test(action)) return json({ epg_listings: [] });
        const answer = repondre(
            action,
            url.searchParams.get('vod_id') ?? '1',
            'mp4'
        ) as { info?: object } | null;
        // The sheet's own poster, at the card's address: without one the app
        // draws the title's letters, and « complet » never comes.
        if (answer?.info) {
            const start = `http://${request.headers.host}/affiches/`;
            const film = url.searchParams.get('vod_id') ?? '1';
            answer.info = {
                ...answer.info,
                movie_image: `${start}${film.padStart(76 - start.length, '0')}.jpg`,
            };
        }
        return answer ? json(answer) : json({}, 404);
    });
    await new Promise<void>((ready) =>
        server.listen(0, '127.0.0.1', () => ready())
    );
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    lists = preparer(origin);
    return { origin, server };
}

/** Two seasons of ten episodes, for the sheet the warming pass opens. */
function series(id: string): object {
    const episodes = (season: number) =>
        Array.from({ length: 10 }, (_, index) => ({
            added: '1700000000',
            container_extension: 'mp4',
            custom_sid: '',
            direct_source: '',
            episode_num: index + 1,
            id: String(Number(id) * 1000 + season * 100 + index + 1),
            info: { duration: '00:45:00', duration_secs: 2700, plot: '' },
            season,
            title: `Épisode ${index + 1} de la saison ${season}`,
        }));
    return {
        episodes: { 1: episodes(1), 2: episodes(2) },
        info: {
            cast: '',
            cover: '',
            genre: 'Drame',
            name: `Série de mesure ${id.padStart(6, '0')}`,
            plot: 'Une série fabriquée pour mesurer une fiche.',
            releaseDate: '2021-01-01',
        },
        seasons: [1, 2].map((season) => ({
            episode_count: 10,
            id: season,
            name: `Saison ${season}`,
            season_number: season,
        })),
    };
}

/** Windows may still hold a file of the app that has just closed. */
async function move(from: string, to: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
        try {
            renameSync(from, to);
            return;
        } catch (error) {
            if (attempt === 40) throw error;
            await pause(250);
        }
    }
}

/** One side's folders put in place, or taken back. */
async function place(side: Side, inPlace: boolean): Promise<void> {
    mkdirSync(join(SIDES, side), { recursive: true });
    for (const [part, folder] of Object.entries(BUILT)) {
        const kept = join(SIDES, side, part);
        await (inPlace ? move(kept, folder) : move(folder, kept));
    }
}

/** The page in production; the backend as every other test builds it. */
function buildApp(): void {
    for (const target of [
        'web:build:production',
        ...(BEFORE?.backend
            ? ['electron-backend:build-worker', 'electron-backend:build-e2e']
            : []),
    ])
        execFileSync(
            `pnpm nx run ${target} --excludeTaskDependencies --output-style=static`,
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
}

/** The files of the app before in place; gives back what undoes it. */
function goBack(files: Record<string, string | null>): () => void {
    const after = Object.keys(files).map((file) => {
        const path = join(workspaceRoot, file);
        return { content: existsSync(path) ? readFileSync(path) : null, path };
    });
    for (const [file, content] of Object.entries(files)) {
        const path = join(workspaceRoot, file);
        if (content === null) rmSync(path);
        else {
            // the app after may have lost the whole folder
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, content);
        }
    }
    return () => {
        for (const { content, path } of after)
            if (content === null) rmSync(path, { force: true });
            else writeFileSync(path, content);
    };
}

/** One number for a side's files, names and contents. */
function digest(side: Side): string {
    const folder = join(SIDES, side);
    const hash = createHash('sha1');
    for (const path of readdirSync(folder, {
        recursive: true,
        withFileTypes: true,
    })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .sort())
        hash.update(relative(folder, path)).update(readFileSync(path));
    return hash.digest('hex');
}

/** The app moves, as on his PC, whatever this machine's Windows asks for. */
const MOVES = '--force-prefers-no-reduced-motion';
/** One launch of the app, and what ends it. */
function launch(port: number, asked: string[] = [MOVES]) {
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([
            `--remote-debugging-port=${port}`,
            '--mute-audio',
            // Material reads this wish once, as the app opens, before the probe is
            // there: a server's Windows has none, the PC's asks for animations.
            '--force-prefers-no-reduced-motion',
            ...asked,
        ]),
        {
            cwd: workspaceRoot,
            // The app's intro plays, as pass.sh leaves it to this probe: a
            // launch is timed up to it.
            env: buildElectronLaunchEnvironment(PROFILE, {
                env: { IPTVNATOR_E2E_INTRO: 'play' },
            }),
            stdio: 'ignore',
        }
    );
    const exited = new Promise<void>((done) => app.once('exit', () => done()));
    return async () => {
        await Promise.race([exited, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    };
}

/** The PC's probe on one launch of the app; it closes the app itself. */
async function probe(
    port: number,
    { option, still }: Omit<Part, 'name'>
): Promise<Report> {
    const result = join(SIDES, `passage-${port}.json`);
    const over = launch(port);
    try {
        const measure = spawn(
            process.execPath,
            [
                join(TOOLS, 'measure.cjs'),
                String(port),
                result,
                ...(still ? ['--sans-animations'] : []),
            ],
            {
                cwd: workspaceRoot,
                env: {
                    ...process.env,
                    AURORA_MAIN: workspaceRoot,
                    SPEED_WINDOW: 'f4',
                    ...(option ? { [option]: '1' } : {}),
                },
                stdio: ['ignore', 'pipe', 'pipe'],
            }
        );
        let said = '';
        for (const stream of [measure.stdout, measure.stderr])
            stream.on('data', (chunk: Buffer) => (said += chunk.toString()));
        const tooLong = setTimeout(() => measure.kill(), PASS_MS);
        const code = await new Promise((done) => measure.once('exit', done));
        clearTimeout(tooLong);
        if (code !== 0)
            throw new Error(`measure.cjs, code ${code}: ${said.slice(-400)}`);
        return JSON.parse(readFileSync(result, 'utf8'));
    } finally {
        await over();
    }
}

/**
 * The steps of one launch under its part's name. Live first, with animations,
 * gives the app's launch too: before its first click it is like any other.
 */
function named(
    part: string,
    { demarrage, etapes }: Pick<Report, 'demarrage' | 'etapes'>
): Step[] {
    const { accueilContenu, introPartie } = demarrage;
    return [
        ...(part === 'dN'
            ? [{ accueilContenu, ecran: 'demarrage', introPartie, tour: 1 }]
            : []),
        ...etapes,
    ].map((step) => ({ ...step, ecran: `${part} ${step.ecran}` }));
}

interface Pass {
    cote: Side;
    etapes: Step[];
    tour: number;
}

/** Every pass, its times in columns, in the order of one list of gestures. */
function report(passes: Pass[], errorLength: number): string[] {
    const nameOf = (step: Step) => `${step.ecran} ${step.tour}`;
    const names = [
        ...new Set(passes.flatMap(({ etapes }) => etapes.map(nameOf))),
    ];
    return [
        `GESTES ${JSON.stringify(names)}`,
        ...passes.map(({ cote, etapes, tour }) => {
            const steps = new Map(etapes.map((step) => [nameOf(step), step]));
            const columns = MEASURES.map((measure) => [
                measure,
                // Written short: « 17,,34 », the second gesture has no time.
                names.map((name) => steps.get(name)?.[measure] ?? '').join(),
            ]);
            const errors = etapes.flatMap((step) =>
                step.erreur
                    ? [
                          [
                              names.indexOf(nameOf(step)),
                              step.erreur.slice(0, errorLength),
                          ],
                      ]
                    : []
            );
            return `PASSE ${JSON.stringify({ cote, tour, ...Object.fromEntries(columns), erreurs: errors })}`;
        }),
    ];
}

// The numbers as grey squares: GitHub gives a picture back as a JPEG, where a
// long text cannot be read any more (read back by lire-carres.cjs).
const WIDE = 137;
const HIGH = 136;
const SQUARE = 8;
const ROOM = Math.floor((WIDE * HIGH) / 4);
const pack = (lines: string[]) =>
    brotliCompressSync(Buffer.from(lines.join('\n')));
async function draw(path: string, packed: Buffer): Promise<void> {
    if (packed.length + 2 > ROOM)
        throw new Error(`${packed.length} bytes for a picture of ${ROOM}`);
    const bytes = Buffer.alloc(ROOM);
    bytes.writeUInt16BE(packed.length);
    packed.copy(bytes, 2);
    const width = WIDE * SQUARE;
    const points = Buffer.alloc(width * HIGH * SQUARE);
    for (let i = 0; i < WIDE * HIGH; i++) {
        const grey = ((bytes[i >> 2] >> (6 - 2 * (i & 3))) & 3) * 85;
        const left = (i % WIDE) * SQUARE;
        const top = Math.floor(i / WIDE) * SQUARE;
        for (let y = top; y < top + SQUARE; y++)
            points.fill(grey, y * width + left, y * width + left + SQUARE);
    }
    await sharp(points, {
        raw: { channels: 1, height: HIGH * SQUARE, width },
    })
        .png()
        .toFile(path);
}

test(`@electron @aurora la course des passages courts et du lancement, la même app deux fois et ${BEFORE ? "celle d'avant" : 'une ralentie'} (la 4, une mesure)`, async () => {
    test.setTimeout(40 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const lines = [
        `COURSE ${JSON.stringify({ machine: MACHINE, paire: !!BEFORE, partie: 'courts', processeur: cpus()[0]?.model, ROUNDS })}`,
    ];
    const played: Pass[] = [];
    const missed: string[] = [];
    const note = (what: string) => lines.push(`${seconds()} s : ${what}`);
    const { origin, server } = await serveCatalog();
    const kept = (name: string) => `${PROFILE}-${name}`;
    const copy = (from: string, to: string) => {
        rmSync(to, {
            force: true,
            maxRetries: 20,
            recursive: true,
            retryDelay: 250,
        });
        cpSync(from, to, { recursive: true });
    };
    /** The app built and copied, one folder for each side. */
    const makeSides = async () => {
        buildApp();
        for (const side of BEFORE ? ['D'] : ['D', 'L'])
            for (const [part, folder] of Object.entries(BUILT))
                cpSync(folder, join(SIDES, side, part), { recursive: true });
        await place('C', false);
        if (BEFORE) {
            const comeBack = goBack(BEFORE.files);
            try {
                buildApp();
            } finally {
                comeBack();
            }
            await place('A', false);
            expect(digest('D'), 'D is C').toBe(digest('C'));
            expect(digest('A'), 'A is another app').not.toBe(digest('C'));
            note('bâties, la paire');
            return;
        }
        const web = join(SIDES, 'L', 'web');
        const mains = readdirSync(web).filter((file) =>
            /^main[.-].*\.js$/.test(file)
        );
        expect(mains, 'the page has one main script').toHaveLength(1);
        const main = join(web, mains[0]);
        writeFileSync(main, SLOWED + readFileSync(main, 'utf8'));
        note('bâtie, trois copies');
    };
    try {
        for (const folder of [PROFILE, SIDES]) {
            rmSync(folder, { force: true, recursive: true });
            mkdirSync(folder, { recursive: true });
        }
        // The profile is born in the app of before: it refuses a base that a
        // newer one has opened, and the newer one brings the base up to date.
        if (BEFORE) {
            await makeSides();
            await place('A', true);
        }
        const app = await launchElectronApp(PROFILE);
        const page = app.mainWindow;
        try {
            await addXtreamPortal(page, {
                password: 'mesure',
                serverUrl: origin,
                username: 'mesure-1',
            });
            const playlistId = xtreamPlaylistIdFromUrl(page.url());
            if (!playlistId) throw new Error('no playlist in the address');
            await waitForXtreamImportCompleted(page, playlistId, 300_000);
            await openAuroraOnceReady(page, 120_000);
            const counts = await page.evaluate(async (id) => {
                const films = await window.electron.dbGetContent(id, 'movie');
                const shows = await window.electron.dbGetContent(id, 'series');
                for (const title of [...films.slice(0, 3), ...shows.slice(0, 2)])
                    await window.electron.dbAddFavorite(title.id, id);
                return {
                    favoris: (await window.electron.dbGetAllGlobalFavorites())
                        .length,
                    films: films.length,
                    series: shows.length,
                };
            }, playlistId);
            note(`importé ${JSON.stringify(counts)}`);
            expect(counts.favoris).toBe(5);
            await goToDashboard(page);
            await expect(
                page.locator('.rails-page img').first()
            ).toBeVisible({ timeout: 60_000 });
        } finally {
            await closeElectronApp(app);
        }
        if (BEFORE) await place('A', false);
        else await makeSides();

        let port = 9400;
        const play = async (
            side: Side,
            from: string,
            part: Omit<Part, 'name'>
        ) => {
            copy(from, PROFILE);
            await place(side, true);
            try {
                return await probe(++port, part);
            } finally {
                await place(side, false);
            }
        };
        // What the app does once after an import is done before anything is
        // counted; then each side leaves its own profile, its own script warm.
        copy(PROFILE, kept('importe'));
        await play(BEFORE ? 'A' : 'C', kept('importe'), { still: true });
        copy(PROFILE, kept('pret'));
        for (const side of ORDER) {
            await play(side, kept('pret'), {
                option: 'MESURE_DEMARRAGE_SEUL',
                still: true,
            });
            copy(PROFILE, kept(side));
        }
        note('trois profils prêts');

        for (const [index, order] of ROUNDS.entries()) {
            const passes = order.map(
                (cote): Pass => ({ cote, etapes: [], tour: index + 1 })
            );
            played.push(...passes);
            for (const part of PARTS) {
                const from = Date.now();
                for (const pass of passes) {
                    const { cote, etapes, tour } = pass;
                    if (Date.now() - started > LAST_START_MS) {
                        missed.push(`${part.name} ${cote}${tour} : plus le temps`);
                        continue;
                    }
                    try {
                        const read = await play(cote, kept(cote), part);
                        etapes.push(...named(part.name, read));
                        if (index === 0 && pass === passes[0])
                            lines.push(
                                `VUE ${JSON.stringify({ part: part.name, vue: read.vue, demarrage: read.demarrage, prepare: read.prepare })}`
                            );
                    } catch (error) {
                        missed.push(
                            `${part.name} ${cote}${tour} : ${String(error).slice(0, 300)}`
                        );
                    }
                }
                note(
                    `${part.name}, tour ${index + 1}, en ${Math.round((Date.now() - from) / 1000)} s`
                );
            }
        }
        note('fini');
        expect(missed).toEqual([]);
    } catch (error) {
        lines.push(`ERREUR ${String(error).slice(0, 900)}`);
        throw error;
    } finally {
        lines.push(`RATÉS ${JSON.stringify(missed)}`);
        // The errors are cut before a time is lost: the times always fit.
        const packed = [160, 40, 0]
            .map((length) => pack([...lines, ...report(played, length)]))
            .find((bytes) => bytes.length + 2 <= ROOM);
        await draw(
            test.info().outputPath('sonde-mesures.png'),
            packed ?? pack(lines)
        );
        server.closeAllConnections();
        server.close();
        for (const path of [
            PROFILE,
            ...['importe', 'pret', 'C', 'D', THIRD].map(kept),
        ])
            rmSync(path, { force: true, recursive: true });
    }
});
