import { spawn, spawnSync } from 'node:child_process';
import {
    cpSync,
    createReadStream,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { basename, extname, join, relative, sep } from 'node:path';
import { expect, test, workspaceRoot } from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// V1 (C731 A; Hugo, 28 Dec 2026 at 18:57: « go le faire pour liberer ici »):
// the phone's gestures, before against after, on one GitHub machine. Never
// committed: put on the judged commit by faire-patch.cjs, under four names,
// one machine each (a mode, and the account's essay or the three others):
//   ab-telephone-compte-normal.e2e.ts   ab-telephone-reste-normal.e2e.ts
//   ab-telephone-compte-reduit.e2e.ts   ab-telephone-reste-reduit.e2e.ts
//
// Two builds of the web app, each served on its own port, the essay itself
// (apps/web-e2e, aurora-telephone-gestes-vitesse) the same on both sides,
// played in turn. ab-telephone-juge.mjs compares them, by the rule of the nine
// benches. ab-telephone.json: { files, attendu }. No file: the same build on
// both sides.
// ---------------------------------------------------------------------------

type Side = 'avant' | 'apres';
const PART = basename(__filename).replace(/^ab-telephone-(\w+-\w+)\..*$/, '$1');
const GREPS: Record<string, string> = {
    'compte-normal': '1 normal : un compte',
    'compte-reduit': '1 reduit : un compte',
    'reste-normal': '1 normal : (le tiroir|se relier|copier)',
    'reste-reduit': '1 reduit : (le tiroir|se relier|copier)',
};
const PLAN = JSON.parse(
    readFileSync(join(__dirname, 'ab-telephone.json'), 'utf8')
) as { files: Record<string, string | null>; attendu: unknown };
const JUDGE = join(__dirname, 'ab-telephone-juge.mjs');
const TREES = join(workspaceRoot, 'dist/ab-telephone');
const RESULTS = join(TREES, 'passages');
const BUILT = join(workspaceRoot, 'dist/apps/web');
const PLAYWRIGHT = join(workspaceRoot, 'node_modules/@playwright/test/cli.js');
const PORTS: Record<Side, number> = { avant: 4385, apres: 4386 };
const RUNS = 7;
/** No run starts after it: a run cut by the 45 min of the machine says nothing. */
const LAST_START_MS = 37 * 60_000;
const RUN_MS = 6 * 60_000;
const MISSED_AT_MOST = 3;

/** A program to its end, its output kept; killed with its children when late. */
function run(
    args: string[],
    options: { cwd: string; env?: NodeJS.ProcessEnv; ms: number }
): Promise<{ code: number | null; text: string }> {
    return new Promise((done) => {
        const child = spawn(process.execPath, args, {
            cwd: options.cwd,
            env: options.env ?? process.env,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let text = '';
        for (const stream of [child.stdout, child.stderr])
            stream.on('data', (part) => (text += String(part)));
        const late = setTimeout(() => {
            text += `\ncut after ${options.ms / 60_000} min`;
            if (process.platform === 'win32')
                spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)]);
            else child.kill('SIGKILL');
        }, options.ms);
        child.on('close', (code) => {
            clearTimeout(late);
            done({ code, text });
        });
    });
}

/** The environment without what this test's own Playwright put in it. */
function cleanEnvironment(more: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env, FORCE_COLOR: '0' };
    for (const own of [
        'TEST_WORKER_INDEX',
        'TEST_PARALLEL_INDEX',
        'PLAYWRIGHT_JSON_OUTPUT_FILE',
        'PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD',
        'IPTVNATOR_E2E_STATIC_PWA',
        'NODE_OPTIONS',
        // with it, the config refuses a web server already there: ours
        'CI',
    ])
        delete env[own];
    return { ...env, ...more };
}

async function installBrowser(): Promise<void> {
    const { code, text } = await run([PLAYWRIGHT, 'install', 'chromium'], {
        cwd: workspaceRoot,
        env: cleanEnvironment({}),
        ms: 6 * 60_000,
    });
    if (code !== 0)
        throw new Error(`chromium: code ${code}\n${text.slice(-1000)}`);
}

/** The files as they were before; gives back what puts the commit's again. */
function goBack(): () => void {
    const after = Object.keys(PLAN.files).map((file) => {
        const path = join(workspaceRoot, file);
        return { content: existsSync(path) ? readFileSync(path) : null, path };
    });
    for (const [file, content] of Object.entries(PLAN.files)) {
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

/** The web app as the phone receives it, built and kept as one side. */
async function buildAs(side: Side): Promise<void> {
    const { code, text } = await run(
        [
            join(workspaceRoot, 'node_modules/nx/dist/bin/nx.js'),
            'run',
            'web:build:pwa',
            '--output-style=static',
        ],
        {
            cwd: workspaceRoot,
            env: { ...process.env, NX_DAEMON: 'false' },
            ms: 12 * 60_000,
        }
    );
    if (code !== 0)
        throw new Error(`build of ${side}: ${code}\n${text.slice(-1500)}`);
    cpSync(BUILT, join(TREES, side), { recursive: true });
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

function differences(): number {
    const [a, b] = ['avant', 'apres'].map((s) => filesOf(join(TREES, s)));
    return [...new Set([...a.keys(), ...b.keys()])].filter(
        (file) => a.get(file) !== b.get(file)
    ).length;
}

const TYPES: Record<string, string> = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.jpg': 'image/jpeg',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ttf': 'font/ttf',
    '.wasm': 'application/wasm',
    '.webmanifest': 'application/manifest+json',
    '.webp': 'image/webp',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
};

/**
 * One side on its port: its files, and its index for an address of the app.
 * Not `web:serve-static`: it builds first, and would serve one side twice.
 */
function serve(side: Side): Promise<Server> {
    const folder = join(TREES, side);
    const server = createServer((request, response) => {
        const asked = decodeURIComponent(
            new URL(request.url ?? '/', 'http://localhost').pathname
        );
        const file = join(folder, asked);
        const found =
            file.startsWith(folder + sep) &&
            existsSync(file) &&
            statSync(file).isFile();
        if (!found && extname(asked)) {
            response.writeHead(404).end();
            return;
        }
        const sent = found ? file : join(folder, 'index.html');
        response.writeHead(200, {
            'cache-control': 'max-age=3600',
            'content-type': TYPES[extname(sent)] ?? 'application/octet-stream',
        });
        createReadStream(sent).pipe(response);
    });
    return new Promise((done, failed) => {
        server.once('error', failed);
        server.listen(PORTS[side], () => done(server));
    });
}

/** One run of the essay on one side; null, or why it says nothing. */
async function play(name: string, side: Side): Promise<string | null> {
    const folder = join(RESULTS, name);
    const { code, text } = await run(
        [
            PLAYWRIGHT,
            'test',
            '--config=playwright.config.ts',
            '--project=chromium',
            '--reporter=line',
            '--retries=0',
            '--workers=1',
            // its own folder: Playwright empties it first, and this test's is beside
            `--output=${join(TREES, 'sorties')}`,
            `--grep=${GREPS[PART]}`,
            side === 'avant' ? '[\\\\/]aurora-telephone-gestes-vitesse-avant\\.e2e\\.ts$' : '[\\\\/]aurora-telephone-gestes-vitesse\\.e2e\\.ts$',
        ],
        {
            cwd: join(workspaceRoot, 'apps/web-e2e'),
            env: cleanEnvironment({
                BASE_URL: `http://localhost:${PORTS[side]}`,
                SONDE_DOSSIER: join(workspaceRoot, 'tools/aurora-speed'),
                SONDE_FREIN: '4',
                SONDE_PASSAGES: '1',
                SONDE_SORTIE: folder,
                // this test holds 3210 and 3211
                MOCK_PORT: '3410',
                XTREAM_MOCK_PORT: '3411',
                SOURCE_SYNC_PORT: '3412',
                WEB_BACKEND_PORT: '3463',
                STORAGE_BACKEND_PORT: '3464',
                AURORA_STORAGE_BACKEND_PORT: '3465',
            }),
            ms: RUN_MS,
        }
    );
    const read = spawnSync(process.execPath, [JUDGE, 'lire', PART, folder], {
        encoding: 'utf8',
    });
    if (read.status === 0 && code === 0) return null;
    // not kept: the judge reads every run of the folder
    rmSync(folder, { force: true, recursive: true });
    return `code ${code}, ${`${read.stdout}${read.stderr}`.trim().slice(0, 900)} ; ${text.trim().slice(-200)}`;
}

/** What GitHub shows on the run's page: the only way back for a number. */
function announce(title: string, text: string): void {
    const parts: string[] = [''];
    for (const line of text.split('\n')) {
        if (parts[parts.length - 1].length + line.length > 3400) parts.push('');
        parts[parts.length - 1] += `${line}\n`;
    }
    parts.forEach((part, at) => {
        const clean = part
            .trimEnd()
            .replaceAll('%', '%25')
            .replaceAll('\r', '')
            .replaceAll('\n', '%0A');
        console.log(
            `\n::notice title=${title} ${at + 1} sur ${parts.length}::${clean}`
        );
    });
}

/** What the judge must find: the same for the four parts, or one for each. */
function expected(): unknown {
    const { attendu } = PLAN;
    if (attendu === null || typeof attendu !== 'object') return attendu;
    const own = (attendu as Record<string, unknown>)[PART];
    if (own === undefined) throw new Error(`nothing expected for ${PART}`);
    return own;
}

test.describe("The phone's gestures, before against after, on this machine", () => {
    test(`says which gestures went up (${PART})`, async () => {
        test.setTimeout(44 * 60_000);
        const wanted = expected();
        const started = Date.now();
        const seconds = () => Math.round((Date.now() - started) / 1000);
        const kept = join(TREES, 'electron');
        const servers: Server[] = [];
        const good: Record<Side, number> = { avant: 0, apres: 0 };
        const missed: string[] = [];
        const times: number[] = [];
        let changed = -1;
        let built = 0;
        rmSync(TREES, { force: true, recursive: true });
        mkdirSync(RESULTS, { recursive: true });
        // the web app of the Electron essays is in the same folder
        if (existsSync(BUILT)) cpSync(BUILT, kept, { recursive: true });
        try {
            await installBrowser();
            await buildAs('apres');
            const changes = Object.keys(PLAN.files).length > 0;
            if (changes) {
                const comeBack = goBack();
                try {
                    await buildAs('avant');
                } finally {
                    comeBack();
                }
            } else
                cpSync(join(TREES, 'apres'), join(TREES, 'avant'), {
                    recursive: true,
                });
            changed = differences();
            if (changes)
                expect(
                    changed,
                    'both sides are the same build'
                ).toBeGreaterThan(0);
            else expect(changed, 'not the same build').toBe(0);
            servers.push(await serve('avant'), await serve('apres'));
            built = seconds();

            for (let turn = 1; good.avant < RUNS || good.apres < RUNS; turn++) {
                const order: Side[] =
                    turn % 2 ? ['avant', 'apres'] : ['apres', 'avant'];
                for (const side of order) {
                    if (good[side] === RUNS) continue;
                    expect(
                        missed.length <= MISSED_AT_MOST &&
                            Date.now() - started < LAST_START_MS,
                        `${good.avant} and ${good.apres} runs of ${RUNS} after ${seconds()} s ; missed: ${missed.join(' ; ') || 'none'}`
                    ).toBe(true);
                    const from = Date.now();
                    const why = await play(`${side}-${turn}`, side);
                    times.push(Math.round((Date.now() - from) / 1000));
                    if (why === null) good[side]++;
                    else missed.push(`${side} ${turn}: ${why}`);
                }
            }

            const judged = spawnSync(
                process.execPath,
                [JUDGE, 'juger', PART, RESULTS, JSON.stringify(wanted)],
                { encoding: 'utf8' }
            );
            const said = `${judged.stdout}${judged.stderr}`.trim();
            announce(`Telephone ${PART} - avant contre apres`, said);
            expect(judged.status, said.slice(0, 1500)).toBe(0);
        } finally {
            // said even when it falls: how long a run takes there is only known there
            announce(
                `Telephone ${PART} - la machine`,
                `${changed} fichier(s) batis differents ; ${built} s pour batir, ${seconds()} s en tout ; un passage : ${times.join(', ')} s ; bons : ${good.avant} et ${good.apres} sur ${RUNS} ; rates : ${missed.join(' ; ') || 'aucun'}`
            );
            for (const server of servers) {
                server.closeAllConnections();
                server.close();
            }
            if (existsSync(kept)) {
                rmSync(BUILT, { force: true, recursive: true });
                cpSync(kept, BUILT, { recursive: true });
            }
        }
    });
});
