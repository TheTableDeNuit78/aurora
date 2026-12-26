import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    closeElectronApp,
    launchElectronApp,
    type LaunchedElectronApp,
    packagedRendererIndexPath,
    test,
} from './electron-test-fixtures';
import { waitForProfileReleased } from './support/crash-electron-app';

// PROBE 6 (window 3, 26 Dec 2026), never delivered: a page that reads
// localStorage the moment it is born can be refused by the browser
// (Chromium 150, dom_storage_context_wrapper.cc:350-355) and then sees it
// empty for its whole life. The suite's own preload reads that early
// (e2e-english-ui.preload.cjs); does the app, without it, ever lose too?
const MARK_KEY = 'aurora:probe-mark';
const ROUNDS = 4;
// The green run, on the same machine, never counts among the rounds.
const marked = Boolean(process.env['AURORA_VOIE_WORKERS']);
const ROUNDS_FILE = join(
    tmpdir(),
    `aurora-probe-race-${marked ? 'rounds' : 'once'}.txt`
);
const CASES = [
    { name: 'A preload reads first, main free', early: true, busy: false },
    { name: 'B page alone, main free', early: false, busy: false },
    { name: 'C preload reads first, main busy', early: true, busy: true },
    { name: 'D page alone, main busy', early: false, busy: true },
] as const;

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** New windows on the app's page, one after the other, for a given time. */
function openWindows(
    app: LaunchedElectronApp,
    given: {
        early: boolean;
        busy: boolean;
        forMs: number;
        atMost: number;
        key: string;
        mark: string;
        page: string;
    }
) {
    return app.electronApp.evaluate(
        async ({ BrowserWindow, session }, asked) => {
            const { defaultSession } = session;
            const wait = (ms: number) =>
                new Promise((done) => setTimeout(done, ms));
            // The two preloads of the suite that touch the DOM storage.
            const preloads = defaultSession
                .getPreloadScripts()
                .filter(({ id }) =>
                    [
                        'iptvnator-e2e-english-ui',
                        'aurora-e2e-no-intro',
                    ].includes(id)
                );
            if (!asked.early)
                for (const { id } of preloads)
                    defaultSession.unregisterPreloadScript(id);
            let busy = asked.busy;
            let spins = 0;
            const block = () => {
                if (!busy) return;
                const until = performance.now() + 200;
                while (performance.now() < until) spins += 1;
                setTimeout(block, 5);
            };
            block();
            const mainProcess =
                BrowserWindow.getAllWindows()[0].webContents.getOSProcessId();
            const lost: string[] = [];
            const odd: string[] = [];
            const times: number[] = [];
            let ownProcess = 0;
            const end = performance.now() + asked.forMs;
            try {
                while (performance.now() < end && times.length < asked.atMost) {
                    const window = new BrowserWindow({
                        show: false,
                        webPreferences: {
                            contextIsolation: true,
                            sandbox: true,
                        },
                    });
                    const read = () =>
                        window.webContents.executeJavaScript(
                            `localStorage.getItem(${JSON.stringify(asked.key)})`
                        );
                    try {
                        const from = performance.now();
                        await window.loadFile(asked.page);
                        times.push(Math.round(performance.now() - from));
                        if (window.webContents.getOSProcessId() !== mainProcess)
                            ownProcess += 1;
                        if ((await read()) === asked.mark) continue;
                        await wait(3000);
                        const later = (await read()) === asked.mark;
                        await window.loadFile(asked.page);
                        const reloaded = (await read()) === asked.mark;
                        lost.push(
                            `n${times.length} in ${times[times.length - 1]} ms, 3 s later ${later ? 'back' : 'empty'}, loaded again ${reloaded ? 'back' : 'empty'}`
                        );
                    } catch (error) {
                        odd.push(String(error).slice(0, 120));
                        if (odd.length > 20) break;
                    } finally {
                        window.destroy();
                    }
                }
            } finally {
                busy = false;
                if (!asked.early)
                    for (const { id, type, filePath } of preloads)
                        defaultSession.registerPreloadScript({
                            id,
                            type,
                            filePath,
                        });
            }
            return {
                preloads: preloads.length,
                times,
                ownProcess,
                lost,
                odd,
                spins,
            };
        },
        given
    );
}

function isAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

/** Closed, and its whole process gone: nobody holds the profile. */
async function closeWhole(
    app: LaunchedElectronApp,
    dataDir: string
): Promise<void> {
    const pid = await app.electronApp.evaluate(() => process.pid);
    await closeElectronApp(app);
    await waitForProfileReleased(dataDir);
    const end = Date.now() + 15_000;
    while (isAlive(pid) && Date.now() < end) await pause(20);
}

const readMark = (app: LaunchedElectronApp) =>
    app.mainWindow.evaluate((key) => localStorage.getItem(key), MARK_KEY);

async function writeMark(app: LaunchedElectronApp): Promise<string> {
    const mark = randomUUID();
    await app.mainWindow.evaluate(
        ([key, value]) => localStorage.setItem(key, value),
        [MARK_KEY, mark]
    );
    await pause(1_000);
    return mark;
}

/** In a session that lost: another window's view, then the page's own again. */
function readElsewhere(app: LaunchedElectronApp) {
    return app.electronApp.evaluate(
        async ({ BrowserWindow }, asked) => {
            const [main] = BrowserWindow.getAllWindows();
            const code = `localStorage.getItem(${JSON.stringify(asked.key)})`;
            const window = new BrowserWindow({
                show: false,
                webPreferences: { contextIsolation: true, sandbox: true },
            });
            try {
                await window.loadFile(asked.page);
                const other = await window.webContents.executeJavaScript(code);
                const ownProcess =
                    window.webContents.getOSProcessId() !==
                    main.webContents.getOSProcessId();
                await main.loadFile(asked.page);
                const again = await main.webContents.executeJavaScript(code);
                return { other, ownProcess, again };
            } catch (error) {
                return {
                    other: String(error),
                    ownProcess: false,
                    again: String(error),
                };
            } finally {
                window.destroy();
            }
        },
        { key: MARK_KEY, page: packagedRendererIndexPath }
    );
}

/** The form the GitHub report keeps whole (its « direMessage »). */
function probeError(title: string, lines: readonly string[]): Error {
    return new Error(
        [
            `PROBE ${title}`,
            '- Expected  -  1',
            '+ Received  +  1',
            ...lines.map((line) => line.replace(/\s+/g, ' ')),
        ].join('\n')
    );
}

test('@probe @electron a page that reads localStorage as soon as it is born', async ({
    dataDir,
}, testInfo) => {
    test.setTimeout(1_800_000);
    if (!marked && testInfo.repeatEachIndex > 0)
        throw new Error('PROBE MUTE: AURORA_VOIE_WORKERS is not set');
    const round = testInfo.repeatEachIndex;
    const tell = (line: string) =>
        appendFileSync(ROUNDS_FILE, `${line.replace(/\s+/g, ' ')}\n`);
    let app = await launchElectronApp(dataDir);
    try {
        // Each round starts with another case: none is always the first.
        for (let turn = 0; turn < CASES.length; turn += 1) {
            const { name, early, busy } = CASES[(round + turn) % CASES.length];
            const mark = await writeMark(app);
            const seen = await openWindows(app, {
                early,
                busy,
                forMs: marked ? 150_000 : 60_000,
                atMost: marked ? 400 : 3,
                key: MARK_KEY,
                mark,
                page: packagedRendererIndexPath,
            });
            const sorted = [...seen.times].sort((a, b) => a - b);
            tell(
                `${name} r${round}: ${seen.times.length} windows, LOST ${seen.lost.length}, odd ${seen.odd.length}, own process ${seen.ownProcess}, preloads ${seen.preloads}, median ${sorted[Math.floor(sorted.length / 2)]} ms; ${[...seen.lost.slice(0, 6), ...seen.odd.slice(0, 2)].join(' / ')}`
            );
            // A probe that saw nothing must not look like a good answer.
            if (!marked && (!seen.times.length || seen.preloads !== 2))
                throw new Error(`PROBE BLIND: ${JSON.stringify(seen)}`);
        }

        // The app itself, relaunched for real, with and without the reader.
        const end = Date.now() + (marked ? 600_000 : 1);
        const relaunched = {
            'E relaunched, page alone': { count: 0, lost: [] as string[] },
            'F relaunched, preload reads first': {
                count: 0,
                lost: [] as string[],
            },
        };
        let alone = true;
        do {
            const one =
                relaunched[
                    alone
                        ? 'E relaunched, page alone'
                        : 'F relaunched, preload reads first'
                ];
            const mark = await writeMark(app);
            await closeWhole(app, dataDir);
            app = await launchElectronApp(
                dataDir,
                alone
                    ? { env: { IPTVNATOR_E2E_APP_LANGUAGE: 'app-default' } }
                    : {}
            );
            one.count += 1;
            alone = !alone;
            if ((await readMark(app)) === mark) continue;
            // The same session, asked again: later, from another window (its
            // own process), then from the main window loaded once more.
            await pause(3_000);
            const later = (await readMark(app)) === mark;
            const elsewhere = await readElsewhere(app);
            await closeWhole(app, dataDir);
            app = await launchElectronApp(dataDir);
            const next = (await readMark(app)) === mark;
            one.lost.push(
                `n${one.count}, 3 s later ${later ? 'back' : 'empty'}, another window ${elsewhere.other === mark ? 'back' : 'empty'} (own process ${elsewhere.ownProcess}), loaded again ${elsewhere.again === mark ? 'back' : 'empty'}, next launch ${next ? 'back' : 'empty'}`
            );
        } while (Date.now() < end || !alone);
        for (const [name, { count, lost }] of Object.entries(relaunched))
            tell(
                `${name} r${round}: ${count} relaunches, LOST ${lost.length}; ${lost.join(' / ')}`
            );
    } catch (error) {
        // In the rounds, a failure is told with the rest, not alone.
        if (!marked) throw error;
        tell(`Z r${round} STOPPED: ${String(error).slice(0, 300)}`);
    } finally {
        tell(`done r${round}`);
        await closeElectronApp(app);
    }
    if (!marked || round !== ROUNDS - 1) return;
    const read = () =>
        readFileSync(ROUNDS_FILE, 'utf8').split('\n').filter(Boolean);
    const isDone = (line: string) => line.startsWith('done');
    const end = Date.now() + 300_000;
    while (read().filter(isDone).length < ROUNDS && Date.now() < end)
        await pause(500);
    const all = read();
    throw probeError(
        `RACE, ${all.filter(isDone).length} of ${ROUNDS} rounds`,
        all.filter((line) => !isDone(line)).sort()
    );
});
