import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { cpus, release } from 'node:os';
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

// One throwaway measure of window 8 (25 Dec 2026): the SAME build launched 18 times on this machine, whose processor is named beside
// the numbers. Two kinds of machines are compared by the gap between their own medians; nothing of the app is judged here.

const PASSES = 18;
const DEADLINE_MS = 16.5 * 60_000;
const ELECTRON = join(
    workspaceRoot,
    'node_modules/electron/dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron'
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

function buildWeb(): void {
    execFileSync(
        'pnpm nx run web:build:production --excludeTaskDependencies --output-style=static',
        [],
        { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
    );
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
        { done: (value: Record<string, unknown>) => void; fail: (e: Error) => void }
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
        throw new Error('demarrageDansLaPage is not in measure.cjs as expected');
    // The judge reads the first picture; the witness also waits for a fifth
    // one: 10 s at most, or 30 launches without it would outlast the job.
    return source.replace(patience, 't - premierRegard > 10000');
}

interface Launch {
    demarrage: { accueilContenu: number | null; accueilComplet: number | null };
    origine: number;
    lance: number;
    premiere: string;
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
        await send('Browser.close').catch(() => undefined);
        return { demarrage, lance, origine, premiere };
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

test.describe('The real app, the same build, on this machine', () => {
    test('says its numbers', async ({ dataDir, request }) => {
        test.setTimeout(19 * 60_000);
        const started = Date.now();
        const seconds = () => Math.round((Date.now() - started) / 1000);
        const { origin, server } = await servePortal();
        const template = `${dataDir}-modele`;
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

            // How fast this processor counts, before and after: a slow spell of the machine shows here too.
            const count = () => {
                const from = process.hrtime.bigint();
                let x = 0;
                for (let i = 0; i < 2e8; i++) x = (x * 31 + i) | 0;
                return Math.round(Number(process.hrtime.bigint() - from) / 1e6) + (x === 7 ? 1 : 0);
            };
            buildWeb();
            const built = seconds();
            let port = 9400;
            const play = async (from: string) => {
                rmSync(dataDir, { force: true, maxRetries: 20, recursive: true, retryDelay: 250 });
                cpSync(from, dataDir, { recursive: true });
                return launchOnce(dataDir, ++port);
            };
            cpSync(dataDir, template, { recursive: true });
            await play(template);
            rmSync(template, { force: true, recursive: true });
            cpSync(dataDir, template, { recursive: true });
            await play(template);

            const before = count();
            const pages: number[] = [];
            const launches: number[] = [];
            const missed: string[] = [];
            for (let n = 1; n <= PASSES && Date.now() - started < DEADLINE_MS; n++) {
                try {
                    const { demarrage, lance, origine } = await play(template);
                    if (demarrage.accueilContenu === null) throw new Error('no picture');
                    pages.push(demarrage.accueilContenu);
                    launches.push(Math.round(origine - lance + demarrage.accueilContenu));
                } catch (error) {
                    missed.push(`${n}: ${(error as Error).message}`);
                }
            }
            const cpu = cpus();
            announce(
                `Machine ${process.env['AURORA_MACHINE']}`,
                JSON.stringify({
                    processeur: cpu[0].model.trim(),
                    coeurs: cpu.length,
                    arch: process.arch,
                    systeme: release(),
                    calcul: [before, count()],
                    page: pages,
                    lancement: launches,
                    rates: missed,
                    batir: built,
                    tout: seconds(),
                })
            );
            expect(launches.length, missed.join(' ; ')).toBeGreaterThanOrEqual(12);
        } finally {
            server.closeAllConnections();
            server.close();
            rmSync(template, { force: true, recursive: true });
        }
    });
});
