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
    openSettings,
    openSettingsSection,
    saveSettings,
    setSwitch,
    test,
    workspaceRoot,
} from './electron-test-fixtures';
import {
    openAuroraOnceReady,
    waitForXtreamImportCompleted,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';

// ---------------------------------------------------------------------------
// The part « gestes » of the speed locks on GitHub's machines (window 3, 28 Dec
// 2026, C731), after the race of window 1 (course.e2e.ts) and « cadre » of
// window 2 (cadre.e2e.ts), both in notes/: the PC's own probe,
// tools/aurora-speed/measure-gestes.cjs, untouched, on the real app opened in
// turn with each side. A measure played once, never committed.
//
// One build, three copies: C, the app; D, the same files; L, the app with 40 ms
// of work added to every event a gesture of the probe starts from. The judge
// (juger.cjs) reads the locks of the suite's ceilings over the six machines
// together. The file's name says the suite, the mode and the machine:
// « reduit », without animations, or « normal ». With f3-gestes-avant.json
// beside it, A, the app before a change the PC has already judged, takes the
// place of L.
//
// The machine has nothing of his: a made-up catalog, whose newest titles are
// called « FR - … » — the probe picks the French ones for « Nouveautés ».
// ---------------------------------------------------------------------------

type Side = 'A' | 'C' | 'D' | 'L';
/** The files as the app before had them; null: it did not have the file. */
const BEFORE_FILE = join(__dirname, 'f3-gestes-avant.json');
const BEFORE = existsSync(BEFORE_FILE)
    ? (JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) as {
          backend: boolean;
          files: Record<string, string | null>;
      })
    : null;
const THIRD: Side = BEFORE ? 'A' : 'L';
/** Every order once over the six machines, each then played backwards. */
const ORDERS = ['CDL', 'LDC', 'DLC', 'CLD', 'LCD', 'DCL'];
const [, SUITE = '1', MODE = 'reduit', NUMBER = '1'] =
    /-gestes-([12])-(reduit|normal|voir)-(\d)\.e2e\./.exec(
        basename(__filename)
    ) ?? [];
/** What the probe calls each suite (GESTES_SUITE); the first has no name. */
const NAMED: Record<string, string> = { '1': '', '2': '2' };
/** The first look: one pass of C and one of the third side, nothing judged. */
const LOOK = MODE === 'voir';
const REDUCED = MODE !== 'normal';
const MACHINE = Number(NUMBER);
const ORDER = ORDERS[(MACHINE - 1) % ORDERS.length]
    .replace('L', THIRD)
    .split('') as Side[];
const PASSES: Side[] = LOOK
    ? ['C', THIRD]
    : [...ORDER, ...[...ORDER].reverse()];
const LAST_START_MS = 33 * 60_000;
const SLOWER_MS = 40;
/** What a gesture of the probe starts from (measure-gestes.cjs, gesteDansLaPage). */
const SLOWED = [
    'click',
    'contextmenu',
    'keydown',
    'input',
    'mousedown',
    'mousemove',
];
const WEB = join(workspaceRoot, 'dist/apps/web');
const HOME = join(workspaceRoot, 'dist/course-gestes');
const SIDES = join(HOME, 'cotes');
/** Where the probe looks for the profile (AURORA_MAIN, SPEED_WINDOW). */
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
const GESTURES = join(TOOLS, 'measure-gestes.cjs');
/** The newest films and series given a French name: more than the 100 of each the probe takes. */
const FRENCH = 150;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Step {
    ecran: string;
    tour: number;
    contenu?: number | null;
    complet?: number | null;
    erreur?: string;
    /** A gesture this window's size does not show, said by the probe. */
    passe?: string;
}

/** The newest titles of a list renamed « FR - … »; every other byte as it was. */
function french(list: Buffer): Buffer {
    const titles = JSON.parse(list.toString('utf8')) as {
        name: string;
        title?: string;
    }[];
    // `added` rises with the number, so the newest are the last ones.
    for (const title of titles.slice(-FRENCH)) {
        title.name = `FR - ${title.name}`;
        if (title.title) title.title = `FR - ${title.title}`;
    }
    return Buffer.from(JSON.stringify(titles));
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
        if (/epg|table/.test(action)) return json({ epg_listings: [] });
        const film = url.searchParams.get('vod_id') ?? '1';
        const answer = repondre(action, film, 'mp4') as {
            info?: object;
        } | null;
        // The sheet's own poster, at the card's address: without one the app
        // draws the title's letters, and « complet » never comes.
        if (answer?.info) {
            const start = `http://${request.headers.host}/affiches/`;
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
    const made = preparer(origin);
    lists = {
        ...made,
        get_series: french(made['get_series']),
        get_vod_streams: french(made['get_vod_streams']),
    };
    return { origin, server };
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

interface Pass {
    etapes: Step[];
    images: string;
    vue: object;
}

/** One launch of the app with a probe of the PC on it; the probe closes the app itself. */
async function probe(
    script: string,
    port: number,
    launchOnly: boolean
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
                script,
                String(port),
                result,
                ...(REDUCED ? ['--sans-animations'] : []),
            ],
            {
                cwd: workspaceRoot,
                env: {
                    ...process.env,
                    AURORA_MAIN: HOME,
                    GESTES_SUITE: NAMED[SUITE],
                    SPEED_WINDOW: 'course',
                    ...(launchOnly ? { MESURE_DEMARRAGE_SEUL: '1' } : {}),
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
        // Code 1 of the gestures: one of them failed; the others are there.
        if (!existsSync(result) || (code !== 0 && script !== GESTURES))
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

/** Twelve pictures of the first pass, the gestures that failed first, each with its name: what the probe saw. */
async function drawSheet(
    path: string,
    images: string,
    failed: string[]
): Promise<void> {
    const [columns, rows, width, height] = [3, 4, 424, 228];
    const folder = join(images, '..');
    const start = basename(images);
    const names = (existsSync(folder) ? readdirSync(folder) : [])
        .filter((file) => file.startsWith(start) && file.endsWith('.png'))
        .map((file) => file.slice(start.length, -4));
    const others = names.filter((name) => !failed.includes(name));
    const step = Math.max(1, Math.floor(others.length / (columns * rows)));
    const chosen = [
        ...failed.filter((name) => names.includes(name)),
        ...others.filter((_, at) => at % step === 0),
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

test(`@electron @aurora « gestes » ${SUITE}, la même app deux fois et ${BEFORE ? "celle d'avant" : 'une ralentie'}, ${MODE} (la 3, une mesure)`, async () => {
    test.setTimeout(40 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const lines = [
        `COURSE ${JSON.stringify({ machine: MACHINE, partie: `gestes-${SUITE}-${REDUCED ? 'reduit' : 'normal'}`, mode: REDUCED ? 'reduit' : 'normal', paire: !!BEFORE, PASSES, suite: SUITE, voir: LOOK })}`,
    ];
    const missed: string[] = [];
    const errors: string[] = [];
    const note = (what: string) => lines.push(`${seconds()} s : ${what}`);
    const sheet = { failed: [] as string[], images: join(SIDES, 'rien-') };
    let names: string[] | null = null;
    rmSync(HOME, { force: true, recursive: true });
    mkdirSync(PROFILE, { recursive: true });
    mkdirSync(SIDES, { recursive: true });
    const { origin, server } = await serveCatalog();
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
    try {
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
                const live = await window.electron.dbGetContent(id, 'live');
                // One favourite channel too: the second suite opens its menu.
                for (const title of [
                    ...films.slice(0, 3),
                    ...shows.slice(0, 2),
                    ...live.slice(0, 1),
                ])
                    await window.electron.dbAddFavorite(title.id, id);
                for (const title of [
                    ...films.slice(3, 13),
                    ...shows.slice(2, 5),
                ])
                    await window.electron.dbAddRecentItem(title.id, id);
                return {
                    chaines: live.length,
                    favoris: (await window.electron.dbGetAllGlobalFavorites())
                        .length,
                    films: films.length,
                    series: shows.length,
                };
            }, playlistId);
            note(`importé ${JSON.stringify(counts)}`);
            expect(counts.favoris).toBe(6);
            // « fiches-m3u » is only on its page once TMDB is on. Without a
            // key, and the app ships none, nothing is asked (TmdbRuntimeService).
            if (SUITE === '2') {
                await openSettings(page);
                await openSettingsSection(page, 'tmdb');
                await setSwitch(
                    page.getByTestId('tmdb-enabled').getByRole('switch'),
                    true
                );
                await saveSettings(page);
                note('TMDB allumé, sans clé');
            }
            await goToDashboard(page);
            await expect(
                page.locator('.rails-page img').first()
            ).toBeVisible({ timeout: 60_000 });
        } finally {
            await closeElectronApp(app);
        }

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
        } else {
            const page = join(SIDES, 'L', 'web');
            const mains = readdirSync(page).filter((file) =>
                /^main[.-].*\.js$/.test(file)
            );
            expect(mains, 'the page has one main script').toHaveLength(1);
            appendFileSync(
                join(page, mains[0]),
                `\n;for(const e of ${JSON.stringify(SLOWED)})addEventListener(e,()=>{const t=performance.now();while(performance.now()-t<${SLOWER_MS});},true);\n`
            );
            note('bâtie, trois copies');
        }

        let port = 9400;
        const play = async (
            side: Side,
            from: string,
            script = GESTURES,
            launchOnly = false
        ) => {
            copy(from, PROFILE);
            await place(side, true);
            try {
                return await probe(script, ++port, launchOnly);
            } finally {
                await place(side, false);
            }
        };
        // What the app does once after an import is done before anything is
        // counted; then each side leaves its own profile, its own script warm.
        copy(PROFILE, kept('importe'));
        await play('C', kept('importe'), SCREENS);
        copy(PROFILE, kept('pret'));
        const sides: Side[] = LOOK ? ['C', THIRD] : ['C', 'D', THIRD];
        for (const side of sides) {
            await play(side, kept('pret'), SCREENS, true);
            copy(PROFILE, kept(side));
        }
        note(`${sides.length} profils prêts`);

        for (const [n, side] of PASSES.entries()) {
            if (Date.now() - started > LAST_START_MS) {
                missed.push(`${side}${n + 1} : plus le temps`);
                continue;
            }
            try {
                const { etapes, images, vue } = await play(side, kept(side));
                const key = (step: Step) => `${step.ecran} ${step.tour}`;
                const wrong = etapes.filter((step) => step.erreur);
                if (!names) {
                    names = etapes.map(key);
                    lines.push(`VUE ${JSON.stringify(vue)}`);
                    lines.push(`GESTES ${JSON.stringify(names)}`);
                    sheet.images = images;
                    sheet.failed = [
                        ...new Set(wrong.map(({ ecran }) => ecran)),
                    ];
                }
                const byName = new Map(etapes.map((step) => [key(step), step]));
                const round = (ms?: number | null) =>
                    typeof ms === 'number' ? Math.round(ms) : null;
                lines.push(
                    `PASSE ${JSON.stringify({
                        cote: side,
                        fin: seconds(),
                        temps: names.map((name) => {
                            const step = byName.get(name);
                            return [round(step?.contenu), round(step?.complet)];
                        }),
                        tour: n < 3 ? 1 : 2,
                    })}`
                );
                for (const step of etapes.filter((s) => s.erreur ?? s.passe))
                    errors.push(
                        `FAUTE ${side}${n + 1} ${key(step)} : ${String(step.erreur ?? step.passe).slice(0, 110)}`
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
        const numbers = test.info().outputPath('sonde-mesures.png');
        // Every fault said once, then as many as the picture holds.
        const once = [
            ...new Map(
                errors.map((line) => [line.replace(/^FAUTE \S+ /, ''), line])
            ).values(),
        ];
        for (let left = once.length; ; left = Math.floor(left / 2)) {
            try {
                await draw(numbers, [...lines, ...once.slice(0, left)]);
                break;
            } catch (error) {
                if (left === 0) throw error;
            }
        }
        await drawSheet(
            test.info().outputPath('gestes-planche.png'),
            sheet.images,
            sheet.failed
        );
        server.closeAllConnections();
        server.close();
        rmSync(HOME, { force: true, maxRetries: 20, recursive: true });
    }
});
