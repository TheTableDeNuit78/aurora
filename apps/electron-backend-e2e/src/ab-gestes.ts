import { chromium, type APIRequestContext, type Page } from '@playwright/test';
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
import { createRequire } from 'node:module';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { availableParallelism } from 'node:os';
import { join, relative } from 'node:path';
import {
    addXtreamPortal,
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    buildM3uContent,
    closeElectronAppAndConfirmExit,
    createMutableTextServer,
    goToDashboard,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    resetMockServers,
    test,
    workspaceRoot,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    waitForXtreamImportCompleted,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';

// ---------------------------------------------------------------------------
// THROWAWAY (window 3, Dec 25): never on master. The PC's own gestures
// (tools/aurora-speed, copied as they are), played in turn in three production
// builds on one machine: B, the code before; C, the code after; D, a copy of C.
// Nothing is judged here: the times go in the notices, juger.cjs reads them on
// the PC with those of the other machines.
// Each build starts from its own template: the page it compiled once, its
// database already at its own version. Nothing of a measured launch is kept.
// ---------------------------------------------------------------------------

const LAST_ROUND_ENDS_MS = 17.5 * 60_000;
export const WEB = join(workspaceRoot, 'dist/apps/web');
const TREES = join(workspaceRoot, 'dist/ab-gestes');
export const PROBE = join(workspaceRoot, 'tools/aurora-speed-ab');
const ELECTRON = join(workspaceRoot, 'node_modules/electron/dist/electron.exe');

type Tree = 'B' | 'C' | 'D';
const TREE_NAMES = ['B', 'C', 'D'] as const;
/** Every order once: a machine that slows down weighs the same on the three. */
const ORDERS = ['BCD', 'DCB', 'CDB', 'BDC', 'DBC', 'CBD'].map(
    (order) => order.split('') as Tree[]
);

interface Before {
    avant: string;
    apres: string;
    backend: boolean;
    /** The files as they were; null: the file did not exist yet. */
    files: Record<string, string | null>;
}
export interface Step {
    ecran: string;
    tour: number;
    apresImage?: number | null;
    contenu?: number | null;
    complet?: number | null;
    erreur?: string;
    passe?: string;
}
export interface Suite {
    compte: string;
    /** Every fourth category of another language, as on the real account. */
    etranger?: boolean;
    /** Direct as on the real account: ab-vrai-compte.cjs. */
    vrai?: boolean;
    /** The animations stay on, as he has them. */
    anime?: boolean;
    liste?: boolean;
    tours?: string;
    etapes: { geste?: string }[];
}
interface Base {
    prepare(sql: string): { run(...values: unknown[]): unknown };
    close(): void;
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** What GitHub shows on the run's page: the only way back for a number. */
export function announce(title: string, text: string): void {
    const clean = text
        .replaceAll('%', '%25')
        .replaceAll('\r', '')
        .replaceAll('\n', '%0A');
    console.log(`\n::notice title=${title}::${clean.slice(0, 3900)}`);
}

/**
 * The mock portal seen through this machine: its titles are French ones, as on
 * the real account, and every poster is a picture served from here.
 */
export async function servePortal(
    foreign = false,
    real = false
): Promise<{ origin: string; server: Server }> {
    const poster = readFileSync(
        join(
            workspaceRoot,
            'apps/web/src/assets/icons/android-chrome-512x512.png'
        )
    );
    const account = real
        ? (
              require(join(PROBE, 'ab-vrai-compte.cjs')) as {
                  fauxCompte(): {
                      categories: unknown[];
                      chaines: { category_id: string; stream_id: number }[];
                  };
              }
          ).fauxCompte()
        : null;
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
                let text = (await answer.text()).replaceAll(
                    'https://picsum.photos/seed/',
                    `${origin}/affiche/`
                );
                if (
                    /action=get_(live_streams|vod_streams|series)(&|$)/.test(
                        url
                    )
                ) {
                    let n = 0;
                    text = text
                        .replaceAll('"name":"', '"name":"FR - ')
                        .replace(
                            /"(stream_icon|cover)":""/g,
                            (_, key) =>
                                `"${key}":"${origin}/affiche/${key}-${++n}"`
                        );
                }
                if (foreign && /action=get_\w+_categories(&|$)/.test(url)) {
                    let n = 0;
                    text = text.replace(/"category_name":"/g, (key) =>
                        ++n % 4 ? key : `${key}DE | `
                    );
                }
                if (account && /action=get_live_categories(&|$)/.test(url))
                    text = JSON.stringify(account.categories);
                if (account && /action=get_live_streams(&|$)/.test(url)) {
                    const asked = /[?&]category_id=(\d+)/.exec(url)?.[1];
                    text = JSON.stringify(
                        account.chaines
                            .filter(
                                (one) => !asked || one.category_id === asked
                            )
                            .map((one) => ({
                                ...one,
                                stream_icon: `${origin}/affiche/chaine-${one.stream_id}`,
                            }))
                    );
                }
                response.writeHead(answer.status, {
                    'content-type':
                        answer.headers.get('content-type') ??
                        'application/json',
                });
                response.end(text);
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

function builtFolders(backend: boolean): Record<string, string> {
    return {
        web: WEB,
        ...(backend
            ? { backend: join(workspaceRoot, 'dist/apps/electron-backend') }
            : {}),
    };
}

/** The page in production; the backend as every other test builds it. */
function buildApp(backend: boolean): void {
    for (const target of [
        'web:build:production',
        ...(backend
            ? ['electron-backend:build-worker', 'electron-backend:build-e2e']
            : []),
    ])
        execFileSync(
            `pnpm nx run ${target} --excludeTaskDependencies --output-style=static`,
            [],
            { cwd: workspaceRoot, shell: true, stdio: 'inherit' }
        );
}

/** The files of before in place; gives back what puts those of after again. */
function goBack(before: Before): () => void {
    const after = Object.keys(before.files).map((file) => {
        const path = join(workspaceRoot, file);
        return { content: existsSync(path) ? readFileSync(path) : null, path };
    });
    for (const [file, content] of Object.entries(before.files)) {
        const path = join(workspaceRoot, file);
        if (content === null) rmSync(path);
        else {
            mkdirSync(join(path, '..'), { recursive: true });
            writeFileSync(path, content);
        }
    }
    return () => {
        for (const { content, path } of after)
            if (content === null) rmSync(path, { force: true });
            else writeFileSync(path, content);
    };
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

/** One film and one series kept by TMDB, which the made-up downloads need. */
function keepTwoSheets(profile: string): void {
    const { DatabaseSync } = (
        process as unknown as { getBuiltinModule(id: string): unknown }
    ).getBuiltinModule('node:sqlite') as {
        DatabaseSync: new (path: string) => Base;
    };
    const db = new DatabaseSync(join(profile, 'databases', 'iptvnator.db'));
    const keep = db.prepare(
        "INSERT INTO tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload) VALUES (?, ?, 'fr-FR', ?, ?)"
    );
    const sheet = { overview: 'Un résumé.', poster_path: '/a.jpg' };
    keep.run(
        'movie',
        'id:1',
        1,
        JSON.stringify({ ...sheet, id: 1, title: 'Un film' })
    );
    keep.run(
        'tv',
        'id:2',
        2,
        JSON.stringify({
            ...sheet,
            id: 2,
            name: 'Une série',
            number_of_seasons: 1,
        })
    );
    db.close();
}

/** The account, its favourites and, when asked, the made-up M3U list. */
export async function makeProfile(
    profile: string,
    suite: Suite,
    origin: string
): Promise<string> {
    mkdirSync(profile, { recursive: true });
    const list = suite.liste
        ? await createMutableTextServer(
              buildM3uContent([
                  {
                      name: 'FR - UNE CHAÎNE',
                      groupTitle: 'Un groupe',
                      url: 'https://example.com/live/une.m3u8',
                  },
              ]),
              {
                  contentType: 'application/x-mpegurl; charset=utf-8',
                  resourcePath: '/geste.m3u',
              }
          )
        : null;
    const app = await launchElectronApp(profile);
    const page = app.mainWindow;
    let counts = '';
    try {
        if (list) await importM3uPlaylistFromUrl(page, list.resourceUrl);
        await addXtreamPortal(page, {
            password: suite.compte,
            serverUrl: origin,
            username: suite.compte,
        });
        let id: string | null = null;
        for (let i = 0; i < 600 && !id; i++) {
            id = xtreamPlaylistIdFromUrl(page.url());
            if (!id) await pause(100);
        }
        if (!id) throw new Error(`no account in the address: ${page.url()}`);
        await waitForXtreamImportCompleted(page, id, 300_000);
        counts = await page.evaluate(async (playlistId) => {
            const said: string[] = [];
            for (const [type, stars] of [
                ['live', 4],
                ['movie', 3],
                ['series', 2],
            ] as const) {
                const titles = await window.electron.dbGetContent(
                    playlistId,
                    type
                );
                said.push(`${titles.length} ${type} (${titles[0]?.title})`);
                for (const title of titles.slice(0, stars))
                    await window.electron.dbAddFavorite(title.id, playlistId);
            }
            return said.join(', ');
        }, id);
        await goToDashboard(page);
        await pause(6000);
    } catch (error) {
        await page
            .screenshot({ path: test.info().outputPath('ab-panne.png') })
            .catch(() => undefined);
        throw error;
    } finally {
        await closeElectronAppAndConfirmExit(app);
        await list?.close();
    }
    if (suite.liste) {
        keepTwoSheets(profile);
        const { semer } = require(join(PROBE, 'gestes-rouvrir-semer.cjs')) as {
            semer: (folder: string) => unknown;
        };
        counts += ` ; ${JSON.stringify(semer(profile))}`;
    }
    return counts;
}

/** The app alone, as on the PC (measure-gestes.cjs, mesurer), its page given. */
export async function withApp(
    profile: string,
    port: number,
    use: (page: Page) => Promise<void>,
    animated = false
): Promise<void> {
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([`--remote-debugging-port=${port}`]),
        {
            cwd: workspaceRoot,
            env: buildElectronLaunchEnvironment(profile),
            stdio: 'ignore',
        }
    );
    const exited = new Promise<void>((done) => app.once('exit', () => done()));
    try {
        const until = Date.now() + 60_000;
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
        if (!animated) await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.waitForFunction(
            () =>
                document.querySelector('[data-test-id="bar-brand"]') &&
                !document.querySelector('.aurora-intro'),
            undefined,
            { timeout: 60_000 }
        );
        await pause(4000);
        await use(page);
        const session = await browser.newBrowserCDPSession();
        await session.send('Browser.close').catch(() => undefined);
    } finally {
        await Promise.race([exited, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
}

/** One gesture's times, one launch after the other: « 1st turn/2nd turn ». */
function table(
    launches: Record<Tree, Step[][]>,
    gestures: string[],
    time: 'contenu' | 'complet' | 'apresImage'
): string {
    const cell = (steps: Step[], gesture: string) =>
        [1, 2]
            .map((turn) => {
                const step = steps.find(
                    ({ ecran, tour }) => ecran === gesture && tour === turn
                );
                return step?.erreur || step?.passe
                    ? 'x'
                    : (step?.[time] ?? '-');
            })
            .join('/');
    return gestures
        .map((gesture) =>
            [
                gesture,
                ...TREE_NAMES.map(
                    (tree) =>
                        `${tree} ${launches[tree].map((steps) => cell(steps, gesture)).join(' ')}`
                ),
            ].join('|')
        )
        .join('\n');
}

/** Called from a test() of the e2e file itself: GitHub files a test under the file that declares it. */
export async function compareGestures(
    name: string,
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const before = JSON.parse(
        readFileSync(join(__dirname, 'ab-gestes-avant.json'), 'utf8')
    ) as Before;
    const suite = (
        require(join(PROBE, 'ab-suites.cjs')) as Record<string, Suite>
    )[name];
    const { jouer } = require(join(PROBE, 'measure-gestes.cjs')) as {
        jouer: (
            page: Page,
            steps: unknown[],
            said: Step[],
            output: string,
            profile: string
        ) => Promise<void>;
    };
    const gestures = suite.etapes.flatMap(({ geste }) => geste ?? []);
    const built = builtFolders(before.backend);
    // The sowings refuse any other name.
    const profile = join(dataDir, 'profil-essai');
    const template = (of: string) => join(dataDir, `modele-${of}`);
    const launches: Record<Tree, Step[][]> = { B: [], C: [], D: [] };
    const trouble = new Map<string, number>();
    const say = (text: string) =>
        trouble.set(text, (trouble.get(text) ?? 0) + 1);
    let stage = 'the portal';
    const { origin, server } = await servePortal(
        suite.etranger,
        suite.vrai
    );

    const copy = (from: string, to: string) => {
        rmSync(to, {
            force: true,
            maxRetries: 40,
            recursive: true,
            retryDelay: 250,
        });
        cpSync(from, to, { recursive: true });
    };
    const place = async (tree: Tree, inPlace: boolean) => {
        mkdirSync(join(TREES, tree), { recursive: true });
        for (const [part, folder] of Object.entries(built)) {
            const kept = join(TREES, tree, part);
            await (inPlace ? move(kept, folder) : move(folder, kept));
        }
    };
    let port = 9400;
    const open = async (
        tree: Tree,
        from: string,
        use: (page: Page) => Promise<void>
    ) => {
        copy(from, profile);
        await place(tree, true);
        try {
            await withApp(profile, ++port, use, suite.anime);
        } finally {
            await place(tree, false);
        }
    };

    try {
        stage = 'the profile';
        await resetMockServers(request, ['xtream']);
        const counts = await makeProfile(profile, suite, origin);
        const profileDone = seconds();
        copy(profile, template('neuf'));

        stage = 'the builds';
        rmSync(TREES, { force: true, recursive: true });
        mkdirSync(TREES, { recursive: true });
        buildApp(before.backend);
        for (const tree of ['C', 'D'])
            for (const [part, folder] of Object.entries(built))
                cpSync(folder, join(TREES, tree, part), {
                    recursive: true,
                });
        const comeBack = goBack(before);
        try {
            buildApp(before.backend);
        } finally {
            comeBack();
        }
        await place('B', false);
        const changed = differences('B', 'C');
        if (!changed) throw new Error('B and C are the same build');
        if (differences('D', 'C')) throw new Error('D is not C');
        // The page as the exe carries it: the functions of its lists named
        // first (electron-before-pack.cjs). Without it, a gain that only
        // compiles ahead looks larger here than in the app.
        const packing = join(
            workspaceRoot,
            'tools/packaging/electron-before-pack.cjs'
        );
        const { hintScreens } = createRequire(packing)(packing) as {
            hintScreens: (folder: string) => { functions: number };
        };
        const named = TREE_NAMES.map(
            (tree) => hintScreens(join(TREES, tree, 'web')).functions
        );
        const buildDone = seconds();

        stage = 'the first launch of each build';
        let view = '';
        for (const tree of TREE_NAMES) {
            await open(tree, template('neuf'), async (page) => {
                await pause(4000);
                view = await page.evaluate(
                    () =>
                        `${innerWidth}x${innerHeight} dpr ${devicePixelRatio}`
                );
            });
            copy(profile, template(tree));
        }

        stage = 'the rounds';
        let rounds = 0;
        let longest = 0;
        while (Date.now() - started + longest < LAST_ROUND_ENDS_MS) {
            const roundStarted = Date.now();
            const order = ORDERS[(rounds + machine - 1) % ORDERS.length];
            for (const tree of order) {
                const steps: Step[] = [];
                try {
                    await open(tree, template(tree), (page) =>
                        jouer(
                            page,
                            suite.etapes,
                            steps,
                            test.info().outputPath('ab.json'),
                            profile
                        )
                    );
                } catch (error) {
                    say(`${tree}: ${(error as Error).message}`);
                }
                for (const { ecran, erreur, passe } of steps)
                    if (erreur || passe)
                        say(`${tree} ${ecran}: ${erreur ?? passe}`);
                launches[tree].push(steps);
            }
            rounds++;
            longest = Math.max(longest, Date.now() - roundStarted);
        }

        const head = [
            `${before.avant.slice(0, 10)} ${before.apres.slice(0, 10)}`,
            `${name}`,
            `machine ${machine}`,
            `tours ${suite.tours ?? 'ensemble'}`,
        ].join(' ; ');
        for (const time of ['contenu', 'complet', 'apresImage'] as const)
            announce(
                `AB ${name} ${machine} ${time}`,
                `${head}\n${table(launches, gestures, time)}`
            );
        announce(
            `AB ${name} ${machine} machine`,
            `${head}\n${rounds} tours, ${Math.round(longest / 1000)} s le plus long ; profil ${profileDone} s, bâtir ${buildDone - profileDone} s, tout ${seconds()} s ; ${availableParallelism()} cœurs ; page ${view} ; ${changed} fichiers bâtis différents ; fonctions préparées ${named.join(", ")} ; ${counts}`
        );
        announce(
            `AB ${name} ${machine} rates`,
            [...trouble]
                .map(([text, n]) => `${n} x ${text.slice(0, 300)}`)
                .join('\n') || 'aucun'
        );
    } catch (error) {
        announce(
            `AB ${name} ${machine} panne`,
            `${stage}, ${seconds()} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}`
        );
        throw error;
    } finally {
        server.closeAllConnections();
        server.close();
    }
}
