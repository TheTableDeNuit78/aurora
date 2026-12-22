// LE RELEVÉ WEB (la 2, 22 déc. 2026) : quatre façons de jouer les e2e web, comparées sur la même machine et les mêmes fichiers.
//
//   node .github/scripts/aurora-releve-web.mjs repartir <temps.json>     → « web=[…] », 8 tranches selon les temps du dernier run
//   TRANCHE='{…}' node .github/scripts/aurora-releve-web.mjs jouer       une tranche : l'app bâtie une fois, un tour à blanc, puis
//                                                                        3 tours des 4 bras, dans un ordre qui change
// Les bras (chacun comme le job web du run entier — 1 essai à la fois, sans reprise —, à une chose près) :
//   dev       tel quel : le serveur de développement ;
//   statique  l'app construite, servie par un serveur de fichiers (3O-C530-E-SERVE-STATIC-F4) ;
//   trace     dev, plus une trace légère gardée à la 1re chute (3O-TRACES-1RE-CHUTE-MESURE-BIS-F2) ;
//   deux      dev, deux essais à la fois.
// Une machine ne se compare qu'à elle-même : d'une machine de GitHub à l'autre, le même travail varie de moitié.
// Les résultats sont dits en annotations (lisibles sans connexion) : une pour l'œil, une en JSON pour lire-releve-web.cjs.
// Codes : 0 mesuré (un rouge est un résultat, pas une panne) ; 2 une panne (pas bâti, un tour pas joué).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { lireTemps, lister, partager, SUITES } from './aurora-tranche-e2e.mjs';

export const TRANCHES = 8;
export const BRAS = ['dev', 'statique', 'trace', 'deux'];
// chaque bras passe une fois au plus à chaque rang : la machine qui chauffe ou ralentit ne sert pas toujours le même
export const TOURS = [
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

/** Un results.json de Playwright : la couleur et la durée de chaque essai (le dernier passage ; ici, il n'y en a qu'un). */
export function lire(json) {
    const essais = {};
    const voir = (s, parents) => {
        const noms = s.title && s.title !== s.file ? [...parents, s.title] : parents;
        for (const spec of s.specs ?? [])
            for (const t of spec.tests) {
                const r = t.results.at(-1);
                const couleur = { passed: 'vert', skipped: 'sauté' }[r?.status] ?? (r ? 'rouge' : 'pas joué');
                const dit = couleur === 'rouge' ? String(r.error?.message ?? r.status).replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((l) => l.trim()).slice(0, 3).join(' | ').slice(0, 300) : '';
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

/** Les essais qui n'ont pas la même couleur à tous les tours de tous les bras : { essai, vus: { dev: 'vert vert vert', … }, dit }. */
export function changeants(tours) {
    const noms = [...new Set(tours.flatMap((t) => Object.keys(t.detail)))].sort();
    return noms
        .map((essai) => {
            const vus = Object.fromEntries(BRAS.map((b) => [b, tours.filter((t) => t.bras === b).map((t) => t.detail[essai]?.couleur ?? 'absent')]));
            const dit = tours.map((t) => t.detail[essai]).find((e) => e?.dit)?.dit ?? '';
            return { essai, vus, dit };
        })
        .filter(({ vus }) => new Set(Object.values(vus).flat()).size > 1 || Object.values(vus).flat().includes('rouge'));
}

/** La config d'un bras, écrite à côté de celle de l'app sur la machine (ses chemins relatifs restent justes), jamais commitée. */
export const CONFIG = `import base from './playwright.config';
const bras = process.env['AURORA_BRAS'];
const serveurs = Array.isArray(base.webServer) ? base.webServer : [];
const [app, ...autres] = serveurs;
if (!app || autres.length < 4) throw new Error('releve-web : le serveur de l\\'app et ses voisins attendus');
if (bras === 'statique' && !/serve-static/.test(String(app.command))) throw new Error('releve-web : le 1er serveur n\\'est pas serve-static (' + app.command + ')');
export default {
    ...base,
    use: {
        ...base.use,
        // l'app construite installe son service worker ; page.route ne voit pas ce qui passe par lui
        ...(bras === 'statique' ? { serviceWorkers: 'block' as const } : {}),
        ...(bras === 'trace' ? { trace: { mode: 'retain-on-first-failure' as const, snapshots: false, screenshots: false, sources: true } } : {}),
    },
    webServer:
        bras === 'statique'
            ? [{ ...app, command: 'pnpm nx run web:serve-static --port=${PORT_STATIQUE} --buildTarget= --watch=false --staticFilePath=${DIST}/browser' }, ...autres]
            : serveurs,
};
`;

/**
 * L'app construite garde l'adresse d'environment.prod.ts ; les e2e simulent celle d'environment.ts : la seconde à la place de la
 * première dans les .js, l'empreinte de chacun à jour dans ngsw.json (le même geste que statique/adresse-dev.cjs, au PC).
 */
export function poserAdresse(racine, browser) {
    const adresse = (f) => {
        const m = /BACKEND_URL:\s*'([^']+)'/.exec(readFileSync(path.join(racine, 'apps/web/src/environments', f), 'utf8'));
        if (!m) throw new Error(`${f} : BACKEND_URL introuvable`);
        return m[1];
    };
    const [prod, dev] = [adresse('environment.prod.ts'), adresse('environment.ts')];
    if (prod === dev) throw new Error(`une seule adresse : ${prod}`);
    const sha1 = (t) => createHash('sha1').update(t).digest('hex');
    const ngsw = JSON.parse(readFileSync(path.join(browser, 'ngsw.json'), 'utf8'));
    const neufs = [];
    for (const f of readdirSync(browser, { recursive: true }).map(String).filter((x) => x.endsWith('.js'))) {
        const t = readFileSync(path.join(browser, f), 'utf8');
        if (!t.includes(prod)) continue;
        const cle = `/${f.replaceAll('\\', '/')}`;
        const neuf = t.replaceAll(prod, dev);
        if (cle in (ngsw.hashTable ?? {})) {
            if (ngsw.hashTable[cle] !== sha1(t)) throw new Error(`${cle} : son empreinte n'est déjà plus la sienne`);
            ngsw.hashTable[cle] = sha1(neuf);
        } else if (!/ngsw-worker|safety-worker/.test(f)) throw new Error(`${cle} porte l'adresse sans être dans ngsw.json`);
        neufs.push([f, neuf]);
    }
    if (!neufs.length) throw new Error(`aucun .js ne porte ${prod}`);
    for (const [f, neuf] of neufs) writeFileSync(path.join(browser, f), neuf);
    writeFileSync(path.join(browser, 'ngsw.json'), JSON.stringify(ngsw, null, 2));
    return neufs.length;
}

// ——— ce qui tourne sur la machine
const propre = (t) => t.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const annoter = (genre, titre, texte) => console.log(`::${genre} title=${propre(titre).replace(/:/g, '%3A').replace(/,/g, '%2C')}::${propre(texte.slice(0, 30_000))}`);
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
    const env = { ...process.env, AURORA_BRAS: bras, PLAYWRIGHT_JSON_OUTPUT_FILE: json };
    if (bras === 'statique') Object.assign(env, { IPTVNATOR_E2E_STATIC_PWA: '1', IPTVNATOR_E2E_STATIC_PORT: PORT_STATIQUE });
    const args = [path.resolve('node_modules/@playwright/test/cli.js'), 'test', '--config=playwright.releve.config.ts', '--project=chromium', '--retries=0', `--workers=${bras === 'deux' ? 2 : 1}`, '--reporter=list,json', ...fichiers];
    const r = lancer(titre, process.execPath, args, { cwd: 'apps/web-e2e', env });
    const detail = existsSync(json) ? lire(JSON.parse(readFileSync(json, 'utf8'))) : {};
    const c = compter(detail);
    if (!c.verts) throw new Error(`${titre} : aucun essai vert (code ${r.code}) — ${r.texte.split('\n').filter((l) => /error/i.test(l)).slice(0, 4).join(' | ').slice(0, 600)}`);
    return { bras, mur: r.s, ...c, detail };
}

function jouer(tranche) {
    const fichiers = tranche.fichiers.split(' ').filter(Boolean);
    if (!fichiers.length) throw new Error('la tranche ne nomme aucun fichier');
    writeFileSync('apps/web-e2e/playwright.releve.config.ts', CONFIG);
    const b = lancer('construction', `pnpm exec nx run web:build:pwa --outputPath=${DIST} --excludeTaskDependencies --skip-nx-cache --output-style=static`, [], { shell: true });
    if (b.code !== 0) throw new Error(`l'app ne se bâtit pas (code ${b.code}) : ${b.texte.split('\n').filter((l) => /error/i.test(l)).slice(0, 4).join(' | ')}`);
    poserAdresse('.', path.join(DIST, 'browser'));
    // un tour à blanc, jeté : le navigateur et le disque froids ne se comptent pas au 1er bras
    tour('dev', fichiers.slice(0, 1), 'a blanc');
    const tours = [];
    TOURS.forEach((ordre, i) => {
        for (const bras of ordre) tours.push({ tour: i + 1, ...tour(bras, fichiers, `tour ${i + 1} ${bras}`) });
    });
    const change = changeants(tours);
    const court = tours.map(({ detail, ...t }) => t);
    const titre = `Releve web ${tranche.nom}`;
    annoter(
        'notice',
        `${titre} : temps`,
        [`${fichiers.length} fichiers ; construction de l'app : ${b.s} s`, ...court.map((t) => `tour ${t.tour} ${t.bras} : ${t.mur} s de bout en bout, ${t.essais} s d'essais, ${t.verts} verts, ${t.rouges} rouges (${t.delais} hors délai), ${t.sautes} sautés`)].join('\n')
    );
    if (change.length) annoter('notice', `${titre} : couleurs`, change.map(({ essai, vus, dit }) => `${essai} — ${BRAS.map((x) => `${x} ${vus[x].join('/')}`).join(' ; ')}${dit ? ` — ${dit}` : ''}`).join('\n'));
    const json = JSON.stringify({ n: tranche.n, fichiers: fichiers.length, construction: b.s, tours: court, change: change.map(({ essai, vus }) => ({ essai, vus })) });
    if (json.length > 30_000) throw new Error(`le JSON du relevé (${json.length} lettres) ne tient pas dans une annotation`);
    annoter('notice', `${titre} : json`, json);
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
