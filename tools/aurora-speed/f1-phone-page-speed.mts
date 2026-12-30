// The phone page's speed lock (window 4, 23 Dec 2026, 5-TELEPHONE-PAGE-COMPRESSEE-GARDEE-F4 ; Hugo, 20 Dec 2026 at 14:08: « tres bien
// reduire tout le temps en ms de chaque truc de l'app »). The page the PC serves to a phone used to leave whole (4.3 MB), and again after
// each start of Aurora; since hosted-web-files.ts it leaves compressed, and what the phone has is not sent again. That cause is locked by
// hosted-web-app.spec.ts; these are its ceilings: the time to Aurora's first screen, and what the PC sends (KB, requests).
// The page is the exe's own (its app.asar), served by this copy's server (apps/web-backend/src/app/hosted-web-app.ts), opened by a browser
// with no window at a phone's size: a home Wi-Fi (40 Mbit/s, 10 ms), a processor four times slower, no animation. NOT HUGO'S PHONE: these
// times are only compared with each other. No account, no data of his, nothing leaves the PC.
// Each round, in a browser that has nothing kept: the first opening, then Aurora starts again (auroraStarts) and the page opens again. Its
// witness, beside it: a page that runs none of the app's code (a fixed loop, then 1 500 elements), opened the same way.
// --avant also opens the page as it was sent before (express.static in front of the server) and judges it on the same ceilings: it must fall.
// Usage: bash tools/aurora-speed/phone-page-speed.sh (refuses while Hugo plays), which runs, from the copy's root:
//   node --import <tsx> tools/aurora-speed/phone-page-speed.mts <app.asar> [ceilings.json|-] [rounds] [out.json] [--avant]
// Exit 0 passes, 1 falls, 3 the machine is loaded (run again); without a ceilings file (« - ») it only prints what it measured.
import { chromium, type BrowserContext } from '@playwright/test';
import express, { type Express } from 'express';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { median } from './import-ceiling.mjs';
import { judgePhonePage } from './phone-page-ceiling.mjs';
import {
    auroraStarts,
    FIRST_SCREEN,
    unpackPage,
} from './phone-page-server.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const app = (file: string) =>
    import(pathToFileURL(resolve(ROOT, 'apps/web-backend/src/app', file)).href);
const { createHostedWebApp } = await app('hosted-web-app.ts');
const { createWebBackendApp } = await app('web-backend-app.ts');

const args = process.argv.slice(2);
const AVANT = args.includes('--avant');
const [archive, ceilingsFile = '-', roundsArg = '5', outFile] = args.filter(
    (a) => !a.startsWith('--')
);
const ROUNDS = Number(roundsArg);
if (!archive || !Number.isInteger(ROUNDS) || ROUNDS < 1)
    throw new Error('usage: phone-page-speed.sh says how');

const NETWORK = {
    offline: false,
    latency: 10,
    downloadThroughput: 40e6 / 8,
    uploadThroughput: 20e6 / 8,
};
const SLOWER = 4;
const LOOP = 40e6;
const WITNESS_PAGE = `<!doctype html><html lang="fr"><title>témoin</title><body><app-root></app-root><script>
let x = 1;
for (let i = 0; i < ${LOOP}; i++) x = (Math.imul(x, 1103515245) + 12345) | 0;
document.querySelector('app-root').innerHTML = Array.from({ length: 1500 }, (_, i) => '<p>' + (x + i) + '</p>').join('');
</script></body></html>`;

interface Opening {
    ms: number;
    ko: number;
    demandes: number;
}
interface Openings {
    ouverture: Opening[];
    redemarrage: Opening[];
}

const directory = mkdtempSync(join(tmpdir(), 'aurora-phone-page-'));
const page = join(directory, 'page');
let started = Date.now() - 3_600_000;
const startAurora = () => auroraStarts(page, (started += 60_000));

/** The page as hosted-web-app.ts sent it before: express.static, its tag made of the file's date. */
function asBefore(now: Express): Express {
    const files = express.static(page, { index: false, redirect: false });
    const before = express();
    before.use((req, res, next) =>
        req.path === '/assets/app-config.js' || req.path === '/index.html'
            ? next()
            : files(req, res, next)
    );
    before.use(now);
    return before;
}
const hosted = (before: boolean): Express => {
    const now = createHostedWebApp(
        createWebBackendApp({ accessToken: randomUUID() }),
        page
    );
    return before ? asBefore(now) : now;
};
const listen = (served: Express, port = 0) =>
    new Promise<Server>((done, failed) => {
        const server = served.listen(port, '127.0.0.1', () => done(server));
        server.on('error', failed);
    });
const close = (server: Server) =>
    new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
    });
const portOf = (server: Server) => (server.address() as AddressInfo).port;

let browsers = 0;
/** A phone's browser with nothing kept yet; what it keeps stays on disk for the openings of `use`. */
async function withBrowser<T>(use: (context: BrowserContext) => Promise<T>) {
    const context = await chromium.launchPersistentContext(
        join(directory, `browser-${(browsers += 1)}`),
        {
            headless: true,
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
            locale: 'fr-FR',
            reducedMotion: 'reduce',
        }
    );
    try {
        return await use(context);
    } finally {
        await context.close();
    }
}

/** How many pages each browser opened: 1, the first opening (or the witness); 2, after Aurora started again. */
const openedIn = new Map<BrowserContext, number>();
/** Text, never a function: see FIRST_SCREEN. What the page shows, and whether it still draws. */
const HELD = `(() => {
    const app = document.querySelector('app-root');
    const drawn = new Promise((done) => {
        requestAnimationFrame(() => done(true));
        setTimeout(() => done(false), 1000);
    });
    return drawn.then((image) => ({
        image,
        depart: !!document.getElementById('initial-splash'),
        etat: document.readyState,
        vue: document.visibilityState,
        age: Math.round(performance.now()),
        premier: window.firstScreen ?? null,
        dans: app && [...app.children].slice(0, 8).map((e) => e.localName),
        mots: (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').slice(0, 200),
        scripts: performance.getEntriesByType('resource').filter((e) => e.name.endsWith('.js')).length,
        sw: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
    }));
})()`;
const SILENT = 'la page ne répond pas';

/** The first screen did not come: what the page shows, what it still waits for, whether it comes later, and whether a reload opens it. */
async function whatHolds(
    context: BrowserContext,
    tab: import('@playwright/test').Page,
    cdp: import('@playwright/test').CDPSession,
    sent: Map<string, string>,
    failed: string[]
) {
    const waited = [...sent.values()];
    const ask = (expression: string): Promise<unknown> =>
        Promise.race([
            cdp
                .send('Runtime.evaluate', {
                    expression,
                    awaitPromise: true,
                    returnByValue: true,
                })
                .then(
                    (r) => r.exceptionDetails?.text ?? r.result.value,
                    (e) => `erreur : ${String(e).slice(0, 120)}`
                ),
            new Promise((done) => setTimeout(done, 5_000, SILENT)),
        ]);
    const page = await ask(HELD);
    let later: number | null = null;
    for (let i = 0; i < 20 && later === null; i += 1) {
        await new Promise((done) => setTimeout(done, 1_000));
        const seen = await ask('window.firstScreen ?? null');
        if (seen === SILENT) break;
        if (typeof seen === 'number') later = Math.round(seen);
    }
    const again = await tab
        .reload({ waitUntil: 'commit' })
        .then(() =>
            tab.waitForFunction(
                () => (window as unknown as { firstScreen?: number }).firstScreen,
                null,
                { timeout: 30_000 }
            )
        )
        .then((seen) => seen.jsonValue())
        .then(
            (ms) => Math.round(Number(ms)),
            (e) => String(e).slice(0, 120)
        );
    return {
        ouverture: openedIn.get(context),
        navigateur: browsers,
        page,
        attendues: waited.length,
        lesquelles: waited.slice(0, 8),
        ratees: failed.slice(0, 8),
        plusTard: later,
        relancee: again,
    };
}

/** What the app fetches once its page rests leaves within 2 s (its idle callbacks' own limit): no request for that long, and a little more. */
const REST_MS = 2_500;

/**
 * After the calm: the app fetches the other screens' code once the page rests, and
 * a page closed before that would weigh on the next opening (1811: 10.7 KB, one pass
 * out of 36). The time and the weight are already taken; only the closing waits.
 * What left after the calm is said, « APRÈS LE CALME {…} ».
 */
async function atRest(
    context: BrowserContext,
    sent: Map<string, string>,
    moved: { at: number; asked: string[] }
) {
    const known = moved.asked.length;
    const from = performance.now();
    while (sent.size || performance.now() - moved.at < REST_MS) {
        if (performance.now() - from > MORE_MS) {
            const repos = {
                attendues: sent.size,
                lesquelles: [...sent.values()].slice(0, 8),
            };
            throw new Error(`MUET ${JSON.stringify({ repos })}`);
        }
        await new Promise((done) => setTimeout(done, 50));
    }
    const late = moved.asked.slice(known);
    if (late.length)
        console.log(
            `APRÈS LE CALME ${JSON.stringify({
                ouverture: openedIn.get(context),
                navigateur: browsers,
                combien: late.length,
                lesquelles: late.slice(0, 8),
            })}`
        );
}

/** The calm the measure waits for (Playwright's « networkidle »): no request on its way for that long. */
const CALM_MS = 500;
const MORE_MS = 30_000;

/**
 * No calm in the measure's own 15 s: what was on its way is said. Nothing left, or
 * gone within 30 s more: all that was sent is counted, the measure goes on, and a
 * line says it, « CALME TARD {…} ». Still there: the error names it.
 */
async function lateCalm(
    error: unknown,
    context: BrowserContext,
    tab: import('@playwright/test').Page,
    cdp: import('@playwright/test').CDPSession,
    sent: Map<string, string>,
    failed: string[],
    moved: { at: number }
) {
    if (!/Timeout \d+ms exceeded/.test(String(error))) throw error;
    const held = [...sent.values()];
    const calme = { attendues: held.length, lesquelles: held.slice(0, 8) };
    const from = performance.now();
    while (sent.size || performance.now() - moved.at < CALM_MS) {
        if (performance.now() - from > MORE_MS) {
            const page = await whatHolds(context, tab, cdp, sent, failed);
            throw new Error(`MUET ${JSON.stringify({ calme, ...page })}`, {
                cause: error,
            });
        }
        await new Promise((done) => setTimeout(done, 50));
    }
    console.log(
        `CALME TARD ${JSON.stringify({
            ouverture: openedIn.get(context),
            navigateur: browsers,
            apres: Math.round(performance.now() - from),
            ...calme,
            ratees: failed.slice(0, 8),
        })}`
    );
}

/** Opens the address: the time to its first screen, then all that was sent until it is quiet. */
async function open(context: BrowserContext, port: number): Promise<Opening> {
    const tab = await context.newPage();
    const cdp = await context.newCDPSession(tab);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', NETWORK);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOWER });
    const kept = new Set<string>();
    openedIn.set(context, (openedIn.get(context) ?? 0) + 1);
    const sent = new Map<string, string>();
    const failed: string[] = [];
    const opened = performance.now();
    const moved = { at: opened, asked: [] as string[] };
    cdp.on('Network.requestWillBeSent', (e) => {
        moved.at = performance.now();
        const what = e.request.url.replace(/^https?:\/\/[^/]+/, '').slice(0, 80);
        sent.set(e.requestId, `${what} à ${Math.round(moved.at - opened)} ms`);
        moved.asked.push(`${what} à ${Math.round(moved.at - opened)} ms`);
    });
    cdp.on('Network.responseReceived', (e) => {
        const what = sent.get(e.requestId);
        if (what) sent.set(e.requestId, `${what}, répondue ${e.response.status}`);
    });
    cdp.on('Network.loadingFinished', (e) => {
        moved.at = performance.now();
        sent.delete(e.requestId);
    });
    cdp.on('Network.loadingFailed', (e) => {
        moved.at = performance.now();
        failed.push(`${sent.get(e.requestId)} : ${e.errorText}`);
        sent.delete(e.requestId);
    });
    let bytes = 0;
    let demandes = 0;
    cdp.on('Network.requestServedFromCache', (e) => kept.add(e.requestId));
    cdp.on('Network.responseReceived', (e) => {
        if (e.response.fromDiskCache) kept.add(e.requestId);
    });
    cdp.on('Network.loadingFinished', (e) => {
        if (kept.has(e.requestId)) return;
        demandes += 1;
        bytes += e.encodedDataLength;
    });
    await tab.addInitScript({ content: FIRST_SCREEN });
    await tab.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'commit' });
    const first = await tab.waitForFunction(
        () => (window as unknown as { firstScreen?: number }).firstScreen,
        null,
        { timeout: 30_000 }
    ).catch(async (error) => {
        throw new Error(
            `MUET ${JSON.stringify(await whatHolds(context, tab, cdp, sent, failed))}`,
            { cause: error }
        );
    });
    const ms = Number(await first.jsonValue());
    await tab
        .waitForLoadState('networkidle', { timeout: 15_000 })
        .catch((error) => lateCalm(error, context, tab, cdp, sent, failed, moved));
    const calm = { bytes, demandes };
    await atRest(context, sent, moved);
    ({ bytes, demandes } = calm);
    const text = await tab.locator('app-root').textContent();
    await tab.close();
    if (!text?.trim()) throw new Error('the page shows no text');
    return { ms, ko: bytes / 1024, demandes };
}

/** One round of the page: a first opening, Aurora starts again on the same port, the page opens again. */
const openTwice = (before: boolean) =>
    withBrowser(async (context) => {
        startAurora();
        let server = await listen(hosted(before));
        const port = portOf(server);
        try {
            const ouverture = await open(context, port);
            await close(server);
            startAurora();
            server = await listen(hosted(before), port);
            return { ouverture, redemarrage: await open(context, port) };
        } finally {
            await close(server);
        }
    });

const now: Openings = { ouverture: [], redemarrage: [] };
const before: Openings = { ouverture: [], redemarrage: [] };
const temoin: number[] = [];
let files = 0;
const witness = await listen(
    express().use((_req, res) => {
        res.type('html').send(WITNESS_PAGE);
    })
);
try {
    files = unpackPage(archive, page);
    const witnessOnce = () =>
        withBrowser(async (context) => {
            const { ms } = await open(context, portOf(witness));
            return ms;
        });
    const pageOnce = async (into: Openings, asItWas: boolean) => {
        const { ouverture, redemarrage } = await openTwice(asItWas);
        into.ouverture.push(ouverture);
        into.redemarrage.push(redemarrage);
    };
    await witnessOnce(); // warm-up
    await openTwice(false);
    for (let round = 0; round < ROUNDS; round += 1) {
        const steps = [
            async () => temoin.push(await witnessOnce()),
            () => pageOnce(now, false),
            ...(AVANT ? [() => pageOnce(before, true)] : []),
        ];
        for (const step of round % 2 ? steps.reverse() : steps) await step();
    }
} finally {
    await close(witness);
    rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
}

const list = (values: number[], digits = 0) =>
    `${values.map((v) => v.toFixed(digits)).join(' ')} (median ${median(values)?.toFixed(digits)})`;
const print = (name: string, openings: Openings) => {
    for (const visit of ['ouverture', 'redemarrage'] as const) {
        const of = (field: keyof Opening) =>
            openings[visit].map((one) => one[field]);
        console.log(
            `${name}, ${visit}: ms ${list(of('ms'))} ; KB ${list(of('ko'), 1)} ; requests ${list(of('demandes'))}`
        );
    }
};
console.log(`${files} files in the page of ${archive}`);
print('now', now);
if (AVANT) print('as before', before);
console.log(`witness, ms: ${list(temoin)}`);
let code = 0;
const verdicts: Record<string, unknown> = {};
if (ceilingsFile !== '-') {
    const ceilings = JSON.parse(readFileSync(resolve(ceilingsFile), 'utf8'));
    if (AVANT) {
        const was = judgePhonePage({ ...before, temoin }, ceilings);
        console.log(`comme avant : ${was.ligne}`);
        verdicts.avant = was;
    }
    // Last: the line verrous-ecran.cjs reads.
    const judged = judgePhonePage({ ...now, temoin }, ceilings);
    console.log(judged.ligne);
    verdicts.ouverture = judged;
    code = judged.code;
}
if (outFile)
    writeFileSync(
        resolve(outFile),
        JSON.stringify(
            { files, rounds: ROUNDS, now, before, temoin, verdicts },
            null,
            2
        )
    );
process.exit(code);
