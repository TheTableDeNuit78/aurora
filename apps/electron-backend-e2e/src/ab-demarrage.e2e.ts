import { execFileSync, spawn, spawnSync } from 'node:child_process';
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
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, relative } from 'node:path';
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

// ---------------------------------------------------------------------------
// One commit against its parent, the real app started in turn with each
// (5-VRAIE-APP-COMPAREE-SUR-GITHUB-F2, accepted on Dec 23). A measure played
// once, never committed: it says who wins, not by how much.
//
// Three web builds, production, launched in turn on the same copy of the same
// profile: B, the code before the change; C, the code with it; D, a copy of C.
// The judge is the PC's, untouched (ab-demarrage-juge.cjs).
// THE RULE, WRITTEN BEFORE ANY MEASURE: B against C is believed only when D
// against C, the same code twice, says RIEN DE GAGNÉ (code 3). This test is
// green when it can be believed; its verdict is in the notice.
// One launch of each build comes first and is not counted.
// ---------------------------------------------------------------------------

const PASSES = 18;
const DEADLINE_MS = 16.5 * 60_000;
const WEB = join(workspaceRoot, 'dist/apps/web');
const TREES = join(workspaceRoot, 'dist/ab-demarrage');
/** The files as the parent had them; null: the commit created the file. */
const BEFORE = JSON.parse(
    readFileSync(join(__dirname, 'ab-demarrage-avant.json'), 'utf8')
) as { backend: boolean; files: Record<string, string | null> };
const BUILT: Record<string, string> = {
    web: WEB,
    ...(BEFORE.backend
        ? { backend: join(workspaceRoot, 'dist/apps/electron-backend') }
        : {}),
};
const ELECTRON = join(
    workspaceRoot,
    'node_modules/electron/dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron'
);
type Tree = 'B' | 'C' | 'D';
/** Every order once: a machine that slows down weighs the same on the three. */
const ORDERS: Tree[][] = ['BCD', 'DCB', 'CDB', 'BDC', 'DBC', 'CBD'].map(
    (order) => order.split('') as Tree[]
);
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The mock portal, its posters served from this machine instead of picsum. */
async function servePortal(): Promise<{ origin: string; server: Server }> {
    const poster = readFileSync(
        join(
            workspaceRoot,
            'apps/web/src/assets/icons/android-chrome-512x512.png'
        )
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

/** The page in production; the backend as every other test builds it. */
function buildApp(): void {
    for (const target of [
        'web:build:production',
        ...(BEFORE.backend
            ? ['electron-backend:build-worker', 'electron-backend:build-e2e']
            : []),
    ])
        execFileSync(
            `pnpm nx run ${target} --excludeTaskDependencies --output-style=static`,
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
}

/** The parent's files in place; gives back what puts the commit's again. */
function goBack(): () => void {
    const after = Object.keys(BEFORE.files).map((file) => {
        const path = join(workspaceRoot, file);
        return { content: existsSync(path) ? readFileSync(path) : null, path };
    });
    for (const [file, content] of Object.entries(BEFORE.files)) {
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

/** One version's folders, put in place or taken back, in the same order. */
async function place(tree: Tree, inPlace: boolean): Promise<void> {
    mkdirSync(join(TREES, tree), { recursive: true });
    for (const [part, folder] of Object.entries(BUILT)) {
        const kept = join(TREES, tree, part);
        await (inPlace ? move(kept, folder) : move(folder, kept));
    }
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

function filesOf(folder: string): Map<string, string> {
    return new Map(
        readdirSync(folder, { recursive: true, withFileTypes: true })
            .filter((entry) => entry.isFile())
            .map((entry) => {
                const file = join(entry.parentPath, entry.name);
                return [
                    relative(folder, file),
                    readFileSync(file).toString('latin1'),
                ];
            })
    );
}

function differences(one: Tree, other: Tree): number {
    const [a, b] = [one, other].map((tree) => filesOf(join(TREES, tree)));
    return [...new Set([...a.keys(), ...b.keys()])].filter(
        (file) => a.get(file) !== b.get(file)
    ).length;
}

interface Session {
    send: (
        method: string,
        params?: object,
        sessionId?: string
    ) => Promise<Record<string, unknown>>;
    pages: Set<string>;
}

async function connect(port: number): Promise<Session> {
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
            fail: (e: Error) => void;
        }
    >();
    const pages = new Set<string>();
    let last = 0;
    socket.onmessage = ({ data }) => {
        const message = JSON.parse(String(data));
        if (message.id === undefined) {
            if (
                message.method === 'Target.attachedToTarget' &&
                message.params.targetInfo.type === 'page'
            )
                pages.add(message.params.sessionId);
            return;
        }
        const call = waiting.get(message.id);
        waiting.delete(message.id);
        if (message.error) call?.fail(new Error(message.error.message));
        else call?.done(message.result);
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
    return {
        pages,
        send: (method, params = {}, sessionId) =>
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
            }),
    };
}

/** The PC's own witness, read in measure.cjs: both machines say the same. */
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
    // The judge reads the first picture; the witness also waits for a fifth
    // one: 10 s at most, or 30 launches without it would outlast the job.
    return source.replace(patience, 't - premierRegard > 10000');
}

interface Launch {
    demarrage: { accueilContenu: number | null; accueilComplet: number | null };
    origine: number;
    lance: number;
    premiere: string;
    /** Layouts the app forced before its first picture, in frames over 50 ms. */
    forcees: number;
}

/** One launch as a person makes it: the app alone, nothing holds its start. */
async function launchOnce(dataDir: string, port: number): Promise<Launch> {
    const lance = Date.now();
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
    try {
        const { pages, send } = await connect(port);
        await send('Target.setAutoAttach', {
            autoAttach: true,
            flatten: true,
            waitForDebuggerOnStart: false,
        });
        const evaluate = async (
            session: string,
            expression: string,
            awaitPromise = false
        ) => {
            const answer = await send(
                'Runtime.evaluate',
                { awaitPromise, expression, returnByValue: true },
                session
            );
            if (answer['exceptionDetails'])
                throw new Error(JSON.stringify(answer['exceptionDetails']));
            return (answer['result'] as { value: unknown }).value;
        };
        const until = Date.now() + 60_000;
        let session = '';
        while (!session) {
            if (Date.now() > until) throw new Error('no page of the app');
            for (const page of pages) {
                const href = await evaluate(page, 'location.href').catch(
                    () => ''
                );
                if (String(href).startsWith('file://')) session = page;
            }
            if (!session) await pause(5);
        }
        await send(
            'Emulation.setEmulatedMedia',
            { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] },
            session
        );
        const demarrage = (await evaluate(
            session,
            `(${witness()})()`,
            true
        )) as Launch['demarrage'];
        const origine = Number(
            await evaluate(session, 'performance.timeOrigin')
        );
        const premiere = String(
            await evaluate(
                session,
                `[...document.querySelectorAll('.rails-page img')].filter((i) => i.getBoundingClientRect().width >= 60).map((i) => i.closest('[data-test-id]')?.getAttribute('data-test-id') ?? i.className).filter((v, i, l) => l.indexOf(v) === i).slice(0, 4).join(', ')`
            )
        );
        const forcees = Number(
            await evaluate(
                session,
                `new Promise((ok) => {
                    new PerformanceObserver((list) => ok(list.getEntries()
                        .filter((e) => e.startTime < ${demarrage.accueilContenu ?? 0})
                        .flatMap((e) => e.scripts)
                        .filter((s) => s.sourceURL)
                        .reduce((sum, s) => sum + s.forcedStyleAndLayoutDuration, 0)
                    )).observe({ type: 'long-animation-frame', buffered: true });
                    setTimeout(() => ok(-1), 1000);
                })`,
                true
            )
        );
        await send('Browser.close').catch(() => undefined);
        return { demarrage, forcees, lance, origine, premiere };
    } finally {
        await Promise.race([exited, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
}

/** What GitHub shows on the run's page: the only way back for a number. */
function announce(title: string, text: string): void {
    const clean = text
        .replaceAll('%', '%25')
        .replaceAll('\r', '')
        .replaceAll('\n', '%0A');
    console.log(`\n::notice title=${title}::${clean.slice(0, 3800)}`);
}

test.describe('The real app, before against after, on this machine', () => {
    test('says what the PC said', async ({ dataDir, request }) => {
        test.setTimeout(19 * 60_000);
        const started = Date.now();
        const seconds = () => Math.round((Date.now() - started) / 1000);
        const { origin, server } = await servePortal();
        const template = `${dataDir}-modele`;
        const results = join(TREES, 'passages');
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
                    const films = await window.electron.dbGetContent(
                        id,
                        'movie'
                    );
                    const series = await window.electron.dbGetContent(
                        id,
                        'series'
                    );
                    for (const title of [
                        ...films.slice(0, 3),
                        ...series.slice(0, 2),
                    ])
                        await window.electron.dbAddFavorite(title.id, id);
                    return (await window.electron.dbGetAllGlobalFavorites())
                        .length;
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
                                            image.getBoundingClientRect()
                                                .width >= 60
                                    ).length
                            ),
                        { timeout: 30_000 }
                    )
                    .toBeGreaterThanOrEqual(5);
            } finally {
                await closeElectronApp(app);
            }

            // The three builds: only the commit differs between B and C.
            rmSync(TREES, { force: true, recursive: true });
            mkdirSync(TREES, { recursive: true });
            buildApp();
            for (const tree of ['C', 'D'])
                for (const [part, folder] of Object.entries(BUILT))
                    cpSync(folder, join(TREES, tree, part), {
                        recursive: true,
                    });
            const comeBack = goBack();
            try {
                buildApp();
            } finally {
                comeBack();
            }
            await place('B', false);
            const changed = differences('B', 'C');
            expect(changed, 'B and C are the same build').toBeGreaterThan(0);
            expect(differences('D', 'C'), 'D is not C').toBe(0);
            const built = seconds();

            let port = 9400;
            const play = async (tree: Tree, from: string) => {
                rmSync(dataDir, {
                    force: true,
                    maxRetries: 20,
                    recursive: true,
                    retryDelay: 250,
                });
                cpSync(from, dataDir, { recursive: true });
                await place(tree, true);
                try {
                    return await launchOnce(dataDir, ++port);
                } finally {
                    await place(tree, false);
                }
            };
            // The first launch after an import has work of its own (what it
            // prepares once): the copies start from the profile it leaves.
            cpSync(dataDir, template, { recursive: true });
            await play('C', template);
            rmSync(template, { force: true, recursive: true });
            cpSync(dataDir, template, { recursive: true });
            for (const tree of ['B', 'C', 'D'] as const)
                await play(tree, template);

            for (const folder of ['vraie/B', 'vraie/C', 'blanc/B', 'blanc/C'])
                mkdirSync(join(results, folder), { recursive: true });
            let seen = '';
            const forced: Record<Tree, number[]> = { B: [], C: [], D: [] };
            const missed: string[] = [];
            for (let n = 1; n <= PASSES; n++) {
                if (Date.now() - started > DEADLINE_MS) break;
                for (const tree of ORDERS[(n - 1) % ORDERS.length]) {
                    try {
                        const launch = await play(tree, template);
                        seen ||= launch.premiere;
                        forced[tree].push(launch.forcees);
                        const text = JSON.stringify(launch);
                        const save = (folder: string) =>
                            writeFileSync(
                                join(results, folder, `pur-${n}.json`),
                                text
                            );
                        if (tree === 'B') save('vraie/B');
                        if (tree === 'D') save('blanc/B');
                        if (tree === 'C') {
                            save('vraie/C');
                            save('blanc/C');
                        }
                    } catch (error) {
                        missed.push(`${tree}${n}: ${(error as Error).message}`);
                    }
                }
            }

            const judge = (folder: string) => {
                const answer = spawnSync(
                    process.execPath,
                    [
                        join(__dirname, 'ab-demarrage-juge.cjs'),
                        join(results, folder),
                    ],
                    { encoding: 'utf8' }
                );
                return { code: answer.status, text: answer.stdout.trim() };
            };
            const real = judge('vraie');
            const blank = judge('blanc');
            const machine = `${changed} fichier(s) bâtis différents entre B et C ; images : ${seen} ; ${built} s pour bâtir, ${seconds()} s en tout ; passages ratés : ${missed.join(' ; ') || 'aucun'}`;
            announce(
                'Vraie app - avant contre apres',
                `code ${real.code}\n${real.text}`
            );
            announce(
                'Vraie app - a blanc',
                `code ${blank.code}\n${blank.text}`
            );
            announce('Vraie app - la machine', machine);
            announce(
                'Vraie app - mises en page forcees',
                Object.entries(forced)
                    .map(
                        ([tree, values]) =>
                            `${tree} : ${[...values].sort((a, b) => a - b)[values.length >> 1]?.toFixed(1)} ms (${values.map((ms) => ms.toFixed(1)).join(', ')})`
                    )
                    .join('\n')
            );
            expect(
                { aBlanc: blank.code, jugee: real.code !== 2 },
                `vraie ${real.code} : ${real.text.split('\n').at(-1)} ; à blanc ${blank.code} : ${blank.text.split('\n').at(-1)} ; ${machine}`
            ).toEqual({ aBlanc: 3, jugee: true });
        } finally {
            server.closeAllConnections();
            server.close();
            for (const [part, folder] of Object.entries(BUILT))
                if (!existsSync(folder) && existsSync(join(TREES, 'C', part)))
                    cpSync(join(TREES, 'C', part), folder, {
                        recursive: true,
                    });
            rmSync(template, { force: true, recursive: true });
        }
    });
});
