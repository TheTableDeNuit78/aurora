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

// ---------------------------------------------------------------------------
// UNE MESURE JETABLE, jamais commitée (la 6, 31 déc. 2026) : les trois gestes lents du téléphone (5-TEL-FILMS-CATEGORIE-123MS-F1,
// 5-TEL-DIRECT-CATEGORIES-141MS-F1, 5-TEL-FILMS-DEFILER-IMAGE-50MS-F1), chez GitHub. Le modèle : ab-telephone.e2e.ts (la 3). Cinq noms,
// une machine chacun :
//   f6-tel-profil-pastille, -categories, -defiler : l'app bâtie avec les noms de ses fonctions ; les temps, la trace, le profil ;
//   f6-tel-feuilles-categories, -defiler : la vraie app, le même geste avec chaque feuille de styles ajoutée, chacune son tour.
// Rien ne se juge ici : des chiffres et des lignes, écrits sur la page du run (« ::notice »), le seul chemin de retour.
// ---------------------------------------------------------------------------

const [, SORTE, QUOI] = /^f6-tel-(profil|feuilles|premiere)-([a-z]+)\d*\./.exec(
    basename(__filename)
) ?? ['', '', ''];
const TREES = join(workspaceRoot, 'dist/f6-telephone');
const BUILT = join(workspaceRoot, 'dist/apps/web');
const PLAYWRIGHT = join(workspaceRoot, 'node_modules/@playwright/test/cli.js');
const PORT = 4387;
const LAST_START_MS = 36 * 60_000;

const COLONNE = 'app-workspace-shell-context-sidebar';
const LIGNES = `${COLONNE} .category-item { content-visibility: auto !important; contain-intrinsic-size: auto 50px !important; }`;
const FEUILLES: Record<string, Record<string, string>> = {
    categories: {
        rien: '',
        // Les lignes hors de l'écran ne sont ni stylées, ni posées, ni peintes.
        lignes: LIGNES,
        // Le caché du tiroir n'est plus hérité par ses lignes : combien il coûte.
        heritage: `${COLONNE} .context-panel { visibility: visible !important; }`,
        // Caché en gardant son rendu, au lieu de « visibility ».
        panneau: `${COLONNE} { visibility: visible !important; transition-property: transform !important; }
            ${COLONNE}:not(.drawer-open) .context-panel { content-visibility: hidden !important; }`,
        deux: `${LIGNES} ${COLONNE} .context-panel { visibility: visible !important; }`,
    },
    defiler: {
        rien: '',
        flou: '*, *::before, *::after { backdrop-filter: none !important; }',
        fondu: 'app-grid-list *, app-grid-list *::before, app-grid-list *::after { transition: none !important; animation: none !important; }',
        ombres: 'app-grid-list *, .app-rail, .app-rail * { box-shadow: none !important; filter: none !important; }',
        tout: `*, *::before, *::after { backdrop-filter: none !important; }
            app-grid-list *, app-grid-list *::before, app-grid-list *::after { transition: none !important; animation: none !important; box-shadow: none !important; filter: none !important; }`,
    },
};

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
    lignes: string;
    temps: Record<string, unknown>[];
    frein: number | null;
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
            '[\\\\/]f6-tel-gestes\\.e2e\\.ts$',
        ],
        {
            cwd: join(workspaceRoot, 'apps/web-e2e'),
            env: cleanEnvironment({
                BASE_URL: `http://localhost:${PORT}`,
                SONDE_DOSSIER: join(workspaceRoot, 'tools/aurora-speed'),
                SONDE_FREIN: '4',
                SONDE_PASSAGES: '1',
                SONDE_SORTIE: folder,
                SONDE_BATI: join(TREES, 'app'),
                SONDE_QUOI: QUOI,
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
    const { temps, frein } = brut
        ? (JSON.parse(brut) as Pick<Lu, 'temps' | 'frein'>)
        : { temps: [], frein: null };
    return {
        lignes: lire('lignes.txt'),
        temps,
        frein,
        rate:
            code === 0
                ? null
                : `${nom} : code ${code} ; ${text.trim().slice(-900)}`,
    };
}

const milieu = (l: number[]) =>
    [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) / 2)];

test.describe('Les gestes lents du téléphone', () => {
    test(`${SORTE} : ${QUOI}`, async () => {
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
                        ...(SORTE === 'profil'
                            ? { NG_BUILD_MANGLE: 'false' }
                            : {}),
                    },
                    ms: 12 * 60_000,
                }
            );
            expect(bati.code, bati.text.slice(-1500)).toBe(0);
            cpSync(BUILT, join(TREES, 'app'), { recursive: true });
            server = await serve(join(TREES, 'app'));

            if (SORTE === 'premiere') {
                const tous: Record<string, unknown>[] = [];
                const freins: (number | null)[] = [];
                for (let fois = 0; fois < 2; fois++) {
                    if (Date.now() - started > 24 * 60_000) break;
                    const lu = await jouer(`premiere-${fois}`, {
                        SONDE_FAIRE: 'premiere',
                        SONDE_TOURS: '8',
                    });
                    freins.push(lu.frein);
                    if (lu.rate) rates.push(lu.rate);
                    tous.push(...lu.temps.map((t) => ({ ...t, fois })));
                }
                const lignes = [
                    `frein ${freins.join(', ')} ; la toute première ouverture, l'app rechargée à chaque fois ; ms, le milieu (le plus court à le plus long, combien)`,
                ];
                for (const mode of ['normal', 'reduit'])
                    for (const mesure of ['contenu', 'apresImage', 'complet', 'trou', 'perdu']) {
                        const de = (variante: string) =>
                            new Map(
                                tous
                                    .filter(
                                        (t) =>
                                            t['mode'] === mode &&
                                            t['variante'] === variante &&
                                            typeof t[mesure] === 'number'
                                    )
                                    .map((t) => [
                                        `${t['fois']}-${t['tour']}`,
                                        t[mesure] as number,
                                    ])
                            );
                        const avec = de('avec');
                        const sans = de('sans');
                        const ecarts = [...avec]
                            .filter(([cle]) => sans.has(cle))
                            .map(([cle, v]) => v - (sans.get(cle) as number));
                        const dit = (m: Map<string, number>) => {
                            const v = [...m.values()];
                            return v.length
                                ? `${milieu(v)} (${Math.min(...v)} à ${Math.max(...v)}, ${v.length})`
                                : 'rien';
                        };
                        lignes.push(
                            `${mode} ${mesure} : sans ${dit(sans)} ; avec ${dit(avec)} ; écart du milieu des paires ${ecarts.length ? milieu(ecarts) : 'rien'} (${ecarts.filter((e) => e < 0).length} plus bas sur ${ecarts.length})`
                        );
                    }
                announce(`Première ${QUOI}`, lignes.join('\n'), 4);
            } else if (SORTE === 'profil') {
                for (const mode of ['normal', 'reduit']) {
                    const lu = await jouer(mode, {
                        SONDE_FAIRE: 'profil',
                        SONDE_MODE: mode,
                        SONDE_TOURS: '4',
                    });
                    announce(
                        `Profil ${QUOI} ${mode}`,
                        `frein ${lu.frein}\n${lu.lignes || 'aucune ligne'}`,
                        mode === 'normal' ? 6 : 3
                    );
                    if (lu.rate) rates.push(lu.rate);
                }
            } else {
                const feuilles = Object.entries(FEUILLES[QUOI] ?? {});
                expect(feuilles.length).toBeGreaterThan(1);
                const tous: Record<string, unknown>[] = [];
                let tours = 0;
                for (; tours < 6; tours++) {
                    // Chaque tour part d'une autre feuille : aucune n'a toujours la même place.
                    for (let k = 0; k < feuilles.length; k++) {
                        if (Date.now() - started > LAST_START_MS) break;
                        const [nom, css] =
                            feuilles[(k + tours) % feuilles.length];
                        const lu = await jouer(`${nom}-${tours}`, {
                            SONDE_FAIRE: 'temps',
                            SONDE_FEUILLE: css,
                            SONDE_TOURS: '3',
                        });
                        if (lu.rate) rates.push(lu.rate);
                        else
                            tous.push(
                                ...lu.temps.map((t) => ({ ...t, feuille: nom }))
                            );
                    }
                    if (Date.now() - started > LAST_START_MS) break;
                }
                const lignes: string[] = [
                    `${tours} tour(s) entiers ; ms, le milieu (le plus court à le plus long, combien) ; « 1re » : la première fois de la page`,
                ];
                const gestes = [...new Set(tous.map((t) => String(t['geste'])))];
                const MESURES =
                    QUOI === 'defiler'
                        ? ['pireImage', 'tacheLongue', 'perdu', 'trou']
                        : ['contenu', 'apresImage', 'pose', 'trou'];
                for (const geste of gestes)
                    for (const mode of ['normal', 'reduit'])
                        for (const fois of ['1re', 'ensuite'])
                            for (const mesure of MESURES) {
                                lignes.push(
                                    `${geste} ${mode} ${fois} ${mesure} : ${feuilles
                                        .map(([nom]) => {
                                            const l = tous
                                                .filter(
                                                    (t) =>
                                                        t['feuille'] === nom &&
                                                        t['geste'] === geste &&
                                                        t['mode'] === mode &&
                                                        (t['tour'] === 1) ===
                                                            (fois === '1re') &&
                                                        typeof t[mesure] ===
                                                            'number'
                                                )
                                                .map((t) => t[mesure] as number);
                                            return l.length
                                                ? `${nom} ${milieu(l)} (${Math.min(...l)} à ${Math.max(...l)}, ${l.length})`
                                                : `${nom} rien`;
                                        })
                                        .join(' ; ')}`
                                );
                            }
                announce(`Feuilles ${QUOI}`, lignes.join('\n'), 8);
            }
        } finally {
            announce(
                `Machine ${SORTE} ${QUOI}`,
                `${Math.round((Date.now() - started) / 1000)} s en tout ; ratés : ${rates.join('\n') || 'aucun'}`,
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
