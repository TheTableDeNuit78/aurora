// LE RELEVÉ WEB (la 2, 22 déc. 2026) : quatre façons de jouer les e2e web, comparées sur la même machine et les mêmes fichiers.
//
//   node .github/scripts/aurora-releve-web.mjs repartir <temps.json>     → « web=[…] », 10 tranches selon les temps du dernier run
//   TRANCHE='{…}' node .github/scripts/aurora-releve-web.mjs jouer       une tranche : l'app bâtie une fois, un tour à blanc, puis
//                                                                        3 tours des 4 bras, dans un ordre qui change
// Les bras (chacun comme le job web du run entier — 1 essai à la fois, sans reprise —, à une chose près) :
//   dev       tel quel : le serveur de développement ;
//   statique  l'app construite, servie par un serveur de fichiers (3O-C530-E-SERVE-STATIC-F4) ;
//   trace     dev, plus une trace légère gardée à la 1re chute (3O-TRACES-1RE-CHUTE-MESURE-BIS-F2) ;
//   deux      dev, deux essais à la fois.
// Une machine ne se compare qu'à elle-même : d'une machine de GitHub à l'autre, le même travail varie de moitié.
// Les résultats sont dits en annotations (lisibles sans connexion) : « temps » et « couleurs » pour l'œil, « json 1/2 », « json 2/2 »…
// pour lire-releve-web.cjs. GitHub coupe chaque annotation à 4 096 OCTETS et n'en garde que 10 du même genre par étape (vu au run n° 48 :
// le JSON coupé ne se lisait plus) : tout part en morceaux de 3 800 octets, le JSON compressé (une lettre changée se voit : gzip a sa somme).
// L'app construite en panne au tour à blanc : son bras seul s'arrête, les trois autres se mesurent.
// Codes : 0 mesuré (un rouge est un résultat, pas une panne) ; 2 une panne (pas bâti, un tour pas joué).
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { lireTemps, lister, partager, SUITES } from './aurora-tranche-e2e.mjs';

export const TRANCHES = 10;
// « Releve web deux » (25 déc. 2026, #3021) : l'app construite seule, un essai à la fois contre deux
const DEUX = process.env.AURORA_RELEVE_WEB === 'deux';
export const BRAS = DEUX ? ['statique', 'statiqueDeux'] : ['dev', 'statique', 'trace', 'deux'];
// chaque bras passe une fois au plus à chaque rang : la machine qui chauffe ou ralentit ne sert pas toujours le même
export const TOURS = DEUX ? [['statique', 'statiqueDeux'], ['statiqueDeux', 'statique'], ['statique', 'statiqueDeux']] : [
    ['dev', 'statique', 'trace', 'deux'],
    ['deux', 'trace', 'statique', 'dev'],
    ['statique', 'dev', 'deux', 'trace'],
];
const DIST = 'dist/apps/web-e2e-statique';
const PORT_STATIQUE = '4300';

/** Les tranches du relevé ; refuse un partage qui perd ou double un fichier. */
export function repartir(racine, temps) {
    const fichiers = lister(racine, SUITES.web.dossier);
    const { tranches } = partager(fichiers, TRANCHES, temps);
    if (tranches.flatMap((t) => t.fichiers).sort().join('\n') !== fichiers.map((f) => f.nom).join('\n')) throw new Error('le partage perd ou double un fichier');
    return tranches.map((t, i) => ({ n: i + 1, nom: `${i + 1}/${TRANCHES}`, fichiers: t.fichiers.map((f) => `src/${f}`).join(' ') }));
}

/**
 * Où un essai rouge est tombé, de la ligne qui a raté à celle de l'essai qui l'a appelée : « l. 99 < l. 122 », « support/x.ts:12 < l. 281 » ; '' si
 * Playwright ne le dit pas (un délai dépassé sans attente en cours). Dans l'app PC, electron-test-fixtures.ts est décalé de 12 lignes par le chronomètre.
 */
export function lignesDe(r, fichier) {
    const pour = (f, l) => {
        const nom = String(f).replaceAll('\\', '/').split('/src/').at(-1);
        return nom === fichier ? `l. ${l}` : `${nom}:${l}`;
    };
    for (const e of [r?.error, ...(r?.errors ?? [])].filter(Boolean)) {
        const pile = [...String(e.stack ?? '').matchAll(/^\s+at (?:.*\()?(.+\.[cm]?[jt]s):(\d+):\d+\)?$/gm)].filter(([, f]) => !/node_modules|^node:/.test(f)).map(([, f, l]) => pour(f, l));
        const vues = pile.length ? pile : e.location ? [pour(e.location.file, e.location.line)] : [];
        // la première et les deux dernières : ce qui a raté, et d'où l'essai l'a appelé
        if (vues.length) return (vues.length > 3 ? [vues[0], '…', ...vues.slice(-2)] : vues).join(' < ');
    }
    return '';
}

/** Un results.json de Playwright : la couleur et la durée de chaque essai (le dernier passage ; ici, il n'y en a qu'un). */
export function lire(json) {
    const essais = {};
    const voir = (s, parents) => {
        const noms = s.title && s.title !== s.file ? [...parents, s.title] : parents;
        for (const spec of s.specs ?? [])
            for (const t of spec.tests) {
                const r = t.results.at(-1);
                const couleur = { passed: 'vert', skipped: 'sauté' }[r?.status] ?? (r ? 'rouge' : 'pas joué');
                const ou = couleur === 'rouge' ? lignesDe(r, spec.file.replaceAll('\\', '/')) : '';
                const dit = couleur === 'rouge' ? (ou ? `${ou} — ` : '') + String(r.error?.message ?? r.status).replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((l) => l.trim()).slice(0, 10).join(' | ').slice(0, 700) : '';
                essais[`${spec.file.replaceAll('\\', '/')}:${spec.line} ${[...noms, spec.title].join(' › ')}`] = { couleur, ms: r?.duration ?? 0, delai: r?.status === 'timedOut', dit };
            }
        for (const enfant of s.suites ?? []) voir(enfant, noms);
    };
    for (const s of json.suites ?? []) voir(s, []);
    return essais;
}

/** Le bilan d'un tour, compté. */
export function compter(essais) {
    const l = Object.values(essais);
    const de = (c) => l.filter((e) => e.couleur === c).length;
    return { essais: Math.round(l.reduce((a, e) => a + e.ms, 0) / 1000), verts: de('vert'), rouges: de('rouge'), sautes: de('sauté'), pasJoues: de('pas joué'), delais: l.filter((e) => e.delai).length };
}

/** Les essais qui n'ont pas la même couleur à tous les tours de tous les bras : { essai, vus: { dev: [vert, vert, vert], … }, dits: { bras: sa 1re erreur } }. */
export function changeants(tours) {
    const noms = [...new Set(tours.flatMap((t) => Object.keys(t.detail)))].sort();
    return noms
        .map((essai) => {
            const vus = Object.fromEntries(BRAS.map((b) => [b, tours.filter((t) => t.bras === b).map((t) => t.detail[essai]?.couleur ?? 'absent')]));
            const dits = Object.fromEntries(BRAS.map((b) => [b, tours.find((t) => t.bras === b && t.detail[essai]?.dit)?.detail[essai].dit]).filter(([, dit]) => dit));
            return { essai, vus, dits };
        })
        .filter(({ vus }) => new Set(Object.values(vus).flat()).size > 1 || Object.values(vus).flat().includes('rouge'));
}

/** La config d'un bras, écrite à côté de celle de l'app sur la machine (ses chemins relatifs restent justes), jamais commitée. */
export const CONFIG = `import base from './playwright.config';
const bras = process.env['AURORA_BRAS'];
const serveurs = Array.isArray(base.webServer) ? base.webServer : [];
const [app, ...autres] = serveurs;
if (!app || autres.length < 4) throw new Error('releve-web : le serveur de l\\'app et ses voisins attendus');
const construite = bras === 'statique' || bras === 'statiqueDeux';
if (construite && !/serve-static/.test(String(app.command))) throw new Error('releve-web : le 1er serveur n\\'est pas serve-static (' + app.command + ')');
export default {
    ...base,
    use: {
        ...base.use,
        ...(bras === 'trace' ? { trace: { mode: 'retain-on-first-failure' as const, snapshots: false, screenshots: false, sources: true } } : {}),
    },
    webServer:
        construite
            ? [{ ...app, command: 'pnpm nx run web:serve-static --port=${PORT_STATIQUE} --buildTarget= --watch=false --staticFilePath=${DIST}/browser' }, ...autres]
            : serveurs,
};
`;

/**
 * L'app construite garde l'adresse d'environment.prod.ts ; les e2e simulent celle d'environment.ts : la seconde à la place de la
 * première dans les .js. L'app n'a plus de service worker (534a9c1756) ; s'il en revenait un, il servirait les .js d'avant : refusé.
 */
export function poserAdresse(racine, browser) {
    const adresse = (f) => {
        const m = /BACKEND_URL:\s*'([^']+)'/.exec(readFileSync(path.join(racine, 'apps/web/src/environments', f), 'utf8'));
        if (!m) throw new Error(`${f} : BACKEND_URL introuvable`);
        return m[1];
    };
    const [prod, dev] = [adresse('environment.prod.ts'), adresse('environment.ts')];
    if (prod === dev) throw new Error(`une seule adresse : ${prod}`);
    if (existsSync(path.join(browser, 'ngsw.json'))) throw new Error("ngsw.json : l'app construite a de nouveau un service worker, ses empreintes ne suivraient pas");
    let neufs = 0;
    for (const f of readdirSync(browser, { recursive: true }).map(String).filter((x) => x.endsWith('.js'))) {
        const t = readFileSync(path.join(browser, f), 'utf8');
        if (!t.includes(prod)) continue;
        writeFileSync(path.join(browser, f), t.replaceAll(prod, dev));
        neufs++;
    }
    if (!neufs) throw new Error(`aucun .js ne porte ${prod}`);
    return neufs;
}

/** Ce qu'un bras change à l'environnement. Sans BASE_URL, les faux serveurs n'autorisent que localhost:4200 (provider-target-route.ts:8). */
export function envDuBras(bras) {
    return bras === 'statique' || bras === 'statiqueDeux' ? { IPTVNATOR_E2E_STATIC_PWA: '1', IPTVNATOR_E2E_STATIC_PORT: PORT_STATIQUE, BASE_URL: `http://localhost:${PORT_STATIQUE}` } : {};
}

export const OCTETS = 3800;
export const NOTES_PAR_ETAPE = 10;
const octets = (t) => Buffer.byteLength(t);
const couper = (t, max) => {
    let r = '';
    let n = 0;
    for (const c of t) {
        n += octets(c);
        if (n > max) return `${r}…`;
        r += c;
    }
    return r;
};

/** Les annotations d'une tranche mesurée : [{ titre, texte }], 10 au plus, chacune sous la coupure de GitHub. */
export function annotationsDe(nom, releve) {
    const { fichiers, construction, tours, change } = releve;
    const temps = [
        `${fichiers} fichiers ; construction de l'app : ${construction} s`,
        ...tours.map((t) => `tour ${t.tour} ${t.bras} : ${t.mur} s de bout en bout, ${t.essais} s d'essais, ${t.verts} verts, ${t.rouges} rouges (${t.delais} hors délai), ${t.sautes} sautés`),
        ...(releve.panne ? [`STATIQUE EN PANNE : ${releve.panne}`] : []),
    ].join('\n');
    const base64 = gzipSync(JSON.stringify(releve)).toString('base64');
    const json = base64.match(new RegExp(`.{1,${OCTETS}}`, 'g'));
    const place = NOTES_PAR_ETAPE - 1 - json.length;
    if (place < (change.length ? 1 : 0)) throw new Error(`le relevé (${json.length} morceaux) ne tient pas dans les ${NOTES_PAR_ETAPE} annotations d'une étape`);
    // les rouges d'abord : ce qui ne tient pas se dit, et reste entier dans le JSON
    const rouge = (c) => Object.values(c.vus).flat().includes('rouge');
    const lignes = [...change.filter(rouge), ...change.filter((c) => !rouge(c))].map(({ essai, vus, dits }) =>
        couper(`${essai} — ${BRAS.map((b) => `${b} ${vus[b].join('/')}`).join(' ; ')}${Object.entries(dits).map(([b, dit]) => ` — ${b} : ${dit}`).join('')}`, 1200)
    );
    const pages = [];
    let dites = 0;
    for (const l of lignes) {
        // 60 octets de reste : la ligne « et N autres » de la dernière page
        if (pages.length && octets(pages.at(-1)) + 1 + octets(l) <= OCTETS - 60) pages[pages.length - 1] += `\n${l}`;
        else if (pages.length < place) pages.push(l);
        else break;
        dites++;
    }
    if (dites < lignes.length) pages[pages.length - 1] += `\net ${lignes.length - dites} autres, dans le JSON`;
    const titre = `Releve web ${nom}`;
    return [
        { titre: `${titre} : temps`, texte: couper(temps, OCTETS) },
        ...json.map((texte, i) => ({ titre: `${titre} : json ${i + 1}/${json.length}`, texte })),
        ...pages.map((texte, i) => ({ titre: `${titre} : couleurs ${i + 1}/${pages.length}`, texte })),
    ];
}

// ——— ce qui tourne sur la machine
const propre = (t) => t.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const annoter = (genre, titre, texte) => console.log(`::${genre} title=${propre(titre).replace(/:/g, '%3A').replace(/,/g, '%2C')}::${propre(couper(texte, OCTETS))}`);
let tmp;
function lancer(titre, commande, args, options = {}) {
    tmp ??= mkdtempSync(path.join(process.env.RUNNER_TEMP || tmpdir(), 'releve-'));
    const f = path.join(tmp, `${titre.replace(/\W+/g, '-')}.txt`);
    const fd = openSync(f, 'w');
    const t0 = Date.now();
    const r = spawnSync(commande, args, { timeout: 30 * 60_000, ...options, stdio: ['ignore', fd, fd] });
    closeSync(fd);
    const s = Math.round((Date.now() - t0) / 1000);
    const texte = readFileSync(f, 'utf8');
    console.log(`::group::${titre} (code ${r.status}, ${s} s)\n${texte}\n::endgroup::`);
    return { code: r.status, s, texte: texte.replace(/\x1b\[[0-9;]*m/g, '') };
}
function tour(bras, fichiers, titre) {
    const json = path.join(tmp, `${titre.replace(/\W+/g, '-')}.json`);
    const env = { ...process.env, AURORA_BRAS: bras, PLAYWRIGHT_JSON_OUTPUT_FILE: json, ...envDuBras(bras) };
    const args = [path.resolve('node_modules/@playwright/test/cli.js'), 'test', '--config=playwright.releve.config.ts', '--project=chromium', '--retries=0', `--workers=${bras === 'deux' || bras === 'statiqueDeux' ? 2 : 1}`, '--reporter=list,json', ...fichiers];
    const r = lancer(titre, process.execPath, args, { cwd: 'apps/web-e2e', env });
    const detail = existsSync(json) ? lire(JSON.parse(readFileSync(json, 'utf8'))) : {};
    const c = compter(detail);
    if (!c.verts) throw new Error(`${titre} : aucun essai vert (code ${r.code}) — ${Object.entries(detail).filter(([, e]) => e.dit).slice(0, 3).map(([essai, e]) => `${essai} : ${e.dit}`).join('\n') || r.texte.split('\n').filter((l) => /error/i.test(l)).slice(0, 4).join(' | ').slice(0, 600)}`);
    return { bras, mur: r.s, ...c, detail };
}

function jouer(tranche) {
    const fichiers = tranche.fichiers.split(' ').filter(Boolean);
    if (!fichiers.length) throw new Error('la tranche ne nomme aucun fichier');
    writeFileSync('apps/web-e2e/playwright.releve.config.ts', CONFIG);
    const b = lancer('construction', `pnpm exec nx run web:build:pwa --outputPath=${DIST} --excludeTaskDependencies --skip-nx-cache --output-style=static`, [], { shell: true });
    if (b.code !== 0) throw new Error(`l'app ne se bâtit pas (code ${b.code}) : ${b.texte.split('\n').filter((l) => /error/i.test(l)).slice(0, 4).join(' | ')}`);
    poserAdresse('.', path.join(DIST, 'browser'));
    // deux tours à blanc, jetés : le navigateur, le disque et les deux serveurs froids ne se comptent pas au 1er bras ; une panne de
    // l'app construite se voit ici, avant les mesures
    if (!DEUX) tour('dev', fichiers.slice(0, 1), 'a blanc dev');
    let panne = null;
    try {
        tour('statique', fichiers.slice(0, 1), 'a blanc statique');
    } catch (e) {
        if (DEUX) throw e;
        panne = e.message;
        annoter('error', 'Releve web : STATIQUE EN PANNE', panne);
    }
    const tours = [];
    TOURS.forEach((ordre, i) => {
        for (const bras of ordre.filter((b) => !panne || b !== 'statique')) tours.push({ tour: i + 1, ...tour(bras, fichiers, `tour ${i + 1} ${bras}`) });
    });
    const change = changeants(tours);
    const court = tours.map(({ detail, ...t }) => t);
    const releve = { n: tranche.n, fichiers: fichiers.length, construction: b.s, panne, tours: court, change };
    for (const { titre, texte } of annotationsDe(tranche.nom, releve)) annoter('notice', titre, texte);
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [geste, temps] = process.argv.slice(2);
    try {
        if (geste === 'repartir') console.log(`web=${JSON.stringify(repartir(process.cwd(), lireTemps(temps, 'web')))}`);
        else if (geste === 'jouer') jouer(JSON.parse(process.env.TRANCHE ?? '{}'));
        else throw new Error('usage : repartir <temps.json> | jouer (TRANCHE)');
    } catch (e) {
        // « repartir » écrit dans GITHUB_OUTPUT : son erreur ne va pas sur la sortie
        if (geste === 'repartir') console.error(e.message);
        else annoter('error', 'Releve web : PANNE', e.message);
        process.exitCode = 2;
    }
}
