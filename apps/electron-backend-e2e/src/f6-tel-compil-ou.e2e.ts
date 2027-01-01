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
import { basename, extname, join, sep } from 'node:path';
import { expect, test, workspaceRoot } from './electron-test-fixtures';

// UNE MESURE JETABLE, jamais commitée (la 6, 1er janv. 2027) : au téléphone, la 1re chaîne, avec et sans le code préparé d’avance, chez GitHub. Le lanceur vient de
// la 5 (f5-tel-profil). Rien ne se juge ici : des chiffres, écrits sur la page du run (« ::notice »), le seul chemin de retour.
const QUOI = /^f6-tel-compil-(ou)\./.exec(basename(__filename))?.[1] ?? '';
const TREES = join(workspaceRoot, 'dist/f6-telephone-compil');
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

const INDICE = '//# allFunctionsCalledOnLoad\n';
/** Ce qui nomme les morceaux du lecteur et du Direct, minifiés ou pas. */
const MORCEAUX = ['live-player-phone-back', 'hlsManifestParsed', 'live-channel-tiles'];
const IMPORTE = /(?:from|import)\s*["']\.\/([\w-]+\.js)["']/g;

/** La même app, l'indice en tête des morceaux du lecteur et du Direct ; jamais sur un fichier du démarrage. Rend ce qui a été fait. */
function poserIndice(app: string): string {
    const page = readFileSync(join(app, 'index.html'), 'utf8');
    const depart = new Set<string>();
    const aVoir = [...page.matchAll(/["'/]([\w-]+\.js)["']/g)].map((m) => m[1]);
    while (aVoir.length) {
        const f = aVoir.pop() as string;
        if (depart.has(f) || !existsSync(join(app, f))) continue;
        depart.add(f);
        for (const m of readFileSync(join(app, f), 'utf8').matchAll(IMPORTE))
            aVoir.push(m[1]);
    }
    const dits: string[] = [`${depart.size} fichiers au démarrage`];
    let poses = 0;
    for (const f of readdirSync(app)) {
        if (!f.endsWith('.js')) continue;
        const texte = readFileSync(join(app, f), 'utf8');
        const vus = MORCEAUX.filter((m) => texte.includes(m));
        if (!vus.length) continue;
        const dit = `${f} (${Math.round(texte.length / 1024)} Ko : ${vus.join(', ')})`;
        if (depart.has(f)) {
            dits.push(`${dit} : AU DÉMARRAGE, laissé tel quel`);
            continue;
        }
        writeFileSync(join(app, f), INDICE + texte);
        poses++;
        dits.push(`${dit} : indice posé`);
    }
    return `${poses} posé(s) ; ${dits.join(' ; ')}`;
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
            '[\\\\/]f6-tel-compil-page\\.e2e\\.ts$',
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

test.describe('Au téléphone, la 1re chaîne contre les suivantes', () => {
    test(QUOI ? 'où passe le temps' : 'les temps', async () => {
        test.setTimeout(44 * 60_000);
        const started = Date.now();
        const kept = join(TREES, 'electron');
        const rates: string[] = [];
        let server = null as Server | null;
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
            for (const a of ['avant', 'indice'])
                cpSync(BUILT, join(TREES, a), { recursive: true });
            const pose2 = poserIndice(join(TREES, 'indice'));
            announce('Indice', pose2, 1);
            expect(pose2, pose2).not.toMatch(/^0 posé/);
            const servir = async (a: string) => {
                server?.closeAllConnections();
                await new Promise<void>((done) =>
                    server ? server.close(() => done()) : done()
                );
                server = await serve(join(TREES, a));
            };

            if (QUOI) {
                // La trace et le profil ont chacun leur page : la 1re chaîne y est vraiment la 1re.
                const dits = new Map<string, string[]>();
                for (const a of ['avant', 'indice', 'indice', 'avant']) {
                    const outil = 'trace';
                    await servir(a);
                    const nom = `profil-${a}-${dits.size}`;
                    const lu = await jouer(nom, {
                        SONDE_QUOI: QUOI,
                        SONDE_OUTIL: outil,
                        SONDE_BATI: join(TREES, a),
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
                        dits.set(`${a} ${geste} ${dits.size + 1}`, lignes);
                }
                for (const [geste, lignes] of dits)
                    announce(
                        `Trace ${geste}`,
                        lignes.map((l) => l.slice(0, 300)).join('\n'),
                        1
                    );
                expect(rates).toEqual([]);
                return;
            }
            const freins: string[] = [];
            const parFrein = new Map<string, Map<string, Record<string, number>[]>>();
            let passages = 0;
            // Un frein de 4, comme les plafonds ; puis de 2, plus près de son A55. Les deux apps à tour de rôle.
            for (let n = 0; n < 5; n++)
                for (const frein of ['4', '2'])
                    for (const a of n % 2 ? ['indice', 'avant'] : ['avant', 'indice']) {
                        if (Date.now() - started > LAST_START_MS) break;
                        await servir(a);
                        const lu = await jouer(`${frein}-${a}-${n}`, {
                            SONDE_MODE: 'reduit',
                            SONDE_TOURS: '3',
                            SONDE_FREIN: frein,
                        });
                        passages++;
                        const une = (tour: number) =>
                            Number(lu.temps.find((t) => t['tour'] === tour)?.['contenu'] ?? NaN);
                        freins.push(
                            `${frein} ${a} ${n + 1} : ${lu.frein} ; ${lu.temps[0]?.['repetitions'] ?? '?'} dessins d'avance finis ; 1re ${une(1)}, 2e ${une(2)}`
                        );
                        if (lu.rate) {
                            rates.push(...lu.rate.split('\n'));
                            continue;
                        }
                        const apps = parFrein.get(frein) ?? new Map<string, Record<string, number>[]>();
                        apps.set(a, [...(apps.get(a) ?? []), { n, un: une(1), deux: une(2) }]);
                        parFrein.set(frein, apps);
                    }
            const lignes = ['la 1re et la 2e chaîne d’une page, ms du doigt levé au contenu, sans animations ; milieu, puis l’écart de chaque tour (indice moins avant)'];
            for (const [frein, apps] of parFrein)
                for (const k of ['un', 'deux'] as const) {
                    const de = (a: string) => apps.get(a) ?? [];
                    const ecarts = de('avant').flatMap((x) => {
                        const y = de('indice').find((z) => z['n'] === x['n']);
                        return y ? [Math.round(y[k] - x[k])] : [];
                    });
                    const dit = (a: string) => `${milieu(de(a).map((x) => x[k]))} (${de(a).map((x) => x[k]).join(' ')})`;
                    lignes.push(
                        `FREIN ${frein} ${k === 'un' ? '1re' : '2e'} : avant ${dit('avant')} ; indice ${dit('indice')} ; écart ${milieu(ecarts)} [${ecarts.join(' ')}]`
                    );
                }
            announce('Chaînes', lignes.join('\n'), 1);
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
                'Machine',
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
