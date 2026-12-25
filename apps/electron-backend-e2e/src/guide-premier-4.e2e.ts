import type { CDPSession, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { announce, PROBE, WEB, withApp } from './ab-gestes';
import {
    addXtreamPortal,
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

// ---------------------------------------------------------------------------
// THROWAWAY (window 4, Dec 25): never on master. The TV guide opened for the
// first time of a session, a channel playing, as on the PC (« guide-ouvrir-en-
// lecture »): 195 ms the first time, 66 the second. Its functions, and those of
// the first channel, are in none of the lists named to V8.
//   today   the two lists of the package, as they are
//   named   the same, and the functions a first channel and a first guide call
//   silent  as today, the channel's list never answered: nothing plays
// One launch does one way: the first opening of a session exists only once.
// ---------------------------------------------------------------------------

/** Three machines time the same rounds, each in its own order; the fourth reads the profiles. */
const MACHINE: number = 4;
const WAYS = ['today', 'named', 'silent'] as const;
type Way = (typeof WAYS)[number];
const ROUNDS = MACHINE === 4 ? 0 : 7;
const LAST_ROUND_STARTS_MS = 13.5 * 60_000;
const LAST_PROFILE_STARTS_MS = 15 * 60_000;
const GESTURES = ['chaîne 1', 'guide 1', 'guide 2', 'chaîne 2'] as const;
type Gesture = (typeof GESTURES)[number];
const GUIDE = '[data-test-id="xtream-epg-guide"]';
const IDLE_ROW =
    'app-live-stream-layout .sidebar app-portal-channels-list [data-test-id="channel-item"]:not(.active)';
const SCREEN_CODE = /^(main|chunk|polyfills)-[\w-]+\.js$/;
/** A machine says its part of the functions, by their last letter. */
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
function nameThem(built: Built, fingerprints: ReadonlySet<string>): number {
    let named = 0;
    for (const [name, { code, functions }] of built) {
        const places = functions
            .filter((one) => fingerprints.has(one.fingerprint))
            .map((one) => one.position);
        named += places.length;
        writeFileSync(
            join(WEB, name),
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

async function costs(session: CDPSession): Promise<Cost> {
    const { metrics } = await session.send('Performance.getMetrics');
    const of = (name: string) =>
        (metrics.find((metric) => metric.name === name)?.value ?? 0) * 1000;
    return {
        compile: of('V8CompileDuration'),
        layout: of('LayoutDuration'),
        script: of('ScriptDuration'),
        style: of('RecalcStyleDuration'),
    };
}

/** The launch's two dates, said by Chromium. */
const launchTimes = (page: Page) =>
    page.evaluate(
        () =>
            new Promise<number[]>((done) => {
                let largest = 0;
                new PerformanceObserver((list) => {
                    for (const entry of list.getEntries())
                        largest = entry.startTime;
                }).observe({
                    buffered: true,
                    type: 'largest-contentful-paint',
                });
                setTimeout(
                    () =>
                        done([
                            performance.getEntriesByName(
                                'first-contentful-paint'
                            )[0]?.startTime ?? 0,
                            largest,
                        ]),
                    300
                );
            })
    );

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

/** The processor's profile and the trace around one gesture (window 3's reader). */
async function profiled(
    page: Page,
    session: CDPSession,
    reader: Reader,
    origins: (frame: Frame) => unknown,
    gesture: () => Promise<Times>
): Promise<unknown> {
    const browser = page.context().browser();
    if (!browser) throw new Error('no browser behind the page');
    await session.send('Profiler.enable');
    await session.send('Profiler.setSamplingInterval', { interval: 200 });
    await browser.startTracing(page, {
        categories: [
            '-*',
            'blink.user_timing',
            'devtools.timeline',
            'disabled-by-default-devtools.timeline',
            'disabled-by-default-devtools.timeline.stack',
            'disabled-by-default-v8.compile',
            'toplevel',
        ],
    });
    await session.send('Profiler.start');
    const times = await gesture();
    const { profile } = await session.send('Profiler.stop');
    const { traceEvents } = JSON.parse(
        (await browser.stopTracing()).toString('utf8')
    ) as { traceEvents: unknown[] };
    return reader.resumer({
        apresImage: Math.round(times.image),
        complet: Math.round(times.image),
        contenu: Math.round(times.content * 10) / 10,
        origine: origins,
        profil: profile,
        trace: traceEvents,
    });
}

test('@electron the TV guide opened for the first time of a session, a channel playing', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(19 * 60_000);
    const started = Date.now();
    const elapsed = () => Date.now() - started;
    let stage = 'the portal';
    await resetMockServers(request, ['xtream']);
    const portal = await fournisseur(fabriquer(join(dataDir, 'morceaux')));
    const lines = new Map<Way, Map<Gesture, Line[]>>(
        WAYS.map((way) => [way, new Map(GESTURES.map((one) => [one, []]))])
    );
    const launches = new Map<Way, number[][]>(WAYS.map((way) => [way, []]));
    const missed: string[] = [];
    const profiles: string[] = [];
    let built: Built = new Map();
    const named = new Map<'today' | 'named', Set<string>>();

    type Play = (
        gesture: Gesture,
        page: Page,
        session: CDPSession,
        open: () => Promise<Times>
    ) => Promise<void>;
    /** Direct, a channel, the guide twice, another channel. */
    const evening = async (
        page: Page,
        session: CDPSession,
        way: Way,
        play: Play
    ) => {
        portal.etat.muet = way === 'silent';
        stage = `${way}, Direct`;
        await openLive(page);
        const channel = liveChannels(page).nth(2);
        stage = `${way}, chaîne 1`;
        if (way === 'silent') await channel.click();
        else
            await play('chaîne 1', page, session, () =>
                hoverThenClick(page, channel, 'channel')
            );
        await page.mouse.move(1, 1);
        await pause(2500);
        for (const gesture of ['guide 1', 'guide 2'] as const) {
            stage = `${way}, ${gesture}`;
            await play(gesture, page, session, () =>
                hoverThenClick(page, page.locator(GUIDE), 'guide')
            );
            await closeGuide(page);
        }
        if (way === 'silent') return;
        stage = `${way}, chaîne 2`;
        await play('chaîne 2', page, session, () =>
            hoverThenClick(page, page.locator(IDLE_ROW).nth(1), 'channel')
        );
    };

    /** One launch, its page's code named as this way says. */
    const launch = async (way: Way, play: Play) => {
        stage = `${way}, the launch`;
        nameThem(
            built,
            named.get(way === 'named' ? 'named' : 'today') ?? new Set()
        );
        await withApp(dataDir, 9471, async (page) => {
            await page.setViewportSize({ height: 1009, width: 1920 });
            const session = await page.context().newCDPSession(page);
            await session.send('Performance.enable');
            launches.get(way)?.push(await launchTimes(page));
            // What the app prepares at rest is over.
            await pause(3000);
            await evening(page, session, way, play);
        });
    };

    try {
        stage = 'the build';
        execFileSync(
            'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static --sourceMap=true',
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
        stage = 'the functions of the page';
        built = readBuilt();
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
        await withApp(dataDir, 9471, async (page) => {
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
            await evening(page, session, 'today', async (gesture, _p, _s, open) => {
                if (gesture === 'guide 1') await add(calls.channel);
                const { blocks } = await open();
                if (gesture !== 'guide 1') return;
                await add(calls.guide);
                if (blocks < 5)
                    throw new Error(`${blocks} programmes in the guide`);
                await page.screenshot({
                    path: test.info().outputPath(`guide-premier-${MACHINE}.png`),
                });
            });
            await add(calls.channel);
        });
        const channel = fingerprintsOf(calls.channel, built, known);
        const guide = fingerprintsOf(calls.guide, built, known);
        for (const one of channel) guide.delete(one);
        const found = [...channel, ...guide].sort();
        named.set('today', known);
        named.set('named', new Set([...known, ...found]));
        const counts = (['today', 'named'] as const).map((way) =>
            nameThem(built, named.get(way) ?? known)
        );
        announce(
            `FONCTIONS ${MACHINE}`,
            [
                `les listes du paquet, retrouvées : ${shares.join(' et ')} %`,
                `appelées et dans aucune liste : ${channel.size} jusqu'à la chaîne et après, ${guide.size} pour le Guide (sur ${calls.channel.length} et ${calls.guide.length} appels)`,
                `nommées dans la page : ${counts.join(' → ')} ; ${Math.round(elapsed() / 1000)} s`,
            ].join('\n')
        );
        if (MACHINE <= LIST_PARTS)
            for (const [kind, list] of [
                ['chaine', channel],
                ['guide', guide],
            ] as const) {
                const mine = [...list]
                    .filter(
                        (one) =>
                            one.charCodeAt(9) % LIST_PARTS === MACHINE - 1
                    )
                    .sort();
                for (let i = 0; i < mine.length && i < 3 * IN_A_NOTICE; i += IN_A_NOTICE)
                    announce(
                        `LISTE ${kind} ${MACHINE} ${i / IN_A_NOTICE + 1}`,
                        `${mine.length}:${mine.slice(i, i + IN_A_NOTICE).join('')}`
                    );
            }

        let rounds = 0;
        for (; rounds < ROUNDS; rounds++) {
            if (elapsed() > LAST_ROUND_STARTS_MS || missed.length > 3) break;
            // Each round starts one way further, every other one backwards.
            const order = WAYS.map(
                (_, i) => WAYS[(i + rounds + MACHINE) % WAYS.length]
            );
            if (rounds % 2) order.reverse();
            for (const way of order) {
                if (elapsed() > LAST_ROUND_STARTS_MS + 60_000) break;
                await launch(way, async (gesture, _page, session, open) => {
                    const before = await costs(session);
                    const times = await open();
                    const after = await costs(session);
                    lines
                        .get(way)
                        ?.get(gesture)
                        ?.push({
                            ...times,
                            compile: after.compile - before.compile,
                            layout: after.layout - before.layout,
                            script: after.script - before.script,
                            style: after.style - before.style,
                        });
                }).catch((error: Error) => {
                    missed.push(
                        `tour ${rounds}, ${stage} : ${error.message.split('\n')[0].slice(0, 300)}`
                    );
                });
            }
        }
        const say = (times: Line[]) => {
            if (!times.length) return 'aucun';
            const of = (key: keyof Line) =>
                Math.round(middle(times.map((one) => one[key])));
            return `contenu ${times.map((one) => Math.round(one.content)).join(' ')} (milieu ${of('content')}) ; image ${of('image')} ; ${of('blocks')} émissions ; JS ${of('script')}, compilé ${of('compile')}, style ${of('style')}, mise en page ${of('layout')}`;
        };
        announce(
            `OUVRIR LE GUIDE ${MACHINE}`,
            [
                `${rounds} tours, ${Math.round(elapsed() / 1000)} s ; de l'appui à ce qu'on a demandé, ms`,
                ...[...lines].flatMap(([way, gestures]) =>
                    [...gestures].map(
                        ([gesture, times]) =>
                            `${way} | ${gesture} | ${say(times)}`
                    )
                ),
                ...[...launches].map(
                    ([way, both]) =>
                        `${way} | lancement | 1re peinture ${both.map(([first]) => Math.round(first)).join(' ')} ; la plus grande ${both.map(([, largest]) => Math.round(largest)).join(' ')}`
                ),
                ...missed,
            ].join('\n')
        );

        // The profile of the first opening and of the next: today's way, then with the list.
        const reader = require(join(PROBE, 'ab-profil.cjs')) as Reader;
        const plain = reader.origines(WEB);
        /** The list named to V8 is one more line at the head of a file. */
        const heads = new Map<string, boolean>();
        const origins = (frame: Frame) => {
            const file = frame.url.split('/').pop() ?? '';
            return plain(
                heads.get(file)
                    ? { ...frame, lineNumber: frame.lineNumber - 1 }
                    : frame
            );
        };
        const reads = new Map<string, unknown[]>();
        for (let i = 0; i < (MACHINE === 4 ? 6 : 0); i++) {
            const way: Way = i % 2 ? 'named' : 'today';
            if (elapsed() > LAST_PROFILE_STARTS_MS) break;
            for (const [name, { functions }] of built)
                heads.set(
                    name,
                    functions.some((one) =>
                        named.get(way)?.has(one.fingerprint)
                    )
                );
            await launch(way, async (gesture, page, session, open) => {
                if (!gesture.startsWith('guide')) {
                    await open();
                    return;
                }
                const read = await profiled(page, session, reader, origins, open);
                const key = `${way}, ${gesture}`;
                reads.set(key, [...(reads.get(key) ?? []), read]);
            });
        }
        for (const key of ['today, guide 1', 'named, guide 1', 'today, guide 2'])
            if (reads.has(key))
                profiles.push(reader.dire(key, reads.get(key) ?? []));
    } catch (error) {
        announce(
            `OUVRIR LE GUIDE ${MACHINE} panne`,
            `${stage}, ${Math.round(elapsed() / 1000)} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        if (profiles.length) {
            const packed = gzipSync(profiles.join('\n'), { level: 9 }).toString(
                'base64'
            );
            const parts = Math.ceil(packed.length / 3800);
            for (let i = 0; i < Math.min(parts, 7); i++)
                announce(
                    `PROFIL guide-premier ${MACHINE} ${i + 1}/${parts}`,
                    packed.slice(i * 3800, (i + 1) * 3800)
                );
        }
        portal.fermer();
    }
});
