import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    appendFileSync,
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
import { basename, join, relative } from 'node:path';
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
// The part « lecture » of the speed locks on GitHub's machines (window 4, 29
// Dec 2026, C731), born of the player's: a film or a series taken up again, the
// episodes, the showcase, an account that loads, the launch. The PC's own
// probe, tools/aurora-speed/gestures-f4/gestes-lecture/sonde.cjs, untouched, on
// the real app opened in turn with each side. A measure played once, never
// committed.
//
// One build, three copies: C, the app; D, the same files; L, the app with 40 ms
// of work added to every click and key, to a pointer that comes over something
// (the edge opens the episodes without a click), and at the very top of
// index.html: the launch ends at the first picture painted, the waiting screen
// written there. The judge (juger.cjs) reads the locks of
// lecture-ceilings-f4.json over the six machines together. The file's name says
// the machine and what it plays: « reduit », without animations; « normal »,
// with; « voir », one pass of C and one of L without animations, to see what a
// machine lacks. With f4-lecture-avant.json beside it, A, the app before a
// change the PC has already judged, takes the place of L.
//
// Nothing leaves the machine: a made-up catalog, then the film and the
// episodes that gestes-lecture/serveur.cjs plays there, as on the PC
// (lecteur-brancher.cjs).
// ---------------------------------------------------------------------------

type Side = 'A' | 'C' | 'D' | 'L';
/** The files as the app before had them; null: it did not have the file. */
const BEFORE_FILE = join(__dirname, 'f4-lecture-avant.json');
const BEFORE = existsSync(BEFORE_FILE)
    ? (JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) as {
          backend: boolean;
          files: Record<string, string | null>;
      })
    : null;
const THIRD: Side = BEFORE ? 'A' : 'L';
/** Every order once over the six machines, each then played backwards. */
const ORDERS = ['CDL', 'LDC', 'DLC', 'CLD', 'LCD', 'DCL'];
const [, KIND = 'normal', NUMBER = '1'] =
    /-(voir|reduit|normal)-(\d)\.e2e\./.exec(basename(__filename)) ?? [];
const MODE = KIND === 'normal' ? 'normal' : 'reduit';
const MACHINE = Number(NUMBER);
const ORDER = ORDERS[(MACHINE - 1) % ORDERS.length]
    .replace('L', THIRD)
    .split('') as Side[];
const PASSES: Side[] =
    KIND === 'voir' ? ['C', THIRD] : [...ORDER, ...[...ORDER].reverse()];
const LAST_START_MS = 33 * 60_000;
const SLOWER_MS = 40;
const SLOWED = ['click', 'keydown', 'pointerenter'];
const WEB = join(workspaceRoot, 'dist/apps/web');
const HOME = join(workspaceRoot, 'dist/course-lecture');
const SIDES = join(HOME, 'cotes');
/** Where the probes look for the profile (AURORA_MAIN, SPEED_WINDOW), under a name lecteur-brancher.cjs takes. */
const PROFILE = join(HOME, '.aurora/profil-mesure-speed-course');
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
const TOOLS = join(workspaceRoot, 'tools/aurora-speed');
const SCREENS = join(TOOLS, 'measure.cjs');
const SUITE = join(TOOLS, 'gestures-f4/gestes-lecture/sonde.cjs');
const FILMS = join(TOOLS, 'lecteur-serveur.cjs');
/** TMDB's names lead nowhere: nothing may leave the machine. */
const NOWHERE =
    '--host-resolver-rules=MAP api.themoviedb.org 127.0.0.1:9,MAP image.tmdb.org 127.0.0.1:9';
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** One of the PC's tools; AURORA_MAIN is set before, it says where the films live. */
function tool<T>(name: string): T {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require(join(TOOLS, name)) as T;
}

interface Step {
    ecran: string;
    tour: number;
    contenu?: number | null;
    complet?: number | null;
    /** The effect drawn, not only written: what the season's lock reads. */
    apresImage?: number | null;
    /** What the new video went through, each at its first time. */
    moments?: Record<string, number>;
    /** Every time the page stood still for 50 ms or more, in ms. */
    longues?: number[];
    erreur?: string;
    /** The gesture was not there to be played, and may be missing. */
    passe?: string;
}
interface Pass {
    etapes: Step[];
    images: string;
    serveur?: object;
    vue?: object;
}

/**
 * A provider with the catalog of chargement-serveur.cjs, and its posters. The
 * account knows it as « localhost », the posters as 127.0.0.1: once the account
 * goes to the films' own server, lecteur-brancher.cjs refuses a base where the
 * host of before is still written anywhere.
 */
async function serveCatalog(): Promise<{ origin: string; server: Server }> {
    const { preparer } = tool<{
        preparer: (base: string) => Record<string, Buffer>;
    }>('chargement-serveur.cjs');
    const { repondre } = tool<{
        repondre: (action: string, id?: string, extension?: string) => unknown;
    }>('lecteur-serveur.cjs');
    const poster = readFileSync(
        join(
            workspaceRoot,
            'apps/web/src/assets/icons/android-chrome-512x512.png'
        )
    );
    let lists: Record<string, Buffer> = {};
    let pictures = '';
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
            const start = `${pictures}/affiches/`;
            const film = url.searchParams.get('vod_id') ?? '1';
            answer.info = {
                ...answer.info,
                movie_image: `${start}${film.padStart(76 - start.length, '0')}.jpg`,
            };
        }
        return answer ? json(answer) : json({}, 404);
    });
    // Without a host: « localhost » may be the IPv6 address of the machine.
    await new Promise<void>((ready) => server.listen(0, () => ready()));
    const { port } = server.address() as AddressInfo;
    pictures = `http://127.0.0.1:${port}`;
    lists = preparer(pictures);
    return { origin: `http://localhost:${port}`, server };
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
    quietMouse();
}

/**
 * The machine's own mouse rests over the window, which fills the screen in
 * full screen: the scrim of the episodes' panel comes under it, the browser
 * says so, and the panel closes a second later. The suite makes its own events
 * in the page, and the PC's hidden desktop has no mouse: the real one is
 * silenced, the same in every copy.
 */
function quietMouse(): void {
    const index = join(WEB, 'index.html');
    const html = readFileSync(index, 'utf8');
    expect(html.match(/<head>/g), 'the page has one head').toHaveLength(1);
    const events = ['over', 'enter', 'move', 'out', 'leave'].flatMap((what) => [
        `pointer${what}`,
        `mouse${what}`,
    ]);
    writeFileSync(
        join(WEB, 'souris.js'),
        `for(const e of ${JSON.stringify(events)})addEventListener(e,(x)=>{if(x.isTrusted)x.stopImmediatePropagation();},true);\n`
    );
    writeFileSync(
        index,
        html.replace('<head>', '<head><script src="souris.js"></script>')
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
            // A folder that went away since.
            mkdirSync(join(path, '..'), { recursive: true });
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

/**
 * The suite asks Windows when the program « Aurora » started. Here the app is
 * Electron's own program, one among others: a file loaded before the suite
 * tells it which. Nothing else of the suite changes.
 */
function ownStart(pid?: number): string {
    const file = join(SIDES, 'depart.cjs');
    writeFileSync(
        file,
        `const child = require('node:child_process');
const { spawnSync } = child;
child.spawnSync = (file, args, options) =>
    spawnSync(
        file,
        Array.isArray(args)
            ? args.map((arg) => arg.replace('Get-Process Aurora', 'Get-Process -Id ${pid}'))
            : args,
        options
    );
`
    );
    return file;
}

/** One launch of the app with a probe of the PC on it; the probe closes the app itself. */
async function probe(
    script: string,
    port: number,
    more: Record<string, string>
): Promise<Pass> {
    const result = join(SIDES, `passage-${port}.json`);
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([
            `--remote-debugging-port=${port}`,
            '--mute-audio',
            // Material reads this wish once, as the app opens, before the probe is
            // there: a server's Windows has none, the PC's asks for animations.
            '--force-prefers-no-reduced-motion',
            NOWHERE,
        ]),
        {
            cwd: workspaceRoot,
            env: buildElectronLaunchEnvironment(PROFILE),
            stdio: 'ignore',
        }
    );
    const exited = new Promise<void>((done) => app.once('exit', () => done()));
    try {
        const measure = spawn(
            process.execPath,
            [
                ...(script === SUITE ? ['-r', ownStart(app.pid)] : []),
                script,
                String(port),
                result,
                ...(MODE === 'reduit' ? ['--sans-animations'] : []),
            ],
            {
                cwd: workspaceRoot,
                env: {
                    ...process.env,
                    AURORA_MAIN: HOME,
                    SPEED_WINDOW: 'course',
                    ...more,
                },
                stdio: ['ignore', 'pipe', 'pipe'],
            }
        );
        let said = '';
        for (const stream of [measure.stdout, measure.stderr])
            stream.on('data', (chunk: Buffer) => (said += chunk.toString()));
        const tooLong = setTimeout(() => measure.kill(), 9 * 60_000);
        const code = await new Promise((done) => measure.once('exit', done));
        clearTimeout(tooLong);
        // Code 1 of the suite: one of its steps failed; the others are there.
        if (!existsSync(result) || (code !== 0 && script !== SUITE))
            throw new Error(
                `${basename(script)}, code ${code}: ${said.slice(-400)}`
            );
        return {
            ...JSON.parse(readFileSync(result, 'utf8')),
            images: result.replace(/\.json$/, '-'),
        };
    } finally {
        await Promise.race([exited, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
}

const keyOf = (step: Step) => `${step.ecran} ${step.tour}`;

/** Every pass, its times in the order of one list of gestures. */
function report(
    passes: { cote: Side; etapes: Step[]; tour: number }[]
): string[] {
    const names = [
        ...new Set(passes.flatMap(({ etapes }) => etapes.map(keyOf))),
    ];
    const round = (ms?: number | null) =>
        typeof ms === 'number' ? Math.round(ms) : null;
    return [
        `GESTES ${JSON.stringify(names)}`,
        ...passes.map(({ cote, etapes, tour }) => {
            const byName = new Map(etapes.map((step) => [keyOf(step), step]));
            return `PASSE ${JSON.stringify({
                cote,
                temps: names.map((name) => {
                    const step = byName.get(name);
                    return [
                        step?.contenu,
                        step?.complet,
                        step?.apresImage,
                        step?.moments?.['seeking'],
                        step?.moments?.['loadstart'],
                        step?.longues?.reduce((sum, ms) => sum + ms, 0),
                    ].map(round);
                }),
                tour,
            })}`;
        }),
    ];
}

// The numbers as grey squares: GitHub gives a picture back as a JPEG, where a
// long text cannot be read any more (read back by lire-carres.cjs).
const WIDE = 137;
const HIGH = 136;
const SQUARE = 8;
async function draw(path: string, lines: string[]): Promise<void> {
    const room = Math.floor((WIDE * HIGH) / 4);
    const packed = brotliCompressSync(Buffer.from(lines.join('\n')));
    if (packed.length + 2 > room)
        throw new Error(`${packed.length} bytes for a picture of ${room}`);
    const bytes = Buffer.alloc(room);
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

/** The pictures the probe took in one pass, the gestures that failed first, each with its name. */
async function drawSheet(
    path: string,
    images: string,
    failed: string[]
): Promise<void> {
    const [columns, rows, width, height] = [4, 5, 318, 182];
    const folder = join(images, '..');
    const start = basename(images);
    const names = (existsSync(folder) ? readdirSync(folder) : [])
        .filter((file) => file.startsWith(start) && file.endsWith('.png'))
        .map((file) => file.slice(start.length, -4));
    const others = names.filter((name) => !failed.includes(name));
    const chosen = [
        ...failed.filter((name) => names.includes(name)),
        ...others,
    ].slice(0, columns * rows);
    const cells = await Promise.all(
        chosen.map(async (name, at) => ({
            input: await sharp(`${images}${name}.png`)
                .resize(width, height, { fit: 'fill' })
                .composite([
                    {
                        input: Buffer.from(
                            `<svg width="${width}" height="26"><rect width="${width}" height="26" fill="${failed.includes(name) ? '#a00' : '#000'}"/><text x="6" y="19" font-size="17" font-family="Arial" fill="#fff">${name}</text></svg>`
                        ),
                        left: 0,
                        top: height - 26,
                    },
                ])
                .png()
                .toBuffer(),
            left: (at % columns) * width,
            top: Math.floor(at / columns) * height,
        }))
    );
    await sharp({
        create: {
            background: '#333',
            channels: 3,
            height: rows * height,
            width: columns * width,
        },
    })
        .composite(cells)
        .png()
        .toFile(path);
}

test(`@electron @aurora « lecture », la même app deux fois et ${BEFORE ? "celle d'avant" : 'une ralentie'}, ${KIND} (la 4, une mesure)`, async () => {
    test.setTimeout(40 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const lines = [
        `COURSE ${JSON.stringify({ machine: MACHINE, mode: MODE, paire: !!BEFORE, partie: `lecture-${MODE}`, PASSES })}`,
    ];
    const played: { cote: Side; etapes: Step[]; tour: number }[] = [];
    const missed: string[] = [];
    const errors: string[] = [];
    const note = (what: string) => lines.push(`${seconds()} s : ${what}`);
    const sheet = { failed: [] as string[], images: join(SIDES, 'rien-') };
    rmSync(HOME, { force: true, maxRetries: 20, recursive: true });
    mkdirSync(PROFILE, { recursive: true });
    mkdirSync(SIDES, { recursive: true });
    // Read by the PC's tools as they load: the films are made and served there.
    process.env['AURORA_MAIN'] = HOME;
    const { origin, server } = await serveCatalog();
    let films: { fermer: () => void; port: number } | undefined;
    const kept = (name: string) => join(HOME, `profil-${name}`);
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
        appendFileSync(
            join(web, mains[0]),
            `\n;for(const e of ${JSON.stringify(SLOWED)})addEventListener(e,()=>{const t=performance.now();while(performance.now()-t<${SLOWER_MS});},true);\n`
        );
        // The same work before the page's first picture, in a script of its
        // own: the page's own rule on scripts lets no other one run.
        const index = join(web, 'index.html');
        const html = readFileSync(index, 'utf8');
        expect(html.match(/<head>/g), 'the page has one head').toHaveLength(1);
        writeFileSync(
            join(web, 'ralenti.js'),
            `{const t=performance.now();while(performance.now()-t<${SLOWER_MS});}\n`
        );
        writeFileSync(
            index,
            html.replace('<head>', '<head><script src="ralenti.js"></script>')
        );
        note('bâtie, trois copies');
    };
    try {
        // The profile is born in the app of before: it refuses a base that a
        // newer one has opened, and the newer one brings the base up to date,
        // as at an update (2dc6c172fd to e5d5e6ea6d: schema 7 to 8).
        if (BEFORE) {
            await makeSides();
            await place('A', true);
        }
        const app = await launchElectronApp(PROFILE, { args: [NOWHERE] });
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
                for (const title of [
                    ...films.slice(0, 3),
                    ...shows.slice(0, 2),
                ])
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
            await expect(page.locator('.rails-page img').first()).toBeVisible({
                timeout: 60_000,
            });
        } finally {
            await closeElectronApp(app);
        }

        note(
            execFileSync(process.execPath, [FILMS, '--films'], {
                encoding: 'utf8',
                env: { ...process.env, AURORA_MAIN: HOME },
            })
                .trim()
                .replace(/\s*\n\s*/g, ' ; ')
        );
        films = await tool<{
            servir: (
                port: number
            ) => Promise<{ fermer: () => void; port: number }>;
        }>('gestures-f4/gestes-lecture/serveur.cjs').servir(0);

        if (BEFORE) await place('A', false);
        else await makeSides();

        let port = 9400;
        const provider = { SPEED_PROVIDER_PORT: String(films.port) };
        const play = async (
            side: Side,
            from: string,
            script: string,
            more: Record<string, string> = {}
        ) => {
            copy(from, PROFILE);
            await place(side, true);
            try {
                return await probe(script, ++port, more);
            } finally {
                await place(side, false);
            }
        };
        // What the app does once after an import is done before anything is
        // counted, with the provider that knows every poster. Then the account
        // goes to the films' server, and each side leaves its own profile, its
        // own script warm.
        copy(PROFILE, kept('importe'));
        await play(BEFORE ? 'A' : 'C', kept('importe'), SCREENS);
        const { brancher } = tool<{
            brancher: (profile: string, port: number) => object;
        }>('lecteur-brancher.cjs');
        note(`branché ${JSON.stringify(brancher(PROFILE, films.port))}`);
        copy(PROFILE, kept('pret'));
        const sides = [...new Set(PASSES)];
        for (const side of sides) {
            await play(side, kept('pret'), SCREENS, {
                MESURE_DEMARRAGE_SEUL: '1',
            });
            copy(PROFILE, kept(side));
        }
        note(`${sides.length} profils prêts`);

        for (const [n, side] of PASSES.entries()) {
            if (Date.now() - started > LAST_START_MS) {
                missed.push(`${side}${n + 1} : plus le temps`);
                continue;
            }
            const from = Date.now();
            try {
                const { etapes, images, serveur, vue } = await play(
                    side,
                    kept(side),
                    SUITE,
                    provider
                );
                played.push({ cote: side, etapes, tour: n < 3 ? 1 : 2 });
                note(`${side} en ${Math.round((Date.now() - from) / 1000)} s`);
                if (n === 0)
                    lines.push(`VUE ${JSON.stringify({ serveur, vue })}`);
                const wrong = etapes.filter((step) => step.erreur);
                for (const step of etapes)
                    if (step.erreur ?? step.passe)
                        errors.push(
                            `FAUTE ${side}${n + 1} ${keyOf(step)} : ${String(step.erreur ?? step.passe).slice(0, 140)}`
                        );
                // The first pass, or the first one where a gesture failed.
                if (n === 0 || (wrong.length && !sheet.failed.length)) {
                    sheet.images = images;
                    sheet.failed = [
                        ...new Set(
                            wrong.map(({ ecran }) =>
                                ecran === 'arrêt' ? 'arret' : ecran
                            )
                        ),
                    ];
                }
            } catch (error) {
                missed.push(`${side}${n + 1} : ${String(error).slice(0, 300)}`);
            }
        }
        note('fini');
        expect(missed).toEqual([]);
    } catch (error) {
        lines.push(`ERREUR ${String(error).slice(0, 900)}`);
        throw error;
    } finally {
        lines.push(`RATÉS ${JSON.stringify(missed)}`);
        const numbers = test.info().outputPath('sonde-mesures.png');
        // Every fault said once, then as many as the picture holds.
        const once = [
            ...new Map(
                errors.map((line) => [line.replace(/^FAUTE \S+ /, ''), line])
            ).values(),
        ];
        for (let left = once.length; ; left = Math.floor(left / 2)) {
            try {
                await draw(numbers, [
                    ...lines,
                    ...report(played),
                    ...once.slice(0, left),
                ]);
                break;
            } catch (error) {
                if (left === 0) throw error;
            }
        }
        await drawSheet(
            test.info().outputPath('lecture-planche.png'),
            sheet.images,
            sheet.failed
        );
        films?.fermer();
        server.closeAllConnections();
        server.close();
        rmSync(HOME, { force: true, maxRetries: 20, recursive: true });
    }
});
