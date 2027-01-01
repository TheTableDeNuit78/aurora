import { spawn, spawnSync } from 'node:child_process';
import {
    cpSync,
    createReadStream,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    statSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { basename, extname, join, sep } from 'node:path';
import { expect, test, workspaceRoot } from './electron-test-fixtures';

// UNE MESURE JETABLE, jamais commitée (la 5, 1er janv. 2027) : les gestes de tous les jours au téléphone, chez GitHub. Le lanceur vient de
// la 6 (f6-tel-profil-boite). Rien ne se juge ici : des chiffres, écrits sur la page du run (« ::notice »), le seul chemin de retour.
const QUOI = /^f5-tel-profil-(\w+)\./.exec(basename(__filename))?.[1] ?? '';
const TREES = join(workspaceRoot, 'dist/f5-telephone');
const BUILT = join(workspaceRoot, 'dist/apps/web');
const PLAYWRIGHT = join(workspaceRoot, 'node_modules/@playwright/test/cli.js');
const PORT = 4387;
const LAST_START_MS = 22 * 60_000;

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
            '[\\\\/]f5-tel-gestes\\.e2e\\.ts$',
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
            ms: 11 * 60_000,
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

test.describe('Les gestes de tous les jours au téléphone', () => {
    test(QUOI ? `profil ${QUOI}` : 'quotidien', async () => {
        test.setTimeout(44 * 60_000);
        const started = Date.now();
        const kept = join(TREES, 'electron');
        const rates: string[] = [];
        let server: Server | null = null;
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
                    env: {
                        ...process.env,
                        NX_DAEMON: 'false',
                        // les fonctions gardent leur nom : le profil les lit
                        ...(QUOI ? { NG_BUILD_MANGLE: 'false' } : {}),
                    },
                    ms: 12 * 60_000,
                }
            );
            expect(bati.code, bati.text.slice(-1500)).toBe(0);
            cpSync(BUILT, join(TREES, 'app'), { recursive: true });
            server = await serve(join(TREES, 'app'));

            if (QUOI) {
                // Une chaîne ne s'ouvre qu'une fois par page : la trace et le profil ont chacun la leur.
                const dits = new Map<string, string[]>();
                for (const outil of QUOI === 'chaine'
                    ? ['trace', 'profil']
                    : ['tout']) {
                    const nom = `profil-${outil}`;
                    const lu = await jouer(nom, {
                        SONDE_QUOI: QUOI,
                        SONDE_OUTIL: outil,
                        SONDE_BATI: join(TREES, 'app'),
                        SONDE_MODE: 'reduit',
                        SONDE_FREIN: '4',
                        SONDE_TOURS: '3',
                    });
                    if (lu.rate) rates.push(...lu.rate.split('\n'));
                    const f = join(TREES, 'passages', nom, 'lignes.json');
                    if (!existsSync(f)) continue;
                    for (const [geste, lignes] of Object.entries(
                        JSON.parse(readFileSync(f, 'utf8')) as Record<
                            string,
                            string[]
                        >
                    ))
                        dits.set(geste, [
                            ...(dits.get(geste) ?? []),
                            ...lignes,
                        ]);
                }
                for (const [geste, lignes] of dits)
                    announce(
                        `Profil ${geste}`,
                        lignes.map((l) => l.slice(0, 118)).join('\n'),
                        4
                    );
                expect(rates).toEqual([]);
                return;
            }
            const tous: Record<string, unknown>[] = [];
            const freins: string[] = [];
            let passages = 0;
            // Un frein de 4, comme les plafonds ; puis de 2, plus près de ce que les fiches disent de son A55 (P3).
            for (const frein of ['4', '2'])
                for (let n = 1; n <= (frein === '4' ? 3 : 2); n++)
                    for (const mode of ['normal', 'reduit']) {
                        if (Date.now() - started > LAST_START_MS) break;
                        const lu = await jouer(`${frein}-${mode}-${n}`, {
                            SONDE_MODE: mode,
                            SONDE_TOURS: '3',
                            SONDE_FREIN: frein,
                        });
                        passages++;
                        freins.push(
                            `${frein} ${mode} ${n} : ${lu.frein} (${lu.boucle} ms, libre ${lu.libre})`
                        );
                        if (lu.rate) rates.push(...lu.rate.split('\n'));
                        tous.push(
                            ...lu.temps
                                .filter(
                                    (t) => typeof t['contenu'] === 'number'
                                )
                                .map((t) => ({ ...t, frein }))
                        );
                    }
            const gestes = [...new Set(tous.map((t) => String(t['geste'])))];
            const MESURES = ['contenu', 'complet', 'reponse', 'trou'];
            for (const frein of ['4', '2']) {
                const lignes = [
                    'ms depuis le doigt levé ; milieu (du plus court au plus long, combien) ; « 1re » : la première fois de la page',
                ];
                for (const geste of gestes)
                    for (const mode of ['normal', 'reduit'])
                        for (const fois of ['1re', 'ensuite']) {
                            const l = tous.filter(
                                (t) =>
                                    t['frein'] === frein &&
                                    t['geste'] === geste &&
                                    t['mode'] === mode &&
                                    (t['tour'] === 1) === (fois === '1re')
                            );
                            if (!l.length) continue;
                            lignes.push(
                                `${geste} ${mode} ${fois} : ${MESURES.map(
                                    (m) => {
                                        const v = l
                                            .map((t) => t[m])
                                            .filter(
                                                (x): x is number =>
                                                    typeof x === 'number'
                                            );
                                        return v.length
                                            ? `${m} ${milieu(v)} (${Math.min(...v)} à ${Math.max(...v)}, ${v.length})`
                                            : `${m} rien`;
                                    }
                                ).join(' ; ')}`
                            );
                        }
                announce(`Quotidien frein ${frein}`, lignes.join('\n'), 3);
            }
            announce(
                'Freins',
                `${passages} passages\n${freins.join('\n')}`,
                1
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
                'Machine quotidien',
                `${Math.round((Date.now() - started) / 1000)} s en tout ; ${rates.length} ratés`,
                1
            );
            server?.closeAllConnections();
            server?.close();
            if (existsSync(kept)) {
                rmSync(BUILT, { force: true, recursive: true });
                cpSync(kept, BUILT, { recursive: true });
            }
        }
        expect(rates).toEqual([]);
    });
});
