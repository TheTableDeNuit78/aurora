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
import { chromium, type Browser, type Page } from '@playwright/test';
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
// The parts « premier-clic », « vitrine » and « cachee » of the speed locks on
// GitHub's machines (window 3, 29 Dec 2026, C731), after « gestes »
// (gestes.e2e.ts) and « cadre » of window 2 (cadre.e2e.ts), both in notes/: the
// PC's own probes, tools/aurora-speed/measure-premier-clic.cjs, -vitrine.cjs and
// -cachee.cjs, untouched, on the real app opened in turn with each side. A
// measure played once, never committed.
//
// One build, three copies of the same files: C, the app; D, the same; L, the
// same too, but each lock gets its own 40 ms from outside: in the page, through
// the connection that also answers for TMDB, or in the second program. The
// judge (juger.cjs) reads the locks of the three ceilings over the six machines
// together. The file's name says the mode and the machine: « reduit », without
// animations, or « normal » ; « voir », the first look. With
// f3-premier-avant.json beside it, A, the app before a change the PC has already
// judged, takes the place of L.
//
// The machine has nothing of his: a made-up catalog, a made-up TMDB.
// ---------------------------------------------------------------------------

type Side = 'A' | 'C' | 'D' | 'L';
/**
 * « rangee »: how the row of the showcase settles, « sauts » and « posee » of the same probe as « vitrine », its wide pictures one after the other.
 * « images »: how far apart its small pictures come, « ecartImages » of that probe too, the showcase made ready before the click.
 */
type Part = 'clic' | 'rangee' | 'images' | 'vitrine' | 'cachee';
const PARTS: Part[] = ['clic', 'rangee', 'images', 'vitrine', 'cachee'];
/** The three parts of the showcase's probe: what one says of its first opening, no other says. */
const SHOWCASE: Part[] = ['rangee', 'images', 'vitrine'];
const OWNER: Record<string, Part> = {
    ecartImages: 'images',
    posee: 'rangee',
    sauts: 'rangee',
};
/** The files as the app before had them; null: it did not have the file. */
const BEFORE_FILE = join(__dirname, 'f3-premier-avant.json');
const BEFORE = existsSync(BEFORE_FILE)
    ? (JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) as {
          backend: boolean;
          files: Record<string, string | null>;
          /** What the PC judged of this pair; the other parts are not played. */
          parts: Part[];
          /** The titles TMDB does not know, when what the pair changed needs one. */
          unknown?: string[];
      })
    : null;
const THIRD: Side = BEFORE ? 'A' : 'L';
/** Every order once over the six machines, each then played backwards. */
const ORDERS = ['CDL', 'LDC', 'DLC', 'CLD', 'LCD', 'DCL'];
const [, MODE = 'reduit', NUMBER = '1'] =
    /-premier-(reduit|normal|voir)-(\d)\.e2e\./.exec(basename(__filename)) ??
    [];
const MACHINE = Number(NUMBER);
/** The first look: one pass of C and one of L, nothing judged ; machine 1 without animations, machine 2 with. */
const LOOK = MODE === 'voir';
const REDUCED = LOOK ? MACHINE === 1 : MODE === 'reduit';
const ORDER = ORDERS[(MACHINE - 1) % ORDERS.length]
    .replace('L', THIRD)
    .split('') as Side[];
/** A blank course of some parts only, when they alone have changed. */
const PARTS_FILE = join(__dirname, 'f3-premier-parties.json');
const PLAYED = BEFORE
    ? BEFORE.parts
    : existsSync(PARTS_FILE)
      ? (JSON.parse(readFileSync(PARTS_FILE, 'utf8')) as Part[])
      : // Without animations the PC judges nothing of « images ».
        PARTS.filter((part) => part !== 'images' || !REDUCED);
/**
 * « Sans doublons » of Films, on at Hugo's and off in a new app
 * (merge-duplicates-saved.util.ts): two thirds of what a list read again made
 * the app work out. Off, the pair the PC had judged said nothing here (run
 * 52456876354, 29 Dec 2026). On for « clic » alone, in a profile of its own: the
 * two other parts keep the one they were proved with.
 */
const MERGED_FILMS = 'aurora-catalog-merge-duplicates-vod';
/**
 * « rangee » opens Films just after the start, and its row takes these machines 1.2
 * to 2.3 s to show: the same app twice is 10 % apart. On one opening a turn, three
 * courses out of twelve missed a sixth more (29 Dec 2026, runs 52472783099,
 * 52473939668 and 52474011310); on the middle of five, one in a hundred and forty
 * would, with a chance widened until one opening misses as often as the real
 * courses did (posee/simuler.cjs).
 */
const ROW_GOES = LOOK ? 1 : 5;
/** The times of a pair follow each other: a turn, then a part, then the sides, there and back when they go again. */
const PASSES: { go: number; part: Part; side: Side; turn: number }[] = [];
for (const turn of LOOK ? [1] : [1, 2])
    for (const part of PLAYED)
        for (let go = 1; go <= (part === 'rangee' ? ROW_GOES : 1); go++)
            for (const side of LOOK
                ? (['C', THIRD] as Side[])
                : (turn + go) % 2 === 0
                  ? ORDER
                  : [...ORDER].reverse())
                PASSES.push({ go, part, side, turn });
const LAST_START_MS = 33 * 60_000;
const SLOWER_MS = 40;
/** What a probe says that the judge reads. */
const KEPT = [
    'contenu',
    'complet',
    'vides',
    'image',
    'pareille',
    'sauts',
    'posee',
    'ecartImages',
    'refaites',
    'sansImage',
    'revenue',
    'fini',
];
const WEB = join(workspaceRoot, 'dist/apps/web');
const HOME = join(workspaceRoot, 'dist/course-premier');
const SIDES = join(HOME, 'cotes');
/** Loaded by L's second program before the app: 40 ms of work. */
const SLOW_START = join(HOME, 'ralenti.cjs');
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
const PROBES: Record<Exclude<Part, 'cachee'>, string> = {
    clic: join(TOOLS, 'measure-premier-clic.cjs'),
    images: join(TOOLS, 'measure-vitrine.cjs'),
    rangee: join(TOOLS, 'measure-vitrine.cjs'),
    vitrine: join(TOOLS, 'measure-vitrine.cjs'),
};
const LAUNCHER_PORT = 9399;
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
/** A step as the judge reads it: its name, and each of its measures. */
type Told = [string, Record<string, number | null>];

/**
 * The openings of a row as one: the middle of each measure. A measure one of them
 * does not have is left out, never guessed: the judge says it is missing.
 */
function middleOf(goes: Told[][]): Told[] {
    return goes[0].map(([name, measures]) => {
        const middles: Record<string, number | null> = {};
        for (const measure of Object.keys(measures)) {
            const values = goes.map(
                (go) => go.find(([other]) => other === name)?.[1][measure]
            );
            if (values.every((value) => typeof value === 'number'))
                middles[measure] = (values as number[]).sort((a, b) => a - b)[
                    values.length >> 1
                ];
        }
        return [name, middles];
    });
}
type Ask = (path: string, delay?: number) => Promise<unknown>;
interface Screen {
    cible: string;
    contenu: string;
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { demanderA, mesurer } = require(join(TOOLS, 'measure-cachee.cjs')) as {
    demanderA: (port: number) => Ask;
    mesurer: (
        page: Page,
        ask: Ask,
        options: object
    ) => Promise<{ erreur: string | null; etapes: Step[] }>;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ECRANS, etapeDansLaPage } = require(
    join(TOOLS, 'measure-pages.cjs')
) as {
    ECRANS: Record<string, Screen>;
    etapeDansLaPage: (asked: object) => Promise<Step>;
};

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

/**
 * For « rangee » alone, the showcase's wide pictures come one after the other, as
 * from the real TMDB: the app before added a place to the row at each one
 * (c7298810c6). All at once, they fell in the same picture of the screen, and the
 * pair the PC had judged was seen 7 times out of 12 in each mode (runs 52457053837
 * and 52457272564, 29 Dec 2026). A fifth of the 367 ms the PC saw between the two
 * apps (1119 and 752 ms), and a bit more, between two of them; and never before the
 * page has drawn twice since the last one: it takes 2 s to open Films on these
 * machines, and waits by the clock would all end in the same picture again. The
 * other parts were proved with their pictures at once: they keep them.
 */
const WIDE_STEP_MS = 90;
const isWide = (url: URL): boolean =>
    /^\/t\/p\/(?:original|w1280)\/fond-\d+\.png$/.test(url.pathname);
/** The part being measured; none while the profiles are made ready. */
let playing: Part | null = null;

/**
 * « images » clicks once the app has made the showcase ready, as on the PC: it
 * does so after it has read its three lists, which these machines read slowly,
 * and the probe clicks as soon as Home is there. Ready, the app before still
 * asked again for the title TMDB does not know, and its place was filled last;
 * not ready, the two apps wait alike (run 52457671561, 29 Dec 2026: 185 ms on
 * each side). Counted from the page's first moment, and TMDB left alone since.
 */
const READY_MS = 20_000;
const QUIET_MS = 3000;
let joinedAt = 0;
let lastAsked = 0;
/** How often the unknown title was asked for before the click, then after it. */
let unknownAsks = [0, 0];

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

/**
 * In L's page, before the probe: 40 ms of its own for each lock of the part (a
 * sixth of the longest one), and nothing else. The probe notes each picture of the screen in a callback it asked
 * for before ours, so it has already seen what we are about to change.
 */
function defects({
    part,
    reduced,
    ms,
}: {
    part: Part;
    reduced: boolean;
    ms: number;
}): void {
    const marked = window as unknown as { __defects?: boolean };
    if (marked.__defects) return;
    marked.__defects = true;
    const HERO = '.catalog-showcase-lead .hero';
    /** `look` at each picture from now on, until it says it is done. */
    const follow = (look: () => boolean) => {
        const until = performance.now() + 15_000;
        const turn = () => {
            if (!look() && performance.now() < until)
                requestAnimationFrame(turn);
        };
        requestAnimationFrame(turn);
    };
    const onClick = (target: string, act: () => void) =>
        document.addEventListener(
            'click',
            (event) => {
                if ((event.target as Element | null)?.closest(target)) act();
            },
            true
        );
    const TAB = '[data-test-id="bar-tab-movies"]';
    if (part === 'clic') {
        const CARD = 'app-grid-list mat-card';
        /** What `rule` names stays unseen from the click until 40 ms after `there`. */
        const hideUntil = (rule: string, there: () => boolean) => {
            const hidden = new CSSStyleSheet();
            hidden.replaceSync(`${rule} { visibility: hidden !important }`);
            onClick(TAB, () => {
                document.adoptedStyleSheets = [
                    ...document.adoptedStyleSheets,
                    hidden,
                ];
                follow(() => {
                    if (!/\/vod(?:[/?#]|$)/.test(location.href) || !there())
                        return false;
                    setTimeout(() => {
                        document.adoptedStyleSheets =
                            document.adoptedStyleSheets.filter(
                                (sheet) => sheet !== hidden
                            );
                    }, ms);
                    return true;
                });
            });
        };
        // « contenu » and « vides »: the posters are there, unseen, for 40 ms more.
        hideUntil(CARD, () => !!document.querySelector(CARD));
        // « complet »: five pictures are loaded, unseen, for 40 ms more. A machine
        // of GitHub loads them long after the first poster: the cards alone, back
        // by then, hid nothing of it (« voir », 29 Dec 2026).
        hideUntil(
            `${CARD} img`,
            () =>
                [
                    ...document.querySelectorAll<HTMLImageElement>(
                        `${CARD} img`
                    ),
                ].filter((i) => i.complete && i.naturalWidth > 0).length >= 5
        );
        // « image » and « pareille »: the longest gap between two pictures of each
        // reading again, 40 ms longer. The work is done by then, and a gap of 40 ms
        // alone would hide under the app's own (68 ms on these machines).
        addEventListener('aurora-content-language-changed', () => {
            const start = performance.now();
            let last = start;
            let worst = 0;
            follow(() => {
                const now = performance.now();
                worst = Math.max(worst, now - last);
                if (now - start >= 1500) {
                    while (performance.now() - last < worst + ms);
                    return true;
                }
                last = now;
                return false;
            });
        });
        return;
    }
    if (part === 'cachee') return;
    onClick(TAB, () => {
        if (document.querySelector(HERO)) return;
        const clicked = performance.now();
        // « sauts » and « posee »: the row moves once more, 40 ms after it shows, or
        // a sixth of the time it took when that is longer: what the PC's ceilings let
        // pass (marge.cjs), and it takes 1.3 to 1.8 s on these machines.
        follow(() => {
            const row = document.querySelector(`${HERO} .hero__controls`);
            if (!row || row.getBoundingClientRect().width <= 0) return false;
            setTimeout(
                () => {
                    const now = document.querySelector<HTMLElement>(
                        `${HERO} .hero__controls`
                    );
                    if (now) now.style.transform = 'translateX(3px)';
                },
                Math.max(ms, (performance.now() - clicked) / 6)
            );
            return true;
        });
        // « ecartImages »: the last small picture comes 40 ms after the others.
        // Without animations nothing judges it, and « images » alone says it.
        if (!reduced && part === 'images')
            follow(() => {
                const pictures = [
                    ...document.querySelectorAll(`${HERO} .hero__dot`),
                ].map((dot) =>
                    dot.querySelector<HTMLImageElement>('.hero__vignette img')
                );
                const last = pictures[pictures.length - 1];
                if (
                    !last ||
                    !pictures.every((p) => p?.complete && p.naturalWidth)
                )
                    return false;
                const kept = ['srcset', 'src'].map(
                    (name) => [name, last.getAttribute(name)] as const
                );
                for (const [name] of kept) last.removeAttribute(name);
                setTimeout(() => {
                    for (const [name, value] of kept)
                        if (value !== null) last.setAttribute(name, value);
                }, ms);
                return true;
            });
    });
    // « refaites » and « sansImage »: another big picture, half seen, before the
    // app's own for 40 ms. The app's stays where it is: nothing of it breaks.
    onClick(
        'app-workspace-context-panel .category-item[data-category-id], [data-test-id="context-show-all"]',
        () => {
            const hero = document.querySelector(HERO);
            if (!hero) return;
            const copy = hero.cloneNode(true) as HTMLElement;
            for (const [name, value] of [
                ['position', 'absolute'],
                ['inset', '0'],
                ['opacity', '0.5'],
                ['animation', 'none'],
                ['transition', 'none'],
            ])
                copy.style.setProperty(name, value, 'important');
            hero.before(copy);
            requestAnimationFrame(() => setTimeout(() => copy.remove(), ms));
        }
    );
}

/**
 * A connection of its own to the app's page, that answers for TMDB alone (only
 * its two addresses stop there: `page.route` stops every request, and turns the
 * page's cache off), and puts L's defects in the page.
 */
async function joinPage(
    port: number,
    part: Part | null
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
    /** The page has drawn twice; a page that closes, or never draws, holds nothing back for long. */
    const drawn = () =>
        Promise.race([
            ask('Runtime.evaluate', {
                awaitPromise: true,
                expression:
                    'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(1))))',
            }).catch(() => undefined),
            pause(5000),
        ]);
    /** Asked for again after the click (the probe marks the page just before it), the unknown title waits until a small picture is drawn: whether it did. */
    const othersDrawn = async (): Promise<boolean> => {
        const told = await Promise.race([
            ask('Runtime.evaluate', {
                awaitPromise: true,
                expression: `new Promise((done) => {
                    if (!window.__suivi) return done(false);
                    const look = () =>
                        [...document.querySelectorAll('.catalog-showcase-lead .hero .hero__vignette img')]
                            .some((image) => image.complete && image.naturalWidth > 0)
                            ? done(true)
                            : requestAnimationFrame(look);
                    look();
                })`,
                returnByValue: true,
            }).catch(() => undefined),
            pause(5000),
        ]);
        return (
            (told as { result?: { value?: unknown } } | undefined)?.result
                ?.value !== false
        );
    };
    let wideOnes: Promise<unknown> = Promise.resolve();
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
        if (!picture) lastAsked = Date.now();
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
        if (picture && playing === 'rangee' && isWide(url))
            wideOnes = wideOnes
                .then(() => Promise.all([pause(WIDE_STEP_MS), drawn()]))
                .then(answer);
        else if (isUnknown(url.searchParams.get('query'))) {
            const late = () => setTimeout(answer, UNKNOWN_MS);
            // By the clock alone it was said while the page was still being made.
            if (playing === 'images')
                void othersDrawn().then((after) => {
                    unknownAsks[after ? 1 : 0]++;
                    late();
                });
            else late();
        } else answer();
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
    if (part) {
        const source = `(${defects})(${JSON.stringify({ ms: SLOWER_MS, part, reduced: REDUCED })})`;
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
    slowed: Part | null,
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
        joinedAt = Date.now();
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
    // Code 1 of the two probes: a step failed, said in the file; the others are there.
    if (!existsSync(result) || (code !== 0 && script === SCREENS))
        throw new Error(
            `${basename(script)}, code ${code}: ${said.slice(-400)}`
        );
    return JSON.parse(readFileSync(result, 'utf8'));
}

/** « Sans doublons » put on in the open app, as its button leaves it. */
async function mergeDuplicates(port: number): Promise<void> {
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    try {
        const page = browser
            .contexts()[0]
            ?.pages()
            .find((one) => one.url().startsWith('file://'));
        if (!page) throw new Error('« Sans doublons »: no page of the app');
        await page.waitForLoadState('domcontentloaded');
        const kept = await page.evaluate((name) => {
            localStorage.setItem(name, '1');
            return localStorage.getItem(name);
        }, MERGED_FILMS);
        if (kept !== '1') throw new Error('« Sans doublons » is not kept');
    } finally {
        // It only leaves the app: the probe that follows closes it.
        await browser.close();
    }
}

/** Whether the closed app left « Sans doublons » on in its profile. */
function duplicatesMerged(): boolean {
    return readdirSync(PROFILE, { recursive: true, withFileTypes: true }).some(
        (entry) =>
            entry.isFile() &&
            basename(entry.parentPath) === 'leveldb' &&
            readFileSync(join(entry.parentPath, entry.name)).includes(
                MERGED_FILMS
            )
    );
}

async function until(
    what: string,
    seen: () => Promise<unknown>,
    delay: number
): Promise<void> {
    const end = Date.now() + delay;
    while (!(await seen())) {
        if (Date.now() > end)
            throw new Error(`never seen in ${delay / 1000} s: ${what}`);
        await pause(50);
    }
}

/** « images »: the probe on a showcase made ready, as the PC finds it. */
async function probeWhenReady(port: number): Promise<Pass> {
    unknownAsks = [0, 0];
    await until(
        'TMDB left alone',
        async () =>
            Date.now() - joinedAt > READY_MS &&
            Date.now() - lastAsked > QUIET_MS,
        90_000
    );
    return probe(PROBES.images, port);
}

/**
 * Aurora hidden by its cross then brought back, six times: what `passage()` of
 * measure-cachee.cjs does, with its own measure, untouched. It asks for the exe
 * and the PC's hidden desktop; here the program is Electron, on the only desktop.
 */
async function reopen(port: number, slowed: boolean): Promise<Pass> {
    let browser: Browser | null = null;
    for (let turn = 0; turn < 240 && !browser; turn++) {
        browser = await chromium
            .connectOverCDP(`http://127.0.0.1:${port}`)
            .catch(() => null);
        if (!browser) await pause(250);
    }
    if (!browser) throw new Error(`CDP ${port} never ready (60 s)`);
    const opened = browser;
    const ask = demanderA(LAUNCHER_PORT);
    let launcher: ReturnType<typeof spawn> | undefined;
    try {
        let page: Page | undefined;
        await until(
            'the page of the app',
            async () =>
                (page = opened
                    .contexts()[0]
                    ?.pages()
                    .find((one) => one.url().startsWith('file://'))),
            60_000
        );
        const shown = page as unknown as Page;
        await shown.waitForLoadState('domcontentloaded');
        if (REDUCED) await shown.emulateMedia({ reducedMotion: 'reduce' });
        const home = () =>
            shown.evaluate(
                () =>
                    !document.querySelector('.aurora-intro') &&
                    [
                        ...document.querySelectorAll<HTMLImageElement>(
                            '.rails-page img'
                        ),
                    ].some((image) => image.complete && image.naturalWidth > 0)
            );
        await until('Home', home, 60_000);
        await pause(4000);
        const vue = await shown.evaluate(() => ({
            dpr: devicePixelRatio,
            hauteur: innerHeight,
            largeur: innerWidth,
        }));
        const witness = await shown.evaluate(etapeDansLaPage, {
            ecran: 'reglages-page',
            ...ECRANS['reglages'],
        });
        await shown.locator(ECRANS['accueil'].cible).first().click();
        await until('Home, after the Settings', home, 15_000);
        await pause(2000);
        launcher = spawn(
            process.execPath,
            [
                join(TOOLS, 'cachee-lanceur.cjs'),
                String(LAUNCHER_PORT),
                ELECTRON,
                ...buildElectronLaunchArgs([
                    ...(slowed ? ['-r', SLOW_START] : []),
                    '--mute-audio',
                    // Material reads this wish once, as the app opens, before the probe is
                    // there: a server's Windows has none, the PC's asks for animations.
                    '--force-prefers-no-reduced-motion',
                    NOWHERE,
                ]),
            ],
            {
                cwd: workspaceRoot,
                env: buildElectronLaunchEnvironment(PROFILE),
                stdio: 'ignore',
                windowsHide: true,
            }
        );
        await until(
            'the launcher',
            () => ask('/', 1000).catch(() => null),
            20_000
        );
        const { etapes } = await mesurer(shown, ask, {});
        await shown
            .screenshot({ path: join(SIDES, `passage-${port}-revenue.png`) })
            .catch(() => undefined);
        return { etapes: [{ ...witness, tour: 1 }, ...etapes], vue };
    } finally {
        await ask('/fin', 2000).catch(() => undefined);
        launcher?.kill();
        // Browser.close quits for real, a hidden window too.
        const cdp = await opened.newBrowserCDPSession().catch(() => null);
        await cdp?.send('Browser.close').catch(() => undefined);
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

test(`@electron @aurora « premier clic », « vitrine » et « cachée », la même app deux fois et ${BEFORE ? "celle d'avant" : 'une ralentie'}, ${MODE} (la 3, une mesure)`, async () => {
    test.setTimeout(40 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const lines = [
        `PREMIER ${JSON.stringify({ machine: MACHINE, mode: REDUCED ? 'reduit' : 'normal', paire: !!BEFORE, parties: PLAYED, passes: PASSES.length, voir: LOOK })}`,
    ];
    const missed: string[] = [];
    const errors: string[] = [];
    const note = (what: string) => lines.push(`${seconds()} s : ${what}`);
    /** Which pass a picture is of, by its port. */
    const passes = new Map<
        number,
        { again: boolean; name: string; side: Side }
    >();
    /** What each opening of a row said, by its side and its turn. */
    const rows = new Map<string, Told[][]>();
    let seen = false;
    rmSync(HOME, { force: true, recursive: true });
    mkdirSync(PROFILE, { recursive: true });
    mkdirSync(SIDES, { recursive: true });
    writeFileSync(
        SLOW_START,
        `const t = performance.now(); while (performance.now() - t < ${SLOWER_MS});\n`
    );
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
            slowed: Part | null = null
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
        const merged = (side: Side) => `${side}-doublons`;
        if (PLAYED.includes('clic')) {
            for (const side of sides) {
                await play(side, kept(side), async (at) => {
                    await mergeDuplicates(at);
                    return probe(SCREENS, at, true);
                });
                if (!duplicatesMerged())
                    throw new Error(`« Sans doublons » is not in ${side}'s`);
                copy(PROFILE, kept(merged(side)));
            }
            note(`${sides.length} profils « Sans doublons »`);
        }

        for (const { go, part, side, turn } of PASSES) {
            const name = `${side}${turn} ${part}${go > 1 ? ` ${go}` : ''}`;
            if (Date.now() - started > LAST_START_MS) {
                missed.push(`${name} : plus le temps`);
                continue;
            }
            passes.set(port + 1, { again: go > 1, name, side });
            playing = part;
            try {
                const { etapes, vue } = await play(
                    side,
                    kept(part === 'clic' ? merged(side) : side),
                    (at) =>
                        part === 'cachee'
                            ? reopen(at, side === 'L')
                            : part === 'images'
                              ? probeWhenReady(at)
                              : probe(PROBES[part], at),
                    side === 'L' ? part : null
                );
                if (!seen && vue) {
                    seen = true;
                    lines.push(`VUE ${JSON.stringify(vue)}`);
                }
                // « rangee » and « images » are one step of the showcase's probe,
                // and their own measures of it; « vitrine » says all the rest.
                const showcase = SHOWCASE.includes(part);
                const opening = showcase && part !== 'vitrine';
                const key = (step: Step) =>
                    `${showcase ? 'vitrine' : part} ${step.ecran} ${step.tour ?? 1}`;
                const told = (step: Step): Told => {
                    const measures: Record<string, number | null> = {};
                    for (const measure of KEPT) {
                        if (showcase && (OWNER[measure] ?? 'vitrine') !== part)
                            continue;
                        const value = step[measure];
                        if (typeof value === 'number')
                            measures[measure] = Math.round(value * 10) / 10;
                        else if (value === null) measures[measure] = null;
                    }
                    return [key(step), measures];
                };
                const said = etapes.filter(
                    ({ ecran }) => !opening || ecran === 'vitrine-depart'
                );
                for (const step of etapes)
                    if (step.erreur)
                        errors.push(
                            `FAUTE ${side}${turn} ${key(step)} : ${String(step.erreur).slice(0, 110)}`
                        );
                let times = said.map(told);
                if (part === 'rangee') {
                    // Where the row was each time it moved, at each opening: what
                    // « sauts » counts, and « posee » is the last of them.
                    lines.push(
                        `RANGÉE ${side}${turn} ${JSON.stringify(said.map(({ places }) => places))}`
                    );
                    const goes = [...(rows.get(`${side}${turn}`) ?? []), times];
                    rows.set(`${side}${turn}`, goes);
                    if (goes.length < ROW_GOES) continue;
                    times = middleOf(goes);
                }
                lines.push(
                    `PASSE ${JSON.stringify({ cote: side, etapes: times, fin: seconds(), partie: part, tour: turn })}`
                );
                // How its small pictures came, and what « ecartImages » stands on:
                // the app before asks for the unknown title again after the click.
                if (part === 'images')
                    lines.push(
                        `IMAGES ${side}${turn} ${JSON.stringify(said.map(({ images }) => images))} ; l'inconnu redemandé : ${unknownAsks[0]} avant le clic, ${unknownAsks[1]} après`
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
            // A row opened again shows nothing its first opening did not.
            .filter(
                ([, at, what]) =>
                    what === 'arret' || !passes.get(Number(at))?.again
            )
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
            test.info().outputPath('premier-planche.png'),
            pictures
        );
        server.closeAllConnections();
        server.close();
        rmSync(HOME, { force: true, maxRetries: 20, recursive: true });
    }
});
