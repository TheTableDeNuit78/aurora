// JETABLE (window 4, 25 Dec 2026): never on master. Does the page read its whole main file again at its first `import()` (44.6 ms in the
// PC's trace of 23 Dec), or is it the measure itself that makes it do so? The app started in turn in five ways, the same build, the same profile:
//   seul        nobody attached before the page has finished: what Hugo has;
//   nu          attached at once, neither Network nor Runtime turned on (ab-commit.e2e.ts, tracer.cjs --sans-trace);
//   reseau      the page held at its creation until Network and Runtime are on: Playwright's own, never too late;
//   playwright  connectOverCDP every 250 ms until it answers, as measure.cjs does on the PC;
//   trace       the categories of tracer.cjs, asked for as soon as the port answers.
// THE RULE, WRITTEN BEFORE ANY MEASURE, on the medians of the first `import()` call:
//   under 2 ms in « seul »                       nothing is lost at Hugo's: track A is CLOSED;
//   20 ms or more in « seul »                    a real loss at each launch, to be removed;
//   under 2 in « seul », 20 or more in « playwright »   the PC's numbers carry it: said to window 1 at once;
//   under 2 in « seul », 20 or more in « reseau » only   Network is the cause, and measure.cjs attaches too late here to be hit.
// Green when every way was read; the answer is in the notices.
import { chromium } from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
    cpSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import {
    addXtreamPortal,
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
    xtreamMockServer,
} from './electron-test-fixtures';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

type Way = 'seul' | 'nu' | 'reseau' | 'playwright' | 'trace';
const WAYS: Way[] = ['seul', 'nu', 'reseau', 'playwright', 'trace'];
/** Each way once at each place, and once after each other: 10 orders. */
const ORDERS: Way[][] = [
    '01423',
    '12034',
    '23140',
    '34201',
    '40312',
    '32410',
    '43021',
    '04132',
    '10243',
    '21304',
].map((order) => [...order].map((n) => WAYS[Number(n)]));
/** Past the witness's own 5 s wait for an intro that never plays here. */
const ALONE_MS = 9_000;
const WEB = join(workspaceRoot, 'dist/apps/web');
const WEB_KEPT = join(workspaceRoot, 'dist/relecture-web');
const SOURCE = join(workspaceRoot, 'apps/web/src');
const ELECTRON = join(
    workspaceRoot,
    'node_modules/electron/dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron'
);
const CATEGORIES = [
    'devtools.timeline',
    'disabled-by-default-devtools.timeline',
    'disabled-by-default-devtools.timeline.frame',
    'toplevel',
    'v8.execute',
    'v8',
    'disabled-by-default-v8.compile',
    'blink.user_timing',
    'loading',
];
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const median = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = sorted.length >> 1;
    return sorted.length % 2
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** The mock portal, its posters served from this machine instead of picsum. */
async function servePortal(): Promise<{ origin: string; server: Server }> {
    const poster = readFileSync(
        join(SOURCE, 'assets/icons/android-chrome-512x512.png')
    );
    let origin = '';
    const server = createServer((request, response) => {
        const url = request.url ?? '/';
        if (url.startsWith('/affiche/')) {
            response.writeHead(200, {
                'cache-control': 'public, max-age=86400',
                'content-type': 'image/png',
            });
            response.end(poster);
            return;
        }
        void fetch(`${xtreamMockServer}${url}`)
            .then(async (answer) => {
                const text = await answer.text();
                response.writeHead(answer.status, {
                    'content-type':
                        answer.headers.get('content-type') ??
                        'application/json',
                });
                response.end(
                    text.replaceAll(
                        'https://picsum.photos/seed/',
                        `${origin}/affiche/`
                    )
                );
            })
            .catch(() => {
                response.writeHead(502);
                response.end();
            });
    });
    await new Promise<void>((ready) =>
        server.listen(0, '127.0.0.1', () => ready())
    );
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { origin, server };
}

/** The PC's own witness (measure.cjs), started by the page itself: nobody has to be attached for it. */
function witness(): string {
    const source = readFileSync(
        join(workspaceRoot, 'tools/aurora-speed/measure.cjs'),
        'utf8'
    )
        .replaceAll('\r\n', '\n')
        .match(/^function demarrageDansLaPage\(\) \{\n[\s\S]*?^\}\n/m)?.[0];
    const patience = 't - premierRegard > 30000';
    if (!source?.includes(patience))
        throw new Error(
            'demarrageDansLaPage is not in measure.cjs as expected'
        );
    return source.replace(patience, 't - premierRegard > 10000');
}

/** main.ts with its clock; gives back what puts everything as it was. */
function addClock(): () => void {
    const main = join(SOURCE, 'main.ts');
    const before = readFileSync(main);
    const text = before.toString('utf8').replaceAll('\r\n', '\n');
    const lastImport = "} from './qr-pairing';\n";
    if (text.split(lastImport).length !== 2)
        throw new Error('main.ts: its last import is not where expected');
    const added = [
        'relecture-temoin.ts',
        'relecture-un.ts',
        'relecture-deux.ts',
    ];
    writeFileSync(
        join(SOURCE, added[0]),
        `// @ts-nocheck\nexport ${witness()}`
    );
    writeFileSync(join(SOURCE, added[1]), 'export const un = 1;\n');
    writeFileSync(join(SOURCE, added[2]), 'export const deux = 2;\n');
    const clock = `import { demarrageDansLaPage } from './relecture-temoin';
const relecture: Record<string, unknown> = { corps: performance.now() };
(window as unknown as Record<string, unknown>)['__relecture'] = relecture;
const avantUn = performance.now();
void import('./relecture-un');
const apresUn = performance.now();
void import('./relecture-deux');
const apresDeux = performance.now();
relecture['un'] = apresUn - avantUn;
relecture['deux'] = apresDeux - apresUn;
void (demarrageDansLaPage as () => Promise<unknown>)().then((demarrage) => {
    relecture['demarrage'] = demarrage;
});
`;
    writeFileSync(
        main,
        `${text.replace(lastImport, () => lastImport + clock)}relecture['fin'] = performance.now();\n`
    );
    return () => {
        writeFileSync(main, before);
        for (const file of added) rmSync(join(SOURCE, file), { force: true });
    };
}

interface TraceEvent {
    name: string;
    ph: string;
    ts: number;
    dur?: number;
    pid: number;
    tid: number;
    id?: string;
    args?: { data?: Record<string, unknown> };
}

interface Session {
    events: TraceEvent[];
    pages: Set<string>;
    send: (
        method: string,
        params?: object,
        sessionId?: string
    ) => Promise<Record<string, unknown>>;
    traced: Promise<void>;
}

async function connect(
    port: number,
    onPage: (send: Session['send'], session: string) => void = () => undefined
): Promise<Session> {
    const until = Date.now() + 60_000;
    let address = '';
    while (!address) {
        if (Date.now() > until) throw new Error(`port ${port} never answered`);
        try {
            const version = await fetch(
                `http://127.0.0.1:${port}/json/version`
            );
            address = (
                (await version.json()) as { webSocketDebuggerUrl: string }
            ).webSocketDebuggerUrl;
        } catch {
            await pause(5);
        }
    }
    const socket = new WebSocket(address);
    const waiting = new Map<
        number,
        {
            done: (value: Record<string, unknown>) => void;
            fail: (error: Error) => void;
        }
    >();
    const events: TraceEvent[] = [];
    const pages = new Set<string>();
    let last = 0;
    let endTrace: () => void = () => undefined;
    const traced = new Promise<void>((done) => (endTrace = done));
    const send: Session['send'] = (method, params = {}, sessionId) =>
        new Promise((done, fail) => {
            const id = ++last;
            waiting.set(id, { done, fail });
            socket.send(
                JSON.stringify({
                    id,
                    method,
                    params,
                    ...(sessionId ? { sessionId } : {}),
                })
            );
        });
    socket.onmessage = ({ data }) => {
        const message = JSON.parse(String(data));
        if (message.id !== undefined) {
            const call = waiting.get(message.id);
            waiting.delete(message.id);
            if (message.error) call?.fail(new Error(message.error.message));
            else call?.done(message.result);
            return;
        }
        if (message.method === 'Tracing.dataCollected')
            for (const event of message.params.value) events.push(event);
        if (message.method === 'Tracing.tracingComplete') endTrace();
        if (message.method === 'Target.attachedToTarget') {
            const { sessionId, targetInfo } = message.params;
            if (targetInfo.type === 'page') pages.add(sessionId);
            onPage(send, sessionId);
        }
    };
    socket.onclose = () => {
        for (const { fail } of waiting.values())
            fail(new Error('the app closed its connection'));
        waiting.clear();
    };
    await new Promise<void>((open, fail) => {
        socket.onopen = () => open();
        socket.onerror = () => fail(new Error('no connection to the app'));
    });
    return { events, pages, send, traced };
}

interface LongFrame {
    debut: number;
    duree: number;
    scripts: { force: number; ms: number; ou: string }[];
}

interface Read {
    corps: number;
    un: number;
    deux: number;
    fin: number;
    origine: number;
    demarrage: { accueilContenu: number | null; accueilComplet: number | null };
    longues: LongFrame[];
}

/** Run in the page once everything is over: its clock, and the long frames Chromium kept by itself. */
const READ = `(async () => {
    const r = window.__relecture;
    const until = performance.now() + 20000;
    while (!r.demarrage && performance.now() < until) await new Promise((ok) => setTimeout(ok, 50));
    const longues = await new Promise((ok) => {
        new PerformanceObserver((list) => ok(list.getEntries())).observe({ type: 'long-animation-frame', buffered: true });
        setTimeout(() => ok([]), 1000);
    });
    return { ...r, origine: performance.timeOrigin, longues: longues.map((e) => ({
        debut: Math.round(e.startTime), duree: Math.round(e.duration),
        scripts: e.scripts.map((s) => ({ force: Math.round(s.forcedStyleAndLayoutDuration * 10) / 10, ms: Math.round(s.duration),
            ou: s.invokerType + ' ' + String(s.invoker).split('/').at(-1).slice(0, 40) + ' ' + s.sourceFunctionName + '@' + String(s.sourceURL).split('/').at(-1) + ':' + s.sourceCharPosition })),
    })) };
})()`;

interface Launch extends Read {
    /** From the start of the page to the moment something was attached; null: after the page had finished. */
    branche: number | null;
    events: TraceEvent[];
}

async function launchOnce(
    dataDir: string,
    port: number,
    way: Way,
    categories = CATEGORIES
): Promise<Launch> {
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([`--remote-debugging-port=${port}`]),
        {
            cwd: workspaceRoot,
            env: buildElectronLaunchEnvironment(dataDir),
            stdio: 'ignore',
        }
    );
    const exited = new Promise<void>((done) => app.once('exit', () => done()));
    let playwright: Awaited<ReturnType<typeof chromium.connectOverCDP>> | null =
        null;
    try {
        let attachedAt: number | null = null;
        if (way === 'seul') await pause(ALONE_MS);
        if (way === 'playwright') {
            const until = Date.now() + 60_000;
            while (!playwright) {
                playwright = await chromium
                    .connectOverCDP(`http://127.0.0.1:${port}`)
                    .catch(() => null);
                if (!playwright && Date.now() > until)
                    throw new Error('Playwright never attached');
                if (!playwright) await pause(250);
            }
            attachedAt = Date.now();
            // Read by the raw connection below, once the page has finished.
            await pause(ALONE_MS);
        }
        const held = way === 'reseau';
        const session = await connect(port, (send, page) => {
            if (!held) return;
            // Sent in this order on one connection: on before the page goes on.
            for (const method of [
                'Network.enable',
                'Runtime.enable',
                'Runtime.runIfWaitingForDebugger',
            ])
                void send(method, {}, page).catch(() => undefined);
        });
        const { events, pages, send, traced } = session;
        if (way === 'trace')
            await send('Tracing.start', {
                traceConfig: {
                    includedCategories: categories,
                    recordMode: 'recordAsMuchAsPossible',
                },
                transferMode: 'ReportEvents',
            });
        await send('Target.setAutoAttach', {
            autoAttach: true,
            flatten: true,
            waitForDebuggerOnStart: held,
        });
        if (way !== 'seul') attachedAt ??= Date.now();
        const evaluate = async (page: string, expression: string) => {
            const answer = await send(
                'Runtime.evaluate',
                { awaitPromise: true, expression, returnByValue: true },
                page
            );
            if (answer['exceptionDetails'])
                throw new Error(JSON.stringify(answer['exceptionDetails']));
            return (answer['result'] as { value: unknown }).value;
        };
        // Nothing is asked of the page while it works.
        if (way !== 'seul' && way !== 'playwright') await pause(ALONE_MS);
        const until = Date.now() + 30_000;
        let shown = '';
        while (!shown) {
            if (Date.now() > until) throw new Error('no page of the app');
            for (const page of pages) {
                const ready = await evaluate(
                    page,
                    "location.href.startsWith('file://') && '__relecture' in window"
                ).catch(() => false);
                if (ready) shown = page;
            }
            if (!shown) await pause(50);
        }
        const read = (await evaluate(shown, READ)) as Read;
        if (way === 'trace') {
            await send('Tracing.end');
            await Promise.race([traced, pause(30_000)]);
        }
        await send('Browser.close').catch(() => undefined);
        return {
            ...read,
            branche:
                attachedAt === null
                    ? null
                    : Math.round(attachedAt - read.origine),
            events,
        };
    } finally {
        await playwright?.close().catch(() => undefined);
        await Promise.race([exited, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
}

/** How long V8 looked for line numbers again, in a trace. */
function readAgain(events: TraceEvent[]): number {
    return events
        .filter((event) => event.name === 'V8.CollectSourcePositions')
        .reduce((sum, event) => sum + (event.dur ?? 0) / 1000, 0);
}

/** Who has the page laid out during its own code (forcees.cjs): the deepest function of the app at that moment. */
function forced(events: TraceEvent[]): string {
    const chunks = events.filter((event) => event.name === 'ProfileChunk');
    const samplesOf = (event: TraceEvent) =>
        (event.args?.data?.['cpuProfile'] as { samples?: number[] } | undefined)
            ?.samples ?? [];
    const profiles = events
        .filter((event) => event.name === 'Profile')
        .map((profile) => ({
            own: chunks
                .filter(
                    (chunk) =>
                        chunk.pid === profile.pid && chunk.id === profile.id
                )
                .sort((a, b) => a.ts - b.ts),
            profile,
        }))
        .map((entry) => ({
            ...entry,
            size: entry.own.reduce(
                (n, chunk) => n + samplesOf(chunk).length,
                0
            ),
        }))
        .sort((a, b) => b.size - a.size);
    if (!profiles.length) return 'aucun profil dans la trace';
    const { own, profile } = profiles[0];
    interface Node {
        id: number;
        parent?: number;
        callFrame: {
            columnNumber: number;
            functionName: string;
            lineNumber: number;
            url: string;
        };
    }
    const nodes = new Map<number, Node>();
    const samples: [number, number][] = [];
    let at = Number(profile.args?.data?.['startTime']);
    for (const chunk of own) {
        const data = chunk.args?.data ?? {};
        const { nodes: added = [] } = (data['cpuProfile'] ?? {}) as {
            nodes?: Node[];
        };
        for (const node of added) nodes.set(node.id, node);
        const deltas = (data['timeDeltas'] ?? []) as number[];
        samplesOf(chunk).forEach((node, i) =>
            samples.push([(at += deltas[i] ?? 0), node])
        );
    }
    const thread = events.filter(
        (event) =>
            event.pid === profile.pid &&
            event.tid === profile.tid &&
            event.ph === 'X'
    );
    const code = thread.filter((event) =>
        /^(FunctionCall|v8\.callFunction|RunMicrotasks|v8\.evaluateModule|v8\.run|FireAnimationFrame)$/.test(
            event.name
        )
    );
    const files = new Map<string, string[]>();
    const say = ({ callFrame }: Node) => {
        const name = callFrame.url.split('/').at(-1) ?? '';
        if (!files.has(name) && readdirSync(WEB).includes(name))
            files.set(name, readFileSync(join(WEB, name), 'utf8').split('\n'));
        const line = files.get(name)?.[callFrame.lineNumber] ?? '';
        const from = Math.max(0, callFrame.columnNumber - 16);
        return `${callFrame.functionName || '(sans nom)'} ${name.slice(0, 14)} ${line.slice(from, from + 110).replace(/\s+/g, ' ')}`;
    };
    const who = new Map<string, { ms: number; times: number }>();
    let total = 0;
    for (const event of thread.filter((x) =>
        /^(Layout|UpdateLayoutTree)$/.test(x.name)
    )) {
        const end = event.ts + (event.dur ?? 0);
        if (!code.some((c) => c.ts <= event.ts && c.ts + (c.dur ?? 0) >= end))
            continue;
        total += (event.dur ?? 0) / 1000;
        const during = samples.filter(
            ([ts]) => ts >= event.ts && ts <= end + 300
        );
        let node = during.length
            ? nodes.get(during[during.length >> 1][1])
            : undefined;
        while (node && !node.callFrame.url)
            node = node.parent ? nodes.get(node.parent) : undefined;
        const name = node ? say(node) : '(pas de fonction)';
        const kept = who.get(name) ?? { ms: 0, times: 0 };
        kept.ms += (event.dur ?? 0) / 1000;
        kept.times++;
        who.set(name, kept);
    }
    return [
        `forcé ${total.toFixed(1)} ms en tout, du lancement à la fin de l'Accueil`,
        ...[...who]
            .sort((a, b) => b[1].ms - a[1].ms)
            .slice(0, 14)
            .map(
                ([name, { ms, times }]) =>
                    `${ms.toFixed(1)} ms, ${times} fois : ${name}`
            ),
    ].join('\n');
}

/** What GitHub shows on the run's page: the only way back for a number. */
function announce(title: string, text: string): void {
    const clean = text
        .replaceAll('%', '%25')
        .replaceAll('\r', '')
        .replaceAll('\n', '%0A');
    console.log(`\n::notice title=${title}::${clean.slice(0, 3800)}`);
}

test('@electron the main file is read again at the first import(), or only when measured', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(32 * 60_000);
    const { origin, server } = await servePortal();
    const template = `${dataDir}-modele`;
    let webKept = false;
    try {
        // The profile, made with the build the other tests use.
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await addXtreamPortal(page, {
                password: 'nouveau',
                serverUrl: origin,
                username: 'nouveau',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = xtreamPlaylistIdFromUrl(page.url());
            if (!playlistId) throw new Error('no playlist in the address');
            const favorites = await page.evaluate(async (id) => {
                const films = await window.electron.dbGetContent(id, 'movie');
                const series = await window.electron.dbGetContent(id, 'series');
                for (const title of [
                    ...films.slice(0, 3),
                    ...series.slice(0, 2),
                ])
                    await window.electron.dbAddFavorite(title.id, id);
                return (await window.electron.dbGetAllGlobalFavorites()).length;
            }, playlistId);
            expect(favorites).toBe(5);
            await goToDashboard(page);
            await expect
                .poll(
                    () =>
                        page.evaluate(
                            () =>
                                [
                                    ...document.querySelectorAll<HTMLImageElement>(
                                        '.rails-page img'
                                    ),
                                ].filter(
                                    (image) =>
                                        image.complete &&
                                        image.naturalWidth > 0 &&
                                        image.getBoundingClientRect().width >=
                                            60
                                ).length
                        ),
                    { timeout: 30_000 }
                )
                .toBeGreaterThanOrEqual(5);
        } finally {
            await closeElectronApp(app);
        }

        cpSync(WEB, WEB_KEPT, { recursive: true });
        webKept = true;
        const comeBack = addClock();
        try {
            execFileSync(
                'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static',
                [],
                { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
            );
        } finally {
            comeBack();
        }

        let port = 9500;
        const play = async (way: Way, from: string, categories?: string[]) => {
            rmSync(dataDir, {
                force: true,
                maxRetries: 20,
                recursive: true,
                retryDelay: 250,
            });
            cpSync(from, dataDir, { recursive: true });
            return launchOnce(dataDir, ++port, way, categories);
        };
        // The first launch after an import has work of its own: the copies
        // start from the profile it leaves. Then one of each, not counted.
        cpSync(dataDir, template, { recursive: true });
        await play('nu', template);
        rmSync(template, { force: true, recursive: true });
        cpSync(dataDir, template, { recursive: true });
        const missed: string[] = [];
        const lost = (what: string) => (error: Error) => {
            missed.push(`${what} : ${error.message.slice(0, 160)}`);
            return null;
        };
        for (const way of WAYS)
            await play(way, template).catch(lost(`${way} à blanc`));

        const all = Object.fromEntries(
            WAYS.map((way) => [way, [] as Launch[]])
        ) as Record<Way, Launch[]>;
        const again: number[] = [];
        for (const [n, order] of ORDERS.entries())
            for (const way of order) {
                const launch = await play(way, template).catch(
                    lost(`${way} ${n + 1}`)
                );
                if (!launch) continue;
                if (way === 'trace') again.push(readAgain(launch.events));
                all[way].push({ ...launch, events: [] });
            }

        const first = (way: Way) => median(all[way].map(({ un }) => un));
        const lines = WAYS.filter((way) => all[way].length).map((way) => {
            const launches = all[way];
            const shown = launches.map(
                ({ demarrage }) => demarrage?.accueilContenu ?? NaN
            );
            const early = launches.filter(
                ({ branche, corps }) => branche !== null && branche < corps
            ).length;
            return `${way} : 1er import() ${first(way).toFixed(1)} ms (${launches.map(({ un }) => un.toFixed(1)).join(', ')}) ; 2e ${median(launches.map(({ deux }) => deux)).toFixed(1)} ; corps de main.ts à ${median(launches.map(({ corps }) => corps)).toFixed(0)}, fini à ${median(launches.map(({ fin }) => fin)).toFixed(0)} ; Accueil ${median(shown).toFixed(0)} ms (${shown.join(', ')}) ; branché avant le code ${early}/${launches.length}`;
        });
        lines.push(
            `la relecture dite par V8 dans « trace » : ${again.map((ms) => ms.toFixed(1)).join(', ')} ms`
        );
        const verdict =
            first('seul') >= 20
                ? 'UNE VRAIE PERTE à chaque lancement, à ôter'
                : first('seul') >= 2
                  ? 'ENTRE LES DEUX : à lire à la main'
                  : first('playwright') >= 20
                    ? 'PISTE A FERMÉE, mais NOS MESURES DU PC LA PORTENT : le dire à la 1'
                    : first('reseau') >= 20
                      ? 'PISTE A FERMÉE ; Network en est la cause, Playwright arrive ici trop tard pour la provoquer'
                      : 'PISTE A FERMÉE, et ni Network ni Playwright ne la provoquent';
        announce('Relecture - le verdict', verdict);
        announce('Relecture - les cinq facons', lines.join('\n'));

        const alone = all.seul.map(({ demarrage, longues }) =>
            longues.filter(
                ({ debut }) => debut < (demarrage?.accueilContenu ?? Infinity)
            )
        );
        const totals = alone.map((frames) =>
            frames
                .flatMap(({ scripts }) => scripts)
                .reduce((sum, { force }) => sum + force, 0)
        );
        announce(
            'Relecture - les images longues, seul',
            [
                `mise en page forcée avant la 1re image : ${totals.map((ms) => ms.toFixed(1)).join(', ')} ms`,
                ...(alone.at(-1) ?? []).flatMap(({ debut, duree, scripts }) => [
                    `à ${debut}, ${duree} ms :`,
                    ...scripts.map(
                        ({ force, ms, ou }) =>
                            `  ${ms} ms, forcé ${force} : ${ou}`
                    ),
                ]),
            ].join('\n')
        );

        const functions = await play('trace', template, [
            ...CATEGORIES,
            'disabled-by-default-v8.cpu_profiler',
        ]).catch(lost('fonctions'));
        if (functions)
            announce('Relecture - qui force la page', forced(functions.events));
        announce(
            'Relecture - les rates',
            missed.length ? missed.join('\n') : 'aucun'
        );
        expect(
            WAYS.filter((way) => all[way].length < 8),
            missed.join(' ; ')
        ).toEqual([]);
    } finally {
        server.closeAllConnections();
        server.close();
        if (webKept) {
            rmSync(WEB, {
                force: true,
                maxRetries: 20,
                recursive: true,
                retryDelay: 250,
            });
            renameSync(WEB_KEPT, WEB);
        }
        rmSync(template, { force: true, recursive: true });
    }
});
