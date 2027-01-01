import { spawn, spawnSync } from 'node:child_process';
import {
    cpSync,
    createReadStream,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, sep } from 'node:path';
import { expect, test, workspaceRoot } from './electron-test-fixtures';

// UNE MESURE JETABLE, jamais commitée (la 5, 1er janv. 2027) : le petit lecteur promené sous le doigt, l'app d'avant contre celle d'après, sur la même
// machine. Rien ne se juge ici : des chiffres, écrits sur la page du run (« ::notice »), le seul chemin de retour.
const FENETRE = join(workspaceRoot, 'libs/ui/playback/src/lib/phone-player/phone-video-window.ts');
const ANCIEN = join(workspaceRoot, 'apps/electron-backend-e2e/src/f5-tel-plafond-avant.txt');
const TREES = join(workspaceRoot, 'dist/f5-telephone');
const BUILT = join(workspaceRoot, 'dist/apps/web');
const PLAYWRIGHT = join(workspaceRoot, 'node_modules/@playwright/test/cli.js');
const PORT = 4387;
const LAST_START_MS = 32 * 60_000;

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
            text += `\ncoupé après ${options.ms / 60_000} min`;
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

function serve(folder: string): Promise<Server> {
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
        server.listen(PORT, () => done(server));
    });
}

/** What GitHub shows on the run's page: the only way back for a number. Ten notices a step at most. */
function announce(title: string, text: string, most: number): void {
    const parts: string[] = [''];
    for (const line of text.split('\n')) {
        if (parts[parts.length - 1].length + line.length > 3400) parts.push('');
        parts[parts.length - 1] += `${line}\n`;
    }
    parts.slice(0, most).forEach((part, at) => {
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

type Ligne = Record<string, unknown>;

async function jouer(nom: string): Promise<{ lignes: Ligne[]; rate: string | null }> {
    const folder = join(TREES, 'passages', nom);
    mkdirSync(folder, { recursive: true });
    const { code, text } = await run(
        [
            PLAYWRIGHT,
            'test',
            '--config=playwright.config.ts',
            '--project=chromium',
            '--reporter=line',
            '--retries=0',
            '--workers=1',
            '--grep=petit lecteur',
            `--output=${join(TREES, 'sorties')}`,
            '[\\\\/]aurora-telephone-gestes-vitesse\\.e2e\\.ts$',
        ],
        {
            cwd: join(workspaceRoot, 'apps/web-e2e'),
            env: cleanEnvironment({
                BASE_URL: `http://localhost:${PORT}`,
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
            ms: 11 * 60_000,
        }
    );
    const brut = join(folder, 'brut.ndjson');
    const lignes = existsSync(brut)
        ? readFileSync(brut, 'utf8')
              .split('\n')
              .filter(Boolean)
              .map((x) => JSON.parse(x) as Ligne)
        : [];
    return {
        lignes,
        rate: code === 0 ? null : `${nom} : code ${code} | ${text.trim().slice(-900)}`,
    };
}

const milieu = (l: number[]) =>
    [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) / 2)];

test.describe('Le petit lecteur promené au téléphone', () => {
    test('avant et après', async () => {
        test.setTimeout(44 * 60_000);
        const started = Date.now();
        const kept = join(TREES, 'electron');
        const rates: string[] = [];
        let server: Server | null = null;
        const neuf = readFileSync(FENETRE, 'utf8');
        rmSync(TREES, { force: true, recursive: true });
        mkdirSync(join(TREES, 'passages'), { recursive: true });
        // the web app of the Electron essays is in the same folder
        if (existsSync(BUILT)) cpSync(BUILT, kept, { recursive: true });
        try {
            const pose = await run([PLAYWRIGHT, 'install', 'chromium'], {
                cwd: workspaceRoot,
                env: cleanEnvironment({}),
                ms: 6 * 60_000,
            });
            expect(pose.code, pose.text.slice(-1000)).toBe(0);
            for (const app of ['apres', 'avant']) {
                writeFileSync(
                    FENETRE,
                    app === 'avant' ? readFileSync(ANCIEN, 'utf8') : neuf
                );
                const bati = await run(
                    [
                        join(workspaceRoot, 'node_modules/nx/dist/bin/nx.js'),
                        'run',
                        'web:build:pwa',
                        '--output-style=static',
                        '--skip-nx-cache',
                    ],
                    {
                        cwd: workspaceRoot,
                        env: { ...process.env, NX_DAEMON: 'false' },
                        ms: 12 * 60_000,
                    }
                );
                expect(bati.code, bati.text.slice(-1500)).toBe(0);
                cpSync(BUILT, join(TREES, app), { recursive: true });
            }

            const tous: Ligne[] = [];
            let passages = 0;
            for (let n = 1; n <= 3; n++)
                for (const app of n % 2 ? ['avant', 'apres'] : ['apres', 'avant']) {
                    if (Date.now() - started > LAST_START_MS) break;
                    server = await serve(join(TREES, app));
                    const lu = await jouer(`${app}-${n}`);
                    server.closeAllConnections();
                    await new Promise((fini) => server?.close(fini));
                    server = null;
                    passages++;
                    if (lu.rate) rates.push(lu.rate);
                    tous.push(...lu.lignes.map((x) => ({ ...x, app })));
                }
            const dites = [
                `${passages} passages ; le 2e tour : milieu (du plus court au plus long, combien) ; « manquees » : plus de 25 ms`,
            ];
            for (const geste of ['films-mini-glisser', 'accueil-mini-glisser'])
                for (const mode of ['normal', 'reduit'])
                    for (const app of ['avant', 'apres'])
                        for (const tour of [1, 2]) {
                            const vues = tous.filter(
                                (t) =>
                                    t['geste'] === geste &&
                                    t['mode'] === mode &&
                                    t['app'] === app &&
                                    t['tour'] === tour &&
                                    !t['erreur']
                            );
                            dites.push(
                                `${geste} ${mode} ${app} tour ${tour} : ${['pireImage', 'manquees', 'images', 'contenu', 'duree']
                                    .map((m) => {
                                        const v = vues
                                            .map((t) => t[m])
                                            .filter((x): x is number => typeof x === 'number');
                                        return v.length
                                            ? `${m} ${milieu(v)} (${Math.min(...v)} à ${Math.max(...v)}, ${v.length})`
                                            : `${m} rien`;
                                    })
                                    .join(' ; ')}`
                            );
                        }
            announce('Plafond', dites.join('\n'), 3);
            announce(
                'Freins et erreurs',
                tous
                    .filter((t) => t['erreur'] || String(t['geste']).startsWith('frein-'))
                    .map((t) => JSON.stringify(t))
                    .join('\n') || 'rien',
                2
            );
        } finally {
            // Le même raté une seule fois : combien, et où il était la première.
            const sortes = new Map<string, string[]>();
            for (const r of rates) {
                const [quoi, ou = ''] = r.split(' | ');
                sortes.set(quoi, [...(sortes.get(quoi) ?? []), ou]);
            }
            announce(
                'Ratés',
                [...sortes]
                    .map(
                        ([quoi, ou]) =>
                            `${quoi} (${ou.length} fois) ; ${ou[0]}`
                    )
                    .join('\n') || 'aucun',
                2
            );
            announce(
                'Machine plafond',
                `${Math.round((Date.now() - started) / 1000)} s en tout ; ${rates.length} ratés`,
                1
            );
            server?.closeAllConnections();
            server?.close();
            writeFileSync(FENETRE, neuf);
            if (existsSync(kept)) {
                rmSync(BUILT, { force: true, recursive: true });
                cpSync(kept, BUILT, { recursive: true });
            }
        }
        expect(rates).toEqual([]);
    });
});
