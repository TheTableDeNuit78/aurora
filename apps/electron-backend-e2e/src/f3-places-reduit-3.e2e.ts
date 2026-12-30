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
// The part « places » of the speed locks on GitHub's machines (window 3, 29 Dec
// 2026, C731), after « programmes » (programmes.e2e.ts, in notes/): the PC's own
// probe, tools/aurora-speed/gestures-f4/gestes-place/sonde.cjs, untouched, on
// the real app opened in turn with each side: what a click shows first, at its
// place or not: a row of the Home, the guide under the player, the channels'
// list. A measure played once, never committed.
//
// One build, three copies of the same files: C, the app; D, the same; L, the
// same too, but its page works 40 ms for nothing at each click, and shows what
// the click opens at a wrong place for two pictures, put there from outside,
// through the connection that also answers for TMDB. The judge (juger.cjs) reads
// the locks of places-ceilings-f4.json over the six machines together. The
// file's name says the mode and the machine; « voir », the first look. With
// f3-places-avant.json beside it, A, the app before a change the PC has already
// judged, takes the place of L.
//
// The machine has nothing of his: a made-up catalog, a made-up TMDB.
// ---------------------------------------------------------------------------

type Side = 'A' | 'C' | 'D' | 'L';
/** The files as the app before had them; null: it did not have the file. */
const BEFORE_FILE = join(__dirname, 'f3-places-avant.json');
const BEFORE = existsSync(BEFORE_FILE)
    ? (JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) as {
          backend: boolean;
          files: Record<string, string | null>;
          /** The titles TMDB does not know, when what the pair changed needs one. */
          unknown?: string[];
      })
    : null;
const THIRD: Side = BEFORE ? 'A' : 'L';
/** Every order once over the six machines, each then played backwards. */
const ORDERS = ['CDL', 'LDC', 'DLC', 'CLD', 'LCD', 'DCL'];
const [, MODE = 'reduit', NUMBER = '1'] =
    /-places-(reduit|normal|voir)-(\d)\.e2e\./.exec(basename(__filename)) ??
    [];
const MACHINE = Number(NUMBER);
/** The first look: one pass of C and one of L, nothing judged; machine 1 without animations, machine 2 with. */
const LOOK = MODE === 'voir';
const REDUCED = LOOK ? MACHINE === 1 : MODE === 'reduit';
const ORDER = ORDERS[(MACHINE - 1) % ORDERS.length]
    .replace('L', THIRD)
    .split('') as Side[];
/** The times of a pair follow each other: a turn, then the sides. */
const PASSES: { side: Side; turn: number }[] = [];
for (const turn of LOOK ? [1] : [1, 2])
    for (const side of LOOK
        ? (['C', THIRD] as Side[])
        : turn === 1
          ? ORDER
          : [...ORDER].reverse())
        PASSES.push({ side, turn });
const LAST_START_MS = 33 * 60_000;
const SLOWER_MS = 40;
/** What a probe says that the judge reads. */
const KEPT = ['contenu', 'images'];
const WEB = join(workspaceRoot, 'dist/apps/web');
const HOME = join(workspaceRoot, 'dist/course-places');
const SIDES = join(HOME, 'cotes');
/** Where the probes look for the profile (AURORA_MAIN, SPEED_WINDOW). */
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
const PLACES = join(TOOLS, 'gestures-f4/gestes-place/sonde.cjs');
/** TMDB's names lead nowhere: what the fake does not answer in time fails here. */
const NOWHERE =
    '--host-resolver-rules=MAP api.themoviedb.org 127.0.0.1:9,MAP image.tmdb.org 127.0.0.1:9';
const PICTURE = readFileSync(
    join(
        workspaceRoot,
        'apps/web/src/assets/icons/android-chrome-512x512.png'
    )
);
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Step {
    ecran: string;
    tour?: number;
    erreur?: string;
    [measure: string]: unknown;
}
interface Pass {
    etapes: Step[];
    vue?: object;
}

/** The first categories, those the probe opens (it wants sixty channels or more): two hundred channels each. */
const WIDE_CATEGORIES = 6;
const IN_A_CATEGORY = 200;
/** Their channels: the middle of the list, that « Tout » shows neither first nor last, whatever its order. */
const FIRST_CHANNEL = 10_001;

/** Six categories get their channels, the last one those they had; every channel gets a guide number of its own. */
function dressed(lists: Record<string, Buffer>): Record<string, Buffer> {
    const named: { category_id: string; category_name: string }[] = JSON.parse(
        lists['get_live_categories'].toString()
    );
    // « 002 » after « 001 », whether they are sorted by name or not.
    for (const category of named)
        category.category_name = category.category_name.replace(
            /\d+$/,
            (number) => number.padStart(3, '0')
        );
    const last = named[named.length - 1].category_id;
    const channels: {
        category_id: string;
        epg_channel_id: string | null;
        stream_id: number;
    }[] = JSON.parse(lists['get_live_streams'].toString());
    for (const channel of channels) {
        channel.epg_channel_id = `mesure.${channel.stream_id}`;
        const rank = Math.floor(
            (channel.stream_id - FIRST_CHANNEL) / IN_A_CATEGORY
        );
        if (rank >= 0 && rank < WIDE_CATEGORIES)
            channel.category_id = String(rank + 1);
        else if (Number(channel.category_id) <= WIDE_CATEGORIES)
            channel.category_id = last;
    }
    return {
        ...lists,
        get_live_categories: Buffer.from(JSON.stringify(named)),
        get_live_streams: Buffer.from(JSON.stringify(channels)),
    };
}

/** The guide of the PC's probe is on air too near the top of its day around midnight (f4-passages.sh waits then). */
function nearMidnight(): boolean {
    const now = new Date();
    const minute = now.getHours() * 60 + now.getMinutes();
    return minute >= 23 * 60 + 10 || minute < 25;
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
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { estUneChaine, guide } = require(
        join(TOOLS, 'gestures-f4/gestes-place/serveur.cjs')
    ) as {
        estUneChaine: (path: string) => boolean;
        guide: (id: number, now: number, limit?: number) => object;
    };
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
            return send(response, 'image/png', PICTURE);
        const json = (value: unknown, status = 200) =>
            send(
                response,
                'application/json',
                Buffer.from(JSON.stringify(value)),
                status
            );
        if (request.method === 'OPTIONS') return json({});
        // Read by the probe at its end, never judged.
        if (url.pathname === '/mesure') return json({});
        // Never answered: neither the guide nor the list waits for a picture.
        if (estUneChaine(url.pathname)) return;
        if (url.pathname !== '/player_api.php') return json({}, 404);
        const action = url.searchParams.get('action') ?? '';
        const list = lists[action];
        if (list) return send(response, 'application/json', list);
        const id = Number(url.searchParams.get('stream_id'));
        if (action === 'get_simple_data_table')
            return json(guide(id, Date.now()));
        if (action === 'get_short_epg')
            return json(
                guide(
                    id,
                    Date.now(),
                    Number(url.searchParams.get('limit')) || 4
                )
            );
        const answer = repondre(
            action,
            url.searchParams.get('vod_id') ?? '1',
            'mp4'
        );
        return answer ? json(answer) : json({}, 404);
    });
    await new Promise<void>((ready) =>
        server.listen(0, '127.0.0.1', () => ready())
    );
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    lists = dressed(preparer(origin));
    return { origin, server };
}

/** The titles TMDB was asked for, by the number it gave them. */
const known = new Map<number, string>();
/** The words TMDB was asked for, in their order, each once: the first films of the showcase are among them. */
const searched = new Set<string>();

/** Three made-up actors, in every film; each played in twenty films of the catalog. */
const ACTORS = ['Mara Venn', 'Ilan Dorval', 'Sofia Kerr'].map((name, at) => ({
    character: `Rôle ${at + 1}`,
    id: 101 + at,
    known_for_department: 'Acting',
    name,
    order: at,
    original_name: name,
    popularity: 10 - at,
    profile_path: `/portrait-${at}.png`,
}));

/** TMDB, made up: five titles of the words asked for, the first one exactly. */
function tmdb(url: URL): object {
    const words = url.searchParams.get('query') ?? 'Tendance';
    if (url.searchParams.has('query')) searched.add(words);
    if (BEFORE?.unknown?.some((title) => words.startsWith(title)))
        return { page: 1, results: [], total_pages: 1, total_results: 0 };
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
    if (url.pathname.endsWith('/search/person'))
        return {
            page: 1,
            results: ACTORS.map((actor) => ({ ...actor, known_for: [] })),
            total_pages: 1,
            total_results: ACTORS.length,
        };
    const person = /\/person\/(\d+)/.exec(url.pathname);
    if (person) {
        const actor =
            ACTORS.find(({ id }) => id === Number(person[1])) ?? ACTORS[0];
        const films = Array.from({ length: 20 }, (_, at) => {
            const number = (actor.id - 101) * 20 + at + 1;
            const name = `Film de mesure ${String(number).padStart(6, '0')}`;
            known.set(9_500_000 + number, name);
            return {
                ...title(9_500_000 + number, name),
                character: actor.character,
                media_type: 'movie',
            };
        });
        return {
            ...actor,
            also_known_as: [],
            biography: 'Un acteur inventé pour la mesure.',
            birthday: '1980-01-01',
            combined_credits: { cast: films, crew: [] },
            deathday: null,
            place_of_birth: 'Lille',
            translations: { translations: [] },
        };
    }
    const asked = /\/(?:movie|tv)\/(\d+)/.exec(url.pathname);
    if (asked) {
        const id = Number(asked[1]);
        return {
            ...title(id, known.get(id) ?? `Titre ${id}`),
            cast: ACTORS,
            credits: { cast: ACTORS, crew: [] },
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

/**
 * In L's page, before the probe: 40 ms of work for nothing at each click, and
 * what the click opens at a wrong place for two pictures, then at its own.
 *
 * The probe asks, after each paint, whether a mark (what is on air, the channel
 * that plays) is inside its frame. A style moves the mark out, put on as soon as
 * the frame is there: the app's own scroll is not touched, so it takes nothing
 * for a hand on it. The Home's row is judged on its scroll: it is scrolled, by
 * an observer made after the app's, that puts the row at its start in the very
 * same frame.
 */
function defects(ms: number): void {
    const marked = window as unknown as { __defects?: boolean };
    if (marked.__defects) return;
    marked.__defects = true;
    document.addEventListener(
        'click',
        () => {
            const from = performance.now();
            while (performance.now() - from < ms);
        },
        true
    );

    /** Before the third paint from now. */
    const afterTwoPictures = (then: () => void) =>
        requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(then))
        );
    const RIBBON =
        '.epg-timeline__ribbon:not(.epg-timeline__ribbon--skeleton)';
    const LIST = '.g-list:not(.g-list--skeleton)';
    const COLUMN = '.scroll-viewport-portals';
    const frames = [
        {
            away: '-9999px 0',
            frame: RIBBON,
            mark: '.epg-timeline__playhead',
            shown: RIBBON,
            there: false,
        },
        {
            away: '0 -9999px',
            frame: LIST,
            mark: '[data-when="now"]',
            shown: `${LIST} app-epg-list-view-row`,
            there: false,
        },
        {
            away: '0 -9999px',
            frame: COLUMN,
            mark: '.channel-list-item.active',
            shown: `${COLUMN} [data-test-id="channel-item"]`,
            there: false,
        },
    ];
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
        frames
            .map(
                ({ away, frame, mark }) =>
                    `${frame}[data-late] ${mark} { translate: ${away} !important; }`
            )
            .join('\n')
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

    const visible = (what: string) =>
        [...document.querySelectorAll(what)].some((element) => {
            const { height, width } = element.getBoundingClientRect();
            return height > 0 && width > 0;
        });
    const misplace = (frame: string) => {
        const found = [...document.querySelectorAll(frame)];
        for (const one of found) one.setAttribute('data-late', '');
        afterTwoPictures(() => {
            for (const one of found) {
                one.removeAttribute('data-late');
                // The list looked for its mark meanwhile: it looks again.
                if (frame === LIST) one.dispatchEvent(new Event('scroll'));
            }
        });
    };

    const ROW = '[data-test-id="dashboard-favorite-vod-rail-track"]';
    let firstCard = '';
    const scrollAway = (row: Element) => {
        const to = (left: number) =>
            row.scrollTo({ behavior: 'instant', left });
        const afterTheApp = new ResizeObserver(() => to(200));
        afterTheApp.observe(row);
        afterTwoPictures(() => {
            afterTheApp.disconnect();
            to(0);
        });
    };

    const look = () => {
        for (const one of frames) {
            const there = visible(one.shown);
            if (there && !one.there) misplace(one.frame);
            one.there = there;
        }
        const row = document.querySelector(ROW);
        const card =
            row
                ?.querySelector('[data-card-id]')
                ?.getAttribute('data-card-id') ?? '';
        if (row && card && firstCard && card !== firstCard) scrollAway(row);
        firstCard = card;
    };
    new MutationObserver(look).observe(document, {
        attributeFilter: ['class', 'data-card-id'],
        childList: true,
        subtree: true,
    });
    if (document.documentElement) look();
}

/**
 * A connection of its own to the app's page, that answers for TMDB alone (only
 * its two addresses stop there: `page.route` stops every request, and turns the
 * page's cache off), and puts L's defects in the page.
 */
async function joinPage(
    port: number,
    slowed: boolean
): Promise<{ answered: () => number; close: () => void }> {
    interface Target {
        type: string;
        url: string;
        webSocketDebuggerUrl: string;
    }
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
    const waiting = new Map<number, (answer: unknown) => void>();
    const send = (method: string, params: object) =>
        socket.send(JSON.stringify({ id: ++sent, method, params }));
    const ask = (method: string, params: object) =>
        new Promise<unknown>((done, failed) => {
            const late = setTimeout(
                () => failed(new Error(`${method}: no answer`)),
                20_000
            );
            send(method, params);
            waiting.set(sent, (answer) => {
                clearTimeout(late);
                done(answer);
            });
        });
    socket.addEventListener('message', ({ data }) => {
        const message = JSON.parse(String(data));
        if (message.id) {
            waiting.get(message.id)?.(message.error ?? message.result);
            waiting.delete(message.id);
            return;
        }
        if (message.method !== 'Fetch.requestPaused') return;
        const { request, requestId } = message.params;
        const url = new URL(request.url);
        const picture = url.hostname === 'image.tmdb.org';
        answered++;
        send('Fetch.fulfillRequest', {
            body: (picture
                ? PICTURE
                : Buffer.from(JSON.stringify(tmdb(url)))
            ).toString('base64'),
            requestId,
            responseCode: 200,
            responseHeaders: Object.entries({
                'access-control-allow-headers': '*',
                'access-control-allow-origin': '*',
                'cache-control': picture ? 'public, max-age=86400' : 'no-store',
                'content-type': picture ? 'image/png' : 'application/json',
            }).map(([name, value]) => ({ name, value })),
        });
    });
    await new Promise<void>((open, failed) => {
        socket.addEventListener('open', () => open());
        socket.addEventListener('error', () =>
            failed(new Error('no connection to the page'))
        );
    });
    await ask('Fetch.enable', {
        patterns: [
            { urlPattern: 'https://api.themoviedb.org/*' },
            { urlPattern: 'https://image.tmdb.org/*' },
        ],
    });
    if (slowed) {
        const source = `(${defects})(${SLOWER_MS})`;
        await ask('Page.enable', {});
        await ask('Page.addScriptToEvaluateOnNewDocument', { source });
        const put = await ask('Runtime.evaluate', {
            expression: `${source}; window.__defects === true`,
            returnByValue: true,
        });
        // A defect that was never put would leave a lock looking blind.
        if (
            (put as { result?: { value?: unknown } }).result?.value !== true
        )
            throw new Error(
                `the defects are not in the page: ${JSON.stringify(put).slice(0, 200)}`
            );
    }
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

/** The app opened on the profile, TMDB answered, L's defects in its page; `play` closes it. */
async function withApp<T>(
    port: number,
    slowed: boolean,
    play: () => Promise<T>
): Promise<T> {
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
    let joined: Awaited<ReturnType<typeof joinPage>> | undefined;
    try {
        joined = await joinPage(port, slowed);
        return await play();
    } finally {
        joined?.close();
        await Promise.race([exited, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
}

/** A probe of the PC on the open app, in a program of its own; it closes the app itself. */
async function probe(
    script: string,
    port: number,
    launchOnly = false
): Promise<Pass> {
    const result = join(SIDES, `passage-${port}.json`);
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
    // Code 1 of the probe of the places: a step failed, said in the file; the others are there.
    if (!existsSync(result) || (code !== 0 && script === SCREENS))
        throw new Error(`${basename(script)}, code ${code}: ${said.slice(-400)}`);
    return JSON.parse(readFileSync(result, 'utf8'));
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

/** Twelve pictures at most, the first ones given, each with its name: what the probes saw. */
async function drawSheet(
    path: string,
    pictures: { file: string; name: string }[]
): Promise<void> {
    const [columns, rows, width, height] = [3, 4, 424, 228];
    const cells = await Promise.all(
        pictures.slice(0, columns * rows).map(async ({ file, name }, at) => ({
            input: await sharp(file)
                .resize(width, height, { fit: 'fill' })
                .composite([
                    {
                        input: Buffer.from(
                            `<svg width="${width}" height="26"><rect width="${width}" height="26" fill="${name.includes('arret') ? '#a00' : '#000'}"/><text x="6" y="19" font-size="17" font-family="Arial" fill="#fff">${name}</text></svg>`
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

test(`@electron @aurora « places », la même app deux fois et ${BEFORE ? "celle d'avant" : 'une ralentie'}, ${MODE} (la 3, une mesure)`, async () => {
    test.setTimeout(40 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const lines = [
        `PLACES ${JSON.stringify({ machine: MACHINE, mode: REDUCED ? 'reduit' : 'normal', paire: !!BEFORE, passes: PASSES.length, voir: LOOK })}`,
    ];
    const missed: string[] = [];
    const errors: string[] = [];
    const note = (what: string) => lines.push(`${seconds()} s : ${what}`);
    /** Which pass a picture is of, by its port. */
    const passes = new Map<number, { name: string; side: Side }>();
    let seen = false;
    rmSync(HOME, { force: true, recursive: true });
    mkdirSync(PROFILE, { recursive: true });
    mkdirSync(SIDES, { recursive: true });
    const { origin, server } = await serveCatalog();
    process.env['SPEED_PROVIDER_PORT'] = new URL(origin).port;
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
            const counts = await page.evaluate(async (id) => {
                const films = await window.electron.dbGetContent(id, 'movie');
                const shows = await window.electron.dbGetContent(id, 'series');
                for (const title of [
                    ...films.slice(0, 3),
                    ...shows.slice(0, 2),
                ])
                    await window.electron.dbAddFavorite(title.id, id);
                // Home needs five pictures before the first click.
                for (const title of [
                    ...films.slice(3, 13),
                    ...shows.slice(2, 5),
                ])
                    await window.electron.dbAddRecentItem(title.id, id);
                return {
                    favoris: (await window.electron.dbGetAllGlobalFavorites())
                        .length,
                    films: films.length,
                    series: shows.length,
                };
            }, playlistId);
            note(`importé ${JSON.stringify(counts)}`);
            expect(counts.favoris).toBe(5);
            await openSettings(page);
            // French, as at Hugo's.
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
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
            expect(digest('A'), 'A is another app').not.toBe(digest('C'));
        } else expect(digest('L'), 'L has the files of C').toBe(digest('C'));
        expect(digest('D'), 'D is C').toBe(digest('C'));
        note(BEFORE ? 'bâties, la paire' : 'bâtie, trois copies pareilles');

        let port = 9400;
        const play = async (
            side: Side,
            from: string,
            act: (port: number) => Promise<Pass>,
            slowed = false
        ) => {
            copy(from, PROFILE);
            await place(side, true);
            const mine = ++port;
            try {
                return await withApp(mine, slowed, () => act(mine));
            } finally {
                await place(side, false);
            }
        };
        // What the app does once after an import is done before anything is
        // counted; then each side leaves its own profile, its own script warm.
        copy(PROFILE, kept('importe'));
        await play('C', kept('importe'), (at) => probe(SCREENS, at));
        copy(PROFILE, kept('pret'));
        const sides: Side[] = LOOK ? ['C', THIRD] : ['C', 'D', THIRD];
        for (const side of sides) {
            await play(side, kept('pret'), (at) => probe(SCREENS, at, true));
            copy(PROFILE, kept(side));
        }
        note(`${sides.length} profils prêts`);

        for (const { side, turn } of PASSES) {
            const name = `${side}${turn}`;
            if (Date.now() - started > LAST_START_MS) {
                missed.push(`${name} : plus le temps`);
                continue;
            }
            if (nearMidnight()) {
                missed.push(`${name} : trop près de minuit, pas joué`);
                continue;
            }
            passes.set(port + 1, { name, side });
            try {
                const { etapes, vue } = await play(
                    side,
                    kept(side),
                    (at) => probe(PLACES, at),
                    side === 'L'
                );
                if (!seen && vue) {
                    seen = true;
                    lines.push(`VUE ${JSON.stringify(vue)}`);
                }
                const key = (step: Step) =>
                    `${step.ecran} ${step.tour ?? 1}`;
                const told = (step: Step) => {
                    const measures: Record<string, number | null> = {};
                    for (const measure of KEPT) {
                        const value = step[measure];
                        if (typeof value === 'number')
                            measures[measure] = Math.round(value * 10) / 10;
                        else if (value === null) measures[measure] = null;
                    }
                    // Born, and never at its place: the app before may do so.
                    if (step['jamais']) measures['jamais'] = 1;
                    return [key(step), measures];
                };
                lines.push(
                    `PASSE ${JSON.stringify({ cote: side, etapes: etapes.map(told), fin: seconds(), tour: turn })}`
                );
                for (const step of etapes)
                    if (step.erreur)
                        errors.push(
                            `FAUTE ${side}${turn} ${key(step)} : ${String(step.erreur).slice(0, 110)}`
                        );
            } catch (error) {
                missed.push(`${name} : ${String(error).slice(0, 300)}`);
            }
        }
        note('fini');
        expect(missed).toEqual([]);
    } catch (error) {
        lines.push(`ERREUR ${String(error).slice(0, 900)}`);
        throw error;
    } finally {
        lines.push(
            `RATÉS ${JSON.stringify(missed)}`,
            `CHERCHÉS ${JSON.stringify([...searched].slice(0, 40))}`
        );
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
        // C's pictures first, then the third side's; what stopped, before all.
        const pictures = readdirSync(SIDES)
            .map((file) => /^passage-(\d+)-(.+)\.png$/.exec(file))
            .filter((found) => found !== null)
            .map(([file, at, what]) => {
                const pass = passes.get(Number(at));
                return {
                    file: join(SIDES, file),
                    name: `${pass?.name ?? 'avant'} ${what}`,
                    rank:
                        (what === 'arret' ? 0 : 10) +
                        (pass ? ['C', THIRD, 'D'].indexOf(pass.side) : 9),
                };
            })
            .sort((a, b) => a.rank - b.rank);
        await drawSheet(
            test.info().outputPath('places-planche.png'),
            pictures
        );
        server.closeAllConnections();
        server.close();
        rmSync(HOME, { force: true, maxRetries: 20, recursive: true });
    }
});
