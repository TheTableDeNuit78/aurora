import { chromium, type APIRequestContext, type Page } from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import {
    announce,
    buildApp,
    filesOf,
    makeProfile,
    move,
    pause,
    servePortal,
    WEB,
} from './ab-gestes';
import {
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    e2eNoIntroPreloadPath,
    resetMockServers,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// THROWAWAY (window 5, Dec 25): never on master. Does the grid drawn once at
// rest (window 3, grid-rehearsal.ts) slow the launch, the home page, or a
// click made while it is drawn, and what does it leave in memory?
// Four production builds on one machine: B, the code before; Z, its copy (what
// chance alone gives); G, the grid kept; J, the grid thrown away. All four
// carry the same witness (rep-temoin.ts): nobody is attached to the app before
// everything is over. Nothing is judged here: juger-rep.cjs does, on the PC.
// ---------------------------------------------------------------------------

const LAST_ROUND_ENDS_MS = 17.5 * 60_000;
const TREES = join(workspaceRoot, 'dist/rep-lancement');
const ELECTRON = join(workspaceRoot, 'node_modules/electron/dist/electron.exe');

type Tree = 'B' | 'Z' | 'G' | 'J';
const TREE_NAMES = ['B', 'Z', 'G', 'J'] as const;
/** Each build once at each place: a machine that slows down weighs the same. */
const ORDERS = ['BZGJ', 'JGZB', 'GBJZ', 'ZJBG'].map(
    (order) => order.split('') as Tree[]
);
/** From the box entering the page to the click, in milliseconds. */
const DELAYS = [0, 30, 100, 10, 60];

type Files = Record<string, string>;
interface Order {
    /** The click, at this time of the page: the builds that have no box. */
    a?: number;
    /** The click, so long after the box came in. */
    delai?: number;
}
interface Read {
    boites: number;
    clic: {
        contenu: number | null;
        erreur?: string;
        parti: number;
        peinte: number | null;
        prevu: number;
    } | null;
    demarrage: Record<
        'accueilComplet' | 'accueilContenu' | 'introFinie',
        number | null
    > | null;
    entre: number | null;
    longues: { debut: number; duree: number }[];
    origine: number;
    repos: [number, number][];
    sort: number | null;
    vue: string;
}
type Memory = Record<'noeuds' | 'prives' | 'tas', number | null>;
type Row = Record<string, number | null>;

const median = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length ? sorted[sorted.length >> 1] : NaN;
};

/** Written files; gives back what puts everything as it was. */
function put(files: Files): () => void {
    const before = Object.keys(files).map((file) => {
        const path = join(workspaceRoot, file);
        return { content: existsSync(path) ? readFileSync(path) : null, path };
    });
    for (const [file, text] of Object.entries(files))
        writeFileSync(join(workspaceRoot, file), text);
    return () => {
        for (const { content, path } of before)
            if (content === null) rmSync(path, { force: true });
            else writeFileSync(path, content);
    };
}

function differences(one: Tree, other: Tree): number {
    const [a, b] = [one, other].map((tree) => filesOf(join(TREES, tree)));
    return [...new Set([...a.keys(), ...b.keys()])].filter(
        (file) => a.get(file) !== b.get(file)
    ).length;
}

/** Everything the page noted by itself, and the long frames Chromium kept. */
function readPage(): Promise<Read> {
    return new Promise((done) => {
        const rep = (window as unknown as Record<string, Read>)['__rep'];
        const say = (entries: PerformanceEntry[]) =>
            done({
                ...rep,
                longues: entries.map(({ duration, startTime }) => ({
                    debut: startTime,
                    duree: duration,
                })),
                origine: performance.timeOrigin,
                vue: `${innerWidth}x${innerHeight} dpr ${devicePixelRatio}, animations ${matchMedia('(prefers-reduced-motion: reduce)').matches ? 'réduites' : 'normales'}`,
            });
        new PerformanceObserver((list) => say(list.getEntries())).observe({
            buffered: true,
            type: 'long-animation-frame',
        });
        setTimeout(() => say([]), 1000);
    });
}

async function readMemory(page: Page): Promise<Memory> {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    const { nodes } = await cdp.send('Memory.getDOMCounters');
    let prives: number | null = null;
    try {
        const said = execFileSync(
            'powershell',
            [
                '-NoProfile',
                '-Command',
                "(Get-CimInstance Win32_Process -Filter \"Name='electron.exe'\" | Where-Object CommandLine -like '*--type=renderer*' | Measure-Object PrivatePageCount -Sum).Sum",
            ],
            { encoding: 'utf8', timeout: 20_000 }
        );
        prives = Math.round(Number(said.trim()) / 1024);
    } catch {
        // The two other numbers are kept without it.
    }
    return { noeuds: nodes, prives, tas: Math.round(usedSize / 1024) };
}

/** The app started alone, then read once everything is over. */
async function launch(
    profile: string,
    port: number,
    alone: number,
    memory: boolean
): Promise<{ attached: number; memory: Memory | null; read: Read }> {
    const app = spawn(
        ELECTRON,
        // GitHub's Windows may ask for less motion: the intro would not play.
        buildElectronLaunchArgs([
            `--remote-debugging-port=${port}`,
            '--force-prefers-no-reduced-motion',
        ]),
        {
            cwd: workspaceRoot,
            env: buildElectronLaunchEnvironment(profile),
            stdio: 'ignore',
        }
    );
    const exited = new Promise<void>((done) => app.once('exit', () => done()));
    try {
        await pause(alone);
        const attached = Date.now();
        const browser = await chromium.connectOverCDP(
            `http://127.0.0.1:${port}`,
            { timeout: 30_000 }
        );
        const page = browser
            .contexts()[0]
            ?.pages()
            .find((one) => one.url().startsWith('file://'));
        if (!page) throw new Error('no page of the app');
        const read = await page.evaluate(readPage);
        const kept = memory ? await readMemory(page) : null;
        const session = await browser.newBrowserCDPSession();
        await session.send('Browser.close').catch(() => undefined);
        return { attached: attached - read.origine, memory: kept, read };
    } finally {
        await Promise.race([exited, pause(15_000)]);
        if (app.exitCode === null && app.pid)
            spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    }
}

/** The idle moments of the box: its steps, the one that brings it in first. */
function stepsOf({ entre, repos, sort }: Read): [number, number][] {
    if (entre === null || sort === null) return [];
    const sorted = [...repos].sort((a, b) => a[0] - b[0]);
    const first = sorted.filter(([from]) => from <= entre).at(-1);
    return first
        ? sorted.filter(([from]) => from >= first[0] && from <= sort)
        : [];
}

function launchRow(read: Read, memory: Memory | null): Row {
    const { demarrage, entre, longues, sort } = read;
    const steps = stepsOf(read);
    const complete = demarrage?.accueilComplet ?? null;
    const longest = (frames: Read['longues']) =>
        Math.max(0, ...frames.map(({ duree }) => duree));
    const sum = (frames: Read['longues']) =>
        frames.reduce((total, { duree }) => total + duree, 0);
    const after = longues.filter(
        ({ debut }) => complete !== null && debut > complete
    );
    const from = steps[0]?.[0] ?? null;
    const during = longues.filter(
        ({ debut, duree }) =>
            from !== null &&
            sort !== null &&
            debut + duree > from &&
            debut < sort + 50
    );
    return {
        contenu: demarrage?.accueilContenu ?? null,
        complet: complete,
        intro: demarrage?.introFinie ?? null,
        entree: entre,
        boite: from === null || sort === null ? null : sort - from,
        etape1: steps[0]?.[1] ?? null,
        etape2: steps[1]?.[1] ?? null,
        etape3: steps[2]?.[1] ?? null,
        'longue-boite': from === null ? null : longest(during),
        'longue-apres': complete === null ? null : longest(after),
        'somme-apres': complete === null ? null : sum(after),
        'somme-longues': sum(longues),
        ...(memory ?? { noeuds: null, prives: null, tas: null }),
    };
}

const STEPS = ['etape1', 'etape2', 'etape3'];

/** « time|B 1 2 3|Z 1 2 3|… », one value per launch, « - » where none. */
function table(rows: Record<Tree, Row[]>): string {
    const names = [
        ...new Set(
            TREE_NAMES.flatMap((tree) =>
                rows[tree].flatMap((row) => Object.keys(row))
            )
        ),
    ];
    return names
        .map((name) =>
            [
                name,
                ...TREE_NAMES.map(
                    (tree) =>
                        `${tree} ${rows[tree]
                            .map((row) => {
                                const value = row[name];
                                if (value === null || value === undefined)
                                    return '-';
                                return STEPS.includes(name)
                                    ? value.toFixed(1)
                                    : String(Math.round(value));
                            })
                            .join(' ')}`
                ),
            ].join('|')
        )
        .join('\n');
}

/** Called from a test() of the e2e file itself: GitHub files a test under the file that declares it. */
export async function measureRehearsal(
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const trees = JSON.parse(
        readFileSync(join(__dirname, 'rep-arbres.json'), 'utf8')
    ) as { G: Files; J: Files; base: string; commun: Files };
    // On Hugo's PC the intro plays: the box then comes in under it.
    const intro = machine === 1 ? 'off' : 'on';
    const profile = join(dataDir, 'profil-essai');
    const template = (of: string) => join(dataDir, `modele-${of}`);
    const launches: Record<Tree, Row[]> = { B: [], G: [], J: [], Z: [] };
    const clicks: Record<Tree, Row[]> = { B: [], G: [], J: [], Z: [] };
    /** When the box came in, the intro left out, on this machine. */
    const entries: number[] = [];
    const trouble = new Map<string, number>();
    const say = (text: string) =>
        trouble.set(text, (trouble.get(text) ?? 0) + 1);
    const noIntro = readFileSync(e2eNoIntroPreloadPath);
    let stage = 'the portal';
    let view = '';
    let port = 9600;
    const alone = { clic: 8_000, lancement: 10_000 };
    const { origin, server } = await servePortal();

    const copy = (from: string, to: string) => {
        rmSync(to, {
            force: true,
            maxRetries: 40,
            recursive: true,
            retryDelay: 250,
        });
        cpSync(from, to, { recursive: true });
    };
    const play = async (
        tree: Tree,
        from: string,
        kind: 'clic' | 'lancement',
        withIntro: 'off' | 'on',
        order: Order = {}
    ) => {
        copy(from, profile);
        writeFileSync(
            e2eNoIntroPreloadPath,
            `'use strict';
(() => {
    try {
        if (window.top !== window) return;
        window.sessionStorage.setItem('aurora:intro', '${withIntro}');
        window.sessionStorage.setItem('rep', '${JSON.stringify(order)}');
    } catch {
        // about:blank and other opaque origins have no storage.
    }
})();
`
        );
        await move(join(TREES, tree), WEB);
        try {
            const { attached, memory, read } = await launch(
                profile,
                ++port,
                alone[kind],
                kind === 'lancement'
            );
            view = read.vue;
            const { clic, demarrage, entre, sort } = read;
            // The witness gives up after 7 s: a time it never saw stays empty.
            const last = Math.max(
                kind === 'clic'
                    ? 0
                    : demarrage
                      ? Math.max(
                            demarrage.accueilComplet ?? 0,
                            demarrage.introFinie ?? 0
                        )
                      : Infinity,
                'GJ'.includes(tree) ? (sort ?? Infinity) : 0,
                kind === 'clic' && clic
                    ? clic.prevu + (clic.peinte ?? Infinity)
                    : 0
            );
            if (last > attached) {
                alone[kind] = Math.min(alone[kind] + 1_500, 16_000);
                throw new Error(
                    `attached before the end (${Math.round(attached)} ms; home ${demarrage?.accueilComplet}, intro ${demarrage?.introFinie}, box ${entre} to ${sort}, click ${JSON.stringify(clic)})`
                );
            }
            if ('GJ'.includes(tree) !== (read.boites === 1))
                throw new Error(`${read.boites} box(es)`);
            if (withIntro === 'off' && entre !== null) entries.push(entre);
            return { memory, read };
        } finally {
            await move(WEB, join(TREES, tree));
        }
    };

    try {
        stage = 'the profile';
        await resetMockServers(request, ['xtream']);
        const counts = await makeProfile(
            profile,
            { compte: 'performance', etapes: [] },
            origin
        );
        const profileDone = seconds();
        copy(profile, template('neuf'));

        stage = 'the builds';
        rmSync(TREES, { force: true, recursive: true });
        mkdirSync(TREES, { recursive: true });
        const withoutWitness = put(trees.commun);
        try {
            buildApp(false);
            await move(WEB, join(TREES, 'B'));
            cpSync(join(TREES, 'B'), join(TREES, 'Z'), { recursive: true });
            for (const tree of ['G', 'J'] as const) {
                const comeBack = put(trees[tree]);
                try {
                    buildApp(false);
                } finally {
                    comeBack();
                }
                await move(WEB, join(TREES, tree));
            }
        } finally {
            withoutWitness();
        }
        const changed = [
            differences('B', 'Z'),
            differences('B', 'G'),
            differences('B', 'J'),
            differences('G', 'J'),
        ];
        if (changed[0] || changed.slice(1).includes(0))
            throw new Error(`the builds: ${changed.join(', ')} different files`);
        const buildDone = seconds();

        // Twice: what the first launch leaves on the disk serves the second.
        stage = 'the first launches of each build';
        for (const tree of ['G', 'J', 'B', 'Z'] as const) {
            const known = entries.length;
            await play(tree, template('neuf'), 'lancement', 'off').catch(
                (error: Error) => say(`${tree} 1st: ${error.message}`)
            );
            copy(profile, template(tree));
            entries.length = known;
            await play(tree, template(tree), 'lancement', 'off').catch(
                (error: Error) => say(`${tree} 2nd: ${error.message}`)
            );
            copy(profile, template(tree));
        }
        const firstDone = seconds();

        stage = 'the rounds';
        let rounds = 0;
        let longest = 0;
        while (Date.now() - started + longest < LAST_ROUND_ENDS_MS) {
            const roundStarted = Date.now();
            const order = ORDERS[(rounds + machine - 1) % ORDERS.length];
            const delai = DELAYS[(rounds + machine - 1) % DELAYS.length];
            for (const tree of order)
                try {
                    const { memory, read } = await play(
                        tree,
                        template(tree),
                        'lancement',
                        intro
                    );
                    launches[tree].push(launchRow(read, memory));
                } catch (error) {
                    say(`${tree} launch: ${(error as Error).message}`);
                }
            for (const tree of order)
                try {
                    const { read } = await play(
                        tree,
                        template(tree),
                        'clic',
                        'off',
                        'GJ'.includes(tree)
                            ? { delai }
                            : { a: Math.round(median(entries)) + delai }
                    );
                    if (!read.clic || read.clic.erreur)
                        throw new Error(read.clic?.erreur ?? 'never clicked');
                    clicks[tree].push({
                        peinte: read.clic.peinte,
                        parti: read.clic.parti,
                        prevu: read.clic.prevu,
                        delai,
                    });
                } catch (error) {
                    say(`${tree} click: ${(error as Error).message}`);
                }
            rounds++;
            longest = Math.max(longest, Date.now() - roundStarted);
        }

        announce(`REP ${machine} lancement`, table(launches));
        announce(`REP ${machine} clic`, table(clicks));
        announce(
            `REP ${machine} machine`,
            `${trees.base.slice(0, 10)} ; intro ${intro} ; ${rounds} tours, ${Math.round(longest / 1000)} s le plus long ; profil ${profileDone} s, bâtir ${buildDone - profileDone} s, premiers ${firstDone - buildDone} s, tout ${seconds()} s ; ${availableParallelism()} cœurs ; page ${view} ; fichiers bâtis différents B-Z ${changed[0]}, B-G ${changed[1]}, B-J ${changed[2]}, G-J ${changed[3]} ; seule ${alone.lancement} et ${alone.clic} ms ; ${counts}`
        );
        announce(
            `REP ${machine} rates`,
            [...trouble]
                .map(([text, n]) => `${n} x ${text.slice(0, 300)}`)
                .join('\n') || 'aucun'
        );
        for (const tree of TREE_NAMES)
            if (launches[tree].length < 3 || clicks[tree].length < 3)
                throw new Error(
                    `${tree}: ${launches[tree].length} launches, ${clicks[tree].length} clicks`
                );
    } catch (error) {
        announce(
            `REP ${machine} panne`,
            `${stage}, ${seconds()} s : ${((error as Error).stack ?? String(error)).slice(0, 2500)}\n${[...trouble.keys()].join('\n').slice(0, 1000)}`
        );
        throw error;
    } finally {
        writeFileSync(e2eNoIntroPreloadPath, noIntro);
        server.closeAllConnections();
        server.close();
    }
}
