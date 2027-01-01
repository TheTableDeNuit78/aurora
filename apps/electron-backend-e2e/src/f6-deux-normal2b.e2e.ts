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

// UNE MESURE JETABLE, jamais commitée (la 6, 1er janv. 2027) : au téléphone, l'app d'avant un remède contre l'app d'après, chez GitHub.
// Le nom du fichier dit la sorte : f6-deux-reduit4, -reduit4b, -normal4, -normal4b, -reduit2, … (le mode, le frein, la 2e machine).
// f6-deux.json : pour l'app d'avant, les fichiers à remettre. Rien ne se juge ici : des chiffres, écrits sur la page du run (« ::notice »), le seul chemin de retour.
const SORTE = /^f6-deux-(\w+)\./.exec(basename(__filename))?.[1] ?? '';
const MODE = SORTE.startsWith('normal') ? 'normal' : 'reduit';
const FREIN = /\d/.exec(SORTE)?.[0] ?? '4';
const APPS = ['avant', 'apres'];
const PLAN = JSON.parse(
    readFileSync(join(__dirname, 'f6-deux.json'), 'utf8')
) as Record<string, string | null>;
const TREES = join(workspaceRoot, 'dist/f6-telephone-deux');
const BUILT = join(workspaceRoot, 'dist/apps/web');
const PLAYWRIGHT = join(workspaceRoot, 'node_modules/@playwright/test/cli.js');
const PORT = 4387;
/** Un tour entier prend six minutes : le dernier part au plus tard ici, la limite est à 44. */
const LAST_START_MS = 35 * 60_000;
const TOURS = 8;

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
    rang: number,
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
            '[\\\\/]f6-deux-page\\.e2e\\.ts$',
        ],
        {
            cwd: join(workspaceRoot, 'apps/web-e2e'),
            env: cleanEnvironment({
                BASE_URL: `http://localhost:${PORT + rang}`,
                SONDE_DOSSIER: join(workspaceRoot, 'tools/aurora-speed'),
                SONDE_FREIN: FREIN,
                SONDE_MODE: MODE,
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

const MESURES = ['contenu', 'complet', 'reponse', 'trou'];

/** Les fichiers de l'app tels que « avant » les avait ; rend ce qui remet ceux du commit. */
function goBack(files: Record<string, string | null>): () => void {
    const after = Object.keys(files).map((file) => {
        const path = join(workspaceRoot, file);
        return { content: existsSync(path) ? readFileSync(path) : null, path };
    });
    for (const [file, content] of Object.entries(files)) {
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

async function batir(): Promise<void> {
    const { code, text } = await run(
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
    expect(code, text.slice(-1500)).toBe(0);
}

const SIGNALS = join(
    workspaceRoot,
    'node_modules/@ngrx/signals/fesm2022/ngrx-signals.mjs'
);
const COPIED = "function getState(stateSource) {\n    const signals = stateSource[STATE_SOURCE];\n    return Reflect.ownKeys(stateSource[STATE_SOURCE]).reduce((state, key) => {\n        const value = signals[key]();\n        return {\n            ...state,\n            [key]: value,\n        };\n    }, {});\n}\n";
const FILLED = "function getState(stateSource) {\n    const signals = stateSource[STATE_SOURCE];\n    // IPTVnator patch: one object filled once. Copied again for every field, a\n    // store of n fields made n * n / 2 copies at each patchState.\n    const state = {};\n    for (const key of Reflect.ownKeys(signals)) {\n        state[key] = signals[key]();\n    }\n    return state;\n}\n";

/** La rustine, posée dans les paquets de cette machine jetable. */
function patchTheStore(): void {
    const library = readFileSync(SIGNALS, 'utf8').replace(/\r\n/g, '\n');
    expect(library.split(COPIED).length, 'getState a changé').toBe(2);
    writeFileSync(SIGNALS, library.replace(COPIED, () => FILLED));
}

/** Ce que l'app construite porte vraiment. */
function carries(app: string): { copie: boolean; journal: boolean } {
    const code = readdirSync(app)
        .filter((name) => name.endsWith('.js'))
        .map((name) => readFileSync(join(app, name), 'utf8'));
    return {
        copie: code.some((t) =>
            /Reflect\.ownKeys\([\w$]+\[[\w$]+\]\)\.reduce\(/.test(t)
        ),
        journal: code.some((t) => t.includes('ngDevMode')),
    };
}

test.describe('Au téléphone, deux apps sur les gestes de tous les jours', () => {
    test(`${SORTE} : ${APPS.join(' et ')}`, async () => {
        test.setTimeout(44 * 60_000);
        const started = Date.now();
        const kept = join(TREES, 'electron');
        const rates: string[] = [];
        const servers: Server[] = [];
        const passages: string[] = [];
        // geste → mesure → app → un tour par case, et dedans ses temps
        const lus = new Map<string, Map<string, number[][][]>>();
        let bati = 0;
        let tours = 0;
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
            for (const [rang, app] of APPS.entries()) {
                if (rang === 1) patchTheStore();
                const comeBack = goBack(rang === 0 ? PLAN : {});
                try {
                    await batir();
                    cpSync(BUILT, join(TREES, app), { recursive: true });
                    expect(carries(join(TREES, app)), app).toEqual({
                        copie: rang === 0,
                        journal: rang === 0,
                    });
                } finally {
                    comeBack();
                }
                servers.push(await serve(join(TREES, app), PORT + rang));
            }
            bati = Math.round((Date.now() - started) / 1000);

            for (; tours < TOURS; tours++) {
                if (Date.now() - started > LAST_START_MS) break;
                for (const sujet of ['tour', 'chaine'])
                    for (const k of [0, 1]) {
                        // Un tour sur deux, l'autre app passe la première.
                        const rang = (k + tours) % 2;
                        const de = Date.now();
                        const lu = await jouer(
                            `${sujet}-${APPS[rang]}-${tours}`,
                            rang,
                            { SONDE_SUJET: sujet, SONDE_TOURS: '3' }
                        );
                        passages.push(
                            `${tours + 1} ${sujet} ${APPS[rang]} : frein ${lu.frein} (${lu.boucle} ms, libre ${lu.libre}), ${Math.round((Date.now() - de) / 1000)} s${sujet === 'chaine' ? `, ${lu.temps[0]?.['repetitions'] ?? '?'} dessins d'avance` : ''}`
                        );
                        if (lu.rate)
                            rates.push(
                                ...lu.rate
                                    .split('\n')
                                    .map((r) => `${APPS[rang]} ; ${r}`)
                            );
                        // Le lecteur d'un film pas dessiné d'avance : la « 1re » chaîne serait une autre.
                        if (sujet === 'chaine' && lu.temps[0]?.['repetitions'] === 'pas finis') continue;
                        // Un frein perdu : ses temps ne comparent rien.
                        if (!lu.frein || lu.frein < Number(FREIN) * 0.7) continue;
                        for (const t of lu.temps)
                            for (const m of MESURES) {
                                const v = t[m];
                                if (typeof v !== 'number') continue;
                                const geste = String(t['geste']);
                                const mesures =
                                    lus.get(geste) ??
                                    new Map<string, number[][][]>();
                                lus.set(geste, mesures);
                                const apps = mesures.get(m) ?? [[], []];
                                mesures.set(m, apps);
                                (apps[rang][tours] ??= []).push(v);
                            }
                    }
            }

            const dire = (app: number[][]) =>
                Array.from({ length: tours }, (_, n) =>
                    (app[n] ?? []).map(Math.round).join(',') || '-'
                ).join('/');
            const lignes = [
                `${MODE}, frein ${FREIN}, ${tours} tour(s) ; ms depuis le doigt levé ; un tour entre deux « / » ; avant | apres`,
            ];
            for (const [geste, mesures] of lus)
                for (const [m, [avant, apres]] of mesures)
                    lignes.push(
                        `T ${geste} ${m} : ${dire(avant)} | ${dire(apres)}`
                    );
            announce(`Deux ${SORTE} temps`, lignes.join('\n'), 6);
        } finally {
            announce(
                `Deux ${SORTE} passages`,
                `${bati} s pour bâtir, ${Math.round((Date.now() - started) / 1000)} s en tout\n${passages.join('\n')}`,
                1
            );
            // Le même raté une seule fois : combien, et où il était la première.
            const sortes = new Map<string, string[]>();
            for (const r of rates) {
                const [quoi, ou = ''] = r.split(' | ');
                sortes.set(quoi, [...(sortes.get(quoi) ?? []), ou]);
            }
            announce(
                `Deux ${SORTE} ratés`,
                [...sortes]
                    .map(
                        ([quoi, ou]) =>
                            `${quoi} (${ou.length} fois) ; ${ou[0].slice(0, 300)}`
                    )
                    .join('\n') || 'aucun',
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
        // Un raté se dit, sans rougir la machine : le juge compte les tours qui restent.
        expect(lus.size).toBeGreaterThan(0);
    });
});
