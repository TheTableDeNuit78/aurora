import { spawn, spawnSync } from 'node:child_process';
import {
    cpSync,
    createReadStream,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, sep } from 'node:path';
import { expect, test, workspaceRoot } from './electron-test-fixtures';

// UNE MESURE JETABLE, jamais commitée (la 7, 1er janv. 2027) : taper dans la Recherche, des titres entendus en français, avant et après, chez GitHub. Le lanceur
// vient de la 6, puis de la 5 (f5-tel-quotidien). Rien ne se juge ici : des chiffres, écrits sur la page du run (« ::notice »), le seul chemin de retour.
const TREES = join(workspaceRoot, 'dist/f7-telephone');
const BUILT = join(workspaceRoot, 'dist/apps/web');
const PLAYWRIGHT = join(workspaceRoot, 'node_modules/@playwright/test/cli.js');
const PORT = 4387;
const LAST_START_MS = 33 * 60_000;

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

function serve(folder: string, port: number): Promise<Server> {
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
        server.listen(port, () => done(server));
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

interface Lu {
    temps: Record<string, unknown>[];
    frein: number | null;
    boucle: number;
    libre: number;
    rate: string | null;
}

async function jouer(
    nom: string,
    env: Record<string, string>
): Promise<Lu> {
    const folder = join(TREES, 'passages', nom);
    const { code, text } = await run(
        [
            PLAYWRIGHT,
            'test',
            '--config=playwright.config.ts',
            '--project=chromium',
            '--reporter=line',
            '--retries=0',
            '--workers=1',
            `--output=${join(TREES, 'sorties')}`,
            '[\\\\/]f7-tel-entendus-page\\.e2e\\.ts$',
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
                ...env,
            }),
            ms: 9 * 60_000,
        }
    );
    const lire = (f: string) =>
        existsSync(join(folder, f)) ? readFileSync(join(folder, f), 'utf8') : '';
    const brut = lire('temps.json');
    const { temps, frein, boucle, libre } = brut
        ? (JSON.parse(brut) as Omit<Lu, 'rate'>)
        : { temps: [], frein: null, boucle: 0, libre: 0 };
    return {
        temps,
        frein,
        boucle,
        libre,
        rate:
            code === 0
                ? null
                : temps
                      .filter((t) => t['erreur'])
                      .map(
                          (t) =>
                              `${t['geste']} : ${t['erreur']} | ${nom} tour ${t['tour']} ; ${t['la'] ?? ''}`
                      )
                      .join('\n') ||
                  `${nom} : code ${code} | ${text.trim().slice(-900)}`,
    };
}

const milieu = (l: number[]) =>
    [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) / 2)];
const APPS = ['avant', 'apres'] as const;
const MESURES = [
    'contenu',
    'suite',
    'reponse',
    'trou',
    'attente',
    'suivies',
    'cartes',
    'ecart',
] as const;

test.describe('Taper dans la Recherche, des titres entendus en français', () => {
    test('avant et après', async () => {
        test.setTimeout(44 * 60_000);
        const started = Date.now();
        const kept = join(TREES, 'electron');
        const rates: string[] = [];
        const servers: Server[] = [];
        const remede = JSON.parse(
            readFileSync(
                join(
                    workspaceRoot,
                    'apps/electron-backend-e2e/src/f7-tel-entendus-apres.json'
                ),
                'utf8'
            )
        ) as Record<(typeof APPS)[number], Record<string, string>>;
        const anciens = new Map<string, string | null>();
        rmSync(TREES, { force: true, recursive: true });
        mkdirSync(join(TREES, 'passages'), { recursive: true });
        // the web app of the Electron essays is in the same folder
        if (existsSync(BUILT)) cpSync(BUILT, kept, { recursive: true });
        const batir = async (nom: string) => {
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
            expect(bati.code, `${nom} : ${bati.text.slice(-1500)}`).toBe(0);
            cpSync(BUILT, join(TREES, nom), { recursive: true });
            servers.push(await serve(join(TREES, nom), PORT + servers.length));
        };
        try {
            const pose = await run([PLAYWRIGHT, 'install', 'chromium'], {
                cwd: workspaceRoot,
                env: cleanEnvironment({}),
                ms: 6 * 60_000,
            });
            expect(pose.code, pose.text.slice(-1000)).toBe(0);
            // « avant » : la v4 de « taper » ; « après » : elle et le remède.
            for (const app of APPS) {
                for (const [nom, texte] of Object.entries(remede[app])) {
                    const la = join(workspaceRoot, nom);
                    if (!anciens.has(la))
                        anciens.set(
                            la,
                            existsSync(la) ? readFileSync(la, 'utf8') : null
                        );
                    writeFileSync(la, texte);
                }
                await batir(app);
            }
            const morceaux = (nom: string) =>
                readdirSync(join(TREES, nom))
                    .filter((f) => f.endsWith('.js'))
                    .sort()
                    .join();
            expect(morceaux('apres'), 'deux apps, pas une').not.toBe(
                morceaux('avant')
            );

            const tous: Record<string, unknown>[] = [];
            const freins: string[] = [];
            for (const n of [1, 2, 3])
                for (const frein of ['4', '2'])
                    // Chacune son tour la première.
                    for (const app of n % 2 ? APPS : [...APPS].reverse()) {
                        if (Date.now() - started > LAST_START_MS) break;
                        const lu = await jouer(`${frein}-${app}-${n}`, {
                            BASE_URL: `http://localhost:${PORT + APPS.indexOf(app)}`,
                            SONDE_FREIN: frein,
                        });
                        freins.push(
                            `${frein} ${app} ${n} : ${lu.frein} (${lu.boucle} ms, libre ${lu.libre}), ${lu.temps.length} mots`
                        );
                        if (lu.rate) rates.push(...lu.rate.split('\n'));
                        tous.push(
                            ...lu.temps
                                .filter((t) => !t['erreur'])
                                .map((t) => ({ ...t, frein, app }))
                        );
                    }

            // La même réponse au bout de chaque mot, dans les deux apps.
            const reponses = new Map<string, Set<string>>();
            for (const t of tous) {
                const mot = String(t['mot']);
                reponses.set(
                    mot,
                    (reponses.get(mot) ?? new Set()).add(String(t['comptes']))
                );
            }
            const autres = [...reponses].filter(([, r]) => r.size !== 1);
            if (autres.length)
                rates.push(
                    ...autres.map(
                        ([mot, r]) => `AUTRE RÉPONSE, ${mot} : ${[...r].join(' / ')}`
                    )
                );
            for (const frein of ['4', '2']) {
                const lignes = [
                    'contenu : de la dernière lettre à la bonne réponse, ce que l’écran montre ; suite : à la dernière carte dessous ; reponse : la pire lettre ; trou : le plus long temps sans image ; milieu (min à max, combien)',
                ];
                for (const [quoi, garde] of [
                    ['1er mot', (t) => t['rang'] === 1],
                    ['150 ms', (t) => t['rang'] !== 1 && t['rythme'] === 150],
                    ['80 ms', (t) => t['rythme'] === 80],
                ] as [string, (t: Record<string, unknown>) => boolean][])
                    for (const app of APPS) {
                        const l = tous.filter(
                            (t) =>
                                t['frein'] === frein &&
                                t['app'] === app &&
                                garde(t)
                        );
                        if (!l.length) continue;
                        lignes.push(
                            `${app}, ${quoi} (${l.length}) : ${MESURES.map(
                                (m) => {
                                    const v = l.map((t) => Number(t[m]));
                                    return `${m} ${milieu(v)} (${Math.min(...v)} à ${Math.max(...v)})`;
                                }
                            ).join(' ; ')}`
                        );
                        const lettres = l.map(
                            (t) => t['parLettre'] as number[]
                        );
                        lignes.push(
                            `   chaque lettre, milieu/pire : ${Array.from(
                                { length: 10 },
                                (_, i) => {
                                    const v = lettres
                                        .filter((x) => x.length > i)
                                        .map((x) => x[i]);
                                    return v.length
                                        ? `${milieu(v)}/${Math.max(...v)}`
                                        : '-';
                                }
                            ).join(' ')}`
                        );
                        lignes.push(
                            `   la touche la plus lente de chaque mot : ${l
                                .map((t) => String(t['touche']))
                                .sort()
                                .join(' ; ')}`
                        );
                    }
                announce(`Entendus frein ${frein}`, lignes.join('\n'), 2);
            }
            announce(
                'Mots',
                `${[...reponses].map(([mot, r]) => `« ${mot} » ${[...r].join(' / ')}`).join(' ; ')}\n${freins.join('\n')}`,
                2
            );
        } finally {
            for (const [la, texte] of anciens)
                if (texte === null) rmSync(la, { force: true });
                else writeFileSync(la, texte);
            announce('Ratés', rates.join('\n') || 'aucun', 2);
            announce(
                'Machine',
                `${Math.round((Date.now() - started) / 1000)} s en tout ; ${rates.length} ratés`,
                1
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
        expect(rates).toEqual([]);
    });
});
