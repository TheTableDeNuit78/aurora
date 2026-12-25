// LE RELEVÉ ELECTRON (la 2, 25 déc. 2026, 22:05 ; Hugo #3021 : « faut le faire ca », les pistes pour accélérer nos essais) : les e2e Electron joués
// un, deux ou trois à la fois, comparés sur la même machine et les mêmes fichiers ; et ce que coûte chaque lancement de l'app.
//
//   node .github/scripts/aurora-releve-electron.mjs repartir <temps.json> [court]    → « electron=[…] »
//       entier : les 10 tranches du run entier, 3 tours de « un » et « deux » ; court : 4 petites tranches, 2 tours de « un », « deux » et « trois »
//   TRANCHE='{…}' node .github/scripts/aurora-releve-electron.mjs jouer              une tranche, l'app déjà bâtie
// Chaque bras joue comme le job Electron du run entier — sans reprise —, à une chose près : le nombre d'essais à la fois. À plusieurs, chaque worker a
// SES faux serveurs (src/e2e-mock-ports.ts), comme au PC depuis le 12 déc. 2026 (notes/mesures-hooks/electron-e2e-2w.config.ts).
// Une machine ne se compare qu'à elle-même : d'une machine de GitHub à l'autre, le même travail varie de moitié.
// Les résultats partent en annotations (« temps », « json 1/2 »…, « couleurs »), lues par notes/…/pistes-vite/lire-releve-electron.cjs.
// Codes : 0 mesuré (un rouge est un résultat, pas une panne) ; 2 une panne.
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, freemem, tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { compter, lire, NOTES_PAR_ETAPE, OCTETS } from './aurora-releve-web.mjs';
import { lireTemps, lister, matrice, partager, SUITES } from './aurora-tranche-e2e.mjs';

export const WORKERS = { un: 1, deux: 2, trois: 3 };
// chaque bras passe à chaque rang : la machine qui chauffe ou ralentit ne sert pas toujours le même
export const TOURS = {
    entier: [['un', 'deux'], ['deux', 'un'], ['un', 'deux']],
    court: [['un', 'deux', 'trois'], ['trois', 'deux', 'un']],
};
export const COURTES = { sur: 20, prises: 4 };
const DOSSIER = 'apps/electron-backend-e2e';

/** Les tranches du relevé : celles du run entier, ou, « court », les 4 premières d'un partage en 20. */
export function repartir(racine, temps, court) {
    const sorte = court ? 'court' : 'entier';
    if (!court) return matrice(racine, 'electron', temps).map((t) => ({ ...t, sorte }));
    const { tranches } = partager(lister(racine, SUITES.electron.dossier), COURTES.sur, temps);
    return tranches.slice(0, COURTES.prises).map((t, i) => ({ n: i + 1, nom: `${i + 1}/${COURTES.prises}`, sorte, fichiers: t.fichiers.map((f) => `src/${f}`).join(' ') }));
}

/** La config d'un bras, écrite à côté de celle de l'app sur la machine (ses chemins relatifs restent justes), jamais commitée. */
export const CONFIG = `import base from './playwright.config';
import { mockPortStepVariable, workerMockPort } from './src/e2e-mock-ports';
const workers = Number(process.env['AURORA_BRAS_WORKERS']);
if (![1, 2, 3].includes(workers)) throw new Error('releve-electron : AURORA_BRAS_WORKERS');
const deBase = Array.isArray(base.webServer) ? base.webServer : [];
if (deBase.length !== 2) throw new Error('releve-electron : 2 faux serveurs attendus, ' + deBase.length);
if (workers > 1) process.env[mockPortStepVariable] = '100';
const [stalker, xtream] = deBase;
const serveur = (modele, port) => ({ ...modele, env: { ...(modele.env ?? {}), PORT: port }, url: 'http://localhost:' + port + '/health' });
const webServer =
    workers === 1
        ? deBase
        : Array.from({ length: workers }, (_, i) => {
              const ou = { [mockPortStepVariable]: '100', TEST_PARALLEL_INDEX: String(i) };
              return [serveur(stalker, workerMockPort('3210', ou)), serveur(xtream, workerMockPort('3211', ou))];
          }).flat();
export default { ...base, workers, webServer, fullyParallel: workers > 1 };
`;

/** Le chronomètre des lancements, posé dans les outils d'essai de la machine seule : chaque ouverture de l'app, jusqu'à ce qu'elle soit prête. */
export function chronometrer(texte) {
    const tete = 'export async function launchElectronApp(';
    if (texte.split(tete).length !== 2) throw new Error(`releve-electron : « ${tete} » attendu une fois dans electron-test-fixtures.ts`);
    const neuf = `export async function launchElectronApp(...a: Parameters<typeof launchElectronAppVrai>) {
    const debut = performance.now();
    try {
        return await launchElectronAppVrai(...a);
    } finally {
        const ou = process.env['AURORA_RELEVE_LANCEMENTS'];
        if (ou) (await import('node:fs')).appendFileSync(ou, Math.round(performance.now() - debut) + '\\n');
    }
}

async function launchElectronAppVrai(`;
    return texte.replace(tete, () => neuf);
}

/** Rien n'a joué, et c'est voulu : tous les essais de ces fichiers sont sautés (leur variable n'est pas là), sans un rouge ni un « pas joué ». */
export const toutSaute = (c, code) => code === 0 && c.sautes > 0 && !c.verts && !c.rouges && !c.pasJoues;

/**
 * Le tour à blanc : les deux premiers fichiers qui jouent vraiment. Les fichiers toujours sautés pèsent 0 et vont souvent à la même machine : deux d'entre
 * eux en tête, et la tranche 7 du run 51852897915 est tombée avant sa mesure. Une vraie panne passe telle quelle.
 */
export async function chauffer(fichiers, jouerDeux) {
    for (let i = 0; i < fichiers.length; i += 2) {
        try {
            return await jouerDeux(fichiers.slice(i, i + 2), i / 2 + 1);
        } catch (e) {
            if (!e.toutSaute) throw e;
        }
    }
    throw new Error('a blanc : tous les essais de la tranche sont sautés');
}

/** Les essais qui n'ont pas la même couleur à tous les tours de tous les bras, ou rouges. */
export function changeants(tours) {
    const bras = [...new Set(tours.map((t) => t.bras))];
    return [...new Set(tours.flatMap((t) => Object.keys(t.detail)))]
        .sort()
        .map((essai) => {
            const vus = Object.fromEntries(bras.map((b) => [b, tours.filter((t) => t.bras === b).map((t) => t.detail[essai]?.couleur ?? 'absent')]));
            const dits = Object.fromEntries(bras.map((b) => [b, tours.find((t) => t.bras === b && t.detail[essai]?.dit)?.detail[essai].dit]).filter(([, dit]) => dit));
            return { essai, vus, dits };
        })
        .filter(({ vus }) => new Set(Object.values(vus).flat()).size > 1 || Object.values(vus).flat().some((c) => c === 'rouge' || c === 'pas joué' || c === 'absent'));
}

const mediane = (l) => (l.length ? [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)] : 0);
const octets = (t) => Buffer.byteLength(t);
const couper = (t, max) => {
    let [r, n] = ['', 0];
    for (const c of t) {
        n += octets(c);
        if (n > max) return `${r}…`;
        r += c;
    }
    return r;
};

/** Les annotations d'une tranche mesurée : [{ titre, texte }], 10 au plus, chacune sous la coupure de GitHub. */
export function annotationsDe(nom, releve) {
    const temps = [
        `${releve.fichiers} fichiers ; ${releve.coeurs} coeurs`,
        ...releve.tours.map((t) => `tour ${t.tour} ${t.bras} : ${t.mur} s de bout en bout, ${t.essais} s d'essais, ${t.verts} verts, ${t.rouges} rouges (${t.delais} hors délai), ${t.sautes} sautés, ${t.pasJoues} pas joués ; processeur ${t.cpu} % ; mémoire libre ${t.libre} Mo au moins ; ${t.lancements} lancements, ${t.lancer} s en tout, ${t.lancerMediane} ms au milieu`),
    ].join('\n');
    const base64 = gzipSync(JSON.stringify(releve)).toString('base64');
    const json = base64.match(new RegExp(`.{1,${OCTETS}}`, 'g'));
    const place = NOTES_PAR_ETAPE - 1 - json.length;
    if (place < 0) throw new Error(`le relevé (${json.length} morceaux) ne tient pas dans les ${NOTES_PAR_ETAPE} annotations d'une étape`);
    return [
        { titre: `Releve electron ${nom} : temps`, texte: couper(temps, OCTETS) },
        ...json.map((texte, i) => ({ titre: `Releve electron ${nom} : json ${i + 1}/${json.length}`, texte })),
    ];
}

// ——— ce qui tourne sur la machine
const propre = (t) => t.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const annoter = (genre, titre, texte) => console.log(`::${genre} title=${propre(titre).replace(/:/g, '%3A').replace(/,/g, '%2C')}::${propre(couper(texte, OCTETS))}`);
const compteurs = () => cpus().reduce((a, { times: t }) => ({ libre: a.libre + t.idle, tout: a.tout + t.idle + t.user + t.sys + t.irq + t.nice }), { libre: 0, tout: 0 });

async function tour(tmp, bras, graine, fichiers, titre) {
    const nom = titre.replace(/\W+/g, '-');
    const [json, sortie, lancements] = ['json', 'txt', 'lancements'].map((x) => path.join(tmp, `${nom}.${x}`));
    const env = { ...process.env, AURORA_BRAS_WORKERS: String(WORKERS[bras]), PLAYWRIGHT_JSON_OUTPUT_FILE: json, AURORA_RELEVE_LANCEMENTS: lancements };
    const args = [path.resolve('node_modules/@playwright/test/cli.js'), 'test', '--config=playwright.releve.config.ts', '--retries=0', `--shuffle=${graine}`, '--reporter=list,json', ...fichiers];
    const fd = openSync(sortie, 'w');
    const [t0, avant] = [Date.now(), compteurs()];
    let libre = Infinity;
    const veille = setInterval(() => (libre = Math.min(libre, freemem())), 1000);
    const code = await new Promise((ok, ko) => spawn(process.execPath, args, { cwd: DOSSIER, env, stdio: ['ignore', fd, fd] }).on('error', ko).on('close', ok));
    clearInterval(veille);
    const [mur, apres] = [Math.round((Date.now() - t0) / 1000), compteurs()];
    closeSync(fd);
    const texte = readFileSync(sortie, 'utf8');
    console.log(`::group::${titre} (code ${code}, ${mur} s)\n${texte.slice(-200_000)}\n::endgroup::`);
    const detail = existsSync(json) ? lire(JSON.parse(readFileSync(json, 'utf8'))) : {};
    const c = compter(detail);
    if (!c.verts) throw Object.assign(new Error(`${titre} : aucun essai vert (code ${code}) — ${texte.split('\n').filter((l) => /error/i.test(l)).slice(0, 4).join(' | ').slice(0, 900)}`), { toutSaute: toutSaute(c, code) });
    const ms = existsSync(lancements) ? readFileSync(lancements, 'utf8').split('\n').filter(Boolean).map(Number) : [];
    return {
        bras, mur, ...c, detail,
        cpu: Math.round(100 * (1 - (apres.libre - avant.libre) / (apres.tout - avant.tout))),
        libre: Math.round(libre / 1048576),
        lancements: ms.length, lancer: Math.round(ms.reduce((a, x) => a + x, 0) / 1000), lancerMediane: mediane(ms),
    };
}

async function jouer(tranche) {
    const fichiers = String(tranche.fichiers ?? '').split(' ').filter(Boolean);
    const plan = TOURS[tranche.sorte];
    if (!fichiers.length || !plan) throw new Error('la tranche ne nomme aucun fichier, ou sa sorte est inconnue');
    const tmp = mkdtempSync(path.join(process.env.RUNNER_TEMP || tmpdir(), 'releve-'));
    writeFileSync(path.join(DOSSIER, 'playwright.releve.config.ts'), CONFIG);
    const outils = path.join(DOSSIER, 'src/electron-test-fixtures.ts');
    writeFileSync(outils, chronometrer(readFileSync(outils, 'utf8').replaceAll('\r\n', '\n')));
    // un tour à blanc, jeté : le disque et les serveurs froids ne se comptent pas au 1er bras
    await chauffer(fichiers, (deux, n) => tour(tmp, 'deux', 1, deux, `a blanc ${n}`));
    const tours = [];
    for (const [i, ordre] of plan.entries()) for (const bras of ordre) tours.push({ tour: i + 1, ...(await tour(tmp, bras, i + 1, fichiers, `tour ${i + 1} ${bras}`)) });
    const releve = { n: tranche.n, sorte: tranche.sorte, fichiers: fichiers.length, coeurs: cpus().length, tours: tours.map(({ detail, ...t }) => t), change: changeants(tours) };
    for (const { titre, texte } of annotationsDe(tranche.nom, releve)) annoter('notice', titre, texte);
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [geste, temps, court] = process.argv.slice(2);
    try {
        if (geste === 'repartir') console.log(`electron=${JSON.stringify(repartir(process.cwd(), lireTemps(temps, 'electron'), court === 'court'))}`);
        else if (geste === 'jouer') await jouer(JSON.parse(process.env.TRANCHE ?? '{}'));
        else throw new Error('usage : repartir <temps.json> [court] | jouer (TRANCHE)');
    } catch (e) {
        // « repartir » écrit dans GITHUB_OUTPUT : son erreur ne va pas sur la sortie
        if (geste === 'repartir') console.error(e.message);
        else annoter('error', 'Releve electron : PANNE', e.message);
        process.exitCode = 2;
    }
}
