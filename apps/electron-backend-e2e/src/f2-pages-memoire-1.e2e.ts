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
// The part « pages » of the speed locks on GitHub's machines (window 3, 29 Dec
// 2026, C731), after « premier clic » (premier.e2e.ts, in notes/): the PC's own
// probe, tools/aurora-speed/measure-pages.cjs, untouched, on the real app opened
// in turn with each side: eleven screens, twice. A measure played once, never
// committed.
//
// One build, three copies of the same files: C, the app; D, the same; L, the
// same too, but its page works 40 ms for nothing at each click and at each Enter,
// put there from outside, through the connection that also answers for TMDB. The
// judge (juger.cjs) reads the locks of pages-ceilings-f2.json over the six
// machines together. The file's name says the mode and the machine: « reduit »,
// without animations, or « normal » ; « voir », the first look. With
// f3-pages-avant.json beside it, A, the app before a change the PC has already
// judged, takes the place of L.
//
// The machine has nothing of his: a made-up catalog, a made-up TMDB.
// ---------------------------------------------------------------------------

type Side = 'A' | 'C' | 'D' | 'G' | 'H' | 'L';
/** The files as the app before had them; null: it did not have the file. */
const BEFORE_FILE = join(__dirname, 'f3-pages-avant.json');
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
    /-pages-(reduit|normal|voir|memoire)-(\d)\.e2e\./.exec(
        basename(__filename)
    ) ?? [];
const MACHINE = Number(NUMBER);
/** The first look: one pass of C and one of L, nothing judged ; machine 1 without animations, machine 2 with. */
const LOOK = MODE === 'voir';
/** « Acteur 1 » : eight passes of the app alone, its memory followed up to that click. */
const MEMORY = MODE === 'memoire';
const REDUCED = LOOK || MEMORY ? MACHINE % 2 === 1 : MODE === 'reduit';
const ORDER = ORDERS[(MACHINE - 1) % ORDERS.length]
    .replace('L', THIRD)
    .split('') as Side[];
/** G: A's files; H: C's. Both open with a larger memory from the start. */
const FILES_OF: Partial<Record<Side, Side>> = { G: 'A', H: 'C' };
const ROOMY = '--js-flags=--initial-old-space-size=256';
/** Each side first, second, third and last as often, forwards then backwards. */
const FOUR = ['ACGH', 'CHAG', 'HGCA', 'GAHC'];
/** The times of a pair follow each other: a turn, then the sides. */
const PASSES: { side: Side; turn: number }[] = [];
if (MEMORY)
    for (let turn = 1; turn <= 5; turn++)
        for (const side of FOUR[(MACHINE + turn) % 4].split('') as Side[])
            PASSES.push({ side, turn });
for (const turn of MEMORY ? [] : LOOK ? [1] : [1, 2])
    for (const side of LOOK
        ? (['C', THIRD] as Side[])
        : turn === 1
          ? ORDER
          : [...ORDER].reverse())
        PASSES.push({ side, turn });
const LAST_START_MS = 33 * 60_000;
const SLOWER_MS = 40;
/** What a probe says that the judge reads. */
const KEPT = ['contenu', 'apresImage', 'complet'];
/** What each opening of the app said, in their order. */
const works: string[][] = [];
const WEB = join(workspaceRoot, 'dist/apps/web');
const HOME = join(workspaceRoot, 'dist/course-pages');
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
const PAGES = join(TOOLS, 'measure-pages.cjs');
/** TMDB's names lead nowhere: what the fake does not answer in time fails here. */
const NOWHERE =
    '--host-resolver-rules=MAP api.themoviedb.org 127.0.0.1:9,MAP image.tmdb.org 127.0.0.1:9';
const PICTURE = readFileSync(
    join(workspaceRoot, 'apps/web/src/assets/icons/android-chrome-512x512.png')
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

/** The probe looks for « star », that no made-up title holds: one film and one show in two hundred do here. */
const starred = (list: Buffer): Buffer =>
    Buffer.from(
        list
            .toString()
            .replace(
                /(Film|Série) de mesure (\d{6})/g,
                (whole, kind, number) =>
                    Number(number) % 200 === 0
                        ? `${kind} star de mesure ${number}`
                        : whole
            )
    );

/** A provider with the catalog of chargement-serveur.cjs, and its posters. */
async function serveCatalog(): Promise<{ origin: string; server: Server }> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { preparer } = require(join(TOOLS, 'chargement-serveur.cjs')) as {
        preparer: (base: string) => Record<string, Buffer>;
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const provider = require(join(TOOLS, 'lecteur-serveur.cjs')) as {
        repondre: (action: string, id?: string, extension?: string) => unknown;
    };
    /** Its films say 2026, the catalog 2021: TMDB's film would not be this one, and the sheet would have no actor. */
    const repondre: typeof provider.repondre = (...asked) => {
        const answer = provider.repondre(...asked) as {
            info?: { releasedate?: string };
        } | null;
        if (answer?.info?.releasedate) answer.info.releasedate = '2021-01-01';
        return answer;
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
        if (url.pathname !== '/player_api.php') return json({}, 404);
        const action = url.searchParams.get('action') ?? '';
        const list = lists[action];
        if (list) return send(response, 'application/json', list);
        if (/epg|table/.test(action)) return json({ epg_listings: [] });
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
    lists = preparer(origin);
    for (const action of ['get_vod_streams', 'get_series'])
        lists[action] = starred(lists[action]);
    return { origin, server };
}

/** The titles TMDB was asked for, by the number it gave them. */
const known = new Map<number, string>();
/** The words TMDB was asked for, in their order, each once: the first films of the showcase are among them. */
const searched = new Set<string>();

/** What the real one takes at least to say it does not know a title: at once, the picture the pair is about would not be late. */
const UNKNOWN_MS = 60;
const isUnknown = (words: string | null): boolean =>
    !!words && !!BEFORE?.unknown?.some((title) => words.startsWith(title));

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
    if (isUnknown(words))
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
 * In L's page, before the probe: 40 ms of work for nothing at each click and at
 * each Enter, before the app hears of them. The probe takes its start in the page
 * just before it clicks: each of its times holds them.
 */
function defects(ms: number): void {
    const marked = window as unknown as { __defects?: boolean };
    if (marked.__defects) return;
    marked.__defects = true;
    const work = () => {
        const from = performance.now();
        while (performance.now() - from < ms);
    };
    document.addEventListener('click', work, true);
    document.addEventListener(
        'keydown',
        (event) => {
            if (event.key === 'Enter') work();
        },
        true
    );
}

/**
 * In the page, before the probe: each click of the first tour, and the search's
 * Enter, marked in the trace and told outside, up to the first one on an actor.
 */
function watchMemory(): void {
    const own = window as unknown as {
        __memoire?: boolean;
        memoirePont: (what: string) => void;
    };
    if (own.__memoire) return;
    own.__memoire = true;
    let count = 0;
    let done = false;
    let sheet = false;
    const tell = (what: string) => {
        performance.mark(`memoire:${count}:${what}`);
        own.memoirePont(`${count++}:${what}`);
    };
    document.addEventListener(
        'click',
        (event) => {
            if (done) return;
            const target = event.target as Element;
            if (sheet && target.closest('.person')) {
                done = true;
                tell('acteur');
            } else if (target.closest('app-grid-list mat-card')) {
                sheet = true;
                tell('fiche');
            } else
                tell(
                    (
                        target
                            .closest('[data-test-id]')
                            ?.getAttribute('data-test-id') ?? target.tagName
                    ).slice(0, 24)
                );
        },
        true
    );
    document.addEventListener(
        'keydown',
        (event) => {
            if (!done && event.key === 'Enter') tell('entree');
        },
        true
    );
}

interface TraceEvent {
    args?: Record<string, unknown>;
    cat: string;
    dur?: number;
    name: string;
    ph: string;
    pid: number;
    tid: number;
    ts: number;
}
interface Span {
    args: Record<string, unknown>;
    from: number;
    ms: number;
    name: string;
}
interface AllocationNode {
    callFrame: {
        columnNumber: number;
        functionName: string;
        lineNumber: number;
        url: string;
    };
    children: AllocationNode[];
    selfSize: number;
}

/** The code read in the allocations, each place once: what a line names by its number. */
const places = new Map<string, number>();
const codes: string[] = [];
function codeAt(file: string, line: number, column: number): number {
    const key = `${file}:${line}:${column}`;
    let number = places.get(key);
    if (number === undefined) {
        number = places.size + 1;
        places.set(key, number);
        const path = join(WEB, file);
        const text = existsSync(path)
            ? (readFileSync(path, 'utf8').split('\n')[line] ?? '')
            : '';
        codes.push(
            `CODE ${number} ${key} ${text.slice(Math.max(0, column - 24), column + 76).replace(/\s+/g, ' ')}`
        );
    }
    return number;
}

const MEGA = 1024 * 1024;
const mega = (bytes: unknown) =>
    typeof bytes === 'number' ? Math.round(bytes / MEGA) : '?';

/** The page's own collections, told by the last click before each. */
function collections(events: TraceEvent[]): string[] {
    const marks = events
        .filter(({ name }) => name.startsWith('memoire:'))
        .sort((a, b) => a.ts - b.ts);
    if (!marks.length)
        return [
            `aucun repère dans la trace : ${events.length} évènements, ${[...new Set(events.map(({ name }) => name))].slice(0, 12).join(', ')}`,
        ];
    const { pid, tid } = marks[0];
    const spans: Span[] = [];
    const open: TraceEvent[] = [];
    for (const event of events
        .filter((one) => one.pid === pid && one.tid === tid)
        .sort((a, b) => a.ts - b.ts)) {
        const { args = {}, dur, name, ph, ts } = event;
        if (ph === 'X')
            spans.push({ args, from: ts, ms: (dur ?? 0) / 1000, name });
        else if (ph === 'B') open.push(event);
        else if (ph === 'E') {
            const begun = open.pop();
            if (begun)
                spans.push({
                    args: { ...begun.args, ...args },
                    from: begun.ts,
                    ms: (ts - begun.ts) / 1000,
                    name: begun.name,
                });
        }
    }
    const whole = spans.filter(({ name }) => /^(Major|Minor)GC$/.test(name));
    const big = whole
        .filter(({ ms, name }) => name === 'MajorGC' && ms >= 5)
        .sort((a, b) => a.from - b.from);
    const small = whole.filter(({ name }) => name === 'MinorGC');
    const said = big.map(({ args, from, ms }) => {
        const last = marks.filter(({ ts }) => ts <= from).pop();
        const inside = spans
            .filter(
                (one) =>
                    one.name !== 'MajorGC' &&
                    one.from >= from &&
                    one.from + one.ms * 1000 <= from + ms * 1000 + 1 &&
                    one.ms >= ms / 5
            )
            .sort((a, b) => b.ms - a.ms)
            .slice(0, 5)
            .map((one) => `${one.name} ${Math.round(one.ms)}`);
        const { usedHeapSizeAfter, usedHeapSizeBefore, ...others } = args;
        return `GRAND ${last?.name.slice(8) ?? 'avant tout clic'} +${Math.round((from - (last ?? marks[0]).ts) / 1000)} : ${Math.round(ms)} ms, ${mega(usedHeapSizeBefore)} > ${mega(usedHeapSizeAfter)} Mo ${JSON.stringify(others).slice(0, 80)} | ${inside.join(' ; ')}`;
    });
    const times = small.map(({ ms }) => ms);
    return [
        ...said,
        `PETITS ${times.length}, ${Math.round(times.reduce((sum, ms) => sum + ms, 0))} ms en tout, le pire ${Math.round(Math.max(0, ...times))}`,
        // a trace that names its collections otherwise must not read as « none »
        ...(whole.length
            ? []
            : [
                  `aucun ramassage nommé : ${[...new Set(spans.map(({ name }) => name))].slice(0, 14).join(', ')}`,
              ]),
    ];
}

/** The fourteen functions that hold the most, their own share only. */
function allocators(head: AllocationNode, kind: string): string[] {
    const own = new Map<string, number>();
    let all = 0;
    const left = [head];
    for (let node = left.pop(); node; node = left.pop()) {
        left.push(...node.children);
        if (!node.selfSize) continue;
        all += node.selfSize;
        const { columnNumber, functionName, lineNumber, url } = node.callFrame;
        const file = url.startsWith('file:') ? url.split('/').pop() : '';
        const what = `${functionName || '~'}|${file ? `${file}|${lineNumber}|${columnNumber}` : ''}`;
        own.set(what, (own.get(what) ?? 0) + node.selfSize);
    }
    const heaviest = [...own]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 14)
        .map(([what, size]) => {
            const [name, file, line, column] = what.split('|');
            return `${name}${file ? `#${codeAt(file, Number(line), Number(column))}` : ''} ${(size / MEGA).toFixed(1)}`;
        });
    return [`QUI (${kind}, ${mega(all)} Mo) ${heaviest.join(' ; ')}`];
}

/**
 * A connection of its own to the app's page, that answers for TMDB alone (only
 * its two addresses stop there: `page.route` stops every request, and turns the
 * page's cache off), and puts L's defects in the page.
 */
async function joinPage(
    port: number,
    slowed: boolean
): Promise<{
    answered: () => number;
    close: () => void;
    worked: () => string[];
}> {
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
    /** One opening out of two says who allocates: everything, then what still lives. */
    // the last turn of two machines says who allocates; the import's opening and one per side come before the passes
    const kind =
        MACHINE <= 2 && works.length >= 1 + PASSES.length ? 'tout' : null;
    const events: TraceEvent[] = [];
    const heaps: string[] = [];
    let traced = () => {};
    const complete = new Promise<void>((done) => (traced = done));
    let worked: string[] = ['jamais arrivé au clic sur un acteur'];
    const follow = (what: string) => {
        void (async () => {
            const { embedderHeapUsedSize, totalSize, usedSize } = (await ask(
                'Runtime.getHeapUsage',
                {}
            )) as Record<string, number>;
            heaps.push(
                `${what} ${mega(usedSize)}/${mega(totalSize)}/${mega(embedderHeapUsedSize)}`
            );
            if (!what.endsWith(':acteur')) return;
            worked = ['commencé, pas fini'];
            // the probe takes its picture some 1.3 s after the click
            await pause(1_200);
            await ask('Tracing.end', {});
            await Promise.race([complete, pause(20_000)]);
            const said = [`TAS ${heaps.join(' ')}`, ...collections(events)];
            if (kind) {
                const { profile } = (await ask(
                    'HeapProfiler.stopSampling',
                    {}
                )) as { profile: { head: AllocationNode } };
                said.push(...allocators(profile.head, kind));
            }
            worked = said;
        })().catch((error) => (worked = [String(error).slice(0, 300)]));
    };
    socket.addEventListener('message', ({ data }) => {
        const message = JSON.parse(String(data));
        if (message.id) {
            waiting.get(message.id)?.(message.error ?? message.result);
            waiting.delete(message.id);
            return;
        }
        if (message.method === 'Runtime.bindingCalled') {
            follow(message.params.payload);
            return;
        }
        if (message.method === 'Tracing.dataCollected') {
            for (const event of message.params.value) events.push(event);
            return;
        }
        if (message.method === 'Tracing.tracingComplete') {
            traced();
            return;
        }
        if (message.method !== 'Fetch.requestPaused') return;
        const { request, requestId } = message.params;
        const url = new URL(request.url);
        const picture = url.hostname === 'image.tmdb.org';
        answered++;
        const answer = () =>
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
                    'cache-control': picture
                        ? 'public, max-age=86400'
                        : 'no-store',
                    'content-type': picture ? 'image/png' : 'application/json',
                }).map(([name, value]) => ({ name, value })),
            });
        if (isUnknown(url.searchParams.get('query')))
            setTimeout(answer, UNKNOWN_MS);
        else answer();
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
    if (MEMORY) {
        const source = `(${watchMemory})()`;
        await ask('Runtime.enable', {});
        await ask('Runtime.addBinding', { name: 'memoirePont' });
        await ask('Page.enable', {});
        await ask('Page.addScriptToEvaluateOnNewDocument', { source });
        const put = await ask('Runtime.evaluate', {
            expression: `${source}; typeof window.__memoire + typeof window.memoirePont`,
            returnByValue: true,
        });
        if (
            (put as { result?: { value?: unknown } }).result?.value !==
            'booleanfunction'
        )
            throw new Error(
                `the watch is not in the page: ${JSON.stringify(put).slice(0, 200)}`
            );
        if (kind)
            await ask('HeapProfiler.startSampling', {
                includeObjectsCollectedByMajorGC: kind === 'tout',
                includeObjectsCollectedByMinorGC: kind === 'tout',
                samplingInterval: 128 * 1024,
            });
        await ask('Tracing.start', {
            traceConfig: {
                excludedCategories: ['*'],
                includedCategories: [
                    'blink.user_timing',
                    'v8',
                    'disabled-by-default-v8.gc',
                ],
                recordMode: 'recordUntilFull',
            },
            transferMode: 'ReportEvents',
        });
    }
    if (slowed) {
        const source = `(${defects})(${SLOWER_MS})`;
        await ask('Page.enable', {});
        await ask('Page.addScriptToEvaluateOnNewDocument', { source });
        const put = await ask('Runtime.evaluate', {
            expression: `${source}; window.__defects === true`,
            returnByValue: true,
        });
        // A defect that was never put would leave a lock looking blind.
        if ((put as { result?: { value?: unknown } }).result?.value !== true)
            throw new Error(
                `the defects are not in the page: ${JSON.stringify(put).slice(0, 200)}`
            );
    }
    return {
        answered: () => answered,
        close: () => socket.close(),
        worked: () => worked,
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

/** The app opened on the profile, TMDB answered, L's defects in its page; `play` closes it. */
async function withApp<T>(
    port: number,
    slowed: boolean,
    play: () => Promise<T>,
    roomy = false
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
            ...(roomy ? [ROOMY] : []),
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
        if (MEMORY && joined) works.push(joined.worked());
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
    // Code 1 of measure-pages.cjs: a step failed, said in the file; the others are there.
    if (!existsSync(result) || (code !== 0 && script === SCREENS))
        throw new Error(
            `${basename(script)}, code ${code}: ${said.slice(-400)}`
        );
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

test(`@electron @aurora « pages », la même app deux fois et ${BEFORE ? "celle d'avant" : 'une ralentie'}, ${MODE} (la 3, une mesure)`, async () => {
    test.setTimeout(40 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const lines = [
        `PAGES ${JSON.stringify({ machine: MACHINE, mode: REDUCED ? 'reduit' : 'normal', paire: !!BEFORE, passes: PASSES.length, voir: LOOK })}`,
    ];
    const missed: string[] = [];
    const errors: string[] = [];
    const followed: string[] = [];
    const note = (what: string) => lines.push(`${seconds()} s : ${what}`);
    /** Which pass a picture is of, by its port. */
    const passes = new Map<number, { name: string; side: Side }>();
    let seen = false;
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
            await expect(page.locator('.rails-page img').first()).toBeVisible({
                timeout: 60_000,
            });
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
            const files = FILES_OF[side] ?? side;
            await place(files, true);
            const mine = ++port;
            try {
                return await withApp(
                    mine,
                    slowed,
                    () => act(mine),
                    side !== files
                );
            } finally {
                await place(files, false);
            }
        };
        // What the app does once after an import is done before anything is
        // counted; then each side leaves its own profile, its own script warm.
        copy(PROFILE, kept('importe'));
        await play('C', kept('importe'), (at) => probe(SCREENS, at));
        copy(PROFILE, kept('pret'));
        const sides: Side[] = MEMORY
            ? ['A', 'C', 'G', 'H']
            : LOOK
              ? ['C', THIRD]
              : ['C', 'D', THIRD];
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
            passes.set(port + 1, { name, side });
            try {
                const { etapes, vue } = await play(
                    side,
                    kept(side),
                    (at) => probe(PAGES, at),
                    side === 'L'
                );
                if (!seen && vue) {
                    seen = true;
                    lines.push(`VUE ${JSON.stringify(vue)}`);
                }
                const key = (step: Step) => `${step.ecran} ${step.tour ?? 1}`;
                const told = (step: Step) => {
                    const measures: Record<string, number | null> = {};
                    for (const measure of KEPT) {
                        const value = step[measure];
                        if (typeof value === 'number')
                            measures[measure] = Math.round(value * 10) / 10;
                        else if (value === null) measures[measure] = null;
                    }
                    return [key(step), measures];
                };
                lines.push(
                    `PASSE ${JSON.stringify({ cote: side, etapes: etapes.filter(({ ecran, tour }) => !MEMORY || (tour === 1 && /^(films|fiche|acteur)$/.test(ecran))).map(told), fin: seconds(), tour: turn })}`
                );
                if (MEMORY)
                    for (const line of works[works.length - 1])
                        followed.push(`${name} ${line}`);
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
            ...codes,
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
        for (let left = followed.length; left > 0; left--)
            try {
                await draw(test.info().outputPath('sonde-travail.png'), [
                    `MÉMOIRE ${left} sur ${followed.length}`,
                    ...followed.slice(0, left),
                ]);
                break;
            } catch (error) {
                if (left === 1) throw error;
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
        await drawSheet(test.info().outputPath('pages-planche.png'), pictures);
        server.closeAllConnections();
        server.close();
        rmSync(HOME, { force: true, maxRetries: 20, recursive: true });
    }
});
