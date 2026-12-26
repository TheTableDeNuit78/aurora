// THROWAWAY PROBE, never committed (window 5, 26 Dec 2026): one opening out of
// sixty, the page answered nothing for 30 s right after an account was added
// (aurora-films-showcase.e2e.ts:387, run 51882783784). Which one stops: the
// page, the main process, or the machine? Three heartbeats, and at the first
// long silence: the CPU of each process, then where the page is paused.
import { execFile } from 'node:child_process';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    type LaunchedElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { launchElectronWithChannelHolds } from './ipc-channel-hold';

const SILENT_MS = 4_000;
const NEWEST_QUESTION = 'DB_GET_GLOBAL_RECENTLY_ADDED';

const wait = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
const firstLine = (error: unknown) =>
    (error instanceof Error ? error.message : String(error))
        .split('\n')[0]
        .slice(0, 160);

/** What each Electron process used in one second, and the machine's load. */
function whoIsBusy(): Promise<string[]> {
    const script = [
        "$f = \"Name='electron.exe'\"",
        '$a = @{}',
        'Get-CimInstance Win32_Process -Filter $f | % { $a["$($_.ProcessId)"] = $_.KernelModeTime + $_.UserModeTime }',
        'Start-Sleep -Milliseconds 1000',
        "Get-CimInstance Win32_Process -Filter $f | % { $t = if ($_.CommandLine -match '--type=([a-z-]+)') { $matches[1] } else { 'main' }; $d = [math]::Round((($_.KernelModeTime + $_.UserModeTime) - $a[\"$($_.ProcessId)\"]) / 10000); \"$($_.ProcessId) $t of $($_.ParentProcessId) : $d ms\" }",
        '"machine : $((Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average) %"',
    ].join('; ');
    const [program, args] =
        process.platform === 'win32'
            ? [
                  'powershell',
                  [
                      '-NoProfile',
                      '-EncodedCommand',
                      Buffer.from(script, 'utf16le').toString('base64'),
                  ],
              ]
            : [
                  'sh',
                  ['-c', "top -b -n 2 -d 1 | grep -i -E 'electron|Cpu' | tail -20"],
              ];
    return new Promise((resolve) =>
        execFile(
            program as string,
            args as string[],
            { timeout: 25_000 },
            (error, out) =>
                resolve([
                    ...String(out)
                        .split(/\r?\n/)
                        .map((line) => line.trim())
                        .filter(Boolean),
                    ...(error ? [`busy: ${firstLine(error)}`] : []),
                ])
        )
    );
}

/** Watches who answers; `lines` tells the silences, empty when there is none. */
async function watchAnswers(app: LaunchedElectronApp) {
    const start = Date.now();
    const at = () => `${((Date.now() - start) / 1000).toFixed(1)} s`;
    const page = app.mainWindow;
    const said: string[] = [];
    const steps: string[] = [];
    const looks: Promise<void>[] = [];
    let running = true;

    page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame())
            steps.push(`${at()} ${frame.url().replace(/^.*#?\/(?=xtreams|dash)/, '')}`);
    });
    page.on('crash', () => said.push(`${at()} the page crashed`));

    const debug = await page.context().newCDPSession(page);
    await debug.send('Debugger.enable');
    debug.on('Debugger.paused', (event) => {
        void (async () => {
            for (const frame of event.callFrames.slice(0, 5)) {
                const { scriptId, lineNumber, columnNumber = 0 } = frame.location;
                const source = await debug
                    .send('Debugger.getScriptSource', { scriptId })
                    .then(({ scriptSource }) =>
                        (scriptSource.split('\n')[lineNumber] ?? '')
                            .slice(Math.max(0, columnNumber - 60), columnNumber + 60)
                            .trim()
                    )
                    .catch(firstLine);
                said.push(
                    `${at()} page at ${frame.functionName || '(no name)'} ${frame.url.split('/').pop()}:${lineNumber + 1}:${columnNumber} « ${source} »`
                );
            }
            await debug.send('Debugger.resume').catch(() => undefined);
        })();
    });

    const beats = (
        [
            ['page', () => page.evaluate(() => performance.now())],
            ['page, by locator', () => page.locator('app-root').count()],
            ['main', () => app.electronApp.evaluate(() => process.uptime())],
        ] as [string, () => Promise<unknown>][]
    ).map(([name, ask]) => {
        const beat = { name, worst: 0, since: null as number | null, told: false };
        void (async () => {
            while (running) {
                beat.since = Date.now();
                await ask().catch((error) => {
                    if (running) said.push(`${at()} ${name}: ${firstLine(error)}`);
                });
                const took = Date.now() - beat.since;
                if (beat.told && running)
                    said.push(`${at()} ${name} answers again after ${took} ms`);
                beat.worst = Math.max(beat.worst, took);
                beat.since = null;
                beat.told = false;
                await wait(200);
            }
        })();
        return beat;
    });

    let looked = false;
    let ownWorst = 0;
    let ownLast = Date.now();
    const timer = setInterval(() => {
        ownWorst = Math.max(ownWorst, Date.now() - ownLast - 100);
        ownLast = Date.now();
        for (const beat of beats) {
            if (beat.told || !beat.since || Date.now() - beat.since < SILENT_MS)
                continue;
            beat.told = true;
            said.push(`${at()} ${beat.name} SILENT`);
            if (looked) continue;
            looked = true;
            looks.push(
                (async () => {
                    // Running something, the page says where; idle, its frame
                    // counter answers (`tick`): then it is not the page.
                    const whereIsThePage = async () => {
                        said.push(`${at()} pause asked`);
                        void debug.send('Debugger.pause').catch(() => undefined);
                        await wait(1_500);
                    };
                    await whereIsThePage();
                    said.push(
                        ...(await whoIsBusy()).map((line) => `${at()} ${line}`)
                    );
                    await whereIsThePage();
                })()
            );
        }
    }, 100);

    return {
        said,
        /** The whole account of the round, when something went silent. */
        async lines(): Promise<string[]> {
            await Promise.all(looks);
            running = false;
            clearInterval(timer);
            await Promise.race([
                debug.detach().catch(() => undefined),
                wait(2_000),
            ]);
            if (!said.length) return [];
            const pid = app.electronApp.process().pid;
            return [
                `our app: ${pid}; steps: ${steps.join(' > ')}`,
                `worst: ${beats.map((b) => `${b.name} ${Math.max(b.worst, b.since ? Date.now() - b.since : 0)} ms`).join(', ')}, this test ${ownWorst} ms`,
                ...said,
            ];
        },
    };
}

test('an account just added: the page and the main process keep answering', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronWithChannelHolds(dataDir, [NEWEST_QUESTION]);
    const page = app.mainWindow;
    let lines: string[] = [];
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        const watch = await watchAnswers(app);
        try {
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await wait(1_000);
        } catch (error) {
            watch.said.push(`FAILED: ${firstLine(error)}`);
            await wait(10_000);
        }
        lines = await watch.lines();
    } finally {
        await closeElectronApp(app);
    }
    expect(lines).toEqual([]);
});

// The probe itself: what it must see, and what a stopped main process does to
// the page's answers.
test('the probe names the page, then the main process, when each is stopped', async ({
    dataDir,
}) => {
    test.setTimeout(240_000);
    const app = await launchElectronWithChannelHolds(dataDir, [NEWEST_QUESTION]);
    const seen: string[][] = [];
    try {
        const stops = [
            () =>
                app.mainWindow.evaluate(() => {
                    setTimeout(function stoppedOnPurpose() {
                        const end = Date.now() + 25_000;
                        while (Date.now() < end) document.title.trim();
                    }, 300);
                }),
            () =>
                app.electronApp.evaluate(() => {
                    setTimeout(() => {
                        const end = Date.now() + 25_000;
                        while (Date.now() < end) process.uptime();
                    }, 300);
                }),
        ];
        for (const stop of stops) {
            const watch = await watchAnswers(app);
            await stop();
            await wait(32_000);
            seen.push(await watch.lines());
        }
    } finally {
        await closeElectronApp(app);
    }
    const [pageStopped, mainStopped] = seen.map((lines) => lines.join('\n'));
    // Read in the verdict, whatever they say: how each stop looks from here.
    expect([
        ...seen[0],
        '=== the main process stopped ===',
        ...seen[1],
        `page named: ${/page SILENT/.test(pageStopped)}, its line: ${/stoppedOnPurpose/.test(pageStopped)}, main still answering: ${!/main SILENT/.test(pageStopped)}`,
        `main named: ${/main SILENT/.test(mainStopped)}, the page silent with it: ${/page SILENT/.test(mainStopped)}`,
    ]).toEqual([]);
});
