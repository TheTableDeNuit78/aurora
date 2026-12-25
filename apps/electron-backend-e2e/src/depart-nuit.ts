// THROWAWAY (window 8, Dec 25): never on master. DOES TONIGHT'S APP START AS FAST AS YESTERDAY'S? Two whole apps on one machine, B (before)
// and C (after), started in turn, every time counted FROM THE PROGRAM'S START. Nothing is judged here: juger.cjs reads the lines, on the
// rule of REGLE.md, written before any number.
// Each app is what its own commit makes: its page in production with the functions its own packing names to V8
// (tools/packaging/electron-before-pack.cjs, otherwise never run by a test), its own program, and electron-conf with or without our patch.
// What it is not: the packed exe (its files are not in an asar), nor a real graphics card.
import type { APIRequestContext } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
    announce,
    type Before,
    buildApp,
    builtFolders,
    differences,
    goBack,
    makeProfile,
    move,
    servePortal,
    TREES,
} from './ab-gestes';
import {
    buildElectronLaunchArgs,
    buildElectronLaunchEnvironment,
    resetMockServers,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

type App = 'B' | 'C';
const NAMES: Record<App, string> = { B: 'avant', C: 'apres' };
const LAUNCHES = 20;
const FEWEST = 12;
const WARM = 3;
const LAST_ROUND_ENDS_MS = 17.5 * 60_000;
const ELECTRON = join(workspaceRoot, 'node_modules/electron/dist/electron.exe');
const PACKING = join(workspaceRoot, 'tools/packaging');
const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
    // GitHub's Windows asks for less motion: the intro would not play.
    '--force-prefers-no-reduced-motion',
];

interface Said {
    accueilComplet: number | null;
    accueilContenu: number | null;
    at: number | null;
    introFinie: number | null;
    introPartie: number | null;
    longest: number | null;
    montree: number | null;
    origine: number;
    programme: number | null;
    vue: string;
}
interface Hinted {
    files: number;
    functions: number;
    share?: number;
    shares?: number[];
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** electron-conf as our patch leaves it, and as it was: its checker asked at every start. */
function confFiles(): { file: string; text: Record<App, string> } {
    const file = realpathSync(
        join(workspaceRoot, 'node_modules/electron-conf/dist/main.cjs')
    );
    const patched = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
    const late =
        /\n *\/\/ Aurora patch: asked only here[^\n]*\n *const Ajv = require\('ajv'\);\n/;
    const early = "var fs = require('node:fs');\n";
    if (!late.test(patched) || patched.split(early).length !== 2)
        throw new Error('electron-conf is not patched as expected');
    return {
        file,
        text: {
            B: patched
                .replace(late, '\n')
                .replace(early, `${early}var Ajv = require('ajv');\n`),
            C: patched,
        },
    };
}

/** One launch, on the profile as it is. */
async function start(
    profile: string,
    out: string,
    stay: number
): Promise<Said> {
    rmSync(out, { force: true });
    const app = spawn(
        ELECTRON,
        buildElectronLaunchArgs([
            '-r',
            join(__dirname, 'depart-temoin.cjs'),
            ...CARD,
        ]),
        {
            cwd: workspaceRoot,
            env: {
                ...buildElectronLaunchEnvironment(profile),
                AURORA_DEPART_RESTE: String(stay),
                AURORA_DEPART_SORTIE: out,
                IPTVNATOR_E2E_INTRO: 'play',
            },
            stdio: 'ignore',
        }
    );
    const exited = new Promise<void>((done) => app.once('exit', () => done()));
    await Promise.race([exited, pause(60_000)]);
    if (app.exitCode === null && app.pid)
        spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
    if (!existsSync(out)) throw new Error('the app said nothing');
    return JSON.parse(readFileSync(out, 'utf8')) as Said;
}

/** « turn | page | intro | contenu | complet | finie | montrée | longest picture | where »: ms from the program's start. */
function line(turn: number, said: Said): string {
    const program = said.programme ?? NaN;
    const page = said.origine - program;
    if (!(page > 0 && page < 60_000))
        throw new Error(`the program's start is unknown: ${said.programme}`);
    const from = (ms: number | null) =>
        ms === null ? '-' : (page + ms).toFixed(0);
    return [
        turn,
        page.toFixed(0),
        from(said.introPartie),
        from(said.accueilContenu),
        from(said.accueilComplet),
        from(said.introFinie),
        said.montree === null ? '-' : (said.montree - program).toFixed(0),
        said.longest === null ? '-' : said.longest.toFixed(0),
        said.at === null || said.introPartie === null
            ? '-'
            : (said.at - said.introPartie).toFixed(0),
    ].join('|');
}

/** Called from a test() of the e2e file itself: GitHub files a test under the file that declares it. */
export async function compareStarts(
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const started = Date.now();
    const seconds = () => Math.round((Date.now() - started) / 1000);
    const before = JSON.parse(
        readFileSync(join(__dirname, 'depart-avant.json'), 'utf8')
    ) as Before;
    const built = builtFolders(true);
    const conf = confFiles();
    const profile = join(dataDir, 'profil');
    const out = join(dataDir, 'lu.json');
    const template = (of: string) => join(dataDir, `modele-${of}`);
    const lines: Record<App, string[]> = { B: [], C: [] };
    const missed: string[] = [];
    const facts: string[] = [];
    let stage = 'the portal';
    let placed: App | null = null;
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
    const putAway = async (app: App) => {
        mkdirSync(join(TREES, app), { recursive: true });
        for (const [part, folder] of Object.entries(built))
            await move(folder, join(TREES, app, part));
    };
    const setConf = (app: App) => {
        // A new file: pnpm may share the old one with its store.
        rmSync(conf.file, { force: true });
        writeFileSync(conf.file, conf.text[app]);
    };
    const place = async (app: App) => {
        if (placed === app) return;
        if (placed) await putAway(placed);
        placed = null;
        for (const [part, folder] of Object.entries(built))
            await move(join(TREES, app, part), folder);
        placed = app;
        setConf(app);
    };

    try {
        stage = 'the profile';
        await resetMockServers(request, ['xtream']);
        facts.push(
            await makeProfile(
                profile,
                { compte: 'performance', etapes: [] },
                origin
            )
        );
        copy(profile, template('neuf'));
        facts.push(`profil fait à ${seconds()} s`);

        stage = 'the builds';
        rmSync(TREES, { force: true, recursive: true });
        buildApp(true);
        await putAway('C');
        const comeBack = goBack(before);
        try {
            buildApp(true);
        } finally {
            comeBack();
        }
        await putAway('B');
        facts.push(
            `${differences('B', 'C')} fichiers bâtis différents, à ${seconds()} s`
        );

        stage = 'the packing';
        for (const [app, file] of [
            ['B', 'electron-before-pack-avant.cjs'],
            ['C', 'electron-before-pack.cjs'],
        ] as const) {
            const { hintScreens } = require(join(PACKING, file)) as {
                hintScreens: (folder: string) => Hinted;
            };
            const hinted = hintScreens(join(TREES, app, 'web'));
            if (!hinted.functions) throw new Error(`${app}: nothing named`);
            const shares = [hinted.shares ?? hinted.share ?? []]
                .flat()
                .map((share) => Math.round(share * 100));
            facts.push(
                `${NAMES[app]} : ${hinted.functions} fonctions nommées dans ${hinted.files} fichiers, ${shares.join(' et ')} % des listes`
            );
        }

        stage = 'the warm launches';
        for (const app of ['B', 'C'] as const) {
            await place(app);
            copy(template('neuf'), profile);
            for (let n = 0; n < WARM; n++) {
                const said = await start(profile, out, 6000);
                if (n === WARM - 1) facts.push(`${NAMES[app]} : ${said.vue}`);
            }
            copy(profile, template(app));
        }
        facts.push(`profils chauds à ${seconds()} s`);

        stage = 'the launches';
        let longest = 0;
        let turn = 0;
        while (
            turn < LAUNCHES &&
            Date.now() - started + longest < LAST_ROUND_ENDS_MS
        ) {
            const begun = Date.now();
            const order: App[] =
                (turn + machine) % 2 ? ['B', 'C'] : ['C', 'B'];
            for (const app of order)
                try {
                    await place(app);
                    copy(template(app), profile);
                    lines[app].push(line(turn, await start(profile, out, 0)));
                } catch (error) {
                    missed.push(
                        `${turn} ${NAMES[app]} : ${(error as Error).message.slice(0, 160)}`
                    );
                }
            longest = Math.max(longest, Date.now() - begun);
            turn++;
        }
        facts.push(`${turn} tours, tout à ${seconds()} s`);
        stage = 'the end';
        if (Math.min(lines.B.length, lines.C.length) < FEWEST)
            throw new Error(
                `${lines.B.length} and ${lines.C.length} launches read`
            );
    } catch (error) {
        missed.push(
            `PANNE, ${stage}, ${seconds()} s : ${((error as Error).stack ?? String(error)).slice(0, 1500)}`
        );
        throw error;
    } finally {
        for (const app of ['B', 'C'] as const)
            announce(
                `DEPART ${machine} ${NAMES[app]}`,
                lines[app].join('\n') || 'rien'
            );
        announce(
            `DEPART ${machine} machine`,
            [
                `${before.avant.slice(0, 10)} ${before.apres.slice(0, 10)}`,
                ...facts,
                `rates : ${missed.join(' ; ') || 'aucun'}`,
            ].join('\n')
        );
        setConf('C');
        server.closeAllConnections();
        server.close();
    }
}
