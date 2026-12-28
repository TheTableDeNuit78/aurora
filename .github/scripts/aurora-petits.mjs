// Les petits essais choisis d'une fenêtre, sur les machines de GitHub (5-PETITS-ESSAIS-SUR-GITHUB-F1, 22 déc. 2026).
//
//   node .github/scripts/aurora-petits.mjs repartir                  → « petits=[…] » (les groupes, un par machine)
//   GROUPE='{…}' node .github/scripts/aurora-petits.mjs jouer        joue un groupe
//   node .github/scripts/aurora-petits.mjs rejouer <sortie de nx>    avant un envoi : les fichiers jest tombés, seuls, trois fois
//                                                                    0 : instables, nommés ; 1 : le rouge reste, avec sa raison
//
// La demande vit dans .github/aurora-demande/ (demande.json et un .patch par défaut), écrite par demande-petits.cjs :
//   { source, petits: { verts: [spec], fausses: [{ id, specs, tombe, dit }], formes: [fichier] } }
//   verts   : chaque fichier d'essais, sans défaut : vert, avec au moins un essai joué ;
//   fausses : le défaut <id>.patch posé, ses essais joués : celui dont le titre entier porte « tombe » doit tomber ;
//   formes  : prettier, eslint et les types de ces fichiers ;
//   mesures : deux codes comparés en vitesse sur la même machine (plus bas, « LES MESURES COMPARÉES »).
// Codes : 0 tout juste ; 1 un rouge ; 2 une panne (pas joué, pas lancé). Une chose pas jouée n'est jamais dite verte.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DOSSIER, bloque, conclure, direBloque, direMessage, git, lancer, poser, propre } from './aurora-voie-courte.mjs';

export const WEB_ESM = 'jest.web-esm.workspace.ts';
const NODE = 'node --test';
// combien par machine, combien de machines au plus : une machine coûte ~3 min avant son 1er essai
const TAILLES = { verts: [40, 3], fausses: [9, 6] };
const base = (f) => f.split(/[\\/]/).pop();

/** Le fichier de ce nom le plus proche au-dessus de f, ou null. */
function proche(f, noms, existe) {
    for (let d = path.posix.dirname(f); d !== '.' && d !== '/'; d = path.posix.dirname(d))
        for (const n of noms) if (existe(`${d}/${n}`)) return `${d}/${n}`;
    return null;
}

/** La config de jest d'un fichier d'essais, la même que sur le PC (avant-commit.sh, projet_jest_v). */
export function configDe(spec, existe = existsSync, lire = (f) => readFileSync(f, 'utf8')) {
    if (/\.test\.[cm]js$/.test(spec)) return NODE;
    const projet = proche(spec, ['project.json'], existe);
    if (projet && lire(projet).includes('run-web-esm-lib-tests')) return WEB_ESM;
    return proche(spec, ['jest.config.ts', 'jest.config.cts'], existe) ?? WEB_ESM;
}
const enModules = (conf) => conf === WEB_ESM || conf === 'apps/web/jest.config.ts';

export function verifier(d, existe = existsSync) {
    const p = d?.petits;
    if (!p || !Array.isArray(p.verts) || !Array.isArray(p.fausses) || !Array.isArray(p.formes)) throw new Error('demande illisible');
    const mesures = p.mesures ?? [];
    if (!Array.isArray(mesures)) throw new Error('mesures illisibles');
    if (!p.verts.length && !p.fausses.length && !mesures.length) throw new Error('demande vide');
    for (const x of mesures) verifierMesure(x, existe);
    const bon = (f) => /^(apps|libs|tools|mobile-shell)\/[^\s"'`$;&|<>]+\.(spec\.ts|test\.[cm]js)$/.test(f) && !f.includes('..');
    for (const f of [...p.verts, ...p.fausses.flatMap((x) => x.specs)]) {
        if (!bon(f)) throw new Error(`essai refusé : ${JSON.stringify(f).slice(0, 200)}`);
        if (!existe(f)) throw new Error(`essai absent du code envoyé : ${f}`);
    }
    for (const x of p.fausses) {
        if (!/^[\w.-]+$/.test(x.id) || !x.specs.length) throw new Error(`défaut refusé : ${JSON.stringify(x).slice(0, 200)}`);
        // un défaut ne prouve rien si ses essais ne sont pas verts sans lui
        const sans = x.specs.find((s) => !p.verts.includes(s));
        if (sans) throw new Error(`${x.id} : ${sans} n'est pas demandé sans le défaut`);
    }
    return p;
}

/** Les groupes, un par machine ; les essais d'une même config ensemble : jest y garde ce qu'il a déjà traduit. */
export function repartir(p, conf = configDe, texte = (f) => readFileSync(f, 'utf8')) {
    const groupes = [];
    const couper = (sorte, nom, liste, cle, specs) => {
        const rangs = liste.map((_, i) => i).sort((a, b) => cle(liste[a]).localeCompare(cle(liste[b])) || a - b);
        const [par, max] = TAILLES[sorte];
        const n = Math.min(max, Math.ceil(rangs.length / par));
        for (let k = 0; k < n; k++) {
            const siens = rangs.slice(Math.floor((k * rangs.length) / n), Math.floor(((k + 1) * rangs.length) / n));
            // 4 suites de libs/services ouvrent deux vraies pages Chromium
            const navigateur = siens.some((i) => specs(liste[i]).some((s) => s.startsWith('libs/services/') && /chromium/i.test(texte(s))));
            groupes.push({ nom: `${nom} ${k + 1}/${n}`, sorte, rangs: siens, navigateur });
        }
    };
    couper('verts', 'Verts', p.verts, (s) => `${conf(s)} ${s}`, (s) => [s]);
    couper('fausses', 'Fausses', p.fausses, (x) => `${conf(x.specs[0])} ${x.specs[0]}`, (x) => x.specs);
    if (p.formes.length) groupes.push({ nom: 'Formes 1/1', sorte: 'formes', rangs: [], navigateur: false });
    // une machine par mesure : rien d'autre n'y tourne
    for (const [i, x] of (p.mesures ?? []).entries()) groupes.push({ nom: `Mesure ${x.id}`, sorte: 'mesures', rangs: [i], navigateur: false });
    return groupes;
}

/** Le résultat de jest, par fichier d'essais : { spec → { verts, sautes, tombes: [{ nom, message }], erreur } }. */
export function lire(json, racine) {
    const r = new Map();
    for (const t of json?.testResults ?? []) {
        const f = path.relative(racine, t.name).split(path.sep).join('/');
        const de = (e) => t.assertionResults.filter((a) => a.status === e);
        const tombes = de('failed').map((a) => ({ nom: a.fullName, message: direMessage(a.failureMessages?.[0] ?? '') }));
        // une suite tombée sans un essai tombé : elle ne s'est pas lancée, ou a cassé hors de ses essais
        r.set(f, { verts: de('passed').length, sautes: t.assertionResults.length - de('passed').length - tombes.length, tombes, erreur: t.status === 'failed' && !tombes.length ? direMessage(t.message) || 'tombée sans mot' : null });
    }
    return r;
}

/** Les essais tombés d'un « node --test » (TAP), avec leur message : « error: … » sur sa ligne, ou « error: |- » et les lignes d'après, plus rentrées. */
export function tombesDuTap(texte) {
    return [...texte.replaceAll('\r\n', '\n').matchAll(/^( *)not ok \d+ - (.*)(?:\n\1  ---\n([\s\S]*?)\n\1  \.\.\.$)?/gm)].map(([, retrait, nom, detail = '']) => {
        const lignes = detail.split('\n').map((x) => x.slice(retrait.length + 2)).join('\n');
        const [, bloc, ligne = ''] = /^error: (?:\|-\n((?: .*(?:\n|$)|\n)*)|(.*)$)/m.exec(lignes) ?? [];
        return { nom, message: direMessage(bloc ?? ligne.replace(/^(['"`])(.*)\1$/, '$2')) };
    });
}

export function jugerVert(spec, r, fin = '') {
    const x = r?.get(spec);
    if (!x) return { etat: 'panne', dit: `${spec} : PAS JOUÉ${fin && ` — ${fin}`}` };
    if (x.erreur) return { etat: 'rouge', dit: `${spec} : LA SUITE NE SE LANCE PAS — ${x.erreur}` };
    const compte = `${x.verts} vert(s)${x.sautes ? `, ${x.sautes} sauté(s)` : ''}`;
    if (x.tombes.length)
        return { etat: 'rouge', dit: `${spec} : ${x.tombes.length} TOMBÉ(S), ${compte}${x.tombes.slice(0, 8).map((t) => `\n    ${t.nom} — ${t.message}`).join('')}${x.tombes.length > 8 ? `\n    … et ${x.tombes.length - 8} de plus` : ''}` };
    if (!x.verts) return { etat: 'panne', dit: `${spec} : AUCUN ESSAI JOUÉ (${compte})` };
    return { etat: 'vert', dit: `${spec} : ${compte}` };
}

export function jugerFausse(x, r, fin = '') {
    const vus = x.specs.map((s) => [s, r?.get(s)]);
    const manque = vus.find(([, v]) => !v);
    if (manque) return { etat: 'panne', dit: `${x.id} : PAS JOUÉ, ${base(manque[0])}${fin && ` — ${fin}`}` };
    const casse = vus.find(([, v]) => v.erreur);
    if (casse) return { etat: 'rouge', dit: `${x.id} : LE DÉFAUT EMPÊCHE LA SUITE DE SE LANCER, il ne prouve rien — ${base(casse[0])} : ${casse[1].erreur}` };
    const tombes = vus.flatMap(([, v]) => v.tombes);
    const joues = vus.reduce((n, [, v]) => n + v.verts + v.tombes.length, 0);
    if (!joues) return { etat: 'panne', dit: `${x.id} : AUCUN ESSAI JOUÉ` };
    const noms = tombes.slice(0, 6).map((t) => t.nom).join(' ; ') + (tombes.length > 6 ? ` ; et ${tombes.length - 6} de plus` : '');
    if (!tombes.length) return { etat: 'rouge', dit: `${x.id} : LE DÉFAUT PASSE, rien ne tombe (${joues} joué(s)${x.tombe ? ` ; attendu « ${x.tombe} »` : ''})` };
    if (x.tombe && !tombes.some((t) => t.nom.includes(x.tombe))) return { etat: 'rouge', dit: `${x.id} : TOMBE AILLEURS — ${noms} ; attendu « ${x.tombe} »` };
    return { etat: 'vert', dit: `${x.id} : vu — ${noms}${x.tombe ? '' : ' (aucun titre attendu : à lire)'}` };
}

// ——— LES MESURES COMPARÉES (5-MESURES-COMPAREES-SUR-GITHUB-F2, 23 déc. 2026) : deux codes, la même machine, en alternance.
//   { id, banc, cle, avant, attendu, fois, tours, dit }
//   banc    : un banc à base inventée (tools/aurora-speed/x-speed.mts), joué dans l'Electron de la machine ; cle : son temps, dans times ;
//   avant   : « --avant », le banc joue lui-même l'ancien chemin, tour à tour avec le neuf ; « patch », <id>.patch remet l'ancien code ;
//             « rien », le même code des deux côtés (le jugement doit dire « égal ») ;
//   attendu : « plus rapide », « plus lent », « égal », ou null : une vraie question, le verdict se lit.
//   cle « * » : tous les gestes du banc, chacun jugé à part (plus bas, « TOUS LES GESTES D'UN BANC ») ; sept passages au moins.
// Les ms d'une machine de GitHub ne se comparent qu'entre elles : jamais un plafond, jamais un chiffre d'ici.
const VERDICTS = ['plus rapide', 'plus lent', 'égal'];
export function verifierMesure(x, existe = existsSync) {
    const entier = (v, de, a) => Number.isInteger(v) && v >= de && v <= a;
    const toutes = x?.cle === '*';
    const parGeste = (o) => toutes && o !== null && typeof o === 'object' && Object.keys(o).length > 0 && Object.values(o).every((v) => VERDICTS.includes(v));
    const bon =
        /^[\w.-]+$/.test(x?.id ?? '') && /^tools\/aurora-speed\/[\w-]+-speed\.mts$/.test(x.banc ?? '') && /^(\*|\w+)$/.test(x.cle ?? '') &&
        (toutes ? ['patch', 'rien'] : ['--avant', 'patch', 'rien']).includes(x.avant) && (x.attendu === null || VERDICTS.includes(x.attendu) || parGeste(x.attendu)) &&
        entier(x.fois, toutes ? 7 : 3, 9) && entier(x.tours, 3, 15);
    if (!bon) throw new Error(`mesure refusée : ${JSON.stringify(x).slice(0, 200)}`);
    if (!existe(x.banc)) throw new Error(`banc absent du code envoyé : ${x.banc}`);
}

const mediane = (l) => { const t = [...l].sort((a, b) => a - b); return t.length % 2 ? t[(t.length - 1) / 2] : (t[t.length / 2 - 1] + t[t.length / 2]) / 2; };
/** Un passage : la médiane de ses tours, en ms et en fois le témoin du même tour ; null si un tour manque ou n'est pas un temps. */
export function passageDe(tours, temoin) {
    const bons = (l) => Array.isArray(l) && l.length > 0 && l.every((v) => Number.isFinite(v) && v > 0);
    if (!bons(tours) || !bons(temoin) || tours.length !== temoin.length) return null;
    return { ms: mediane(tours), rapport: mediane(tours.map((t, i) => t / temoin[i])) };
}

/**
 * Le verdict de deux côtés, un nombre égal de passages chacun. Plus rapide : TOUS les passages du neuf sous TOUS ceux de l'ancien, en ms et en
 * rapport au témoin (au hasard, cinq contre cinq : une fois sur 252). L'un des deux seulement : pas net. Aucun : égal, ou trop petit pour être vu.
 */
export function comparer(neuf, ancien, cles = ['ms', 'rapport']) {
    const sous = (a, b, k) => Math.max(...a.map((x) => x[k])) < Math.min(...b.map((x) => x[k]));
    const dits = cles.map((k) => (sous(neuf, ancien, k) ? 'plus rapide' : sous(ancien, neuf, k) ? 'plus lent' : 'égal'));
    return dits.every((d) => d === dits[0]) ? dits[0] : 'pas net';
}
const nombre = (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(v >= 10 ? 1 : 2)).replace('.', ',');

// ——— TOUS LES GESTES D'UN BANC (V1, C731 A ; Hugo, 28 déc. 2026, 18:57 : « go le faire pour liberer ici ») : cle « * ». Le travail des plafonds du
//   PC, sans un seul ms d'ici : un geste est REMONTÉ si TOUS ses passages sont au-dessus de tous ceux d'avant (sept contre sept, au hasard : une
//   fois sur 3 432), en ms et au témoin quand le banc en a un, ET si l'écart compte. La mesure rend UN jugement, un geste par ligne dessous.
//   attendu : null, rien de remonté ; « égal », ni remonté ni baissé ; { geste: verdict }, ce geste-là, les autres « égal ».
/** L'écart qui compte : un dixième (dessous, rien ne se voit là-bas), et 10 ms (de 1 à 3 ms, le PC et ses 20 ms de marge ne disent rien non plus). */
export const ECART = { part: 0.1, ms: 10 };

/** Ce que dit un banc, sous une seule forme : { temoin, series: { geste: [un temps par tour] } }. */
export function seriesDe(sortie) {
    if (sortie?.times) {
        const { temoin, maintenant, ...autres } = sortie.times;
        delete autres.avant; // l'ancien chemin écrit dans le banc (--avant) : pas joué ici
        return { temoin, series: maintenant ?? autres };
    }
    // un clic pendant un travail de fond : le geste le plus lent de chaque tour. Sans témoin : le même clic au repos vaut 2 ms ou 45, il ne dit pas la machine
    const series = {};
    for (const m of sortie?.measured ?? []) if (m.way === 'apart') (series[m.work ?? m.day] ??= []).push(m.worst);
    return { temoin: null, series };
}

/** Un passage : { geste: { ms, rapport } }, rapport null sans témoin. 0 ms est un temps (rien n'attend) ; un tour qui manque n'en est pas un. */
export function passagesDe(sortie) {
    const { temoin, series } = seriesDe(sortie);
    const bons = (l) => Array.isArray(l) && l.length > 0 && l.every((v) => Number.isFinite(v) && v >= 0);
    const noms = Object.keys(series);
    if (!noms.length) throw new Error('le banc ne dit aucun geste');
    if (temoin !== null && (!bons(temoin) || temoin.includes(0))) throw new Error('le banc ne dit pas son témoin, tour par tour');
    const faux = noms.find((n) => !bons(series[n]) || (temoin && series[n].length !== temoin.length));
    if (faux) throw new Error(`le banc ne dit pas « ${faux} », tour par tour`);
    return Object.fromEntries(noms.map((n) => [n, { ms: mediane(series[n]), rapport: temoin && mediane(series[n].map((t, i) => t / temoin[i])) }]));
}

/** Le verdict d'un geste : celui de comparer(), si l'écart compte. */
export function comparerGeste(neuf, ancien) {
    const [n, a] = [neuf, ancien].map((l) => mediane(l.map((x) => x.ms)));
    if (Math.abs(n - a) < Math.max(ECART.ms, ECART.part * a)) return 'égal';
    return comparer(neuf, ancien, neuf[0].rapport === null ? ['ms'] : ['ms', 'rapport']);
}

export function jugerGestes(x, neuf, ancien, machine = '') {
    const noms = Object.keys(neuf[0]);
    const autre = [...neuf, ...ancien].find((p) => String(Object.keys(p)) !== String(noms));
    if (autre) throw new Error(`deux passages ne disent pas les mêmes gestes : ${noms.join(', ')} ; ${Object.keys(autre).join(', ')}`);
    const parGeste = x.attendu !== null && typeof x.attendu === 'object';
    const inconnu = parGeste && Object.keys(x.attendu).find((n) => !noms.includes(n));
    if (inconnu) throw new Error(`« ${inconnu} » est attendu, et le banc ne le joue pas (${noms.join(', ')})`);
    const cote = (l) => { const v = l.map((p) => p.ms); return `${nombre(mediane(v))} ms (${nombre(Math.min(...v))} à ${nombre(Math.max(...v))})`; };
    const gestes = noms.map((nom) => {
        const [n, a] = [neuf, ancien].map((l) => l.map((p) => p[nom]));
        const verdict = comparerGeste(n, a);
        const attendu = parGeste ? (x.attendu[nom] ?? 'égal') : x.attendu;
        const juste = attendu === null ? verdict !== 'plus lent' : attendu === 'égal' ? verdict === 'égal' || verdict === 'pas net' : verdict === attendu;
        const mot = { 'plus rapide': 'BAISSÉ', 'plus lent': 'REMONTÉ', égal: 'égal', 'pas net': 'pas net' }[verdict];
        return { nom, verdict, juste, dit: `\n    ${nom} : ${mot}${juste || attendu === null ? '' : `, ATTENDU « ${attendu} »`} — neuf ${cote(n)}, ancien ${cote(a)}` };
    });
    const de = (v) => gestes.filter((g) => g.verdict === v).map((g) => g.nom).join(', ') || 'aucun';
    const juste = gestes.every((g) => g.juste);
    return {
        etat: juste ? 'vert' : 'rouge',
        gestes: Object.fromEntries(gestes.map((g) => [g.nom, g.verdict])),
        // ce qui n'est pas comme attendu d'abord : un message coupé garde sa tête
        dit:
            `${x.id} : ${noms.length} geste(s) ; remonté : ${de('plus lent')} ; baissé : ${de('plus rapide')} ; pas net : ${de('pas net')} ; ` +
            `${neuf.length} passages de ${x.tours} tours par côté${machine ? ` ; ${machine}` : ''}${[...gestes.filter((g) => !g.juste), ...gestes.filter((g) => g.juste)].map((g) => g.dit).join('')}`,
    };
}

export function jugerMesure(x, neuf, ancien, machine = '') {
    const cote = (l, k) => { const v = l.map((p) => p[k]); return { m: mediane(v), min: Math.min(...v), max: Math.max(...v) }; };
    const verdict = comparer(neuf, ancien);
    const [n, a, rn, ra] = [cote(neuf, 'ms'), cote(ancien, 'ms'), cote(neuf, 'rapport'), cote(ancien, 'rapport')];
    const bruit = (c) => `${Math.round((100 * (c.max - c.min)) / c.m)} %`;
    const dit = { 'plus rapide': 'PLUS RAPIDE', 'plus lent': 'PLUS LENT', égal: 'ÉGAL, ou trop petit pour être vu', 'pas net': 'PAS NET, à relancer' }[verdict];
    const juste = x.attendu === null || verdict === x.attendu;
    return {
        etat: juste ? 'vert' : 'rouge',
        verdict,
        dit:
            `${x.id} : ${dit}${juste ? '' : ` ; ATTENDU « ${x.attendu} »`} — neuf ${nombre(n.m)} ms (${nombre(n.min)} à ${nombre(n.max)}), ancien ${nombre(a.m)} ms (${nombre(a.min)} à ${nombre(a.max)}), ` +
            `écart ${nombre(Math.abs(a.m - n.m))} ms de ${a.m >= n.m ? 'moins' : 'plus'}, ancien / neuf ${nombre(a.m / n.m)} ; au témoin ${nombre(rn.m)} contre ${nombre(ra.m)}, soit ${nombre(ra.m / rn.m)} ; ` +
            `bruit entre passages : ms ${bruit(n)} et ${bruit(a)}, témoin ${bruit(rn)} et ${bruit(ra)} ; ${neuf.length} passages de ${x.tours} tours par côté${machine ? ` ; ${machine}` : ''}`,
    };
}

// ——— ce qui tourne sur la machine
const RACINE = process.cwd();
const TMP = () => (TMP.d ??= mkdtempSync(path.join(process.env.RUNNER_TEMP || tmpdir(), 'petits-')));
let rang = 0;
/** La 1re ligne d'erreur, puis la fin : la fin seule n'était que la pile (run 51138014009). */
const queue = (t) => {
    const l = t.split('\n').filter((x) => x.trim());
    const erreur = l.find((x) => /^\s*(\w*Error|error)\b.*:/.test(x));
    return [...(erreur && !l.slice(-6).includes(erreur) ? [erreur.trim().slice(0, 300), '…'] : []), ...l.slice(-6)].join(' | ').slice(0, 700);
};
/** Le détail d'un essai tombé porte les objets comparés : circulaires, jest ne peut pas les écrire et ne rend plus rien. Le message reste. */
const SANS_DETAIL = 'module.exports = (r) => { for (const t of r.testResults) for (const a of t.testResults) a.failureDetails = []; return r; };\n';
const sansDetail = () => {
    const f = path.join(TMP(), 'sans-detail.cjs');
    if (!existsSync(f)) writeFileSync(f, SANS_DETAIL);
    return f;
};

/** Un fichier d'essais tombé sur « EBUSY » et rien d'autre : un seul essai tombé pour une autre raison, et le rouge est à lui. */
export const seulBloque = (x) => (x.tombes.length ? x.tombes.every((t) => bloque(t.message)) : bloque(x.erreur));

/** Ces fichiers-là, une fois de plus : le second résultat remplace le premier ; sans second résultat, le rouge reste. */
export function rejouerBloques(r, joue, dire = direBloque) {
    const siens = [...r].filter(([, x]) => seulBloque(x)).map(([s]) => s);
    if (!siens.length) return r;
    dire(siens.join(', '));
    const { r: neufs } = joue(siens);
    for (const s of siens) if (neufs.has(s)) r.set(s, neufs.get(s));
    return r;
}

/** Joue ces fichiers d'essais ; ceux que Windows a bloqués un instant, une fois de plus. */
function jouer(specs) {
    const { r, fin } = jouerUneFois(specs);
    return { r: rejouerBloques(r, jouerUneFois), fin };
}

/** Joue ces fichiers d'essais, config par config ; rend { r, fin } (fin : la fin de la sortie d'un jest sans résultat). */
function jouerUneFois(specs) {
    const parConf = new Map();
    for (const s of specs) parConf.set(configDe(s), [...(parConf.get(configDe(s)) ?? []), s]);
    const r = new Map();
    let fin = '';
    // le dossier temporaire sur le disque du code, comme sur un PC à un seul disque (downloads.events.spec.ts:468)
    const env = { ...process.env, TEMP: process.env.RUNNER_TEMP || tmpdir(), TMP: process.env.RUNNER_TEMP || tmpdir() };
    delete env.GROUPE;
    for (const [conf, siens] of parConf) {
        if (conf === NODE) {
            for (const s of siens) {
                const l = lancer(s, process.execPath, ['--test', '--test-reporter=tap', s], { env, timeout: 10 * 60_000 });
                const n = (mot) => Number(new RegExp(`^# ${mot} (\\d+)`, 'm').exec(l.texte)?.[1] ?? 0);
                const tombes = tombesDuTap(l.texte);
                r.set(s, { verts: n('pass'), sautes: n('skipped'), tombes, erreur: l.code !== 0 && !tombes.length ? queue(l.texte) : null });
            }
            continue;
        }
        const json = path.join(TMP(), `r-${++rang}.json`);
        const l = lancer(
            `${conf} : ${siens.map(base).join(', ')}`.slice(0, 300),
            process.execPath,
            ['node_modules/jest/bin/jest.js', '-c', conf, '--ci', '--forceExit', '--json', `--outputFile=${json}`, `--testResultsProcessor=${sansDetail()}`, '--runTestsByPath', ...siens],
            { env: enModules(conf) ? { ...env, NODE_OPTIONS: '--experimental-vm-modules' } : env, timeout: 15 * 60_000 }
        );
        if (existsSync(json)) for (const [f, x] of lire(JSON.parse(readFileSync(json, 'utf8')), RACINE)) r.set(f, x);
        else fin = `jest sans résultat (code ${l.code}) ${queue(l.texte)}`;
    }
    return { r, fin };
}

const outil = (titre, args) => lancer(titre, process.execPath, args, { timeout: 10 * 60_000 });
const PRETTIER = ['node_modules/prettier/bin/prettier.cjs', '--list-different', '--end-of-line', 'auto'];
const enPosix = (f) => f.trim().split(path.sep).join('/');

/** Des fichiers mal rangés, ceux qui existaient avant le travail de la fenêtre : les seuls que l'avant (base.patch) rend. Un neuf est toujours à elle. */
export const dAvant = (mal, rendus, existe = existsSync) => mal.filter((f) => rendus.includes(f) && existe(f));
function formePrettier(fichiers, base) {
    // --list-different : un fichier par ligne ; code 2 : prettier n'a pas pu juger
    const mal = (l) => { const r = outil('prettier', [...PRETTIER, '--ignore-unknown', ...l]); return { ...r, mal: r.texte.split('\n').map(enPosix).filter((f) => l.includes(f)) }; };
    const la = mal(fichiers);
    if (la.code !== 0 && la.code !== 1) return { etat: 'panne', dit: `prettier : n'a pas pu juger (code ${la.code}) ${queue(la.texte)}` };
    if (la.code === 1 && !la.mal.length) return { etat: 'panne', dit: `prettier : rouge sans un fichier nommé — ${queue(la.texte)}` };
    let avant = [];
    if (la.mal.length && base) {
        // un fichier déjà mal rangé avant le travail de la fenêtre n'est pas à elle : le fichier d'avant, jugé pareil
        try {
            const present = dAvant(la.mal, poser('base'));
            avant = present.length ? mal(present).mal : [];
        } finally {
            git(['reset', '-q', '--hard', 'HEAD']);
        }
    }
    const neufs = la.mal.filter((f) => !avant.includes(f));
    const deja = avant.length ? ` ; déjà mal rangé(s) avant : ${avant.join(', ')}` : '';
    return neufs.length ? { etat: 'rouge', dit: `prettier : ${neufs.length} fichier(s) à ranger — ${neufs.join(', ')}${deja}` } : { etat: 'vert', dit: `prettier : ${fichiers.length} fichier(s) justes${deja}` };
}

function formeEslint(fichiers) {
    const l = fichiers.filter((f) => /\.(ts|html|[cm]?js)$/.test(f));
    if (!l.length) return { etat: 'vert', dit: 'eslint : aucun fichier à lire' };
    // les frontières entre projets se jugent sur le graphe de nx : sans lui, eslint les saute en le disant
    const g = lancer('le graphe des projets', `pnpm exec nx graph --file="${path.join(TMP(), 'graphe.json')}"`, [], { shell: true });
    if (g.code !== 0) return { etat: 'panne', dit: `eslint : pas de graphe des projets (code ${g.code}) ${queue(g.texte)}` };
    const r = outil('eslint', ['node_modules/eslint/bin/eslint.js', '--no-warn-ignored', '--quiet', ...l]);
    if (/No cached ProjectGraph/.test(r.texte)) return { etat: 'panne', dit: "eslint : le graphe des projets n'a pas servi, les frontières n'ont pas été jugées" };
    if (r.code === 0) return { etat: 'vert', dit: `eslint : ${l.length} fichier(s) justes` };
    let f = '';
    const erreurs = [];
    for (const x of r.texte.split('\n')) {
        if (/^\S.*\.(ts|html|[cm]?js)\s*$/.test(x)) f = base(x.trim());
        else if (/^\s+\d+:\d+\s+error/.test(x)) erreurs.push(`${f}:${x.trim().replace(/\s+/g, ' ')}`);
    }
    if (!erreurs.length) return { etat: 'panne', dit: `eslint : n'a pas pu juger (code ${r.code}) ${queue(r.texte)}` };
    return { etat: 'rouge', dit: `eslint : ${erreurs.length} erreur(s)${erreurs.slice(0, 20).map((e) => `\n    ${e}`).join('')}` };
}

/**
 * Les programmes de types d'un lot, les mêmes que sur le PC (avant-commit.sh, types_court et son pré-vol) : les essais de chaque projet ;
 * le code par l'app qui le prend — jamais le tsconfig.lib.json d'une lib seule, qui ne connaît pas window.electron. ngc lit aussi les gabarits.
 */
export function typesDe(fichiers, existe = existsSync) {
    const r = new Set();
    for (const f of fichiers) {
        if (!/\.(ts|html)$/.test(f)) continue;
        if (f.startsWith('apps/web-e2e/')) { r.add('tsc apps/web-e2e/tsconfig.json'); continue; }
        // sans tsconfig.spec.json au-dessus de lui, un essai est vérifié par celui de l'app web
        if (f.endsWith('.ts')) r.add(`tsc ${proche(f, ['tsconfig.spec.json'], existe) ?? 'apps/web/tsconfig.spec.json'}`);
        if (/\.(spec|e2e)\.ts$/.test(f)) continue;
        if (/^(apps\/web|libs)\//.test(f)) r.add('ngc apps/web/tsconfig.app.json');
        if (/^(apps\/electron-backend|libs)\/.*\.ts$/.test(f)) r.add('tsc apps/electron-backend/tsconfig.app.json');
        for (const m of ['xtream-mock-server', 'stalker-mock-server'])
            if (f.startsWith(`apps/${m}/`) || /^libs\/shared\/(interfaces|marketing-fixtures)\/.*\.ts$/.test(f)) r.add(`tsc apps/${m}/tsconfig.json`);
    }
    return [...r].sort();
}
/** Les fichiers d'un programme, dits par tsc (--listFiles), et le reste de sa sortie. */
export function lusPar(texte, racine) {
    const r = racine.split(path.sep).join('/').replace(/\/$/, '');
    const lus = new Set();
    const reste = [];
    for (const l of texte.split('\n')) {
        const f = l.trim();
        if (!/^([A-Za-z]:)?\/.*\.([cm]?[jt]sx?|json)$/.test(f)) reste.push(l);
        else if (f.toLowerCase().startsWith(`${r.toLowerCase()}/`)) lus.add(f.slice(r.length + 1));
    }
    return { lus, reste: reste.join('\n') };
}
const COMPILES = { tsc: ['node_modules/typescript/bin/tsc', '--pretty', 'false'], liste: ['node_modules/typescript/bin/tsc'], ngc: ['node_modules/@angular/compiler-cli/bundles/src/bin/ngc.js'] };
async function formeTypes(fichiers) {
    const confs = typesDe(fichiers);
    if (!confs.length) return { etat: 'vert', dit: 'types : aucun fichier .ts ni .html' };
    const file = [...confs];
    const rates = [];
    const lus = new Set();
    const un = (conf) => new Promise((fini) => {
        let texte = '';
        const [par, projet] = conf.split(' ');
        const [prog, ...options] = COMPILES[par];
        const liste = par === 'liste';
        const p = spawn(process.execPath, [prog, '-p', projet, ...(liste ? ['--listFilesOnly'] : ['--noEmit', ...(par === 'tsc' ? ['--listFiles'] : [])]), ...options]);
        for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (texte += d));
        p.on('close', (code) => {
            // eslint-disable-next-line no-control-regex
            texte = texte.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
            const l = lusPar(texte, RACINE);
            for (const f of l.lus) lus.add(f);
            texte = l.reste;
            console.log(`${conf} : code ${code}, ${l.lus.size} fichier(s) à nous\n${texte}`);
            if (code !== 0) rates.push({ conf, code, erreurs: texte.split('\n').filter((l) => /error (TS|NG)-?\d+/.test(l)).map((l) => l.trim().slice(0, 300)), texte });
            fini();
        });
    });
    await Promise.all([0, 1, 2].map(async () => { while (file.length) await un(file.shift()); }));
    // ngc ne dit pas ce qu'il lit : tsc le dit à sa place, sans rien juger, pour les fichiers qu'aucun autre n'a lus
    const pasLus = () => fichiers.filter((f) => f.endsWith('.ts') && !lus.has(f));
    if (pasLus().length && confs.some((c) => c.startsWith('ngc '))) await un('liste apps/web/tsconfig.app.json');
    const seuls = pasLus();
    if (seuls.length && !rates.length) return { etat: 'panne', dit: `types : PAS JUGÉ, aucun programme ne lit ${seuls.join(', ')} (personne ne l'importe)` };
    if (!rates.length) return { etat: 'vert', dit: `types : ${confs.length} programme(s) justes — ${confs.join(', ')}` };
    const muet = rates.find((x) => !x.erreurs.length);
    if (muet) return { etat: 'panne', dit: `types : ${muet.conf} n'a pas pu juger (code ${muet.code}) ${queue(muet.texte)}` };
    return { etat: 'rouge', dit: `types : ${rates.map((x) => `${x.conf}, ${x.erreurs.length} erreur(s)`).join(' ; ')}${[...new Set(rates.flatMap((x) => x.erreurs))].slice(0, 20).map((e) => `\n    ${e}`).join('')}${seuls.length ? `\n    et aucun programme ne lit ${seuls.join(', ')}` : ''}` };
}

/** Un passage d'un banc, dans l'Electron de la machine (better-sqlite3 y est bâti pour lui) : ses temps, ou la raison qui manque. */
function passer(x, cote, rang, options = []) {
    const sortie = path.join(TMP(), `${x.id}-${cote}-${rang}.json`);
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', TSX_TSCONFIG_PATH: path.join(RACINE, 'tsconfig.base.json') };
    delete env.GROUPE;
    const tsx = pathToFileURL(path.join(RACINE, 'node_modules/tsx/dist/loader.mjs')).href;
    const programme = path.join(RACINE, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
    // un dossier de données neuf à chaque passage : deux bancs refusent de partir sans lui (un clic pendant un travail de fond)
    env.IPTVNATOR_E2E_DATA_DIR = mkdtempSync(path.join(TMP(), 'donnees-'));
    const l = lancer(`${x.id}, ${cote}, passage ${rang}`, programme, ['--import', tsx, x.banc, '-', String(x.tours), sortie, ...options], { env, timeout: 10 * 60_000 });
    try {
        rmSync(env.IPTVNATOR_E2E_DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (e) {
        console.log(`un dossier de données reste : ${e.message}`); // de la place perdue, pas un chiffre faux
    }
    if (l.code !== 0 || !existsSync(sortie)) throw new Error(`le banc a raté (${cote}, passage ${rang}, code ${l.code}) ${queue(l.texte)}`);
    return JSON.parse(readFileSync(sortie, 'utf8'));
}
/** L'ordre des passages : neuf, ancien, ancien, neuf… une machine qui ralentit au fil du temps pèse pareil sur les deux. */
export const ordre = (fois) => Array.from({ length: fois }, (_, i) => (i % 2 ? ['ancien', 'neuf'] : ['neuf', 'ancien'])).flat();
function jouerMesure(x) {
    const t0 = Date.now();
    const vus = { neuf: [], ancien: [] };
    const garder = (cote, tours, temoin) => {
        const p = passageDe(tours, temoin);
        if (!p) throw new Error(`le banc ne dit pas « ${x.cle} » et son témoin, tour par tour (${cote})`);
        vus[cote].push(p);
    };
    try {
        if (x.avant === '--avant')
            for (let i = 1; i <= x.fois; i++) {
                const t = passer(x, 'les deux', i, ['--avant']).times;
                garder('neuf', t[x.cle], t.temoin);
                garder('ancien', t.avant, t.temoin);
            }
        else
            for (const [i, cote] of ordre(x.fois).entries())
                try {
                    if (cote === 'ancien' && x.avant === 'patch') console.log(`${x.id}, l'ancien code posé : ${poser(x.id).join(', ')}`);
                    const s = passer(x, cote, i + 1);
                    if (x.cle === '*') vus[cote].push(passagesDe(s));
                    else garder(cote, s.times[x.cle], s.times.temoin);
                } finally {
                    git(['reset', '-q', '--hard', 'HEAD']);
                }
        const j = (x.cle === '*' ? jugerGestes : jugerMesure)(x, vus.neuf, vus.ancien, `${cpus()[0]?.model.trim().replace(/\s+/g, ' ') ?? 'processeur inconnu'}, ${cpus().length} cœurs`);
        return { ...j, dit: `${j.dit} [${Math.round((Date.now() - t0) / 1000)} s]` };
    } catch (e) {
        return { etat: 'panne', dit: `${x.id} : ${e.message}` };
    }
}

/** GitHub coupe un message à 4 096 caractères : un jugement ne se coupe pas en deux, chaque paquet tient dans le sien. */
export function paquets(jugements, max = 3900) {
    const r = [];
    for (const etat of ['vert', 'rouge', 'panne']) {
        let taille = Infinity;
        for (const j of jugements.filter((x) => x.etat === etat)) {
            const dit = Buffer.byteLength(j.dit) > max ? { ...j, dit: `${Buffer.from(j.dit).subarray(0, max - 20).toString().replace(/\uFFFD$/, '')} […]` } : j;
            const n = Buffer.byteLength(dit.dit) + 1;
            if (taille + n > max) { r.push([]); taille = 0; }
            r.at(-1).push(dit);
            taille += n;
        }
    }
    return r;
}

// ——— avant un envoi : un fichier tombé dans une tranche de jest est-il cassé, ou instable ? (la 6, 25 déc. 2026)
const REJEUX = 3;
const A_REJOUER = 3;
const REJEU_MAX = 6 * 60_000;

/** Le nom, pour nx, du projet de ce fichier. */
function projetDe(f) {
    const p = proche(f, ['project.json'], existsSync);
    return p ? JSON.parse(readFileSync(p, 'utf8')).name : null;
}

/**
 * Les fichiers d'essais qui expliquent À EUX SEULS le rouge d'un « nx run-many » : { fichiers }, ou { refus }, et le rouge reste. Chaque tâche
 * tombée doit avoir un fichier nommé, chaque suite tombée aussi : un projet sans jest, une suite sans nom, une panne de nx ne passent pas.
 */
export function nommer(sortie, projet = projetDe) {
    const t = sortie.replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '');
    const vus = [...t.matchAll(/^\s*FAIL\s+(?:\S+\s+)?(\S+\.spec\.ts)\b/gm)].map((m) => m[1]);
    // jest dit chaque chute deux fois, dont une sans le dossier du projet
    const entier = (f) => /^(apps|libs|tools)\//.test(f);
    const fichiers = [...new Set(vus.filter(entier))];
    const perdu = vus.find((f) => !entier(f) && !fichiers.some((x) => x.endsWith(`/${f}`)));
    if (perdu) return { refus: `${perdu} : tombé, sans son projet` };
    const taches = [...new Set([...t.slice(t.lastIndexOf('Failed tasks:')).matchAll(/^\s*- (\S+):test\b/gm)].map((m) => m[1]))];
    if (!t.includes('Failed tasks:') || !taches.length) return { refus: 'nx ne nomme aucune tâche tombée' };
    if (!fichiers.length) return { refus: `aucun fichier d'essais nommé (${taches.join(', ')})` };
    if (fichiers.length > A_REJOUER) return { refus: `${fichiers.length} fichiers tombés, plus de ${A_REJOUER}` };
    const projets = fichiers.map(projet);
    const muette = taches.find((x) => !projets.includes(x));
    if (muette) return { refus: `${muette} : tombé sans un fichier d'essais nommé` };
    const ailleurs = fichiers.find((_, i) => !taches.includes(projets[i]));
    if (ailleurs) return { refus: `${ailleurs} : tombé, mais son projet n'est pas dans les tâches tombées` };
    const suites = [...t.matchAll(/^Test Suites: (\d+) failed/gm)].reduce((n, m) => n + Number(m[1]), 0);
    if (suites !== fichiers.length) return { refus: `${suites} suite(s) tombée(s), ${fichiers.length} nommée(s)` };
    if (/coverage threshold/.test(t)) return { refus: 'un seuil de couverture' };
    return { fichiers };
}

/** Chaque fichier seul, trois fois : { refus } au premier qui n'est pas vert. */
export function rejouerSeuls(fichiers, joue = jouer, heure = Date.now) {
    const debut = heure();
    for (let n = 1; n <= REJEUX; n++)
        for (const f of fichiers) {
            if (heure() - debut > REJEU_MAX) return { refus: `trop long à rejouer (plus de ${REJEU_MAX / 60_000} min)` };
            const { r, fin } = joue([f]);
            const j = jugerVert(f, r, fin);
            if (j.etat !== 'vert') return { refus: `rejoué seul, passage ${n} sur ${REJEUX} — ${j.dit}` };
        }
    return {};
}

function rejouer(sortie) {
    const { fichiers, refus } = nommer(readFileSync(sortie, 'utf8'));
    const raison = refus ?? rejouerSeuls(fichiers).refus;
    if (raison) {
        console.log(`le rouge reste : ${raison}`);
        return 1;
    }
    console.log(`::warning title=Jest, INSTABLE::${propre(`${fichiers.join(', ')} : tombé dans la tranche, vert ${REJEUX} fois rejoué seul — au tableau, à réparer`)}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `instables=${fichiers.join(', ')}\n`);
    return 0;
}

async function main(quoi) {
    const d = JSON.parse(readFileSync(`${DOSSIER}/demande.json`, 'utf8'));
    // une demande d'e2e n'a pas de petits essais : aucune machine pour eux
    if (quoi === 'repartir' && !d.petits) {
        console.log('petits=[]');
        return 0;
    }
    const p = verifier(d);
    if (quoi === 'repartir') {
        console.log(`petits=${JSON.stringify(repartir(p))}`);
        return 0;
    }
    const g = JSON.parse(process.env.GROUPE || 'null');
    const liste = g?.sorte === 'formes' ? p.formes : g?.rangs?.map((i) => p[g.sorte]?.[i]);
    if (!liste?.length || liste.some((x) => !x)) throw new Error(`groupe illisible : ${process.env.GROUPE}`);
    // setup-node fait de chaque ligne de tsc et d'eslint une annotation, et GitHub n'en garde que dix par étape : la nôtre s'y perdait (run 51136435497)
    for (const m of ['tsc', 'eslint-stylish', 'eslint-compact']) console.log(`::remove-matcher owner=${m}::`);
    const t0 = Date.now();
    let j = [];
    if (g.sorte === 'verts') {
        const { r, fin } = jouer(liste);
        j = liste.map((s) => jugerVert(s, r, fin));
    } else if (g.sorte === 'mesures') {
        j = liste.map((x) => jouerMesure(x));
    } else if (g.sorte === 'formes') {
        j = [formePrettier(liste, existsSync(`${DOSSIER}/base.patch`)), formeEslint(liste.filter((f) => existsSync(f))), await formeTypes(liste.filter((f) => existsSync(f)))];
    } else
        for (const x of liste) {
            const t = Date.now();
            let juge;
            try {
                console.log(`défaut ${x.id} posé : ${poser(x.id).join(', ')}`);
                const { r, fin } = jouer(x.specs);
                juge = jugerFausse(x, r, fin);
            } catch (e) {
                juge = { etat: 'panne', dit: `${x.id} : ${e.message}` };
            } finally {
                git(['reset', '-q', '--hard', 'HEAD']);
            }
            juge.dit += ` [${Math.round((Date.now() - t) / 1000)} s]`;
            j.push(juge);
        }
    for (const x of j) console.log(`${x.etat} : ${x.dit}`);
    const s = Math.round((Date.now() - t0) / 1000);
    const l = paquets(j);
    const titre = (i) => `Petits ${g.nom}${l.length > 1 ? `, partie ${i + 1} sur ${l.length}` : ''} (${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s)`;
    return Math.max(...l.map((x, i) => conclure(titre(i), x)));
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href) {
    let code = 2;
    try {
        if (!['repartir', 'jouer', 'rejouer'].includes(process.argv[2])) throw new Error('usage : repartir | jouer | rejouer <sortie de nx>');
        code = process.argv[2] === 'rejouer' ? rejouer(process.argv[3]) : await main(process.argv[2]);
    } catch (e) {
        console.error(`::error title=Petits essais::${propre(e.message)}`);
    }
    process.exit(code);
}
