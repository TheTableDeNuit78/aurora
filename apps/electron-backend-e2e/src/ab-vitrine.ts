import { chromium, type APIRequestContext, type Page } from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { announce, makeProfile, servePortal } from './ab-gestes';
import {
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    resetMockServers,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// THROWAWAY (window 4, Dec 25): never on master. Films and Series opened again:
// how long until the showcase's first title and its wide image are back, in one
// production build whose way is read in localStorage at each visit
// (dashboard-hero-ab.ts):
//   V0   two wide images decoded a title (the code before); V0b, the same, for
//        what the machine alone makes vary;
//   V1   one wide image a title;
//   V2   V1, and the first title's image held by a reference, said ready at once;
//   V3   V1, and the first title's image kept drawn on a canvas.
// Back after 2 s, and after 65 s: with a graphics card, Chromium throws away
// after 30 s a decoded image nothing draws (gpu_image_decode_cache.cc); without
// one it keeps it (software_image_decode_cache.cc). GitHub's machines have no
// card: « carte » has Windows' own software one (WARP) stand for it.
// ---------------------------------------------------------------------------

const WAYS = ['V0', 'V0b', 'V1', 'V2', 'V3'] as const;
type Way = (typeof WAYS)[number];
type Mode = 'carte' | 'sans';
const LAST_ROUND_ENDS_MS = 27 * 60_000;
const AWAY_MS = 65_000;
const ELECTRON = join(workspaceRoot, 'node_modules/electron/dist/electron.exe');
const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
];
const TABS = {
    films: '[data-test-id="bar-tab-movies"], [data-test-id="rail-more-tab-movies"]',
    series: '[data-test-id="bar-tab-series"], [data-test-id="rail-more-tab-series"]',
};
const KINDS = ['films-2s', 'series-2s', 'films-65s', 'series-65s'] as const;
type Kind = (typeof KINDS)[number];

interface Visit {
    /** The first frame that has them, from the click (measure-gestes.cjs). */
    titre: number | null;
    image: number | null;
    carte: number | null;
    /** The title on the screen itself (Element Timing). */
    ecran: number | null;
    /** The longest frame until then. */
    longue: number;
    /** What the throwaway code noted since the click: what, which, when, how long. */
    notes: [string, string, number, number][];
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Wide images as TMDB serves them: the header a fetch needs only for a request that has an origin. */
async function serveImages(): Promise<{
    origin: string;
    server: Server;
    set: (wide: Buffer, small: Buffer) => void;
}> {
    let wide: Buffer = Buffer.alloc(0);
    let small: Buffer = Buffer.alloc(0);
    const server = createServer((request, response) => {
        const asked = /^\/t\/p\/([^/]+)\/[^/]+\.jpg$/.exec(request.url ?? '');
        const picture = asked?.[1] === 'original' ? wide : small;
        if (!asked || !picture.length) {
            response.writeHead(404);
            response.end();
            return;
        }
        response.writeHead(200, {
            'cache-control': 'public, max-age=31536000',
            'content-length': picture.length,
            'content-type': 'image/jpeg',
            'timing-allow-origin': '*',
            ...(request.headers.origin
                ? { 'access-control-allow-origin': '*' }
                : {}),
        });
        response.end(picture);
    });
    await new Promise<void>((ready) =>
        server.listen(0, '127.0.0.1', () => ready())
    );
    return {
        origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        server,
        set: (one, other) => {
            wide = one;
            small = other;
        },
    };
}

/** A photograph's worth of detail, 3840 × 2160 as TMDB's « original », in base 64. */
async function drawPicture(size: {
    width: number;
    height: number;
}): Promise<string> {
    const canvas = new OffscreenCanvas(size.width, size.height);
    const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
    const sky = context.createLinearGradient(0, 0, size.width, size.height);
    sky.addColorStop(0, '#17324d');
    sky.addColorStop(0.5, '#b0653a');
    sky.addColorStop(1, '#0d0d14');
    context.fillStyle = sky;
    context.fillRect(0, 0, size.width, size.height);
    let seed = 7;
    const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < 2500; i++) {
        context.fillStyle = `hsla(${Math.floor(next() * 360)}, 45%, ${Math.floor(15 + next() * 55)}%, 0.35)`;
        context.beginPath();
        context.arc(
            next() * size.width,
            next() * size.height,
            (0.002 + next() * 0.03) * size.width,
            0,
            2 * Math.PI
        );
        context.fill();
    }
    const grain = new OffscreenCanvas(512, 512);
    const dots = grain.getContext('2d') as OffscreenCanvasRenderingContext2D;
    const data = dots.createImageData(512, 512);
    for (let i = 0; i < data.data.length; i += 4) {
        const grey = Math.floor(next() * 256);
        data.data.set([grey, grey, grey, 22], i);
    }
    dots.putImageData(data, 0, 0);
    context.fillStyle = context.createPattern(grain, 'repeat') as CanvasPattern;
    context.fillRect(0, 0, size.width, size.height);
    const file = await canvas.convertToBlob({
        quality: 0.88,
        type: 'image/jpeg',
    });
    return new Promise((done) => {
        const reader = new FileReader();
        reader.onload = () => done(String(reader.result).split(',')[1]);
        reader.readAsDataURL(file);
    });
}

/** The app alone, as on the PC (ab-gestes.ts, withApp), with the arguments asked for. */
async function withApp(
    profile: string,
    port: number,
    args: string[],
    use: (page: Page, graphics: string) => Promise<void>
): Promise<void> {
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([`--remote-debugging-port=${port}`, ...args]),
        {
            cwd: workspaceRoot,
            env: buildElectronLaunchEnvironment(profile),
            stdio: 'ignore',
        }
    );
    const exited = new Promise<void>((done) => app.once('exit', () => done()));
    try {
        const until = Date.now() + 90_000;
        let browser = null;
        while (!browser) {
            if (Date.now() > until) throw new Error(`port ${port}: no answer`);
            browser = await chromium
                .connectOverCDP(`http://127.0.0.1:${port}`)
                .catch(() => pause(250).then(() => null));
        }
        let page: Page | undefined;
        while (!page) {
            if (Date.now() > until) throw new Error('no page of the app');
            page = browser
                .contexts()[0]
                ?.pages()
                .find((one) => one.url().startsWith('file://'));
            if (!page) await pause(100);
        }
        await page.waitForLoadState('domcontentloaded');
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.waitForFunction(
            () =>
                document.querySelector('[data-test-id="bar-brand"]') &&
                !document.querySelector('.aurora-intro'),
            undefined,
            { timeout: 60_000 }
        );
        const session = await browser.newBrowserCDPSession();
        const graphics = await session
            .send('SystemInfo.getInfo')
            .then(({ gpu }) => {
                const status = (gpu.featureStatus ?? {}) as Record<
                    string,
                    string
                >;
                return `compositing ${status['gpu_compositing']}, raster ${status['rasterization']}, ${gpu.devices[0]?.deviceString || gpu.devices[0]?.vendorString || 'no device'}`;
            })
            .catch((error: Error) => `unknown (${error.message.slice(0, 80)})`);
        await pause(4000);
        await use(page, graphics);
        await session.send('Browser.close').catch(() => undefined);
    } finally {
        await Promise.race([exited, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
}

/** In the page: the click, then frame after frame until the title, its image and the grid are there. */
function timeVisit(tab: string): Promise<Visit | string> {
    const lead = '[data-test-id="catalog-showcase-lead"]';
    const placed = (e: Element) => {
        const box = e.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
    };
    const seen = (e: Element) => {
        if (!placed(e)) return false;
        for (
            let one: Element | null = e;
            one && one !== document.body;
            one = one.parentElement
        ) {
            const style = getComputedStyle(one);
            if (
                style.visibility === 'hidden' ||
                style.display === 'none' ||
                Number(style.opacity) < 0.05
            )
                return false;
        }
        return true;
    };
    const some = (
        selector: string,
        also: (e: Element) => boolean = () => true
    ) =>
        [...document.querySelectorAll(selector)].some(
            (e) => also(e) && seen(e)
        );
    const drawn = (e: Element) =>
        e instanceof HTMLImageElement
            ? e.complete && e.naturalWidth > 0
            : !!e.querySelector('canvas');
    const title = `${lead} .hero__title`;
    const target = [...document.querySelectorAll<HTMLElement>(tab)].find(
        placed
    );
    if (!target) return Promise.resolve(`nothing to click: ${tab}`);
    if (some(title)) return Promise.resolve('the title is there already');
    const all = window as unknown as {
        __vitrine?: [string, string, number, number][];
    };
    const notes = (all.__vitrine ??= []);
    const before = notes.length;
    let onScreen = Infinity;
    const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as unknown as {
            identifier: string;
            presentationTime?: number;
            renderTime: number;
        }[])
            if (entry.identifier === 'vitrine-titre')
                onScreen = Math.min(
                    onScreen,
                    entry.presentationTime || entry.renderTime || Infinity
                );
    });
    observer.observe({ type: 'element' });
    const read: Visit = {
        titre: null,
        image: null,
        carte: null,
        ecran: null,
        longue: 0,
        notes: [],
    };
    return new Promise((done) => {
        const start = performance.now();
        let last = start;
        let complete = 0;
        const turn = () => {
            const now = performance.now();
            const at = Math.round(now - start);
            if (!complete) read.longue = Math.max(read.longue, now - last);
            last = now;
            if (read.titre === null && some(title)) read.titre = at;
            if (
                read.image === null &&
                some(
                    `${lead} .hero__backdrop--active .hero__backdrop-image`,
                    drawn
                )
            )
                read.image = at;
            if (
                read.carte === null &&
                some('app-grid-list mat-card:not(.grid-card--tile)')
            )
                read.carte = at;
            if (
                !complete &&
                read.titre !== null &&
                read.image !== null &&
                read.carte !== null
            )
                complete = now;
            if (
                (complete && now - complete > 1200) ||
                (!complete && now - start > 12_000)
            ) {
                observer.disconnect();
                read.ecran = Number.isFinite(onScreen)
                    ? Math.round(onScreen - start)
                    : null;
                read.longue = Math.round(read.longue);
                read.notes = notes
                    .slice(before)
                    .map(([what, which, when, ms]) => [
                        what,
                        which,
                        Math.round(when - start),
                        Math.round(ms * 10) / 10,
                    ]);
                done(read);
            } else requestAnimationFrame(turn);
        };
        target.click();
        requestAnimationFrame(turn);
    });
}

async function goHome(page: Page, stay: number): Promise<void> {
    await page.evaluate(() =>
        document
            .querySelector<HTMLElement>('[data-test-id="bar-brand"]')
            ?.click()
    );
    await page
        .locator('.rails-page img')
        .first()
        .waitFor({ state: 'visible', timeout: 20_000 });
    await pause(stay);
}

/** What the whole app holds, in MB: nothing else runs under this name. */
function memory(): number {
    const said = spawnSync(
        'powershell',
        [
            '-NoProfile',
            '-Command',
            '(Get-Process electron | Measure-Object PrivateMemorySize64 -Sum).Sum',
        ],
        { encoding: 'utf8' }
    ).stdout;
    return Math.round(Number(said) / 1048576);
}

/** Called from a test() of the e2e file itself: GitHub files a test under the file that declares it. */
export async function compareShowcase(
    mode: Mode,
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(32 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const args = mode === 'carte' ? CARD : [];
    const profile = join(dataDir, 'profil-essai');
    const template = join(dataDir, 'modele');
    const copy = (from: string, to: string) => {
        rmSync(to, {
            force: true,
            maxRetries: 40,
            recursive: true,
            retryDelay: 250,
        });
        cpSync(from, to, { recursive: true });
    };
    const read = Object.fromEntries(
        WAYS.map((way) => [
            way,
            Object.fromEntries(KINDS.map((kind) => [kind, []])),
        ])
    ) as Record<Way, Record<Kind, Visit[]>>;
    const held = Object.fromEntries(WAYS.map((way) => [way, []])) as Record<
        Way,
        number[]
    >;
    const copies: string[] = [];
    const trouble = new Map<string, number>();
    const say = (text: string) =>
        trouble.set(text, (trouble.get(text) ?? 0) + 1);
    const { origin, server } = await servePortal();
    const images = await serveImages();
    let stage = 'the profile';
    let port = 9500;
    let graphics = '';
    let view = '';
    let weights = '';

    try {
        await resetMockServers(request, ['xtream']);
        const counts = await makeProfile(
            profile,
            { compte: 'performance', etapes: [] },
            origin
        );
        const profileDone = seconds();

        stage = 'the build';
        execFileSync(
            'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static',
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
        const buildDone = seconds();

        stage = 'the pictures and the first launch';
        await withApp(profile, ++port, args, async (page, said) => {
            graphics = said;
            const [wide, small] = [
                await page.evaluate(drawPicture, { width: 3840, height: 2160 }),
                await page.evaluate(drawPicture, { width: 780, height: 439 }),
            ].map((text) => Buffer.from(text, 'base64'));
            images.set(wide, small);
            weights = `${(wide.length / 1e6).toFixed(1)} Mo`;
            await page.evaluate((served) => {
                localStorage.setItem('ab-vitrine-images', served);
                localStorage.setItem('ab-vitrine-pixels', '2560');
            }, images.origin);
            await pause(3000);
        });
        copy(profile, template);

        const launch = async (way: Way, round: number) => {
            copy(template, profile);
            await withApp(profile, ++port, args, async (page) => {
                await page.evaluate(
                    (chosen) =>
                        localStorage.setItem('ab-vitrine-facon', chosen),
                    way.slice(0, 2)
                );
                // Hugo's screen: 2560 pixels wide, the showcase as wide.
                const session = await page.context().newCDPSession(page);
                await session.send('Emulation.setDeviceMetricsOverride', {
                    deviceScaleFactor: 1,
                    height: 1300,
                    mobile: false,
                    screenHeight: 1440,
                    screenWidth: 2560,
                    width: 2560,
                });
                await pause(1500);
                view = await page.evaluate(
                    () =>
                        `${innerWidth}x${innerHeight} dpr ${devicePixelRatio}`
                );
                const visit = async (
                    tab: keyof typeof TABS,
                    kind: Kind | null,
                    stay: number
                ) => {
                    const result = await page.evaluate(timeVisit, TABS[tab]);
                    if (typeof result === 'string')
                        say(`${way} ${kind ?? `1re ${tab}`}: ${result}`);
                    else {
                        if (result.titre === null || result.image === null)
                            say(
                                `${way} ${kind ?? `1re ${tab}`}: title ${result.titre}, image ${result.image}, card ${result.carte}`
                            );
                        if (kind) read[way][kind].push(result);
                    }
                    await pause(stay);
                };
                await visit('films', null, 5000);
                await goHome(page, 2000);
                await visit('films', 'films-2s', 1500);
                await goHome(page, 2000);
                await visit('films', 'films-2s', 1500);
                await goHome(page, 2000);
                await visit('series', null, 5000);
                await goHome(page, 2000);
                await visit('series', 'series-2s', 1500);
                await goHome(page, AWAY_MS);
                held[way].push(memory());
                await visit('films', 'films-65s', 500);
                if (!round)
                    await page.screenshot({
                        path: test
                            .info()
                            .outputPath(`vitrine-${mode}-${way}.png`),
                    });
                await goHome(page, 1500);
                await visit('series', 'series-65s', 500);
                for (const [what, , , ms] of await page.evaluate(
                    () =>
                        (
                            window as unknown as {
                                __vitrine?: [string, string, number, number][];
                            }
                        ).__vitrine ?? []
                ))
                    if (what.startsWith('copie'))
                        copies.push(`${what} ${ms.toFixed(1)}`);
            });
        };

        stage = 'the rounds';
        let rounds = 0;
        let longest = 0;
        while (Date.now() - started + longest < LAST_ROUND_ENDS_MS) {
            const roundStarted = Date.now();
            const from = (machine - 1 + rounds * 2) % WAYS.length;
            const order = WAYS.map((_, i) => WAYS[(from + i) % WAYS.length]);
            if ((rounds + machine) % 2) order.reverse();
            for (const way of order)
                try {
                    await launch(way, rounds);
                } catch (error) {
                    say(`${way}: ${(error as Error).message.slice(0, 200)}`);
                }
            rounds++;
            longest = Math.max(longest, Date.now() - roundStarted);
        }

        const title = `VITRINE ${mode} ${machine}`;
        for (const time of [
            'titre',
            'ecran',
            'image',
            'carte',
            'longue',
        ] as const)
            announce(
                `${title} ${time}`,
                KINDS.map((kind) =>
                    [
                        kind,
                        ...WAYS.map(
                            (way) =>
                                `${way} ${read[way][kind].map((one) => one[time] ?? '-').join(' ')}`
                        ),
                    ].join('|')
                ).join('\n')
            );
        // The last return of each kind: which image, asked for when, decoded in how long.
        announce(
            `${title} decodes`,
            KINDS.flatMap((kind) =>
                WAYS.map((way) => {
                    const decodes = (
                        read[way][kind].at(-1)?.notes ?? []
                    ).filter(([what]) => what === 'decode');
                    return `${kind} ${way} : ${decodes.length} ; ${decodes.map(([, which, when, ms]) => `${which.split('-')[0]} ${when}+${ms}`).join(', ')}`;
                })
            ).join('\n')
        );
        announce(
            `${title} machine`,
            [
                `${rounds} tours, ${Math.round(longest / 1000)} s le plus long ; profil ${profileDone} s, bâtir ${buildDone - profileDone} s, tout ${seconds()} s ; ${availableParallelism()} cœurs ; page ${view} ; image ${weights}`,
                graphics,
                counts,
                `mémoire après 65 s, en Mo : ${WAYS.map((way) => `${way} ${held[way].join(' ')}`).join(' | ')}`,
                `copies : ${copies.join(', ')}`,
            ].join('\n')
        );
        announce(
            `${title} rates`,
            [...trouble]
                .map(([text, n]) => `${n} x ${text.slice(0, 300)}`)
                .join('\n') || 'aucun'
        );
        const lost = WAYS.filter((way) => !read[way]['films-65s'].length);
        if (lost.length) throw new Error(`never read: ${lost.join(', ')}`);
    } catch (error) {
        announce(
            `VITRINE ${mode} ${machine} panne`,
            `${stage}, ${seconds()} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        for (const one of [server, images.server]) {
            one.closeAllConnections();
            one.close();
        }
    }
}
