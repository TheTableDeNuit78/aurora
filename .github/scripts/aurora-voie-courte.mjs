// La voie courte d'une branche, sur les machines de GitHub (3O-GITHUB-VOIE-COURTE-LA-BAS-F2, 22 déc. 2026).
//
//   node .github/scripts/aurora-voie-courte.mjs repartir          → « verts=[…] » et « fausses=[…] » (les groupes, un par machine)
//   GROUPE='{…}' node .github/scripts/aurora-voie-courte.mjs verts     chaque e2e du groupe, une fois, sans reprise : tous verts
//   GROUPE='{…}' node .github/scripts/aurora-voie-courte.mjs fausses   chaque défaut posé, l'app rebâtie, son e2e joué : il doit tomber
//
// La demande vit dans .github/aurora-demande/ (demande.json et un .patch par défaut), écrite par la fenêtre qui envoie :
//   { source, verts: [{ e2e, sorte, telephone }], fausses: [{ id, e2e, sorte, telephone, nom, lieu }] }
//   sorte : electron | synchro (la config du téléphone relié) | web ; lieu : null, ou { fichier, de, a } : l'essai doit tomber
//   sur une ligne de de à a, a non compris (le défaut est alors vu par SA partie de l'essai, pas par une autre).
//   tours, s'il y en a : [{ e2e, sorte, telephone, ligne, fois, workers }] — l'essai qui commence là, joué « fois » fois sans reprise
//   (la correction d'un instable, C618 B) ; ses groupes partent avec les verts, marqués « tours ».
//   images, dans un vert ou un défaut : ["x.png"], les captures que l'essai range par testInfo.outputPath ; elles reviennent en morceaux
//   (« images 1 » à « images 4 », une étape chacun), que notes/app-mobile/travail-2/lire-image.cjs recolle.
//   captures, à côté d'images : "avant" ou "apres" — l'essai range ses images par CAPTURE_DIR et CAPTURE_TAG (case-picture.helpers.ts) :
//   elles sont posées pour lui ; ses images se nomment alors « X-avant.png » ou « X-apres.png ».
// Codes : 0 tout juste ; 1 un rouge (un essai tombé, un défaut qui passe ou tombe ailleurs) ; 2 une panne (pas bâti, pas joué).
// Les résultats sont dits en annotations : elles se lisent sans connexion, le journal d'un job non.
import { spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DOSSIER = '.github/aurora-demande';
const SORTES = { electron: 'Electron', synchro: 'Téléphone', web: 'Web' };
// combien d'essais par machine, et combien de machines au plus par sorte : une machine coûte ~3 min avant son 1er essai
const VERTS = { electron: [10, 4], synchro: [4, 2], web: [12, 2] };
const FAUSSES = { electron: [5, 12], synchro: [3, 3], web: [6, 10] };
const TOURS = { electron: [2, 6], synchro: [1, 3], web: [3, 3] };

// la durée d'un passage d'e2e ; un instable rejoué, ou un essai qui se donne plus de 19 min, a la longue (le job a 60 min, bâtir compris).
// AURORA_VOIE_MINUTE : une minute plus courte, pour l'essai de ce fichier
const MINUTE = Number(process.env.AURORA_VOIE_MINUTE) || 60_000;
const MINUTES = 20;
const MINUTES_LONG = 45;

const base = (f) => f.split(/[\\/]/).pop();
const sansCouleurs = (t) => String(t ?? '').replace(/\x1b\[[0-9;]*m/g, '');

/** Les groupes d'une liste, un par machine ; chaque élément dans un seul groupe, les groupes à un près de même taille. */
export function grouper(liste, reglage) {
    const groupes = [];
    for (const sorte of Object.keys(SORTES)) {
        const rangs = liste.map((x, i) => [x, i]).filter(([x]) => x.sorte === sorte).map(([, i]) => i);
        if (!rangs.length) continue;
        // « machine: 2 » : à part, sur la sienne (36 morceaux d'images par machine ; la 2, 23 déc. 2026).
        for (const m of new Set(rangs.map((i) => liste[i].machine).filter(Boolean)))
            groupes.push({ nom: `${SORTES[sorte]} à part ${m}`, sorte, rangs: rangs.filter((i) => liste[i].machine === m) });
        const communs = rangs.filter((i) => !liste[i].machine);
        const [par, max] = reglage[sorte];
        const n = Math.min(max, Math.ceil(communs.length / par));
        for (let k = 0; k < n; k++)
            groupes.push({ nom: `${SORTES[sorte]} ${k + 1}/${n}`, sorte, rangs: communs.filter((_, i) => i % n === k) });
    }
    return groupes;
}

const texteIci = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : null);
/**
 * Les minutes qu'un e2e se donne : la plus longue durée écrite dans son texte ou dans un fichier « ./x » qu'il importe
 * (« setTimeout(32 * 60_000) », « configure({ timeout: … }) », un nombre, un calcul ou une constante).
 */
export function minutesDe(e2e, texteDe = texteIci) {
    const vus = new Map();
    const voir = (f) => {
        if (vus.has(f)) return;
        vus.set(f, texteDe(f) ?? '');
        for (const [, x] of vus.get(f).matchAll(/\b(?:from|import)\s+['"](\.\.?\/[^'"]+)['"]/g))
            voir(`${path.posix.join(path.posix.dirname(f), x).replace(/\.[jt]s$/, '')}.ts`);
    };
    voir(e2e);
    const tout = [...vus.values()].join('\n');
    const calcul = '\\d[\\d_]*(?:\\s*\\*\\s*\\d[\\d_]*)*';
    const valeur = (x) => {
        const c = /^\d/.test(x) ? x : new RegExp(`\\bconst ${x}\\s*=\\s*(${calcul})\\s*;`).exec(tout)?.[1];
        return c ? c.split('*').reduce((n, y) => n * Number(y.replace(/[_\s]/g, '')), 1) : 0;
    };
    const durees = [...tout.matchAll(new RegExp(`(?:\\bsetTimeout\\(|\\bconfigure\\(\\{[^}]*?\\btimeout:)\\s*(${calcul}|[A-Z][A-Z\\d_]*)\\s*[,)}]`, 'g'))].map((m) => valeur(m[1]));
    return Math.max(0, ...durees) / 60_000;
}
const estLong = (minutes) => minutes > MINUTES - 1;

/** Ce qu'une machine ne tiendrait pas : un essai de 45 min ou plus, ou deux longs ensemble ; null, tout tient. */
export function tropLong(d, texteDe) {
    for (const [liste, reglage] of [[d.verts, VERTS], [d.fausses, FAUSSES]])
        for (const g of grouper(liste, reglage)) {
            const longs = g.rangs.map((i) => ({ nom: base(liste[i].e2e), minutes: minutesDe(liste[i].e2e, texteDe) })).filter((x) => estLong(x.minutes));
            const trop = longs.find((x) => x.minutes >= MINUTES_LONG);
            if (trop) return `${trop.nom} se donne ${trop.minutes} min, il serait coupé à ${MINUTES_LONG} : à partager en deux essais`;
            if (longs.length > 1) return `deux essais longs sur la même machine (${g.nom}) : ${longs.map((x) => `${x.nom}, ${x.minutes} min`).join(' ; ')} — « "machine": 2 » à l'un des deux`;
        }
    return null;
}

export function verifier(d) {
    const bon = (x) => SORTES[x.sorte] && /^apps\/(web|electron-backend)-e2e\/src\/[\w./-]+\.e2e\.ts$/.test(x.e2e);
    if (!d || !Array.isArray(d.verts) || !Array.isArray(d.fausses) || (!d.verts.length && !d.petits)) throw new Error('demande vide ou illisible');
    const faux = [...d.verts, ...d.fausses].find((x) => !bon(x));
    if (faux) throw new Error(`essai refusé : ${JSON.stringify(faux).slice(0, 200)}`);
    const id = d.fausses.find((x) => !/^[\w-]+$/.test(x.id));
    if (id) throw new Error(`nom de défaut refusé : ${JSON.stringify(id.id)}`);
    const image = [...d.verts, ...d.fausses].flatMap((x) => x.images ?? []).find((f) => !/^[\p{L}\w-]+\.png$/u.test(f));
    if (image !== undefined) throw new Error(`nom d'image refusé : ${JSON.stringify(image)}`);
    const cap = [...d.verts, ...d.fausses].find((x) => x.captures !== undefined && !/^(avant|apres)$/.test(x.captures));
    if (cap) throw new Error(`captures refusées : ${JSON.stringify(cap.captures)}`);
    const seul = [...d.verts, ...d.fausses].find((x) => x.machine !== undefined && !(Number.isInteger(x.machine) && x.machine >= 1 && x.machine <= 18));
    if (seul) throw new Error(`machine refusée : ${JSON.stringify(seul.machine)}`);
    const entier = (n, max) => Number.isInteger(n) && n >= 1 && n <= max;
    const tour = (d.tours ?? []).find((x) => !bon(x) || !entier(x.ligne, 1e5) || !entier(x.fois, 100) || !entier(x.workers, 8));
    if (tour) throw new Error(`tours refusés : ${JSON.stringify(tour).slice(0, 200)}`);
    return d;
}

/**
 * Le message d'une chute, en 400 lettres ; une comparaison de listes ou d'objets (« - Expected  - 1 ») dit aussi ses lignes, en 3 000
 * (dix lignes ou plus : Playwright aligne les nombres, « -  1 », deux espaces).
 * Un lancement raté (electron.launch) les perdait toutes dans sa ligne de commande : à sa
 * place, le code de sortie du programme et les dernières lignes du lancement (900 lettres). « tué par Playwright » : la liaison a raté
 * d'abord, et ce code est celui de `taskkill`, jamais celui de l'app.
 */
export function direMessage(texte) {
    const l = sansCouleurs(texte).split('\n').filter((x) => x.trim());
    const ecart = l.findIndex((x) => /^- Expected\s+- +\d+$/.test(x.trim()));
    if (ecart > 0) {
        const suite = l.slice(ecart + 2);
        const fin = suite.findIndex((x) => /^\s*(Call Log:|\d+ \||>)/i.test(x));
        return [l[0], ...(fin < 0 ? suite : suite.slice(0, fin))].map((x) => x.replace(/\s+/g, ' ').trim()).join(' | ').slice(0, 12_000);
    }
    if (!l.some((x) => x.includes('<launching>'))) return l.slice(0, 4).join(' | ').slice(0, 400);
    const sortie = /exitCode=(\w+), signal=(\w+)/.exec(texte);
    const code = sortie?.[1] === 'null' ? `signal ${sortie[2]}` : sortie && `code ${sortie[1]}${+sortie[1] > 255 ? ` (0x${(+sortie[1]).toString(16)})` : ''}`;
    const tue = sortie && /<(kill|forcefully close)>/.test(texte.slice(0, sortie.index));
    const lignes = l.slice(1)
        .filter((x) => !/<launch(ing|ed)>|did exit|<(kill|forcefully close)>|temporary directories cleanup|^\s*at |^\s*(Browser logs|Call log):\s*$/.test(x))
        .map((x) => x.replace(/^\s*(- )?(\[pid=\d+\])?(\[(out|err)\])?\s*/, '').replace(/ws:\/\/\S+/g, 'ws://…').slice(0, 130))
        .filter(Boolean);
    const fin = [...new Set(lignes)].slice(-8).join(' | ');
    return `${l[0].slice(0, 100)} | ${code ? `${tue ? 'tué par Playwright, ' : ''}sorti : ${code}` : 'sortie pas dite'} | ${fin || 'le programme n\'a rien écrit'}`.slice(0, 900);
}

/**
 * Le message d'un essai tombé. Un délai dépassé (« Test timeout of 60000ms exceeded. ») ne dit rien seul : Playwright donne dans une
 * 2e erreur l'appel resté bloqué, et sa pile. Elle se dit aussi, avec ses lignes à nous, de l'aide à l'essai (la 1, 22 déc. 2026).
 */
export function direChute(erreurs) {
    const premier = direMessage(erreurs[0]?.message ?? 'tombé sans message');
    if (!/^(Test|"[^"]+" hook) timeout of \d+ms exceeded/.test(premier)) return premier;
    const bloque = erreurs.slice(1).find((e) => e.message);
    if (!bloque) return `${premier} | l'appel bloqué n'est pas dit`;
    const pile = [...sansCouleurs(bloque.stack ?? '').matchAll(/^\s*at (.*)$/gm)].map((m) => m[1]).filter((x) => !x.includes('node_modules'));
    const lignes = pile.map((x) => /([\w.-]+\.[cm]?[jt]s:\d+):\d+/.exec(x)?.[1]).filter(Boolean).slice(0, 4);
    return `${premier} | bloqué à ${lignes.join(' ← ') || 'une ligne inconnue'} : ${direMessage(bloque.message)}`;
}

/**
 * Les essais d'un results.json de Playwright, par fichier : joués, sautés, chaque tombé avec ses lignes et son message, les flous
 * (tombés une fois, verts au rejeu), et la ligne où commence chaque essai.
 */
export function lire(json) {
    const parFichier = new Map();
    const voir = (suite) => {
        for (const s of suite.suites ?? []) voir(s);
        for (const spec of suite.specs ?? []) {
            const nom = base(spec.file ?? suite.file ?? '');
            if (!parFichier.has(nom)) parFichier.set(nom, { joues: 0, sautes: 0, tombes: [], flous: [], essais: [], passages: [] });
            const f = parFichier.get(nom);
            f.essais.push({ ligne: spec.line ?? 0, saute: (spec.tests ?? []).every((t) => t.status === 'skipped') });
            for (const t of spec.tests ?? []) {
                const passage = { titre: spec.title, debut: Date.parse(t.results?.[0]?.startTime) || 0, duree: t.results?.[0]?.duration ?? 0, saute: t.status === 'skipped', tombe: null };
                f.passages.push(passage);
                if (t.status === 'skipped') { f.sautes++; continue; }
                f.joues++;
                if (t.status === 'expected') continue;
                const chutes = (t.results ?? []).map((r) => (r.errors?.length ? r.errors : r.error ? [r.error] : [])).filter((x) => x.length);
                // un flou dit sa chute : la même, dix fois dans un run, est un essai à corriger (stalker.e2e.ts, 22 déc. 2026)
                if (t.status === 'flaky') { f.flous.push(`${spec.title} — ${direChute(chutes[0] ?? [])}`); continue; }
                // rejoué, c'est la dernière chute qui compte : la première a pu venir de la machine encore froide
                const erreurs = chutes.at(-1) ?? [];
                const lignes = [];
                for (const e of erreurs) {
                    // la pile seule (« at …/x.e2e.ts:412:17 ») : le titre d'un essai porte aussi une ligne, pas la bonne
                    for (const m of sansCouleurs(`${e.stack ?? ''}\n${e.message ?? ''}`).matchAll(/^\s*at .*?([\w.-]+\.[cm]?[jt]s):(\d+):\d+/gm))
                        lignes.push({ fichier: m[1], ligne: +m[2] });
                    if (e.location?.file) lignes.push({ fichier: base(e.location.file), ligne: e.location.line });
                }
                passage.tombe = { titre: spec.title, lignes, message: direChute(erreurs) };
                f.tombes.push(passage.tombe);
            }
        }
    };
    for (const s of json.suites ?? []) voir(s);
    return { parFichier, globales: (json.errors ?? []).map((e) => sansCouleurs(e.message).slice(0, 400)) };
}

const ou = (t) => { const l = t.lignes.find((x) => /\.e2e\.ts$/.test(x.fichier)) ?? t.lignes[0]; return l ? `${l.fichier}:${l.ligne}` : 'ligne inconnue'; };

/** Un e2e sans défaut : vert, rouge ou panne. */
export function jugerVert(e2e, r) {
    const f = r?.parFichier.get(base(e2e));
    if (!f || !f.joues)
        return { etat: 'panne', dit: `${base(e2e)} : ${f?.sautes ? 'tout est sauté' : 'pas joué'}${r?.globales.length ? ` — ${r.globales[0]}` : ''}` };
    if (f.tombes.length)
        return { etat: 'rouge', dit: `${base(e2e)} : ${f.tombes.length} tombé(s) sur ${f.joues}\n${f.tombes.map((t) => `   ✘ ${t.titre} (${ou(t)}) — ${t.message}`).join('\n')}` };
    return { etat: 'vert', dit: `${base(e2e)} : ${f.joues} vert(s)${f.sautes ? `, ${f.sautes} sauté(s)` : ''}` };
}

/** Le web et le téléphone relié : leur serveur neuf rend les premiers écrans lents. Un tour de plus par worker, dit, pas compté. */
export const chauffeDe = (x) => (x.sorte === 'electron' ? 0 : x.workers);

/**
 * Les tours d'un instable (C618 B) : aucune reprise, une seule chute est un rouge. Les tours de chauffe sont les premiers PARTIS ; les
 * autres comptent tous. La charge (workers, cœurs) et le temps par tour sont dits : un rouge sur une machine trop lente se voit.
 */
export function jugerTours(x, r) {
    const f = r?.parFichier.get(base(x.e2e));
    const nom = `${base(x.e2e)} : l. ${x.ligne}`;
    const tous = [...(f?.passages ?? [])].sort((a, b) => a.debut - b.debut);
    const chauffe = chauffeDe(x);
    const voulus = new Set(tous.map((p) => p.titre)).size * (x.fois + chauffe);
    if (!tous.length) return { etat: 'panne', dit: `${nom}, pas joué${r?.globales.length ? ` — ${r.globales[0]}` : ''}` };
    const froids = tous.slice(0, chauffe);
    const comptes = tous.slice(chauffe);
    const s = (ms) => Math.round(ms / 1000);
    const durees = comptes.filter((p) => !p.tombe).map((p) => p.duree).sort((a, b) => a - b);
    const tombes = comptes.filter((p) => p.tombe);
    const tombesFroids = froids.filter((p) => p.tombe).map((p) => p.tombe);
    const charge = [
        `${x.workers} worker(s), ${availableParallelism()} cœurs`,
        durees.length && `le tour vert : ${s(durees[durees.length >> 1])} s, ${s(durees.at(-1))} s au plus`,
        chauffe && `avant eux, ${chauffe} tour(s) de chauffe, ${tombesFroids.length} tombé(s)${tombesFroids.length ? ` : ${ou(tombesFroids[0])} — ${tombesFroids[0].message}` : ''}`,
    ].filter(Boolean).join(' ; ');
    if (tombes.length) {
        // le rang du tour : tombé au 1er, c'est la machine encore froide ; au 14e, l'essai
        const vus = new Map();
        for (const p of tombes) {
            const l = `${p.tombe.titre} (${ou(p.tombe)}) — ${p.tombe.message}`;
            vus.set(l, [...(vus.get(l) ?? []), comptes.indexOf(p) + 1]);
        }
        return { etat: 'rouge', dit: `${nom}, ${tombes.length} tour(s) tombé(s) sur ${comptes.length} (${charge})\n${[...vus].slice(0, 6).map(([l, n]) => `   ✘ ${n.length} fois (tour ${n.slice(0, 8).join(', ')}) : ${l}`).join('\n')}` };
    }
    if (tous.length !== voulus || tous.some((p) => p.saute))
        return { etat: 'panne', dit: `${nom}, ${tous.filter((p) => !p.saute).length} tour(s) joué(s) sur ${voulus} (${charge})` };
    return { etat: 'vert', dit: `${nom}, ${comptes.length} tours verts sur ${comptes.length} (${charge})` };
}

/** L'essai qui porte la partie attendue : le dernier qui commence avant elle ; null sans lieu, ou si elle est dans un autre fichier. */
function attendu(item, f) {
    if (!item.lieu || base(item.lieu.fichier) !== base(item.e2e)) return null;
    const ligne = Math.max(...f.essais.map((x) => x.ligne).filter((l) => l > 0 && l <= item.lieu.de));
    if (!Number.isFinite(ligne)) return null;
    return { ligne, saute: f.essais.filter((x) => x.ligne === ligne).every((x) => x.saute) };
}

/**
 * Un e2e avec son défaut : « vert » veut dire que l'essai est tombé, et à sa place si le défaut en a une. `rejouer` : la ligne de
 * l'essai attendu, à rejouer seul sous le même défaut — il a été sauté (un essai d'avant est tombé dans un fichier en série), ou il est
 * tombé une seule fois avant sa partie (`une` : ce tour n'avait pas de rejeu).
 */
export function jugerFausse(item, r, une = false) {
    const f = r?.parFichier.get(base(item.e2e));
    const nom = `${item.id} ${base(item.e2e)}${item.nom ? ` — ${item.nom}` : ''}`;
    if (!f || !f.joues) return { etat: 'panne', dit: `${nom} : l'essai n'a pas joué${r?.globales.length ? ` — ${r.globales[0]}` : ''}` };
    const vus = f.tombes.map((t) => `${t.titre} (${ou(t)})`).join(' ; ');
    // tombé hors de sa place : le défaut n'y est pour rien, la raison se dit
    const raisons = f.tombes.map((t) => `${t.titre} (${ou(t)}) — ${t.message}`).join(' ; ');
    const cible = attendu(item, f);
    if (cible?.saute) return { etat: 'panne', rejouer: cible.ligne, dit: `${nom} : PAS JOUÉ, l'essai attendu (l. ${cible.ligne}) est sauté${raisons ? ` — tombé avant lui : ${raisons}` : ''}` };
    if (!f.tombes.length)
        return { etat: 'rouge', dit: `${nom} : LE DÉFAUT PASSE, l'essai reste vert (${f.joues} joué(s)${f.flous.length ? ` ; tombé une fois, puis vert au rejeu : ${f.flous.join(' ; ')}` : ''})` };
    if (item.lieu) {
        const { fichier, de, a } = item.lieu;
        const ici = f.tombes.some((t) => t.lignes.some((l) => l.fichier === base(fichier) && l.ligne >= de && l.ligne < a));
        if (!ici) return { etat: 'rouge', rejouer: une && cible ? cible.ligne : undefined, dit: `${nom} : TOMBE AILLEURS — ${raisons} ; attendu ${base(fichier)}:${de}-${a - 1}` };
    }
    return { etat: 'vert', dit: `${nom} : vu — ${vus}` };
}

// ——— ce qui tourne sur la machine
export const propre = (t) => t.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
function annoter(genre, titre, texte) {
    if (!texte) return;
    console.log(`::${genre} title=${propre(titre).replace(/:/g, '%3A').replace(/,/g, '%2C')}::${propre(texte.slice(0, 30_000))}`);
}
export const git = (args, entree) => {
    const r = spawnSync('git', args, { input: entree, maxBuffer: 1 << 28 });
    if (r.status !== 0) throw new Error(`git ${args.slice(0, 3).join(' ')} : ${(r.error?.message ?? String(r.stderr)).trim().slice(0, 300)}`);
    return r.stdout;
};
const TMP = () => (TMP.d ??= mkdtempSync(path.join(process.env.RUNNER_TEMP || tmpdir(), 'voie-')));
let rang = 0;
/** Lance un programme, sa sortie dans un fichier puis dans le journal, repliée. */
export function lancer(titre, programme, args, options = {}) {
    const f = path.join(TMP(), `sortie-${++rang}.txt`);
    const fd = openSync(f, 'w');
    const t0 = Date.now();
    const r = spawnSync(programme, args, { timeout: MINUTES * MINUTE, ...options, stdio: ['ignore', fd, fd] });
    closeSync(fd);
    const texte = readFileSync(f, 'utf8');
    console.log(`::group::${titre} (code ${r.status}, ${Math.round((Date.now() - t0) / 1000)} s)\n${texte}\n::endgroup::`);
    // tué à sa limite : les minutes, pour que le verdict le dise
    return { code: r.status, coupe: r.error?.code === 'ETIMEDOUT' ? (options.timeout ?? MINUTES * MINUTE) / MINUTE : 0, texte: sansCouleurs(texte) };
}
/** L'essai ouvre-t-il le serveur du téléphone ? La demande le dit, ou son texte : oublié, « hosted-server-start » n'existe jamais (04:34, 23 déc.). */
export const veutTelephone = (x) =>
    Boolean(x.telephone) || (x.sorte === 'electron' && existsSync(x.e2e) && /hosted-server/.test(readFileSync(x.e2e, 'utf8')));
/** Windows tient un fichier un instant (la machine de GitHub, pas le code) : deux fois le 25 déc. 2026, une panne et un faux rouge (la 5). */
export const bloque = (texte) => /\bEBUSY\b/.test(texte ?? '');
let bloqueDit = false;
/** Le dit au journal, et une seule fois sur la page du run : GitHub garde dix avertissements par étape, la suite d'un rouge en prend neuf. */
export function direBloque(quoi) {
    console.log(`EBUSY, un fichier bloqué un instant : ${quoi}, rejoué une fois`);
    if (!bloqueDit) annoter('warning', 'Fichier bloqué un instant (EBUSY)', `${quoi} : rejoué une fois, le second résultat juge`);
    bloqueDit = true;
}
/** Bâtit ce que la sorte demande ; rend null, ou la raison de l'échec. */
function batir(sorte, telephone) {
    const cibles = sorte === 'web' ? [] : ['electron-backend:build-e2e'];
    if (sorte === 'electron') cibles.push('web-backend:build');
    if (sorte === 'electron' && telephone) cibles.push('web:build-hosted');
    for (const c of cibles) {
        // AURORA_VOIE_NX : un faux nx, pour l'essai de ce fichier
        const une = () => process.env.AURORA_VOIE_NX
            ? lancer(c, process.execPath, [process.env.AURORA_VOIE_NX, c])
            : lancer(c, `pnpm exec nx run ${c} --output-style=static`, [], { shell: true });
        let r = une();
        if (r.code !== 0 && !r.coupe && bloque(r.texte)) {
            direBloque(c);
            r = une();
        }
        if (r.code !== 0) {
            const l = r.texte.split('\n').filter((x) => /error TS\d+|\[ERROR\]|✘|(^|\W)(Type|Syntax|Reference)?Error:/.test(x)).slice(0, 6);
            return `${c} ne se bâtit pas (${r.coupe ? `COUPÉ à ${r.coupe} min` : `code ${r.code}`}) ${l.map((x) => x.trim().slice(0, 200)).join(' | ')}`;
        }
    }
    return null;
}
/**
 * La config des tours d'Electron : chaque worker a SES faux serveurs (resetMockServers efface tout, l'essai d'à côté compris), comme au
 * PC (electron-e2e-2w.config.ts). Écrite sur la machine, jamais commitée.
 */
export const configDesTours = (sorte) => `import base from './playwright${sorte === 'synchro' ? '.source-sync' : ''}.config';
import { mockPortStepVariable, workerMockPort } from './src/e2e-mock-ports';
const workers = Number(process.env['AURORA_VOIE_WORKERS']);
const [stalker, xtream, ...autres] = Array.isArray(base.webServer) ? base.webServer : [];
if (!workers || !stalker || !xtream) throw new Error('voie-tours : des workers et deux faux serveurs attendus');
const serveur = (modele, port) => ({ ...modele, env: { ...(modele.env ?? {}), PORT: port }, url: 'http://localhost:' + port + '/health' });
const jeux = Array.from({ length: workers }, (_, i) => {
    const env = { [mockPortStepVariable]: process.env[mockPortStepVariable], TEST_PARALLEL_INDEX: String(i) };
    return [
        serveur(stalker, workerMockPort(process.env['MOCK_PORT'] ?? '3210', env)),
        serveur(xtream, workerMockPort(process.env['XTREAM_MOCK_PORT'] ?? '3211', env)),
    ];
});
export default { ...base, workers, webServer: [...jeux.flat(), ...autres] };
`;
/** Playwright n'a rendu aucun résultat : la raison se dit, jamais « pas joué » seul (tué à 20 min, trois machines et 40 min perdues : la 4, 25 déc. 2026). */
export function sansResultat({ code, coupe, texte }) {
    const finis = [...texte.matchAll(/^ *(?:✓|✘|ok|x) +\d+ (.+)$/gm)].map((m) => m[1].trim());
    const dit = coupe
        ? `COUPÉ à ${coupe} min, ${finis.length ? `${finis.length} essai(s) fini(s) avant, le dernier : ${finis.at(-1).slice(0, 160)}` : 'aucun essai fini avant'}`
        : `Playwright s'est arrêté sans résultat (code ${code}) : ${texte.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 300)}`;
    return { parFichier: new Map(), globales: [dit] };
}
/**
 * Joue ces e2e. `rejeu` : chaque essai tombé est rejoué une fois sur place, la machine chaude — seul un essai tombé deux fois compte ;
 * `ligne` : seulement l'essai qui commence là ; `fois` et `workers` : autant de tours, partagés entre eux.
 */
function jouer(sorte, e2es, { rejeu = false, ligne, fois, workers, captures } = {}) {
    const json = path.join(TMP(), `resultats-${++rang}.json`);
    // le nom entier : « recent.e2e.ts » seul prendrait aussi « global-recent.e2e.ts »
    const filtres = e2es.map((e) => `[\\\\/]${base(e).replace(/\./g, '\\.')}$`);
    const args = ['test', `--retries=${rejeu ? 1 : 0}`, '--reporter=list,json', ...filtres.map((x) => (ligne ? `${x}:${ligne}` : x))];
    if (rejeu) args.push('--trace=off'); // la config web en garde une au 1er rejeu, pour rien ici
    if (fois) args.push(`--repeat-each=${fois}`, `--workers=${workers}`);
    let cwd = 'apps/electron-backend-e2e';
    if (sorte === 'synchro') { cwd = '.'; args.push(`--config=apps/electron-backend-e2e/${fois ? 'voie-tours' : 'playwright.source-sync'}.config.ts`); }
    if (sorte === 'electron' && fois) args.push('--config=voie-tours.config.ts');
    if (sorte !== 'web' && fois) writeFileSync('apps/electron-backend-e2e/voie-tours.config.ts', configDesTours(sorte));
    if (sorte === 'web') { cwd = 'apps/web-e2e'; args.push('--project=chromium'); }
    const cli = process.env.AURORA_VOIE_PLAYWRIGHT || path.resolve('node_modules/@playwright/test/cli.js');
    // hosted-server.e2e.ts se saute sans sa variable : posée partout, elle ne change rien aux autres
    const env = { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: json, IPTVNATOR_E2E_HOSTED_SERVER: '1' };
    // comme le job web de la suite entière, qui ne l'a pas
    if (sorte === 'web') delete env.IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS;
    if (fois) Object.assign(env, { AURORA_VOIE_WORKERS: String(workers), AURORA_E2E_MOCK_PORT_STEP: '100' });
    if (captures) Object.assign(env, { CAPTURE_DIR: path.resolve('dist/captures-demandees'), CAPTURE_TAG: captures });
    const minutes = fois || e2es.some((e) => estLong(minutesDe(e))) ? MINUTES_LONG : MINUTES;
    const fin = lancer(e2es.map(base).join(', '), process.execPath, [cli, ...args], { cwd, env, timeout: minutes * MINUTE });
    // une app restée ouverte après un essai tombé tiendrait les fichiers de la construction suivante
    if (process.env.GITHUB_ACTIONS && process.platform === 'win32') spawnSync('taskkill', ['/F', '/T', '/IM', 'electron.exe'], { stdio: 'ignore' });
    try {
        return lire(JSON.parse(readFileSync(json, 'utf8')));
    } catch {
        return sansResultat(fin);
    }
}
/** Pose un défaut : par l'index, en LF, tiré du commit (l'extraction de Windows met le .patch et les fichiers en CRLF). */
export function poser(id) {
    git(['apply', '--cached', '-'], git(['show', `HEAD:${DOSSIER}/${id}.patch`]));
    // --no-renames : un fichier renommé se dit sous ses deux noms, l'ancien doit partir aussi
    const dits = String(git(['diff', '--cached', '--name-status', '--no-renames', '-z'])).split('\0').filter(Boolean);
    const fichiers = dits.filter((_, i) => i % 2);
    if (!fichiers.length) throw new Error('le défaut ne change aucun fichier');
    const partis = fichiers.filter((_, i) => dits[2 * i] === 'D');
    const la = fichiers.filter((_, i) => dits[2 * i] !== 'D');
    // par l'entrée, jamais sur la ligne : Windows la refuse au-delà de 32 767 signes (la 3, 30 déc. 2026 : dix mesures en panne, run 52580463447)
    if (la.length) git(['checkout-index', '-f', '-z', '--stdin'], la.join('\0'));
    // checkout-index ne connaît plus un fichier supprimé : resté sur le disque, le défaut n'y serait pas (la 4, 24 déc. 2026)
    for (const f of partis) rmSync(f, { force: true });
    return fichiers;
}

// ——— les images d'un essai d'écran
const IMAGES = 'dist/images-demandees';
const PLACE = 3800; // une annotation : 4 096 octets
const PAR_ETAPE = 9; // 10 par étape et par genre
const ETAPES = 4;
/** Met de côté les captures demandées, avant que l'essai suivant vide leur dossier ; une absente se dit, elle ne fait rien tomber. */
export function garderImages(x, nom, depuis, racines = ['dist', 'apps/web-e2e/dist', 'apps/web-e2e/test-results', 'apps/electron-backend-e2e/dist', 'apps/electron-backend-e2e/test-results']) {
    for (const image of x.images ?? []) {
        const vues = racines
            .filter((r) => existsSync(r))
            .flatMap((r) => readdirSync(r, { recursive: true }).map((f) => path.join(r, String(f))))
            .filter((f) => path.basename(f) === image && !f.startsWith(path.normalize(IMAGES)) && statSync(f).mtimeMs >= depuis)
            .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
        if (!vues.length) {
            console.log(`image ${image} (${nom}) : pas prise`);
            continue;
        }
        mkdirSync(IMAGES, { recursive: true });
        copyFileSync(vues[0], path.join(IMAGES, `${nom}--${image}`));
    }
}
/** Chaque image, réduite jusqu'à tenir dans sa part, coupée en morceaux ; l'étape « rang » dit les siens. */
export async function direImages(rang, dossier = IMAGES) {
    const plan = path.join(dossier, 'morceaux.json');
    if (rang === 1) {
        const noms = existsSync(dossier) ? readdirSync(dossier).filter((f) => f.endsWith('.png')).sort() : [];
        if (!noms.length) return;
        const { default: sharp } = await import('sharp');
        const part = Math.floor((ETAPES * PAR_ETAPE) / noms.length) * PLACE;
        const morceaux = [];
        for (const f of noms) {
            const { width, height } = await sharp(path.join(dossier, f)).metadata();
            const taille = width > height ? { width: Math.min(width, 1100) } : { height: Math.min(height, 900) };
            let b = '';
            for (const quality of [80, 70, 60, 48, 36, 26, 18, 10]) {
                b = (await sharp(path.join(dossier, f)).resize(taille).jpeg({ quality, mozjpeg: true }).toBuffer()).toString('base64');
                if (b.length <= part) break;
            }
            const n = Math.ceil(b.length / PLACE);
            if (b.length > part) console.log(`::warning title=Image ${f.replace(/\.png$/, '')} TROP GROSSE::${b.length} signes, ${part} au plus`);
            else for (let i = 0; i < n; i++) morceaux.push([`Image ${f.replace(/\.png$/, '')} ${i + 1}/${n}`, b.slice(i * PLACE, (i + 1) * PLACE)]);
        }
        writeFileSync(plan, JSON.stringify(morceaux));
    }
    if (!existsSync(plan)) return;
    for (const [titre, m] of JSON.parse(readFileSync(plan, 'utf8')).slice((rang - 1) * PAR_ETAPE, rang * PAR_ETAPE)) annoter('notice', titre, m);
}

/** Un texte coupé en parts qui tiennent chacune dans une annotation (en octets : un accent en prend deux). */
export function enMorceaux(texte, place = PLACE) {
    const parts = [];
    let part = '';
    let pris = 0;
    for (const c of texte) {
        const n = Buffer.byteLength(c);
        if (pris + n > place) {
            parts.push(part);
            part = '';
            pris = 0;
        }
        part += c;
        pris += n;
    }
    return part ? [...parts, part] : parts;
}

export function conclure(titre, jugements) {
    const de = (e) => jugements.filter((j) => j.etat === e).map((j) => j.dit).join('\n');
    annoter('notice', `${titre} : ${jugements.filter((j) => j.etat === 'vert').length} juste(s) sur ${jugements.length}`, de('vert'));
    const rouge = enMorceaux(de('rouge'));
    annoter('error', `${titre} : ROUGE`, rouge[0]);
    // GitHub garde dix avertissements par étape.
    rouge.slice(1, 10).forEach((m, i) => annoter('warning', `Suite de ${titre} ${i + 2}/${rouge.length}`, m));
    annoter('error', `${titre} : PANNE`, de('panne'));
    if (process.env.GITHUB_STEP_SUMMARY)
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${titre}\n\n${jugements.map((j) => `- ${j.etat} — ${j.dit.replace(/\n/g, '<br>')}`).join('\n')}\n`);
    return jugements.some((j) => j.etat === 'panne') ? 2 : jugements.some((j) => j.etat === 'rouge') ? 1 : 0;
}

function main(quoi) {
    const d = verifier(JSON.parse(readFileSync(`${DOSSIER}/demande.json`, 'utf8')));
    if (quoi === 'repartir') {
        const tours = grouper(d.tours ?? [], TOURS).map((x) => ({ ...x, nom: `tours ${x.nom}`, tours: true }));
        console.log(`verts=${JSON.stringify([...grouper(d.verts, VERTS), ...tours])}`);
        console.log(`fausses=${JSON.stringify(grouper(d.fausses, FAUSSES))}`);
        return 0;
    }
    const g = JSON.parse(process.env.GROUPE || 'null');
    const liste = g?.rangs?.map((i) => d[g.tours ? 'tours' : quoi]?.[i]);
    if (!liste?.length || liste.some((x) => !x)) throw new Error(`groupe illisible : ${process.env.GROUPE}`);
    const t0 = Date.now();
    const duree = () => `${Math.floor((Date.now() - t0) / 60_000)} min ${String(Math.round(((Date.now() - t0) % 60_000) / 1000)).padStart(2, '0')} s`;
    if (g.tours) {
        const rate = batir(g.sorte, liste.some(veutTelephone));
        const j = rate ? [{ etat: 'panne', dit: rate }] : liste.map((x) => jugerTours(x, jouer(x.sorte, [x.e2e], { ligne: x.ligne, fois: x.fois + chauffeDe(x), workers: x.workers })));
        for (const x of j) console.log(`${x.etat} : ${x.dit}`);
        return conclure(`T${g.nom.slice(1)} (${duree()})`, j);
    }
    if (quoi === 'verts') {
        const rate = batir(g.sorte, liste.some(veutTelephone));
        const r = rate ? null : jouer(g.sorte, liste.map((x) => x.e2e), { captures: liste.find((x) => x.captures)?.captures });
        for (const x of liste) garderImages(x, 'vert', t0);
        const j = rate ? [{ etat: 'panne', dit: rate }] : liste.map((x) => jugerVert(x.e2e, r));
        return conclure(`Verts ${g.nom} (${duree()})`, j);
    }
    const j = [];
    for (const x of liste) {
        const t = Date.now();
        let juge;
        try {
            const fichiers = poser(x.id);
            console.log(`défaut ${x.id} posé : ${fichiers.join(', ')}`);
            const rate = batir(x.sorte, veutTelephone(x));
            // le web seul : son serveur neuf rend le 1er écran lent, et l'essai tombait une fois sans le défaut
            const web = x.sorte === 'web';
            juge = rate ? { etat: 'panne', dit: `${x.id} ${base(x.e2e)} : ${rate}` } : jugerFausse(x, jouer(x.sorte, [x.e2e], { rejeu: web, captures: x.captures }), !web);
            if (juge.rejouer) {
                console.log(`${juge.dit} → rejoué seul`);
                juge = jugerFausse(x, jouer(x.sorte, [x.e2e], { rejeu: true, ligne: juge.rejouer, captures: x.captures }));
                juge.dit += ' (rejoué seul)';
            }
        } catch (e) {
            juge = { etat: 'panne', dit: `${x.id} ${base(x.e2e)} : ${e.message}` };
        } finally {
            git(['reset', '-q', '--hard', 'HEAD']);
        }
        garderImages(x, x.id, t);
        juge.dit += ` [${Math.round((Date.now() - t) / 1000)} s]`;
        console.log(`${juge.etat} : ${juge.dit}`);
        j.push(juge);
    }
    return conclure(`Fausses ${g.nom} (${duree()})`, j);
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href) {
    let code = 2;
    try {
        if (!['repartir', 'verts', 'fausses', 'images'].includes(process.argv[2])) throw new Error('usage : repartir | verts | fausses | images <1 à 4>');
        if (process.argv[2] === 'images') {
            await direImages(Number(process.argv[3]));
            code = 0;
        } else code = main(process.argv[2]);
    } catch (e) {
        // sur la sortie d'erreur pour « repartir », dont la sortie va dans GITHUB_OUTPUT
        console.error(`::error title=Voie courte::${propre(e.message)}`);
    }
    process.exit(code);
}
