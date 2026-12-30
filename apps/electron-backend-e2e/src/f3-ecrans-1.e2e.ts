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
// The screens WITH their animations on GitHub's machines (window 3, 29 Dec
// 2026, C731), after the race of window 1 (course.e2e.ts, in notes/), which
// plays them without: the PC's own probe, tools/aurora-speed/measure.cjs,
// untouched, on the real app opened in turn with each side, over a made-up
// catalog of the size of a real one. A measure played once, never committed.
//
// One build, four copies: C, the app; D, the same files; L, the app with 40 ms
// of work added to every click; F, the app whose every entrance starts 40 ms
// late instead of 16 ms in. What the PC judges here is the price of the fades:
// L shows that a slower click is seen, F that a slower fade is. On a machine
// whose animations are off, F would rise nowhere, and the judge (juger.cjs)
// would not believe the race.
//
// With f3-ecrans-avant.json beside it, the race judges A PAIR the PC has
// already judged: A, the app before the change, takes the place of L and F; C
// is the app with the change, D the same files again.
// ---------------------------------------------------------------------------

type Side = 'A' | 'C' | 'D' | 'F' | 'L';
/** The files as the app before had them; null: it did not have the file. */
const BEFORE_FILE = join(__dirname, 'f3-ecrans-avant.json');
const BEFORE = existsSync(BEFORE_FILE)
    ? (JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) as {
          backend: boolean;
          files: Record<string, string | null>;
      })
    : null;
/**
 * Six machines, each order then played backwards. A pair: every order once.
 * Four sides: each is three times at an end, and beside each other three times.
 */
const ORDERS = BEFORE
    ? ['CDA', 'ADC', 'DAC', 'CAD', 'ACD', 'DCA']
    : ['CDLF', 'LCFD', 'DCLF', 'CFDL', 'DCFL', 'CLDF'];
const MACHINE = Number(/-(\d)\.e2e\./.exec(basename(__filename))?.[1] ?? 1);
const ORDER = ORDERS[(MACHINE - 1) % ORDERS.length].split('') as Side[];
const PASSES: Side[] = [...ORDER, ...[...ORDER].reverse()];
/** The sides changed on purpose, made from the copy of the build. */
const CHANGED: Side[] = BEFORE ? [] : ['L', 'F'];
const LAST_START_MS = 15.5 * 60_000;
const SLOWER_MS = 40;
const WEB = join(workspaceRoot, 'dist/apps/web');
const SIDES = join(workspaceRoot, 'dist/course');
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
const PROBE = join(workspaceRoot, 'tools/aurora-speed/measure.cjs');
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Step {
    ecran: string;
    tour: number;
    contenu: number | null;
    complet: number | null;
    apresImage?: number;
    adresse?: number | null;
    erreur?: string;
}

/** A provider with the catalog of chargement-serveur.cjs, and its posters. */
async function serveCatalog(): Promise<{ origin: string; server: Server }> {
    const tools = join(workspaceRoot, 'tools/aurora-speed');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { preparer } = require(join(tools, 'chargement-serveur.cjs')) as {
        preparer: (base: string) => Record<string, Buffer>;
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { repondre } = require(join(tools, 'lecteur-serveur.cjs')) as {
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

/** Two seasons of ten episodes. */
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
        else writeFileSync(path, content);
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

/** L: 40 ms of work at every click, before the app hears it. */
function slowClicks(): void {
    const page = join(SIDES, 'L', 'web');
    const mains = readdirSync(page).filter((file) =>
        /^main[.-].*\.js$/.test(file)
    );
    expect(mains, 'the page has one main script').toHaveLength(1);
    appendFileSync(
        join(page, mains[0]),
        `\n;addEventListener('click',()=>{const t=performance.now();while(performance.now()-t<${SLOWER_MS});},true);\n`
    );
}

/** The entrances the probe's screens go through, by the names of their keyframes. */
const ENTRANCES = [
    'catalog-page-fade-up',
    'fadeInUp',
    'hero-fade-up',
    'live-page-fade-up',
    'rails-fade-up',
];
/**
 * F: every entrance and every picture's fade 40 ms late, where the app has them
 * 16 ms in (entrance-first-frame.spec.ts); the Home's rows, one after the other,
 * all moved by as much; and the sheet opened by a card given back the entrance
 * it no longer has (`.hero__content--flown`): without it, the ceilings of that
 * sheet would hold a fade nothing here could bring back.
 */
function lateFades(): { delays: number; files: number; rows: number } {
    const page = join(SIDES, 'F', 'web');
    const late = new Set<string>();
    let delays = 0;
    let files = 0;
    let rows = 0;
    let sheets = 0;
    for (const name of readdirSync(page).filter((file) =>
        /\.(css|js)$/.test(file)
    )) {
        const path = join(page, name);
        const before = readFileSync(path, 'utf8');
        const after = before
            .replace(/(\banimation-delay:)(\d+)ms/g, (_, what, ms) => {
                rows++;
                return `${what}${Number(ms) + 16 + SLOWER_MS}ms`;
            })
            .replace(/-(?:16ms|0?\.016s)\b/g, () => {
                delays++;
                return `${SLOWER_MS}ms`;
            })
            .replace(
                /(\.hero__content--flown(?:\[[^\]]*\])?\s*\{)\s*animation:\s*none;?\s*\}/g,
                (_, head: string) => {
                    sheets++;
                    return `${head}}`;
                }
            );
        if (after === before) continue;
        writeFileSync(path, after);
        files++;
        for (const entrance of ENTRANCES)
            if (
                new RegExp(`${entrance}\\b[^;{}]*\\b${SLOWER_MS}ms`).test(after)
            )
                late.add(entrance);
    }
    expect([...late].sort(), 'every entrance is late').toEqual(ENTRANCES);
    expect(sheets, 'the sheet of a card has its entrance back').toBe(1);
    expect(rows, "the Home's rows are moved too").toBeGreaterThanOrEqual(4);
    return { delays, files, rows };
}

/** The PC's probe on one launch of the app; it closes the app itself. */
async function probe(
    dataDir: string,
    port: number,
    launchOnly: boolean
): Promise<{ etapes: Step[]; vue: object; demarrage: object }> {
    const result = join(SIDES, `passage-${port}.json`);
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([
            `--remote-debugging-port=${port}`,
            '--mute-audio',
            // Material reads this wish once, as the app opens, before the probe is
            // there: a server's Windows has none, the PC's asks for animations.
            '--force-prefers-no-reduced-motion',
        ]),
        {
            cwd: workspaceRoot,
            env: buildElectronLaunchEnvironment(dataDir),
            stdio: 'ignore',
        }
    );
    const exited = new Promise<void>((done) => app.once('exit', () => done()));
    try {
        // Without --sans-animations: every fade plays, as on his PC.
        const measure = spawn(process.execPath, [PROBE, String(port), result], {
            cwd: workspaceRoot,
            env: {
                ...process.env,
                ...(launchOnly ? { MESURE_DEMARRAGE_SEUL: '1' } : {}),
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let said = '';
        for (const stream of [measure.stdout, measure.stderr])
            stream.on('data', (chunk: Buffer) => (said += chunk.toString()));
        const tooLong = setTimeout(() => measure.kill(), 240_000);
        const code = await new Promise((done) => measure.once('exit', done));
        clearTimeout(tooLong);
        if (code !== 0)
            throw new Error(`measure.cjs, code ${code}: ${said.slice(-400)}`);
        return JSON.parse(readFileSync(result, 'utf8'));
    } finally {
        await Promise.race([exited, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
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

test(`@electron @aurora les écrans avec leurs animations, la même app deux fois et ${BEFORE ? "celle d'avant" : 'deux ralenties'} (la 3, une mesure)`, async ({
    dataDir,
}) => {
    test.setTimeout(19 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const lines = [
        `COURSE ${JSON.stringify({ machine: MACHINE, partie: 'ecrans-normal', paire: !!BEFORE, PASSES })}`,
    ];
    const missed: string[] = [];
    const note = (what: string) => lines.push(`${seconds()} s : ${what}`);
    const { origin, server } = await serveCatalog();
    const kept = (name: string) => `${dataDir}-${name}`;
    const copy = (from: string, to: string) => {
        rmSync(to, {
            force: true,
            maxRetries: 20,
            recursive: true,
            retryDelay: 250,
        });
        cpSync(from, to, { recursive: true });
    };
    try {
        const app = await launchElectronApp(dataDir);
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
            await expect(
                page.locator('.rails-page img').first()
            ).toBeVisible({ timeout: 60_000 });
        } finally {
            await closeElectronApp(app);
        }

        buildApp();
        rmSync(SIDES, { force: true, recursive: true });
        mkdirSync(SIDES, { recursive: true });
        for (const side of ['D', ...CHANGED])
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
        } else {
            slowClicks();
            note(
                `bâtie, quatre copies ; fondus en retard ${JSON.stringify(lateFades())}`
            );
        }

        let port = 9400;
        const play = async (side: Side, from: string, launchOnly = false) => {
            copy(from, dataDir);
            await place(side, true);
            try {
                return await probe(dataDir, ++port, launchOnly);
            } finally {
                await place(side, false);
            }
        };
        // What the app does once after an import is done before anything is
        // counted; then each side leaves its own profile, its own script warm.
        copy(dataDir, kept('importe'));
        await play('C', kept('importe'));
        copy(dataDir, kept('pret'));
        for (const side of [...ORDER].sort()) {
            await play(side, kept('pret'), true);
            copy(dataDir, kept(side));
        }
        note(`${ORDER.length} profils prêts`);

        for (const [n, side] of PASSES.entries()) {
            if (Date.now() - started > LAST_START_MS) {
                missed.push(`${side}${n + 1} : plus le temps`);
                continue;
            }
            try {
                const { demarrage, etapes, vue } = await play(side, kept(side));
                if (n === 0) lines.push(`VUE ${JSON.stringify(vue)}`);
                lines.push(
                    `PASSE ${JSON.stringify({
                        cote: side,
                        demarrage,
                        etapes: etapes.map((step) => [
                            `${step.ecran} ${step.tour}`,
                            step.contenu,
                            step.complet,
                            step.apresImage ?? null,
                            step.adresse ?? null,
                            ...(step.erreur ? [step.erreur.slice(0, 80)] : []),
                        ]),
                        tour: n < ORDER.length ? 1 : 2,
                    })}`
                );
            } catch (error) {
                missed.push(
                    `${side}${n + 1} : ${String(error).slice(0, 300)}`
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
        await draw(test.info().outputPath('sonde-mesures.png'), lines);
        server.closeAllConnections();
        server.close();
        for (const name of ['importe', 'pret', ...ORDER])
            rmSync(kept(name), { force: true, recursive: true });
    }
});
