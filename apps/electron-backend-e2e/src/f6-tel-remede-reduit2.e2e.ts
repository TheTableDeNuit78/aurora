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
import { basename, extname, join, sep } from 'node:path';
import { expect, test, workspaceRoot } from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// UNE MESURE JETABLE, jamais commitée (la 6, 1er janv. 2027) : ce que la boîte des catégories de Films laisse derrière elle au téléphone
// (5-TEL-FILMS-BOITE-CATEGORIES-177MS-F6 ; RESTES.md). Deux apps bâties, le même parcours avec et sans la boîte, à tour de rôle.
//   f6-tel-remede-normal et -normal2 : l'app d'avant contre le remède du curseur seul, avec animations ; -reduit et -reduit2 : sans. Six tours au plus.
// f6-restes.json : pour chaque app, les fichiers à remettre. Rien ne se juge ici : des chiffres et des lignes, sur la page du run.
// ---------------------------------------------------------------------------

const SORTE = /^f6-tel-remede-(\w+)\./.exec(basename(__filename))?.[1] ?? '';
const MODE = SORTE.startsWith('normal') ? 'normal' : 'reduit';
const APPS = ['avant', 'remede'];
const PLAN = JSON.parse(
    readFileSync(join(__dirname, 'f6-restes.json'), 'utf8')
) as Record<string, Record<string, string | null>>;
const TREES = join(workspaceRoot, 'dist/f6-telephone');
const BUILT = join(workspaceRoot, 'dist/apps/web');
const PLAYWRIGHT = join(workspaceRoot, 'node_modules/@playwright/test/cli.js');
const PORT = 4387;
/** Les temps d'abord ; les quatre traces partent au plus tard à la seconde limite. */
const LAST_TIMED_MS = 34 * 60_000;
const LAST_START_MS = 38 * 60_000;
/** Ici, des temps seulement : aucune trace. */
const SANS_TRACE: { rang: number; boite: string; nom: string }[] = [];
/** La plus longue image d'un défilement, telle que Chrome la raconte. */
interface Lente {
    duree: number;
    dit: string;
}

/** Les fichiers de l'app tels que ce côté les avait ; rend ce qui remet ceux du commit. */
function goBack(files: Record<string, string | null>): () => void {
    const after = Object.keys(files).map((file) => {
        const path = join(workspaceRoot, file);
        return { content: existsSync(path) ? readFileSync(path) : null, path };
    });
    for (const [file, content] of Object.entries(files)) {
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

interface Repos {
    demandes: string[];
    images: number;
    minuteries: number;
    refait: Record<string, number>;
}
interface Etat {
    feuilles: string[];
    morceaux: number;
    corps: string[];
    voiles: string[];
    animations: string[];
    actif: string;
    racine: string;
    repos: Repos;
}
interface Lu {
    temps: Record<string, unknown>[];
    etats: Record<string, Etat>;
    lignes: string[];
    frein: number | null;
    /** La boucle témoin, en ms : avant le frein, puis à la fin. */
    boucles: [number, number];
}

async function jouer(
    nom: string,
    rang: number,
    env: Record<string, string>
): Promise<{ lu: Lu | null; rate: string | null }> {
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
            '[\\\\/]f6-tel-restes\\.e2e\\.ts$',
        ],
        {
            cwd: join(workspaceRoot, 'apps/web-e2e'),
            env: cleanEnvironment({
                BASE_URL: `http://localhost:${PORT + rang}`,
                SONDE_DOSSIER: join(workspaceRoot, 'tools/aurora-speed'),
                SONDE_FREIN: '4',
                SONDE_PASSAGES: '1',
                SONDE_SORTIE: folder,
                SONDE_BATI: join(TREES, APPS[rang]),
                SONDE_MODE: MODE,
                // this test holds 3210 and 3211
                MOCK_PORT: '3410',
                XTREAM_MOCK_PORT: '3411',
                SOURCE_SYNC_PORT: '3412',
                WEB_BACKEND_PORT: '3463',
                STORAGE_BACKEND_PORT: '3464',
                AURORA_STORAGE_BACKEND_PORT: '3465',
                ...env,
            }),
            ms: 6 * 60_000,
        }
    );
    const f = join(folder, 'restes.json');
    const lu = existsSync(f)
        ? (JSON.parse(readFileSync(f, 'utf8')) as Lu)
        : null;
    // Le frein dit « perdu » : les boucles et les gestes disent si c'est lui, ou la boucle d'avant.
    const vu = lu
        ? `frein ${lu.frein}, boucles ${lu.boucles.join(' puis ')} ms, gestes ${lu.temps.map((t) => `${t['geste']} ${t['contenu']}`).join(', ')}`
        : text.trim().slice(-500);
    return { lu, rate: code === 0 ? null : `${nom} : code ${code} ; ${vu}` };
}

const milieu = (l: number[]) =>
    [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) / 2)];
/** Ce que l'une a de plus que l'autre, compté. */
function enPlus(a: string[], b: string[]): string[] {
    const reste = [...b];
    return a.filter((x) => {
        const k = reste.indexOf(x);
        if (k >= 0) reste.splice(k, 1);
        return k < 0;
    });
}
const MESURES = [
    'contenu',
    'pose',
    'pireImage',
    'TaskDuration',
];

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

test.describe('Ce que la boîte des catégories laisse', () => {
    test(`${SORTE} : ${APPS.join(' et ')}`, async () => {
        test.setTimeout(44 * 60_000);
        const started = Date.now();
        const kept = join(TREES, 'electron');
        const rates: string[] = [];
        const servers: Server[] = [];
        const duree: number[] = [];
        let bati = 0;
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
                const comeBack = goBack(PLAN[app]);
                try {
                    await batir();
                    cpSync(BUILT, join(TREES, app), { recursive: true });
                } finally {
                    comeBack();
                }
                servers.push(await serve(join(TREES, app), PORT + rang));
            }
            bati = Math.round((Date.now() - started) / 1000);

            const CAS = APPS.flatMap((app, rang) =>
                ['sans', 'avec'].map((boite) => ({
                    rang,
                    boite,
                    nom: `${app}-${boite}`,
                }))
            );
            const lus = new Map<string, Lu[]>(CAS.map(({ nom }) => [nom, []]));
            const freins: string[] = [];
            let tours = 0;
            for (; tours < 6; tours++) {
                if (Date.now() - started > LAST_TIMED_MS) break;
                // Chaque tour part d'un autre cas : aucun n'a toujours la même place.
                for (let k = 0; k < CAS.length; k++) {
                    const cas = CAS[(k + tours) % CAS.length];
                    const de = Date.now();
                    const { lu, rate } = await jouer(
                        `${cas.nom}-${tours}`,
                        cas.rang,
                        { SONDE_BOITE: cas.boite }
                    );
                    duree.push(Math.round((Date.now() - de) / 1000));
                    if (rate) rates.push(rate);
                    else if (lu) {
                        lus.get(cas.nom)?.push(lu);
                        freins.push(`${lu.frein} (${lu.boucles.join('>')})`);
                    }
                }
            }

            const gestes = [
                ...new Set(
                    [...lus.values()].flatMap((l) =>
                        l.flatMap((x) => x.temps.map((t) => String(t['geste'])))
                    )
                ),
            ];
            const lignes = [
                `${tours} tour(s), frein ${freins.join(' ')} ; le milieu (le plus court à le plus long) ; dans l'ordre : ${CAS.map(({ nom }) => nom).join(' | ')}`,
            ];
            for (const geste of gestes)
                for (const mesure of MESURES) {
                    // Ce que Chrome refait : pour les gestes qui montent, la page du run est courte.
                    if (
                        /^[A-Z]|^images$/.test(mesure) &&
                        !/^direct-|-defiler$|-remonter$/.test(geste)
                    )
                        continue;
                    const par = CAS.map(({ nom }) =>
                        (lus.get(nom) ?? [])
                            .flatMap((x) => x.temps)
                            .filter((t) => t['geste'] === geste)
                            .map((t) => t[mesure])
                            .filter((v): v is number => typeof v === 'number')
                    );
                    if (par.every((v) => !v.length)) continue;
                    lignes.push(
                        `${geste} ${mesure} : ${par.map((v) => (v.length ? `${milieu(v)} (${Math.min(...v)} à ${Math.max(...v)})` : '-')).join(' | ')}`
                    );
                }
            announce(`Remede ${SORTE} temps`, lignes.join('\n'), 3);

            const lentes: string[] = [];
            for (const geste of ['films-remonter', 'direct-defiler', 'direct-remonter', 'films-defiler'])
                for (const { nom } of CAS) {
                    const vues = (lus.get(nom) ?? [])
                        .flatMap((x) => x.temps)
                        .filter((t) => t['geste'] === geste)
                        .map((t) => t['lente'] as Lente | null | undefined);
                    const pires = vues
                        .filter((x): x is Lente => !!x)
                        .sort((a, b) => b.duree - a.duree);
                    lentes.push(
                        `${geste} ${nom}, une par tour, ms : ${vues.map((x) => x?.duree ?? '-').join(' ')}`,
                        ...pires.slice(0, 2).map((x) => `    ${x.dit}`)
                    );
                }
            announce(`Remede ${SORTE} lentes`, lentes.join('\n'), 3);

            // L'état de la page, au premier passage de chaque cas ; les chiffres, au milieu de tous.
            const dits: string[] = [];
            const moments = Object.keys(
                lus.get(CAS[0].nom)?.[0]?.etats ?? {}
            );
            for (const moment of moments) {
                dits.push(`=== ${moment}`);
                for (const { nom } of CAS) {
                    const tous = (lus.get(nom) ?? [])
                        .map((x) => x.etats[moment])
                        .filter(Boolean);
                    const e = tous[0];
                    if (!e) continue;
                    const m = (f: (x: Etat) => number) => milieu(tous.map(f));
                    dits.push(
                        `${nom} : ${m((x) => x.feuilles.length)} feuilles, ${m((x) => x.morceaux)} morceaux, ${m((x) => x.animations.length)} animation(s), ${m((x) => x.voiles.length)} sous les voiles ; 1 s au repos : ${m((x) => x.repos.images)} images et ${m((x) => x.repos.minuteries)} minuteries demandées, ${m((x) => x.repos.refait['RecalcStyleCount'])} styles, ${m((x) => x.repos.refait['LayoutCount'])} mises en page, ${m((x) => x.repos.refait['TaskDuration'])} ms de travail ; actif ${e.actif} ; racine ${e.racine}`,
                        ...e.repos.demandes
                            .slice(0, 4)
                            .map((d) => `    demande : ${d}`),
                        ...[...new Set(e.animations)]
                            .slice(0, 5)
                            .map((a) => `    animation : ${a}`)
                    );
                    const sans = lus.get(nom.replace('-avec', '-sans'))?.[0]
                        ?.etats[moment];
                    if (!nom.endsWith('-avec') || !sans) continue;
                    const comparees: [string, string[], string[]][] = [
                        ['feuille', e.feuilles, sans.feuilles],
                        ['corps', e.corps, sans.corps],
                        ['voile', e.voiles, sans.voiles],
                    ];
                    for (const [quoi, a, b] of comparees) {
                        const plus = enPlus(a, b);
                        const moins = enPlus(b, a);
                        if (plus.length)
                            dits.push(
                                `    + ${plus.length} ${quoi}(s) : ${plus.slice(0, 7).join(' ; ')}`
                            );
                        if (moins.length)
                            dits.push(
                                `    - ${moins.length} ${quoi}(s) : ${moins.slice(0, 7).join(' ; ')}`
                            );
                    }
                }
            }
            announce(`Remede ${SORTE} page`, dits.join('\n'), 1);

            // Le défilement du Direct, en trace : un passage par cas, ses temps ne comptent pas.
            const traces: string[] = [];
            for (const cas of SANS_TRACE) {
                if (Date.now() - started > LAST_START_MS) break;
                const { lu, rate } = await jouer(
                    `${cas.nom}-trace`,
                    cas.rang,
                    { SONDE_BOITE: cas.boite, SONDE_TRACE: '1' }
                );
                if (rate) rates.push(rate);
                // La place manque sur la page du run : le défilement, pas le retour.
                const de = lu?.lignes ?? [];
                const suite = de.findIndex((x) =>
                    x.startsWith('=== direct-remonter')
                );
                traces.push(
                    `##### ${cas.nom}`,
                    ...(suite < 0 ? de : de.slice(0, suite)).slice(0, 62)
                );
            }
            if (traces.length) announce(`Remede ${SORTE} trace`, traces.join('\n'), 2);
        } finally {
            announce(
                `Machine remede ${SORTE}`,
                `${bati} s pour bâtir, ${Math.round((Date.now() - started) / 1000)} s en tout ; un passage : ${duree.join(', ')} s ; ratés : ${rates.join('\n') || 'aucun'}`,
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
