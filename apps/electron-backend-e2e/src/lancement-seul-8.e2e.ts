import type { CDPSession, Page } from '@playwright/test';
import { chromium } from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
    cpSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { announce, WEB, withApp } from './ab-gestes';
import {
    addXtreamPortal,
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    closeElectronAppAndConfirmExit,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
} from './electron-test-fixtures';
import { fabriquer, fournisseur } from './guide-premier.support';
import { readVisibleSidebarCategories } from './sidebar-categories.e2e-support';
import { liveChannels } from './xtream-live-format.fixture';

// THROWAWAY (window 4, Dec 25): never on master. Does naming to V8 the functions
// of the first channel and of the first guide slow the launch down?
/** Machines 1 to 5 time the launch and nothing else; 6 to 8 the first gestures of a session. */
const MACHINE: number = 8;
const ALONE = MACHINE <= 5;
type Way = 'today' | 'again' | 'guide' | 'both' | 'late';
const WAYS: readonly Way[] = ALONE
    ? ['today', 'again', 'guide', 'both']
    : ['today', 'late', 'guide'];
const LAST_ROUND_STARTS_MS = (ALONE ? 15 : 14) * 60_000;
const GESTURES = ['chaîne 1', 'guide 1', 'guide 2', 'chaîne 2'] as const;
type Gesture = (typeof GESTURES)[number];
/** The dates of a launch, from the page's own origin, in this order. */
const CLOCKS = ['accueil', 'barre', 'code', 'peinture'] as const;
const GUIDE = '[data-test-id="xtream-epg-guide"]';
const IDLE_ROW =
    'app-live-stream-layout .sidebar app-portal-channels-list [data-test-id="channel-item"]:not(.active)';
const SCREEN_CODE = /^(main|chunk|polyfills)-[\w-]+\.js$/;
const TREES = join(workspaceRoot, 'dist/lancement-seul');
const ELECTRON = join(workspaceRoot, 'node_modules/electron/dist/electron.exe');
const PORT = 9471;
/** A file read by the launch up to this long after Home's first card is « of the launch ». */
const AFTER_HOME_MS = 1000;
const LIST_PARTS = 3;
const IN_A_NOTICE = 380;

interface Times {
    /** Programmes in the guide at its first image; 0 for a channel. */
    blocks: number;
    /** From the pointer down to the frame with what was asked, as the PC's measure counts. */
    content: number;
    /** To that image, drawn. */
    image: number;
}
interface Cost {
    compile: number;
    layout: number;
    script: number;
    style: number;
}
type Line = Times & Cost;
type Probe = Window & { __played?: Promise<Times> };
interface Reader {
    origines(web: string): (frame: Frame) => unknown;
    resumer(gesture: Record<string, unknown>): unknown;
    dire(title: string, launches: unknown[]): string;
}
interface Frame {
    columnNumber: number;
    functionName: string;
    lineNumber: number;
    url: string;
}
interface Fn {
    start: number;
    end: number;
    position: number;
    fingerprint: string;
}
type Built = Map<string, { code: string; functions: Fn[] }>;

const { hintLine, listFunctions, removeHints } = require(
    join(workspaceRoot, 'tools/packaging/startup-code-hints.cjs')
) as {
    hintLine(positions: number[]): string;
    listFunctions(code: string): Fn[];
    removeHints(code: string): string;
};
const { readLists } = require(
    join(workspaceRoot, 'tools/packaging/electron-before-pack.cjs')
) as { readLists(): Set<string>[] };

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const middle = (values: number[]) =>
    [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** The page's code as nx built it, and where each of its functions is: read once. */
function readBuilt(): Built {
    return new Map(
        readdirSync(WEB)
            .filter((name) => SCREEN_CODE.test(name))
            .map((name) => {
                const code = removeHints(readFileSync(join(WEB, name), 'utf8'));
                return [name, { code, functions: listFunctions(code) }];
            })
    );
}

/** Each file names its functions first, as in the package (electron-before-pack.cjs). */
function nameThem(
    built: Built,
    fingerprints: ReadonlySet<string>,
    folder = WEB
): number {
    let named = 0;
    for (const [name, { code, functions }] of built) {
        const places = functions
            .filter((one) => fingerprints.has(one.fingerprint))
            .map((one) => one.position);
        named += places.length;
        writeFileSync(
            join(folder, name),
            places.length ? hintLine(places) + code : code
        );
    }
    return named;
}

/** What the page called since the coverage started: « file|start|end ». */
async function called(session: CDPSession): Promise<Set<string>> {
    const { result } = await session.send('Profiler.takePreciseCoverage');
    const seen = new Set<string>();
    for (const { url, functions } of result) {
        const file = /\/([^/?#]+\.js)$/.exec(url)?.[1];
        if (!file) continue;
        for (const { ranges } of functions)
            if (ranges[0].count)
                seen.add(
                    `${file}|${ranges[0].startOffset}|${ranges[0].endOffset}`
                );
    }
    return seen;
}

/** Their fingerprints, those of the lists apart; one shared by many functions, only when half of them were called. */
function fingerprintsOf(
    keys: readonly string[],
    built: Built,
    known: ReadonlySet<string>
): Set<string> {
    const holders = new Map<string, number>();
    const byEnd = new Map<string, Fn[]>();
    for (const [name, { functions }] of built)
        for (const one of functions) {
            holders.set(
                one.fingerprint,
                (holders.get(one.fingerprint) ?? 0) + 1
            );
            const key = `${name}|${one.end}`;
            byEnd.set(key, [...(byEnd.get(key) ?? []), one]);
        }
    const times = new Map<string, number>();
    for (const key of keys) {
        const [name, start, end] = key.split('|');
        const one = byEnd
            .get(`${name}|${end}`)
            ?.find((fn) => +start >= fn.start && +start <= fn.position);
        if (one && !known.has(one.fingerprint))
            times.set(one.fingerprint, (times.get(one.fingerprint) ?? 0) + 1);
    }
    return new Set(
        [...times]
            .filter(([print, n]) => n * 2 >= (holders.get(print) ?? 0))
            .map(([print]) => print)
    );
}

/** In every tree alike, before the app's own code: when its bar and Home's first card enter the page. */
const WATCH = `(() => {
    const seen = (window.__lancement = {});
    const cards = document.getElementsByClassName('rail__card-link');
    const look = () => {
        const now = performance.now();
        if (!seen.barre && document.querySelector('[data-test-id="bar-brand"]')) seen.barre = now;
        if (!seen.accueil && cards.length) seen.accueil = now;
        if (seen.barre && seen.accueil) watch.disconnect();
    };
    const watch = new MutationObserver(look);
    watch.observe(document, { childList: true, subtree: true });
})();
`;

function addWatch(): void {
    writeFileSync(join(WEB, 'assets/lancement-seul.js'), WATCH);
    const index = join(WEB, 'index.html');
    const html = readFileSync(index, 'utf8');
    const first = '<script src="assets/app-config.js"';
    if (html.split(first).length !== 2)
        throw new Error('index.html: no app-config to put the watch before');
    writeFileSync(
        index,
        html.replace(
            first,
            () => `<script src="assets/lancement-seul.js"></script>${first}`
        )
    );
}

/** Windows may still hold a file of the app that has just closed. */
async function move(from: string, to: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
        try {
            renameSync(from, to);
            return;
        } catch (error) {
            if (attempt === 200) throw error;
            await pause(50);
        }
    }
}

type Seen = Window & {
    __lancement?: { accueil?: number; barre?: number };
    __lus?: [string, number][];
};

/** The app opened, left alone until Home is there, read, closed. Nothing is attached to the page while it starts. */
async function launchAlone(
    profile: string,
    afterHome = 0,
    look: (page: Page) => Promise<unknown> = async () => undefined
): Promise<{ dates: number[]; files: [string, number][] }> {
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([`--remote-debugging-port=${PORT}`]),
        {
            cwd: workspaceRoot,
            env: buildElectronLaunchEnvironment(profile),
            stdio: 'ignore',
        }
    );
    const exited = new Promise<void>((done) => app.once('exit', () => done()));
    try {
        await pause(2500);
        const until = Date.now() + 40_000;
        let browser = null;
        while (!browser) {
            if (Date.now() > until) throw new Error('no answer of the app');
            browser = await chromium
                .connectOverCDP(`http://127.0.0.1:${PORT}`)
                .catch(() => pause(150).then(() => null));
        }
        let page: Page | undefined;
        while (!page) {
            if (Date.now() > until) throw new Error('no page of the app');
            page = browser
                .contexts()[0]
                ?.pages()
                .find((one) => one.url().startsWith('file://'));
            if (!page) await pause(50);
        }
        const read = await page.evaluate(
            (afterHome) =>
                new Promise<{ dates: number[]; files: [string, number][] }>(
                    (done) => {
                        const probe = window as Seen;
                        const look = () => {
                            const { accueil = 0, barre = 0 } =
                                probe.__lancement ?? {};
                            const now = performance.now();
                            if (
                                now < 20_000 &&
                                !(accueil && barre && now > accueil + afterHome)
                            ) {
                                setTimeout(look, 50);
                                return;
                            }
                            const [navigation] = performance.getEntriesByType(
                                'navigation'
                            ) as PerformanceNavigationTiming[];
                            done({
                                dates: [
                                    accueil,
                                    barre,
                                    navigation?.domContentLoadedEventStart ?? 0,
                                    performance.getEntriesByName(
                                        'first-contentful-paint'
                                    )[0]?.startTime ?? 0,
                                ],
                                files: probe.__lus ?? [],
                            });
                        };
                        look();
                    }
                ),
            afterHome
        );
        await look(page);
        const session = await browser.newBrowserCDPSession();
        await session.send('Browser.close').catch(() => undefined);
        if (!read.dates[0] || !read.dates[1])
            throw new Error(`Home never there: ${read.dates.join(', ')}`);
        return read;
    } finally {
        await Promise.race([exited, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
}

/** Direct on a category with its channels. */
async function openLive(page: Page): Promise<void> {
    await page.locator('[data-test-id="bar-tab-live"]').first().click();
    const categories = async () =>
        (await readVisibleSidebarCategories(page)).filter(({ id }) =>
            /^\d+$/u.test(id)
        );
    await expect
        .poll(async () => (await categories()).length, { timeout: 60_000 })
        .toBeGreaterThan(0);
    const [{ id }] = await categories();
    await page
        .locator(
            `app-workspace-context-panel .category-item[data-category-id="${id}"]`
        )
        .click();
    await expect(liveChannels(page).nth(2)).toBeVisible({ timeout: 20_000 });
    await page.mouse.move(1, 1);
    await pause(1500);
}

/** The mouse over it, then a real click; timed in the page itself. */
async function hoverThenClick(
    page: Page,
    target: ReturnType<Page['locator']>,
    asked: 'guide' | 'channel'
): Promise<Times> {
    await target.hover();
    await pause(600);
    await page.evaluate((asked) => {
        const probe = window as Probe;
        const video = () =>
            document.querySelector<HTMLVideoElement>(
                'app-web-player-view video'
            );
        const old = video();
        const source = old?.currentSrc;
        const blocks = () =>
            Array.from(
                document.querySelectorAll(
                    'app-epg-guide .epg-guide-row__block'
                )
            ).filter((one) => one.getBoundingClientRect().width > 0).length;
        const plays = () => {
            const now = video();
            return (
                !!now &&
                (now !== old || now.currentSrc !== source) &&
                now.readyState >= 2 &&
                !now.paused &&
                now.videoWidth > 0 &&
                now.currentTime > 0
            );
        };
        probe.__played = new Promise<Times>((done, fail) => {
            const start = (event: PointerEvent) => {
                const from = event.timeStamp;
                performance.mark('geste-t0');
                let content = 0;
                let count = 0;
                let image = 0;
                const look = () => {
                    const now = performance.now() - from;
                    if (!content) {
                        count = asked === 'guide' ? blocks() : 0;
                        if (asked === 'guide' ? count > 0 : plays()) {
                            content = now;
                            const { port1, port2 } = new MessageChannel();
                            port1.onmessage = () =>
                                (image = performance.now() - from);
                            port2.postMessage(0);
                        }
                    }
                    if (image && now > content + 900) {
                        done({ blocks: count, content, image });
                        return;
                    }
                    if (now > 15_000) {
                        fail(new Error(`${asked}: never there`));
                        return;
                    }
                    requestAnimationFrame(look);
                };
                requestAnimationFrame(look);
            };
            addEventListener('pointerdown', start, {
                capture: true,
                once: true,
            });
        });
        // Read once the gesture is over: no unhandled rejection before.
        probe.__played.catch(() => undefined);
    }, asked);
    await target.click();
    const times = await page.evaluate(() => (window as Probe).__played);
    if (!times) throw new Error('nothing timed');
    return times;
}

async function closeGuide(page: Page): Promise<void> {
    await expect(async () => {
        await page.keyboard.press('Escape');
        await expect(page.locator('app-epg-guide')).toHaveCount(0, {
            timeout: 400,
        });
    }).toPass({ timeout: 10_000 });
    await page.mouse.move(1, 1);
    await pause(1500);
}

test('@electron the launch alone, and the first guide of a session, their functions named to V8 or not', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(19 * 60_000);
    const started = Date.now();
    const elapsed = () => Date.now() - started;
    let stage = 'the portal';
    await resetMockServers(request, ['xtream']);
    const portal = await fournisseur(fabriquer(join(dataDir, 'morceaux')));
    const times = new Map<Way, Map<Gesture, number[]>>(
        WAYS.map((way) => [way, new Map(GESTURES.map((one) => [one, []]))])
    );
    const launches = new Map<Way, number[][]>(WAYS.map((way) => [way, []]));
    const missed: string[] = [];

    type Play = (gesture: Gesture, page: Page, open: () => Promise<Times>) => Promise<void>;
    /** Direct, a channel, the guide twice, another channel. */
    const evening = async (page: Page, play: Play) => {
        stage = 'Direct';
        await openLive(page);
        stage = 'chaîne 1';
        await play('chaîne 1', page, () =>
            hoverThenClick(page, liveChannels(page).nth(2), 'channel')
        );
        await page.mouse.move(1, 1);
        await pause(2500);
        for (const gesture of ['guide 1', 'guide 2'] as const) {
            stage = gesture;
            await play(gesture, page, () =>
                hoverThenClick(page, page.locator(GUIDE), 'guide')
            );
            await closeGuide(page);
        }
        stage = 'chaîne 2';
        await play('chaîne 2', page, () =>
            hoverThenClick(page, page.locator(IDLE_ROW).nth(1), 'channel')
        );
    };

    let current: Way | 'built' = 'built';
    /** This way's page, whole, where the app reads it. */
    const place = async (way: Way) => {
        if (way === current) return;
        await move(WEB, join(TREES, current));
        await move(join(TREES, way), WEB);
        current = way;
    };

    try {
        stage = 'the build';
        execFileSync(
            'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static --sourceMap=false',
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
        stage = 'the functions of the page';
        const built = readBuilt();
        const lists = readLists();
        const known = new Set(lists.flatMap((list) => [...list]));
        const there = new Set(
            [...built.values()].flatMap(({ functions }) =>
                functions.map((one) => one.fingerprint)
            )
        );
        const shares = lists.map((list) =>
            Math.round(
                ([...list].filter((one) => there.has(one)).length * 100) /
                    list.size
            )
        );
        if (shares[0] < 80)
            throw new Error(`not the package's page: ${shares.join(', ')} %`);

        stage = 'the account';
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await addXtreamPortal(page, {
                password: 'pass1',
                serverUrl: portal.origine,
                username: 'user1',
            });
            await waitForXtreamWorkspaceReady(page);
            await pause(3000);
        } finally {
            await closeElectronAppAndConfirmExit(app);
        }

        // The whole evening once, the page's code as built: what it calls.
        stage = 'what a first evening calls';
        nameThem(built, new Set());
        const calls = { channel: [] as string[], guide: [] as string[] };
        await withApp(dataDir, PORT, async (page) => {
            await page.setViewportSize({ height: 1009, width: 1920 });
            const session = await page.context().newCDPSession(page);
            await session.send('Profiler.enable');
            await session.send('Profiler.startPreciseCoverage', {
                callCount: true,
                detailed: false,
            });
            await pause(3000);
            const before = await called(session);
            const add = async (to: string[]) => {
                for (const key of await called(session)) {
                    if (before.has(key)) continue;
                    before.add(key);
                    to.push(key);
                }
            };
            await evening(page, async (gesture, _page, open) => {
                if (gesture === 'guide 1') await add(calls.channel);
                const { blocks } = await open();
                if (gesture !== 'guide 1') return;
                await add(calls.guide);
                if (blocks < 5)
                    throw new Error(`${blocks} programmes in the guide`);
                if (!ALONE)
                    await page.screenshot({
                        path: test
                            .info()
                            .outputPath(`lancement-seul-${MACHINE}.png`),
                    });
            });
            await add(calls.channel);
        });
        const channel = fingerprintsOf(calls.channel, built, known);
        const guide = fingerprintsOf(calls.guide, built, known);
        for (const one of channel) guide.delete(one);
        const both = [...channel, ...guide];

        // Which files the launch reads, and when: each says so as it runs.
        stage = 'what the launch reads';
        addWatch();
        for (const [name, { code }] of built)
            writeFileSync(
                join(WEB, name),
                `(globalThis.__lus ??= []).push([${JSON.stringify(name)}, performance.now()]);\n${code}`
            );
        const ofLaunch = new Set<string>();
        for (const turn of [1, 2]) {
            const { dates, files } = await launchAlone(
                dataDir,
                AFTER_HOME_MS + 1500,
                async (page) => {
                    if (ALONE && turn === 2)
                        await page.screenshot({
                            path: test
                                .info()
                                .outputPath(`lancement-seul-${MACHINE}.png`),
                        });
                }
            );
            for (const [name, at] of files)
                if (at < dates[0] + AFTER_HOME_MS) ofLaunch.add(name);
        }
        if (![...ofLaunch].some((name) => name.startsWith('main-')))
            throw new Error(`main is not of the launch: ${ofLaunch.size} files`);
        const heldAtLaunch = new Set(
            [...ofLaunch].flatMap(
                (name) =>
                    built.get(name)?.functions.map((one) => one.fingerprint) ??
                    []
            )
        );
        const late = both.filter((one) => !heldAtLaunch.has(one));
        const sets: Record<Way, Set<string>> = {
            again: known,
            both: new Set([...known, ...both]),
            guide: new Set([...known, ...guide]),
            late: new Set([...known, ...late]),
            today: known,
        };

        stage = 'the pages';
        rmSync(TREES, { force: true, recursive: true });
        mkdirSync(TREES, { recursive: true });
        const counts = WAYS.map((way) => {
            const folder = join(TREES, way);
            cpSync(WEB, folder, { recursive: true });
            return `${way} ${nameThem(built, sets[way], folder)}`;
        });
        const same = (one: Way, other: Way, names: Iterable<string>) =>
            [...names].every(
                (name) =>
                    readFileSync(join(TREES, one, name), 'utf8') ===
                    readFileSync(join(TREES, other, name), 'utf8')
            );
        if (ALONE && !same('today', 'again', built.keys()))
            throw new Error('the two witnesses are not the same page');
        if (!ALONE && !same('today', 'late', ofLaunch))
            throw new Error('« late » changes a file of the launch');
        const outside = (list: Iterable<string>) =>
            [...list].filter((one) => !heldAtLaunch.has(one)).length;
        announce(
            `FONCTIONS ${MACHINE}`,
            [
                `les listes du paquet, retrouvées : ${shares.join(' et ')} %`,
                `appelées et dans aucune liste : ${channel.size} pour la chaîne, ${guide.size} pour le Guide ; hors des fichiers du lancement : ${outside(channel)} et ${outside(guide)}`,
                `fichiers lus par le lancement : ${ofLaunch.size} sur ${built.size}`,
                `nommées dans la page : ${counts.join(', ')} ; ${Math.round(elapsed() / 1000)} s`,
            ].join('\n')
        );
        const part = MACHINE - 6;
        if (part >= 0) {
            const mine = late
                .filter((one) => one.charCodeAt(9) % LIST_PARTS === part)
                .sort();
            for (let i = 0; i < mine.length && i < 3 * IN_A_NOTICE; i += IN_A_NOTICE)
                announce(
                    `LISTE tard ${part + 1} ${i / IN_A_NOTICE + 1}`,
                    `${mine.length}:${mine.slice(i, i + IN_A_NOTICE).join('')}`
                );
        }

        let rounds = 0;
        for (; elapsed() < LAST_ROUND_STARTS_MS && missed.length < 6; rounds++) {
            // Each round starts one way further, every other one backwards: never twice the same page in a row.
            const order = WAYS.map(
                (_, i) => WAYS[(i + rounds + MACHINE) % WAYS.length]
            );
            if (rounds % 2) order.reverse();
            for (const way of order) {
                try {
                    stage = `${way}, the page`;
                    await place(way);
                    if (ALONE) {
                        stage = `${way}, the launch`;
                        const { dates } = await launchAlone(dataDir);
                        // The first round reads each page from the disk for the first time.
                        if (rounds) launches.get(way)?.push(dates);
                        continue;
                    }
                    await withApp(dataDir, PORT, async (page) => {
                        await page.setViewportSize({
                            height: 1009,
                            width: 1920,
                        });
                        await pause(3000);
                        await evening(page, async (gesture, _page, open) => {
                            const { content } = await open();
                            times.get(way)?.get(gesture)?.push(content);
                        });
                    });
                } catch (error) {
                    missed.push(
                        `tour ${rounds}, ${way}, ${stage} : ${(error as Error).message.split('\n')[0].slice(0, 200)}`
                    );
                }
            }
        }
        const head = `${rounds} tours, ${Math.round(elapsed() / 1000)} s ; ms`;
        const say = (values: number[]) => values.map(Math.round).join(' ');
        if (ALONE)
            for (const clocks of [
                [0, 1],
                [2, 3],
            ])
                announce(
                    `LANCEMENT SEUL ${MACHINE}, ${clocks.map((i) => CLOCKS[i]).join(' et ')}`,
                    [
                        head,
                        ...clocks.flatMap((i) =>
                            WAYS.map(
                                (way) =>
                                    `${way} | ${CLOCKS[i]} | ${say((launches.get(way) ?? []).map((dates) => dates[i]))}`
                            )
                        ),
                        ...(clocks[0] ? [] : missed),
                    ].join('\n')
                );
        else
            announce(
                `PREMIERS GESTES ${MACHINE}`,
                [
                    head,
                    ...WAYS.flatMap((way) =>
                        GESTURES.map(
                            (gesture) =>
                                `${way} | ${gesture} | ${say(times.get(way)?.get(gesture) ?? [])}`
                        )
                    ),
                    ...missed,
                ].join('\n')
            );
    } catch (error) {
        announce(
            `LANCEMENT SEUL ${MACHINE} panne`,
            `${stage}, ${Math.round(elapsed() / 1000)} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        portal.fermer();
    }
});
