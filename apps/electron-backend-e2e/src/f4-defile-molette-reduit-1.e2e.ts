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
import { cpus } from 'node:os';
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
// Scrolling on GitHub's machines (window 4, 29 Dec 2026, C731), after the race
// of the lists. « molette »: the wheel over Films, Series, New titles, Home and
// the Direct (measure-listes.cjs); « defile »: Films scrolled while a channel
// plays in the small player (measure-defile.cjs). A measure played once, never
// committed.
//
// These machines have no graphics card: the wait between two pictures says
// nothing of the app there. The PC's probes, copied with counters beside them
// (f4-compteurs.cjs), count the processor's work instead: the page's own thread
// (« fil »), then the page's process and the drawing one together (« tout »).
//
// The file's name says the part, what is played and the machine. « voir »: one
// machine, to see what it lacks. « reduit » (without the animations) and
// « normal »: copies of one build, C, the app; D, the same files; L, work added
// to the page at every scroll (« defile »: the channel cut on the page's own
// thread); F, a blur over every card, work for the drawing. With
// f4-defile-avant.json beside it, A, the app before a change the PC has already
// judged, takes the place of L and F. The judge: juger.cjs, notes/.
//
// Nothing leaves the machine: a made-up catalog, a made-up TMDB, a channel made
// there.
// ---------------------------------------------------------------------------

type Side = 'A' | 'C' | 'D' | 'F' | 'L';
/** The files as the app before had them; null: it did not have the file. */
const BEFORE_FILE = join(__dirname, 'f4-defile-avant.json');
const BEFORE = existsSync(BEFORE_FILE)
    ? (JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) as {
          backend: boolean;
          files: Record<string, string | null>;
      })
    : null;
const [, PART = 'molette', MODE = 'reduit', NUMBER = '1'] =
    /-defile-(molette|defile)-(voir|reduit|normal)-(\d)\.e2e\./.exec(
        basename(__filename)
    ) ?? [];
const WHEEL = PART === 'molette';
const LOOK = MODE === 'voir';
const MACHINE = Number(NUMBER);
/** The sides made slower on purpose. */
const SLOWED: Side[] = WHEEL ? ['L', 'F'] : ['L'];
const CAST: Side[] = ['C', 'D', ...(BEFORE ? (['A'] as Side[]) : SLOWED)];
/** Each machine starts one side further, every second one the other way round; its order is then played backwards. */
const FIRST = (MACHINE - 1) % CAST.length;
const TURNED = [...CAST.slice(FIRST), ...CAST.slice(0, FIRST)];
const ORDER = MACHINE % 2 ? TURNED : [...TURNED].reverse();
/** One pass of the probe: `still`, without the animations. */
interface Turn {
    side: Side;
    still: boolean;
}
const TURNS: Turn[] = LOOK
    ? [
          { side: 'C', still: true },
          ...SLOWED.map((side) => ({ side, still: true })),
          { side: 'C', still: false },
      ]
    : [...ORDER, ...[...ORDER].reverse()].map((side) => ({
          side,
          still: MODE === 'reduit',
      }));
const LAST_START_MS = 33 * 60_000;
/** Added to the page at every scroll, one a picture: half a picture at 60 a second. */
const SLOWER_MS = 8;
const WEB = join(workspaceRoot, 'dist/apps/web');
const HOME = join(workspaceRoot, 'dist/course-defile');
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
/** The PC's probe, with the counters. */
const SCROLL = join(
    TOOLS,
    WHEEL ? 'f4-measure-listes.cjs' : 'f4-measure-defile.cjs'
);
/** The gestures of the part « molette » (run-speed-locks.sh). */
const GESTURES =
    '^films-categories-tri-(ouvrir|choisir)$|^(films|series|nouveautes|accueil|direct-tuiles|direct-categories)-molette-(descente|remontee)$';
/** TMDB's names lead nowhere: what the fake does not answer in time fails here. */
const NOWHERE =
    '--host-resolver-rules=MAP api.themoviedb.org 127.0.0.1:9,MAP image.tmdb.org 127.0.0.1:9';
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

const MEASURES = [
    'fil',
    'tout',
    'dessin',
    'calme',
    'attente',
    'longue',
] as const;
type Times = Partial<Record<(typeof MEASURES)[number], number | null>>;
interface Step extends Times {
    carte?: string;
    ecran: string;
    erreur?: string;
    /** « processeur », or « horloge » where the thread's own time is refused. */
    horloge?: string;
    /** Why this gesture has no time without being an error. */
    passe?: string;
    pareil?: boolean;
    tour: number;
}

/** The channels asked for: since when, and the last time. */
const opened = new Map<string, { seen: number; since: number }>();
/** A channel of defile-serveur.cjs: a list that slides, as at a real provider, and its pieces. False: another address. */
function channel(path: string, response: ServerResponse): boolean {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { demande, listeDe } = require(join(TOOLS, 'defile-serveur.cjs')) as {
        demande: (path: string) => { liste?: string; morceau?: string } | null;
        listeDe: (age: number, channel: string) => string;
    };
    const asked = demande(path);
    if (!asked) return false;
    const answer = (type: string, body: Buffer) => {
        response.writeHead(200, {
            'access-control-allow-headers': '*',
            'access-control-allow-origin': '*',
            'cache-control': 'no-store',
            'content-length': body.length,
            'content-type': type,
        });
        response.end(body);
    };
    if (asked.liste) {
        const now = Date.now();
        const before = opened.get(asked.liste);
        // Nobody asked for ten seconds: it starts again from its beginning.
        const since =
            before && now - before.seen < 10_000 ? before.since : now;
        opened.set(asked.liste, { seen: now, since });
        answer(
            'application/vnd.apple.mpegurl',
            Buffer.from(listeDe((now - since) / 1000, asked.liste))
        );
    } else answer('video/mp2t', readFileSync(asked.morceau ?? ''));
    return true;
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
        if (!WHEEL && channel(url.pathname, response)) return;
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
/** Three syllables said from a number: one title in seven holds an « s ». */
const word = (n: number) => {
    const said = [n, n / 20, n / 400]
        .map((part) => SYLLABLES[Math.floor(part) % SYLLABLES.length])
        .join('');
    return said[0].toUpperCase() + said.slice(1);
};
/** One title in five hundred is a « Star … », one of them in two a « Star W… ». */
const named = (at: number) =>
    at % 500 === 0
        ? `Star ${at % 1000 === 0 ? 'Wa' : 'Bo'} ${word(at)}`
        : word(at);

/**
 * The lists of chargement-serveur.cjs with what this probe looks for: titles
 * without an « s » (its search of the list types that letter), « Star … » in
 * the three kinds, one film in ten named like the one before it, categories
 * that share a prefix (the column folds them by it), one in three with an
 * « ac », and marks and dates that no two sorts give in the same order.
 */
function dressed(lists: Record<string, Buffer>): Record<string, Buffer> {
    type Row = Record<string, string | number | null>;
    const change = (action: string, each: (row: Row, at: number) => void) => {
        const rows = JSON.parse(lists[action].toString()) as Row[];
        rows.forEach(each);
        lists[action] = Buffer.from(JSON.stringify(rows));
    };
    const date = (at: number) =>
        String(1_600_000_000 + ((at * 7919) % 100_003) * 60);
    const mark = (at: number) => String(((at * 37) % 100) / 10);
    for (const kind of ['live', 'vod', 'series'])
        change(`get_${kind}_categories`, (row, at) => {
            const [prefix, theme] = [
                ['FR', 'Action'],
                ['VF', 'Drame'],
                ['MULTI', 'Famille'],
            ][at % 3];
            // Numbers in no order: neither A to Z nor Z to A gives the
            // provider's list back, so choosing a sort changes the column.
            row['category_name'] =
                `${prefix} - ${theme} ${((at * 617) % 1009) + 1}`;
        });
    change('get_live_streams', (row, at) => {
        row['name'] = `FR - ${named(at)} TV ${at}`;
    });
    change('get_vod_streams', (row, at) => {
        const own = at % 10 === 1 ? at - 1 : at;
        row['title'] = `FR - ${named(own)} Film ${own}`;
        row['name'] = `${row['title']} (2021)`;
        row['added'] = date(at);
        row['rating'] = mark(at);
        row['rating_5based'] = Number(mark(at)) / 2;
    });
    change('get_series', (row, at) => {
        row['name'] = `FR - ${named(at)} ${at}`;
        row['last_modified'] = date(at);
        row['rating'] = mark(at);
        row['rating_5based'] = Number(mark(at)) / 2;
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

interface Read {
    etapes: Step[];
    images: string;
    tmdb: number;
    vue: object;
}

/** One launch of the app with a probe of the PC on it; the probe closes the app itself. */
async function probe(
    script: string,
    port: number,
    {
        launchOnly = false,
        onThread = false,
        still,
    }: { launchOnly?: boolean; onThread?: boolean; still: boolean }
): Promise<Read> {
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
            // As pass.sh opens the app for this probe.
            '--enable-automation',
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
                ...(still ? ['--sans-animations'] : []),
            ],
            {
                cwd: workspaceRoot,
                env: {
                    ...process.env,
                    AURORA_MAIN: HOME,
                    SPEED_WINDOW: 'course',
                    ...(launchOnly ? { MESURE_DEMARRAGE_SEUL: '1' } : {}),
                    ...(script === SCROLL && WHEEL
                        ? { GESTES: GESTURES }
                        : {}),
                    ...(onThread ? { DEFILE_SUR_LE_FIL: '1' } : {}),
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
        // Code 1 of the probe: one of its gestures failed; the others are there.
        if (!existsSync(result) || (code !== 0 && script !== SCROLL))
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
                // A scroll that did not go as far as asked is not counted.
                names
                    .map((name) => {
                        const step = steps.get(name);
                        return step?.erreur ? '' : (step?.[measure] ?? '');
                    })
                    .join(),
            ]);
            const errors = etapes.flatMap((step) => {
                const why =
                    step.erreur ??
                    step.passe ??
                    (step.pareil ? 'la même liste' : undefined);
                return why
                    ? [[names.indexOf(nameOf(step)), why.slice(0, errorLength)]]
                    : [];
            });
            return `PASSE ${JSON.stringify({ cote, tour, ...Object.fromEntries(columns), erreurs: errors })}`;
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

test(`@electron @aurora « ${PART} », ${LOOK ? 'ce qui manque au faux profil' : `la même app deux fois et ${BEFORE ? "celle d'avant" : 'ses ralenties'}`}, ${MODE} (la 4, une mesure)`, async () => {
    test.setTimeout(40 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const lines = [
        `COURSE ${JSON.stringify({ machine: MACHINE, mode: MODE, paire: !!BEFORE, partie: `${PART}-${MODE}`, processeur: cpus()[0]?.model, tours: TURNS.map(({ side }) => side).join('') })}`,
    ];
    const played: Pass[] = [];
    const missed: string[] = [];
    const pictures: Picture[] = [];
    const note = (what: string) => lines.push(`${seconds()} s : ${what}`);
    rmSync(HOME, { force: true, recursive: true });
    mkdirSync(PROFILE, { recursive: true });
    mkdirSync(SIDES, { recursive: true });
    await drawWidePictures();
    // Read by the PC's tools as they load: the channel is made and kept there.
    process.env['AURORA_MAIN'] = HOME;
    if (!WHEEL) {
        execFileSync(
            process.execPath,
            [join(TOOLS, 'defile-serveur.cjs'), '--flux'],
            { cwd: workspaceRoot, stdio: 'inherit' }
        );
        note('la chaîne fabriquée');
    }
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
    /** The app built and copied, one folder for each side. */
    const makeSides = async () => {
        buildApp();
        for (const side of BEFORE ? ['D'] : ['D', ...SLOWED])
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
        /** The one file of a side's page that has this name. */
        const only = (side: Side, name: RegExp) => {
            const folder = join(SIDES, side, 'web');
            const found = readdirSync(folder).filter((file) => name.test(file));
            expect(found, `one ${name} in the page`).toHaveLength(1);
            return join(folder, found[0]);
        };
        if (WHEEL) {
            appendFileSync(
                only('L', /^main[.-].*\.js$/),
                `\n;addEventListener('scroll',()=>{const t=performance.now();while(performance.now()-t<${SLOWER_MS});},true);\n`
            );
            appendFileSync(
                only('F', /^styles[.-].*\.css$/),
                // Over the cards: behind them, their own ground hid it.
                [
                    'position:relative!important',
                    'content:""!important;position:absolute!important;inset:0!important;z-index:9!important;display:block!important;visibility:visible!important;opacity:1!important;background:none!important;pointer-events:none!important;backdrop-filter:blur(6px)!important',
                ]
                    .map(
                        (style, veil) =>
                            `\n:root:root :is(mat-card,.rail__card,.category-management .category-item)${veil ? '::after' : ''}{${style}}\n`
                    )
                    .join('')
            );
        }
        note(`bâtie, ${CAST.join(' ')}`);
    };
    try {
        // The profile is born in the app of before: it refuses a base that a
        // newer one has opened, and the newer one brings the base up to date.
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
            // Films seen to their end at the head of the list, whichever way
            // it is sorted (« Non vus » must change what is on the screen),
            // and films begun (« En cours »).
            const counts = await page.evaluate(async (id) => {
                const { electron } = window;
                const films = await electron.dbGetContent(id, 'movie');
                const shows = await electron.dbGetContent(id, 'series');
                for (const title of [...films.slice(3, 6), ...shows.slice(0, 2)])
                    await electron.dbAddFavorite(title.id, id);
                const latest = [...films].sort(
                    (one, other) => Number(other.added) - Number(one.added)
                );
                const ended = [...films.slice(0, 2), ...latest.slice(0, 2)];
                const begun = films.slice(20, 28);
                for (const film of [...ended, ...begun])
                    await electron.dbAddRecentItem(film.id, id);
                for (const [at, film] of [...ended, ...begun].entries())
                    await electron.dbSavePlaybackPosition(id, {
                        contentType: 'vod',
                        contentXtreamId: film.xtream_id,
                        durationSeconds: 6000,
                        positionSeconds:
                            at < ended.length ? 5950 : 900 + at * 200,
                    });
                return {
                    favoris: (await electron.dbGetAllGlobalFavorites()).length,
                    films: films.length,
                    series: shows.length,
                    vus: ended.map((film) => film.title),
                };
            }, playlistId);
            note(`importé ${JSON.stringify(counts)}`);
            expect(counts.favoris).toBe(5);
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
            // Three older searches (recent-searches.service.ts): the probe takes
            // one away, then clears the others; its own « star » goes above them.
            await page.evaluate(() =>
                localStorage.setItem(
                    'aurora-recent-searches',
                    JSON.stringify(['star wa', 'star bo', 'babaco'])
                )
            );
        } finally {
            await closeElectronApp(app);
        }
        if (BEFORE) await place('A', false);
        else await makeSides();

        let port = 9400;
        const play = async (
            side: Side,
            from: string,
            script: string,
            how: { launchOnly?: boolean; onThread?: boolean; still: boolean }
        ) => {
            copy(from, PROFILE);
            await place(side, true);
            try {
                return await probe(script, ++port, how);
            } finally {
                await place(side, false);
            }
        };
        // What the app does once after an import is done before anything is
        // counted; then each side leaves its own profile, its own script warm.
        copy(PROFILE, kept('importe'));
        const first = await play(BEFORE ? 'A' : 'C', kept('importe'), SCREENS, {
            still: true,
        });
        copy(PROFILE, kept('pret'));
        for (const side of new Set(TURNS.map((turn) => turn.side))) {
            await play(side, kept('pret'), SCREENS, {
                launchOnly: true,
                still: true,
            });
            copy(PROFILE, kept(side));
        }
        note(`profils prêts, TMDB ${first.tmdb} réponses`);

        for (const [n, { side, still }] of TURNS.entries()) {
            const who = `${side}${n + 1}`;
            if (Date.now() - started > LAST_START_MS) {
                missed.push(`${who} : plus le temps`);
                continue;
            }
            const from = Date.now();
            try {
                const { etapes, images, tmdb, vue } = await play(
                    side,
                    kept(side),
                    SCROLL,
                    { onThread: !WHEEL && side === 'L', still }
                );
                played.push({
                    cote: side,
                    // The mode in front of each gesture, as the judge names it.
                    etapes: etapes.map((step) => ({
                        ...step,
                        ecran: `${still ? 'R' : 'N'} ${step.ecran}`,
                    })),
                    tour: LOOK || n < CAST.length ? 1 : 2,
                });
                if (n === 0) lines.push(`VUE ${JSON.stringify(vue)}`);
                // The blur is looked at once: it must be on the screen.
                if (n === 0 || (n < CAST.length && side === 'F'))
                    for (const { ecran, erreur } of etapes)
                        for (const file of WHEEL
                            ? [`${images}${ecran}.png`]
                            : [`${images}arret.png`, `${images.slice(0, -1)}.png`])
                            pictures.push({
                                failed: !!erreur,
                                file,
                                name: `${side} ${ecran}`,
                            });
                const told = (what: 'carte' | 'horloge') =>
                    [
                        ...new Set(
                            etapes.map((step) => step[what]).filter(Boolean)
                        ),
                    ].join(' | ') || 'rien';
                note(
                    `${who}, en ${Math.round((Date.now() - from) / 1000)} s, TMDB ${tmdb}, ratés ${etapes.filter(({ erreur }) => erreur).length} sur ${etapes.length}, le fil compté en ${told('horloge')}, ${told('carte')}`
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
        // The errors are cut before a time is lost: the times always fit.
        for (const length of [160, 40, 0])
            try {
                await draw(test.info().outputPath('sonde-mesures.png'), [
                    ...lines,
                    ...report(played, length),
                ]);
                break;
            } catch (error) {
                if (length === 0) throw error;
            }
        await drawSheet(
            test.info().outputPath('defile-planche.png'),
            pictures
        );
        server.closeAllConnections();
        server.close();
        rmSync(HOME, { force: true, maxRetries: 20, recursive: true });
    }
});
