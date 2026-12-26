import type { Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { appendFileSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    closeElectronApp,
    launchElectronApp,
    type LaunchedElectronApp,
    test,
} from './electron-test-fixtures';
import { waitForProfileReleased } from './support/crash-electron-app';

// PROBE 5 (window 3, 26 Dec 2026), never delivered: another process holds
// Chromium's Local Storage lock while Aurora opens. How long is too long, and
// what becomes of what the page keeps?
const MARK_KEY = 'aurora:probe-mark';
const ROUNDS = 4;
// The green run, on the same machine, never counts among the rounds.
const ROUNDS_FILE = join(
    tmpdir(),
    `aurora-probe-lock-${process.env['AURORA_VOIE_WORKERS'] ? 'rounds' : 'once'}.txt`
);
const HOLDS = Array.from({ length: 18 }, (_, index) => (index + 1) * 500);

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

const storageDir = (dataDir: string) =>
    join(dataDir, 'user-data', 'Local Storage', 'leveldb');

/** The database's files and their sizes; erased, its folder may be gone too. */
function storageFiles(dataDir: string): string {
    let names: string[];
    try {
        names = readdirSync(storageDir(dataDir));
    } catch (error) {
        return `no folder (${(error as NodeJS.ErrnoException).code})`;
    }
    return names
        .sort()
        .map((name) => {
            try {
                const { size } = lstatSync(join(storageDir(dataDir), name));
                return `${name}=${size}`;
            } catch {
                return `${name}=?`;
            }
        })
        .join(' ');
}

const readMark = (page: Page) =>
    page.evaluate((key) => localStorage.getItem(key), MARK_KEY);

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

function isAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

/** Holds the lock for itself alone, until « release » plus its wait. */
async function holdLock(dataDir: string, waitMs: number) {
    const holder = spawn(
        'powershell.exe',
        [
            '-NoProfile',
            '-Command',
            "while (!$held) { try { $held = [IO.File]::Open($env:AURORA_PROBE_LOCK, 'Open', 'ReadWrite', 'None') } catch { Start-Sleep -Milliseconds 20 } }; 'held'; [void][Console]::In.ReadLine(); Start-Sleep -Milliseconds $env:AURORA_PROBE_WAIT; $held.Close(); 'free'",
        ],
        {
            env: {
                ...process.env,
                AURORA_PROBE_LOCK: join(storageDir(dataDir), 'LOCK'),
                AURORA_PROBE_WAIT: String(waitMs),
            },
            stdio: ['pipe', 'pipe', 'inherit'],
            windowsHide: true,
        }
    );
    await once(holder.stdout, 'data');
    return {
        /** Starts the wait; answers with the ms it really took. */
        release: async (): Promise<number> => {
            const from = Date.now();
            holder.stdin.write('go\n');
            await once(holder.stdout, 'data');
            return Date.now() - from;
        },
        stop: () => holder.kill(),
    };
}

/** What Chromium's own counters say of the storage it opened. */
async function storageCounters(app: LaunchedElectronApp): Promise<string[]> {
    try {
        const text = await app.electronApp.evaluate(
            async ({ BrowserWindow }) => {
                const window = new BrowserWindow({ show: false });
                try {
                    await window.loadURL('chrome://histograms/');
                    return (await window.webContents.executeJavaScript(
                        'new Promise((done) => setTimeout(() => done(document.body.innerText), 2000))'
                    )) as string;
                } finally {
                    window.destroy();
                }
            }
        );
        const blocks = text
            .split(/(?=Histogram: )/)
            .filter((block) => /^Histogram: \S*LocalStorage/.test(block))
            .map((block) =>
                block
                    .replace(/-{2,}O?/g, ' ')
                    .replace(/\s+/g, ' ')
                    .slice(11, 170)
            );
        return blocks.length
            ? blocks.slice(0, 18)
            : [`no counter of the storage in ${text.length} letters`];
    } catch (error) {
        return [`no counters: ${String(error).slice(0, 150)}`];
    }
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

test('@probe @electron Local Storage held by another process while Aurora opens', async ({
    dataDir,
}, testInfo) => {
    test.setTimeout(900_000);
    // The bench's own mark: without it, one short look, and no word.
    const marked = Boolean(process.env['AURORA_VOIE_WORKERS']);
    if (!marked && testInfo.repeatEachIndex > 0)
        throw new Error('PROBE MUTE: AURORA_VOIE_WORKERS is not set');
    const round = testInfo.repeatEachIndex;
    let app = await launchElectronApp(dataDir);
    try {
        for (const hold of marked ? HOLDS : HOLDS.slice(0, 2)) {
            const mark = randomUUID();
            await app.mainWindow.evaluate(
                ([key, value]) => localStorage.setItem(key, value),
                [MARK_KEY, mark]
            );
            await closeWhole(app, dataDir);
            const files = [storageFiles(dataDir)];

            const lock = await holdLock(dataDir, hold);
            const from = Date.now();
            const [freed, opened] = await Promise.all([
                lock.release(),
                launchElectronApp(dataDir).then((next) => ({
                    next,
                    ready: Date.now() - from,
                })),
            ]).finally(lock.stop);
            app = opened.next;
            const now = await readMark(app.mainWindow);
            files.push(storageFiles(dataDir));
            const counters =
                now !== mark && round === 0 ? await storageCounters(app) : [];
            let fate = 'kept';
            if (now !== mark) {
                await closeWhole(app, dataDir);
                app = await launchElectronApp(dataDir);
                fate =
                    (await readMark(app.mainWindow)) === mark
                        ? 'back'
                        : 'erased';
            }
            const lines = [
                `${String(hold).padStart(4, '0')} r${round}: freed ${freed}, ready ${opened.ready}, ${fate}`,
            ];
            if (round === 0)
                lines.push(
                    ...files.map(
                        (list, index) =>
                            `${String(hold).padStart(4, '0')} r0 ${index ? 'after' : 'before'}: ${list}`
                    ),
                    ...counters.map(
                        (line) => `${String(hold).padStart(4, '0')} r0 ${line}`
                    )
                );
            appendFileSync(ROUNDS_FILE, `${lines.join('\n')}\n`);
        }
    } catch (error) {
        // In the rounds, a failure is told with the rest, not alone.
        if (!marked) throw error;
        appendFileSync(
            ROUNDS_FILE,
            `9999 r${round} STOPPED: ${String(error).replace(/\s+/g, ' ').slice(0, 300)}\n`
        );
    } finally {
        appendFileSync(ROUNDS_FILE, `done r${round}\n`);
        await closeElectronApp(app);
    }
    if (!marked || round !== ROUNDS - 1) return;
    const read = () =>
        readFileSync(ROUNDS_FILE, 'utf8').split('\n').filter(Boolean);
    const isDone = (line: string) => line.startsWith('done');
    const end = Date.now() + 240_000;
    while (read().filter(isDone).length < ROUNDS && Date.now() < end)
        await pause(500);
    const all = read();
    throw probeError(
        `LOCK, ${all.filter(isDone).length} of ${ROUNDS} rounds`,
        // Each length's rounds together; the round 0 tells its files too.
        all.filter((line) => !isDone(line)).sort()
    );
});
