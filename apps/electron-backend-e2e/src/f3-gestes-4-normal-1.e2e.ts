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
    importM3uPlaylistFromUrl,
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
// The gestures of the speed locks on GitHub's machines (window 1, 28 Dec 2026,
// C731), after the part « cadre » of window 2 (cadre.e2e.ts, notes/): the PC's
// own probe, tools/aurora-speed/measure-gestes.cjs, untouched, one of its
// suites at a time (3, 4, 5 and « rouvrir »; window 3 carries 1 and 2), on the
// real app opened in turn with each side. A measure played once, never
// committed.
//
// The file's name says the suite, the mode and the machine. « tout »: one
// machine, the four suites once each on the app alone, to see what the made-up
// profile lacks. A suite: three copies of one build, C, the app; D, the same
// files; L, the app with 40 ms of work added to every gesture. With
// f1-gestes-avant.json beside it, A, the app before a change the PC has already
// judged, takes the place of L. The judge: juger.cjs, notes/.
//
// The machine has neither his account nor his TMDB key: a made-up catalog, a
// made-up M3U list, and answers of TMDB made up from the words asked for.
// Nothing leaves the machine.
// ---------------------------------------------------------------------------

type Side = 'A' | 'C' | 'D' | 'L';
/** The files as the app before had them; null: it did not have the file. */
const BEFORE_FILE = join(__dirname, 'f1-gestes-avant.json');
const BEFORE = existsSync(BEFORE_FILE)
    ? (JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) as {
          backend: boolean;
          files: Record<string, string | null>;
      })
    : null;
const THIRD: Side = BEFORE ? 'A' : 'L';
/** Every order once over the six machines, each then played backwards. */
const ORDERS = ['CDL', 'LDC', 'DLC', 'CLD', 'LCD', 'DCL'];
/** The suites of measure-gestes.cjs: what GESTES_SUITE says, and what goes into the profile before each pass. */
const SUITES = {
    '3': { ask: '3', seed: 'gestes-semer.cjs' },
    '4': { ask: '4-f1', seed: null },
    '5': { ask: '5-f1', seed: 'gestes-semer.cjs' },
    rouvrir: { ask: 'rouvrir', seed: 'gestes-rouvrir-semer.cjs' },
} as const;
type Suite = keyof typeof SUITES;
const [, WANTED = 'tout', MODE = 'reduit', NUMBER = '1'] =
    /-gestes-(tout|[3-5]|rouvrir)-(reduit|normal)-(\d)\.e2e\./.exec(
        basename(__filename)
    ) ?? [];
const ALL = WANTED === 'tout';
/** Suite 3 starts the phone's server: each side then has its own. */
const PHONE: boolean = ALL || WANTED === '3';
/** Long enough for that server to be ready before the click, on a slow machine too. */
const READY_MS = 3_000;
const MACHINE = Number(NUMBER);
const ORDER = ORDERS[(MACHINE - 1) % ORDERS.length]
    .replace('L', THIRD)
    .split('') as Side[];
const PASSES: { side: Side; suite: Suite }[] = ALL
    ? (Object.keys(SUITES) as Suite[]).map((suite) => ({ side: 'C', suite }))
    : [...ORDER, ...[...ORDER].reverse()].map((side) => ({
          side,
          suite: WANTED as Suite,
      }));
const LAST_START_MS = 33 * 60_000;
const SLOWER_MS = 40;
const WEB = join(workspaceRoot, 'dist/apps/web');
const HOME = join(workspaceRoot, 'dist/course-gestes');
const SIDES = join(HOME, 'cotes');
/** Where the probe looks for the profile (AURORA_MAIN, SPEED_WINDOW), under a name the seeders take. */
const PROFILE = join(HOME, '.aurora/profil-mesure-speed-course');
/** What a side is made of: the page, and the backend when the pair moves it. */
const BUILT: Record<string, string> = {
    web: WEB,
    ...(PHONE
        ? { server: join(workspaceRoot, 'dist/apps/web-backend') }
        : {}),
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
const SUITE = join(TOOLS, 'measure-gestes.cjs');
/** TMDB's names lead nowhere: what the fake does not answer in time fails here. */
const NOWHERE =
    '--host-resolver-rules=MAP api.themoviedb.org 127.0.0.1:9,MAP image.tmdb.org 127.0.0.1:9';
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Step {
    ecran: string;
    tour: number;
    contenu?: number | null;
    complet?: number | null;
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
        if (url.pathname === '/liste.m3u')
            return send(
                response,
                'audio/x-mpegurl',
                Buffer.from(
                    '#EXTM3U\n#EXTINF:-1 tvg-id="un" tvg-name="Une" group-title="Groupe",Une chaîne\nhttp://127.0.0.1:9/1.ts\n'
                )
            );
        if (request.method === 'OPTIONS') return json({});
        if (url.pathname !== '/player_api.php') return json({}, 404);
        const action = url.searchParams.get('action') ?? '';
        const list = lists[action];
        if (list) return send(response, 'application/json', list);
        if (action === 'get_series_info')
            return json(series(url.searchParams.get('series_id') ?? '1'));
        if (/epg|table/.test(action)) {
            const channel = Number(url.searchParams.get('stream_id'));
            setTimeout(
                () => json({ epg_listings: programmes(channel) }),
                GUIDE_MS
            );
            return;
        }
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
    lists = dressed(preparer(origin));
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

const SYLLABLES =
    'ba co di fa go hi ju ka lo mi na po ra so ti vu za be do lu'.split(' ');
/** A name of its own for about thirteen films in a hundred thousand: a search for it answers as a real one does. */
const word = (n: number) => {
    const said = [n, n / 20, n / 400]
        .map((part) => SYLLABLES[Math.floor(part) % SYLLABLES.length])
        .join('');
    return said[0].toUpperCase() + said.slice(1);
};

/**
 * The lists of chargement-serveur.cjs with what these suites look for: titles
 * that begin with « FR », three « Titanic » with their year, a guide number for
 * a channel in four, and the last categories of each kind in another language
 * (the first titles and the last ones stay in the others).
 */
function dressed(lists: Record<string, Buffer>): Record<string, Buffer> {
    type Row = Record<string, string | number | null>;
    const change = (action: string, each: (row: Row, at: number, of: number) => void) => {
        const rows = JSON.parse(lists[action].toString()) as Row[];
        rows.forEach((row, at) => each(row, at, rows.length));
        lists[action] = Buffer.from(JSON.stringify(rows));
    };
    for (const kind of ['live', 'vod', 'series'])
        change(`get_${kind}_categories`, (row, at, of) => {
            if (at >= of * 0.85)
                row['category_name'] = `VOD | DE | ${row['category_name']}`;
        });
    change('get_live_streams', (row, at) => {
        row['name'] = `FR - ${word(at)} ${row['name']}`;
        if (at % 4 === 0) row['epg_channel_id'] = `mesure-${at}.guide`;
    });
    change('get_vod_streams', (row, at) => {
        const name = at < 3 ? `Titanic ${at + 1}` : `${word(at)} ${row['title']}`;
        row['title'] = `FR - ${name}`;
        row['name'] = `FR - ${name} (2021)`;
    });
    change('get_series', (row, at) => {
        row['name'] = `FR - ${word(at)} ${row['name']}`;
    });
    return lists;
}

/** The provider's own delay before it says a channel's programmes. */
const GUIDE_MS = 100;
/** What the provider says of one channel: twelve programmes, the first one on now; one channel in five has none. */
function programmes(channel: number): object[] {
    if (channel % 5 === 0) return [];
    const long = (30 + (channel % 4) * 15) * 60_000;
    const first = Math.floor(Date.now() / long) * long;
    const text = (value: string) => Buffer.from(value).toString('base64');
    const date = (time: number) =>
        new Date(time).toISOString().replace('T', ' ').slice(0, 19);
    return Array.from({ length: 12 }, (_, index) => {
        const start = first + index * long;
        return {
            channel_id: `fournisseur-${channel}.guide`,
            description: text(`Le programme ${index + 1} de la chaîne ${channel}.`),
            end: date(start + long),
            epg_id: String(channel),
            id: String(channel * 100 + index),
            lang: 'fr',
            start: date(start),
            start_timestamp: String(start / 1000),
            stop_timestamp: String((start + long) / 1000),
            title: text(`Programme ${index + 1} du fournisseur`),
        };
    });
}

/** The titles TMDB was asked for, by the number it gave them. */
const known = new Map<number, string>();
const POSTER = () =>
    readFileSync(
        join(
            workspaceRoot,
            'apps/web/src/assets/icons/android-chrome-512x512.png'
        )
    );

/** TMDB, made up: five titles of the words asked for, the first one exactly. */
function tmdb(url: URL): object {
    const words = url.searchParams.get('query') ?? 'Tendance';
    const start = [...words].reduce(
        (sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9_000_000,
        7
    );
    const title = (id: number, name: string) => ({
        backdrop_path: `/fond-${id % 20}.png`,
        first_air_date: '2021-01-01',
        genre_ids: [18],
        id,
        name,
        original_language: 'fr',
        original_name: name,
        original_title: name,
        overview: `Un titre inventé pour la mesure, numéro ${id}.`,
        poster_path: `/affiche-${id % 20}.png`,
        release_date: '2021-01-01',
        title: name,
        vote_average: 7.1,
        vote_count: 100,
    });
    const asked = /\/(?:movie|tv)\/(\d+)/.exec(url.pathname);
    if (asked) {
        const id = Number(asked[1]);
        return {
            ...title(id, known.get(id) ?? `Titre ${id}`),
            cast: [],
            credits: { cast: [], crew: [] },
            crew: [],
            external_ids: {},
            genres: [{ id: 18, name: 'Drame' }],
            number_of_seasons: 2,
            results: [],
            runtime: 100,
            videos: { results: [] },
        };
    }
    const results = Array.from({ length: 5 }, (_, at) => {
        const name = at === 0 ? words : `${words} ${at + 1}`;
        known.set(start + at, name);
        return title(start + at, name);
    });
    return { page: 1, results, total_pages: 1, total_results: results.length };
}

/** TMDB's wide pictures at the size their address asks for, soft like a photo: decoding them is what coming back to a page costs. */
const WIDTHS = { original: 3840, w1280: 1280, w780: 780, w300: 300 };
let widePictures: Promise<Map<string, Buffer>> | undefined;
function drawWidePictures(): Promise<Map<string, Buffer>> {
    widePictures ??= (async () => {
        const drawn = new Map<string, Buffer>();
        for (const [size, width] of Object.entries(WIDTHS)) {
            const height = Math.round((width * 9) / 16);
            const grain = await sharp({
                create: {
                    background: '#456',
                    channels: 3,
                    height: Math.round(height / 4),
                    noise: { mean: 110, sigma: 40, type: 'gaussian' },
                    width: Math.round(width / 4),
                },
            })
                .png()
                .toBuffer();
            drawn.set(
                size,
                await sharp(grain)
                    .resize(width, height, { fit: 'fill' })
                    .jpeg({ quality: 85 })
                    .toBuffer()
            );
        }
        return drawn;
    })();
    return widePictures;
}

/**
 * A connection of its own to the app's page, that answers for TMDB alone: only
 * its two addresses stop there (`page.route` stops every request, and turns the
 * page's cache off). Gives back what closes it, and how many it answered.
 */
async function answerTmdb(
    port: number
): Promise<{ answered: () => number; close: () => void }> {
    interface Target {
        type: string;
        url: string;
        webSocketDebuggerUrl: string;
    }
    const wide = await drawWidePictures();
    const until = Date.now() + 60_000;
    let target: Target | undefined;
    while (!target) {
        if (Date.now() > until) throw new Error('no page of the app');
        const targets = (await fetch(`http://127.0.0.1:${port}/json/list`)
            .then((response) => response.json())
            .catch(() => [])) as Target[];
        target = targets.find(
            ({ type, url }) => type === 'page' && url.startsWith('file:')
        );
        if (!target) await pause(50);
    }
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    let sent = 0;
    let answered = 0;
    const send = (method: string, params: object) =>
        socket.send(JSON.stringify({ id: ++sent, method, params }));
    socket.addEventListener('message', ({ data }) => {
        const { method, params } = JSON.parse(String(data));
        if (method !== 'Fetch.requestPaused') return;
        const url = new URL(params.request.url);
        const picture = url.hostname === 'image.tmdb.org';
        const broad = wide.get(
            /^\/t\/p\/(\w+)\/fond-/.exec(url.pathname)?.[1] ?? ''
        );
        answered++;
        send('Fetch.fulfillRequest', {
            body: (picture
                ? (broad ?? POSTER())
                : Buffer.from(JSON.stringify(tmdb(url)))
            ).toString('base64'),
            requestId: params.requestId,
            responseCode: 200,
            responseHeaders: Object.entries({
                'access-control-allow-headers': '*',
                'access-control-allow-origin': '*',
                'cache-control': picture ? 'public, max-age=86400' : 'no-store',
                'content-type': broad
                    ? 'image/jpeg'
                    : picture
                      ? 'image/png'
                      : 'application/json',
            }).map(([name, value]) => ({ name, value })),
        });
    });
    await new Promise<void>((open, failed) => {
        socket.addEventListener('open', () => open());
        socket.addEventListener('error', () =>
            failed(new Error('no connection to the page'))
        );
    });
    send('Fetch.enable', {
        patterns: [
            { urlPattern: 'https://api.themoviedb.org/*' },
            { urlPattern: 'https://image.tmdb.org/*' },
        ],
    });
    return { answered: () => answered, close: () => socket.close() };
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
    tmdb: number;
    vue: object;
}

/** One launch of the app with a probe of the PC on it; the probe closes the app itself. */
async function probe(
    script: string,
    port: number,
    launchOnly: boolean,
    suite: Suite
): Promise<Pass> {
    const result = join(SIDES, `passage-${port}.json`);
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([
            `--remote-debugging-port=${port}`,
            '--mute-audio',
            NOWHERE,
            // As pass.sh opens the app for this probe.
            '--enable-automation',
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
    let fake: Awaited<ReturnType<typeof answerTmdb>> | undefined;
    try {
        fake = await answerTmdb(port);
        const measure = spawn(
            process.execPath,
            [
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
                    GESTES_SUITE: SUITES[suite].ask,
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
        // Code 1 of the suite: one of its steps failed; the others are there.
        if (!existsSync(result) || (code !== 0 && script !== SUITE))
            throw new Error(
                `${basename(script)}, code ${code}: ${said.slice(-400)}`
            );
        return {
            ...JSON.parse(readFileSync(result, 'utf8')),
            images: result.replace(/\.json$/, '-'),
            tmdb: fake.answered(),
        };
    } finally {
        fake?.close();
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

/**
 * The sheets TMDB gave the app before, in the app's own cache: gestes-semer.cjs
 * builds its made-up downloads from them, and refuses a profile without any.
 */
function keepSheets(): number {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite') as {
        DatabaseSync: new (path: string) => {
            close(): void;
            exec(sql: string): void;
            prepare(sql: string): {
                run(...values: unknown[]): { changes: number | bigint };
            };
        };
    };
    const base = new DatabaseSync(join(PROFILE, 'databases/iptvnator.db'));
    try {
        const keep = base.prepare(
            "INSERT OR IGNORE INTO tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload) VALUES (?, ?, 'fr-FR', ?, ?)"
        );
        let kept = 0;
        base.exec('BEGIN');
        for (const [kind, first] of [
            ['movie', 1001],
            ['tv', 2001],
        ] as const)
            for (let id = first; id < first + 60; id++)
                kept += Number(
                    keep.run(
                        kind,
                        `id:${id}`,
                        id,
                        JSON.stringify(
                            tmdb(
                                new URL(
                                    `https://api.themoviedb.org/3/${kind}/${id}`
                                )
                            )
                        )
                    ).changes
                );
        base.exec('COMMIT');
        return kept;
    } finally {
        base.close();
    }
}

/** The phone's server, which suite 3 shares, starts and stops; without its files its page is empty (hosted-server-status.ts). */
function buildServer(): void {
    execFileSync(
        'pnpm exec nx run web-backend:build --output-style=static',
        [],
        { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
    );
}

/**
 * The server gets ready on its own as soon as the pointer reaches its button
 * (hosted-server-process.ts); the click only waits for what is left of it. The
 * gesture is as slow as the slower of the two: 40 ms of work at the click alone
 * goes unseen on a machine where the server is not ready yet. L gets them on
 * both sides.
 */
function slowTheServer(): void {
    const path = join(SIDES, 'L', 'server', 'main.cjs');
    const code = readFileSync(path, 'utf8');
    const strict = /^["']use strict["'];\n/.exec(code)?.[0];
    if (!strict) throw new Error("the server's file does not begin as before");
    writeFileSync(
        path,
        `${strict}{const t=performance.now();while(performance.now()-t<${SLOWER_MS});}\n${code.slice(strict.length)}`
    );
}

/**
 * The first round clicks 200 ms after the pointer came, as on the PC: it tells
 * how fast the server gets ready. The second one leaves it time to be ready, as
 * it is on the PC by then (19 ms, 37 without animations): what the click costs.
 */
function waitForTheServer(): void {
    if (basename(SUITE) !== 'measure-gestes.cjs') return;
    const asked = '                                  ...e,\n';
    const probe = readFileSync(SUITE, 'utf8').replace(/\r\n/g, '\n');
    if (probe.split(asked).length !== 2)
        throw new Error('measure-gestes.cjs does not ask a gesture as before');
    writeFileSync(
        SUITE,
        probe.replace(
            asked,
            `${asked}                                  ...(tour > 1 && e.geste === 'serveur-demarrer' ? { pose: ${READY_MS} } : {}),\n`
        )
    );
}

interface Picture {
    failed: boolean;
    file: string;
    name: string;
}

/** Twelve pictures, the gestures that failed first, each with its name: what the probe saw. */
async function drawSheet(path: string, pictures: Picture[]): Promise<void> {
    const [columns, rows, width, height] = [3, 4, 424, 228];
    const there = pictures.filter(({ file }) => existsSync(file));
    const others = there.filter(({ failed }) => !failed);
    const step = Math.max(1, Math.floor(others.length / (columns * rows)));
    const chosen = [
        ...there.filter(({ failed }) => failed),
        ...others.filter((_, at) => at % step === 0),
    ].slice(0, columns * rows);
    const cells = await Promise.all(
        chosen.map(async ({ failed, file, name }, at) => ({
            input: await sharp(file)
                .resize(width, height, { fit: 'fill' })
                .composite([
                    {
                        input: Buffer.from(
                            `<svg width="${width}" height="26"><rect width="${width}" height="26" fill="${failed ? '#a00' : '#000'}"/><text x="6" y="19" font-size="17" font-family="Arial" fill="#fff">${name}</text></svg>`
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

test(`@electron @aurora « gestes », ${ALL ? 'quatre suites, une fois chacune' : `la suite ${WANTED}, la même app deux fois et ${BEFORE ? "celle d'avant" : 'une ralentie'}`}, ${MODE} (la 1, une mesure)`, async () => {
    test.setTimeout(40 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const lines = [
        `COURSE ${JSON.stringify({ machine: MACHINE, mode: MODE, paire: !!BEFORE, passages: PASSES.map(({ side, suite }) => `${side}${suite}`), suite: WANTED })}`,
    ];
    const missed: string[] = [];
    const errors: string[] = [];
    const pictures: Picture[] = [];
    const note = (what: string) => lines.push(`${seconds()} s : ${what}`);
    let names: string[] | null = null;
    rmSync(HOME, { force: true, recursive: true });
    mkdirSync(PROFILE, { recursive: true });
    mkdirSync(SIDES, { recursive: true });
    await drawWidePictures();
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
            // Favorites of the three kinds; ten films seen, the last eight of
            // them begun (« Reprendre » shows the last seen first, and only a
            // film begun can be marked as watched: suite 5 takes four away);
            // one favorite of the ten, so that Favoris has others to suggest.
            const counts = await page.evaluate(async (id) => {
                const { electron } = window;
                const films = await electron.dbGetContent(id, 'movie');
                const shows = await electron.dbGetContent(id, 'series');
                const channels = await electron.dbGetContent(id, 'live');
                for (const title of [
                    ...films.slice(3, 6),
                    ...shows.slice(0, 2),
                    ...channels.slice(0, 4),
                ])
                    await electron.dbAddFavorite(title.id, id);
                const seen = films.slice(5, 15);
                for (const film of seen)
                    await electron.dbAddRecentItem(film.id, id);
                for (const [at, film] of seen.slice(2).entries())
                    await electron.dbSavePlaybackPosition(id, {
                        contentType: 'vod',
                        contentXtreamId: film.xtream_id,
                        durationSeconds: 6000,
                        positionSeconds: 900 + at * 300,
                    });
                return {
                    chaines: channels.length,
                    favoris: (await electron.dbGetAllGlobalFavorites()).length,
                    films: films.length,
                    series: shows.length,
                    vus: seen.map((film) => film.title).slice(0, 2),
                };
            }, playlistId);
            note(`importé ${JSON.stringify(counts)}`);
            expect(counts.favoris).toBeGreaterThanOrEqual(5);
            await importM3uPlaylistFromUrl(page, `${origin}/liste.m3u`);
            note('la liste M3U');
            await openSettings(page);
            await openSettingsSection(page, 'tmdb');
            await setSwitch(
                page.getByTestId('tmdb-enabled').getByRole('switch'),
                true
            );
            await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
            await saveSettings(page);
            await goToDashboard(page);
            await expect(
                page.locator('.rails-page img').first()
            ).toBeVisible({ timeout: 60_000 });
        } finally {
            await closeElectronApp(app);
        }
        note(`${keepSheets()} fiches gardées`);

        buildApp();
        if (PHONE) {
            buildServer();
            // The page it gives the phone: one for every side.
            execFileSync('node tools/packaging/hosted-pwa-from-web.mjs', [], {
                cwd: workspaceRoot,
                shell: true,
                stdio: 'inherit',
            });
            waitForTheServer();
        }
        const sides = ALL ? (['C'] as const) : (['C', 'D', THIRD] as const);
        for (const side of sides)
            if (side === 'D' || side === 'L')
                for (const [part, folder] of Object.entries(BUILT))
                    cpSync(folder, join(SIDES, side, part), {
                        recursive: true,
                    });
        await place('C', false);
        if (ALL) note('bâtie');
        else if (BEFORE) {
            const comeBack = goBack(BEFORE.files);
            try {
                buildApp();
                if (PHONE) buildServer();
            } finally {
                comeBack();
            }
            await place('A', false);
            expect(digest('D'), 'D is C').toBe(digest('C'));
            expect(digest('A'), 'A is another app').not.toBe(digest('C'));
            note('bâties, la paire');
        } else {
            const slowed = join(SIDES, 'L', 'web');
            const mains = readdirSync(slowed).filter((file) =>
                /^main[.-].*\.js$/.test(file)
            );
            expect(mains, 'the page has one main script').toHaveLength(1);
            appendFileSync(
                join(slowed, mains[0]),
                `\n;for(const e of ['click','contextmenu','keydown','input','change','mousedown','mousemove'])addEventListener(e,()=>{const t=performance.now();while(performance.now()-t<${SLOWER_MS});},true);\n`
            );
            if (PHONE) slowTheServer();
            note('bâtie, trois copies');
        }

        let port = 9400;
        const play = async (
            side: Side,
            from: string,
            suite: Suite | null,
            launchOnly = false
        ) => {
            copy(from, PROFILE);
            // What the PC's own runs put in the profile just before the app opens.
            const seed = suite && SUITES[suite].seed;
            if (seed)
                execFileSync(process.execPath, [join(TOOLS, seed), PROFILE], {
                    encoding: 'utf8',
                });
            await place(side, true);
            try {
                return await probe(
                    suite ? SUITE : SCREENS,
                    ++port,
                    launchOnly,
                    suite ?? '3'
                );
            } finally {
                await place(side, false);
            }
        };
        // What the app does once after an import is done before anything is
        // counted; then each side leaves its own profile, its own script warm.
        copy(PROFILE, kept('importe'));
        const first = await play('C', kept('importe'), null);
        copy(PROFILE, kept('pret'));
        for (const side of sides) {
            await play(side, kept('pret'), null, true);
            copy(PROFILE, kept(side));
        }
        note(`profils prêts, TMDB ${first.tmdb} réponses`);

        for (const [n, { side, suite }] of PASSES.entries()) {
            const who = ALL ? `suite ${suite}` : `${side}${n + 1}`;
            if (Date.now() - started > LAST_START_MS) {
                missed.push(`${who} : plus le temps`);
                continue;
            }
            const from = Date.now();
            try {
                const { etapes, images, tmdb, vue } = await play(
                    side,
                    kept(side),
                    suite
                );
                const key = (step: Step) => `${step.ecran} ${step.tour}`;
                const wrong = etapes.filter((step) => step.erreur);
                if (ALL || !names) {
                    const failed = new Set(wrong.map(({ ecran }) => ecran));
                    for (const { ecran, tour } of etapes)
                        if (tour === 1)
                            pictures.push({
                                failed: failed.has(ecran),
                                file: `${images}${ecran}.png`,
                                name: ALL ? `${suite} ${ecran}` : ecran,
                            });
                }
                if (ALL)
                    lines.push(
                        `SUITE ${suite} : ${Math.round((Date.now() - from) / 1000)} s, ${etapes.length} étapes, ${wrong.length} en faute, TMDB ${tmdb}`
                    );
                else {
                    if (!names) {
                        names = etapes.map(key);
                        lines.push(`VUE ${JSON.stringify(vue)}`);
                        lines.push(`GESTES ${JSON.stringify(names)}`);
                    }
                    const byName = new Map(
                        etapes.map((step) => [key(step), step])
                    );
                    const round = (ms?: number | null) =>
                        typeof ms === 'number' ? Math.round(ms) : null;
                    lines.push(
                        `PASSE ${JSON.stringify({
                            cote: side,
                            fin: seconds(),
                            temps: names.map((name) => {
                                const step = byName.get(name);
                                return [
                                    round(step?.contenu),
                                    round(step?.complet),
                                ];
                            }),
                            tmdb,
                            tour: n < 3 ? 1 : 2,
                        })}`
                    );
                }
                for (const step of wrong)
                    errors.push(
                        `FAUTE ${who.replace(' ', '')} ${key(step)} : ${String(step.erreur).slice(0, 110)}`
                    );
            } catch (error) {
                missed.push(`${who} : ${String(error).slice(0, 300)}`);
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
                errors.map((line) => [
                    ALL ? line : line.replace(/^FAUTE \S+ /, ''),
                    line,
                ])
            ).values(),
        ];
        for (let left = once.length; ; left = Math.floor(left / 2)) {
            try {
                await draw(numbers, [
                    ...lines,
                    ...once.slice(0, left),
                    ...(left < once.length
                        ? [`${once.length - left} FAUTES DE PLUS, pas la place`]
                        : []),
                ]);
                break;
            } catch (error) {
                if (left === 0) throw error;
            }
        }
        await drawSheet(
            test.info().outputPath('gestes-planche.png'),
            pictures
        );
        server.closeAllConnections();
        server.close();
        rmSync(HOME, { force: true, maxRetries: 20, recursive: true });
    }
});
