// V1 — le juge des deux essais du Direct, avant contre après (la 3, 28 déc. 2026). Posé à côté d'ab-direct-*.e2e.ts sur la machine de GitHub.
//   node ab-juge.mjs lire <partie> <fichier.json>              code 0 : un passage entier ; 1 : sa raison
//   node ab-juge.mjs juger <partie> <dossier> <attendu, JSON>  code 0 : comme attendu ; 1 : non ; 2 : pas jugeable
//   partie : liste, joue (ses deux modes), joue-normal ou joue-reduit (un seul : l'autre ne doit pas y être, sa coupe n'aurait pas pris)
// LA RÈGLE est celle des neuf bancs (aurora-petits.mjs, comparerGeste et jugerGestes), rien n'en est recopié ici.
//   attendu : null, rien de remonté ; « égal », ni remonté ni baissé ; { "baisses": ["<geste>", …] }, ceux-là baissés, rien de remonté.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ICI = path.dirname(fileURLToPath(import.meta.url));
// AB_PETITS : son chemin sur ce PC, pour l'essai de ce fichier
const { jugerGestes } = await import(pathToFileURL(process.env.AB_PETITS || path.join(ICI, '../../../.github/scripts/aurora-petits.mjs')).href);

const MODES = { reduit: 'sans animations', normal: 'avec' };
// l'essai de la liste : du clic à la tuile, à son programme ; du clic à la 1re ligne de la liste, à son programme ; et les deux attentes
const LISTE = ['tuileVue', 'tuile', 'attenteTuile', 'lignes', 'programme', 'attente'];
const temps = (v) => Number.isFinite(v) && v >= 0;

/** Les passages d'un fichier : [{ geste: { ms, rapport } }] ; une erreur dit ce qui manque. */
export function passagesDe(partie, r) {
    const [sorte, seul] = partie.split('-');
    if (sorte === 'joue' && (!seul || MODES[seul])) {
        if (!temps(r.temoin) || r.temoin === 0) throw new Error('pas de témoin');
        const noms = Object.keys(r.times ?? {});
        if (!noms.length) throw new Error('aucun geste');
        const p = {};
        for (const nom of noms)
            for (const [mode, dit] of Object.entries(MODES)) {
                const ms = r.times[nom][mode];
                if (seul && mode !== seul) {
                    if (ms !== null) throw new Error(`${nom}, ${dit} : mesuré, sur la machine de l'autre mode`);
                    continue;
                }
                if (!temps(ms)) throw new Error(`${nom}, ${dit} : pas mesuré (${(r.measured ?? []).find((m) => m.name === nom && m.error)?.error ?? 'sans raison'})`);
                p[`${nom}, ${dit}`] = { ms, rapport: ms / r.temoin };
            }
        return [p];
    }
    if (partie !== 'liste') throw new Error(`partie inconnue : ${partie}`);
    const par = Object.fromEntries(Object.keys(MODES).map((mode) => [mode, (r.passages ?? []).filter((x) => x.mode === mode)]));
    if (!par.normal.length || par.normal.length !== par.reduit.length) throw new Error('autant de lancements avec que sans animations attendus');
    for (const x of r.passages) {
        if (x.dialogue || x.dejaVu) throw new Error(x.dialogue ? `une fenêtre s'est ouverte : ${x.dialogue}` : 'le programme se montrait avant le clic');
        const manque = LISTE.find((c) => !temps(x[c]));
        if (manque) throw new Error(`${manque}, ${MODES[x.mode]} : pas mesuré`);
    }
    // chaque lancement a son profil neuf : le n-ième de chaque mode fait un passage. Pas de témoin : aucun de ses temps n'est hors du code de l'app
    return par.normal.map((_, n) => Object.fromEntries(LISTE.flatMap((c) => Object.entries(MODES).map(([mode, dit]) => [`${c}, ${dit}`, { ms: par[mode][n][c], rapport: null }]))));
}

export function juger(partie, avant, apres, attendu) {
    if (avant.length < 7 || avant.length !== apres.length) throw new Error(`sept passages de chaque côté au moins, autant l'un que l'autre : ${avant.length} et ${apres.length}`);
    const baisses = attendu && typeof attendu === 'object' ? attendu.baisses : null;
    if (!(baisses ? baisses.length : attendu === null || attendu === 'égal')) throw new Error(`attendu pas compris : ${JSON.stringify(attendu)}`);
    const j = jugerGestes({ id: partie, attendu: baisses ? null : attendu, tours: partie.startsWith('joue') ? 3 : 1 }, apres, avant);
    const inconnu = (baisses ?? []).find((n) => !(n in j.gestes));
    if (inconnu) throw new Error(`« ${inconnu} » est attendu, et l'essai ne le joue pas (${Object.keys(j.gestes).join(' ; ')})`);
    const pasVus = (baisses ?? []).filter((n) => j.gestes[n] !== 'plus rapide');
    return { juste: j.etat === 'vert' && !pasVus.length, gestes: j.gestes, pasVus, dit: `${pasVus.length ? `PAS VU BAISSER : ${pasVus.join(' ; ')}\n` : ''}${j.dit}` };
}

const milieu = (l) => { const t = [...l].sort((a, b) => a - b); return t.length % 2 ? t[t.length >> 1] : (t[t.length / 2 - 1] + t[t.length / 2]) / 2; };
export const PRISES = 9;
/** Le témoin d'avant le 28 déc., 21:37 : la première prise de chaque tour, leur milieu arrondi. */
export const vieuxTemoin = (r) => Math.round(milieu(r.temoins.filter((_, i) => i % PRISES === 0)));
/**
 * Ce que le témoin a valu à chaque passage, et ce que celui d'avant aurait fait dire : la cause des quatre gestes pas vus du run 52373987230 se
 * lit là. Cela se lit, cela ne juge rien. Vide quand les fichiers n'ont pas chaque prise.
 */
export function temoinsDits(partie, avant, apres, attendu, gestes) {
    if (![...avant, ...apres].every((r) => r.temoins?.length && r.temoins.length % PRISES === 0)) return '';
    const cote = (l) => l.map((r) => `${r.temoin.toFixed(1)} (${vieuxTemoin(r)})`).join(' ').replaceAll('.', ',');
    const vieux = (l) => l.flatMap((r) => passagesDe(partie, { ...r, temoin: vieuxTemoin(r) }));
    const j = juger(partie, vieux(avant), vieux(apres), attendu);
    const autres = Object.keys(gestes).filter((n) => j.gestes[n] !== gestes[n]).map((n) => `${n} : ${j.gestes[n]}`);
    return `\ntémoin, et celui d'avant entre parenthèses — neuf ${cote(apres)} ; ancien ${cote(avant)}\navec celui d'avant : ${autres.join(' ; ') || 'les mêmes réponses'}`;
}

/**
 * Chaque tour, un par un, d'un geste pas vu baisser. « plein-ecran-choisir » (run 52373987230) sautait de 121 à 161 puis 199 ms du côté ralenti :
 * des pas de 40 ms, comme les images d'une chaîne à 25 par seconde ? Le milieu d'un passage ne le dit pas, ses tours si. Se lit, ne juge rien.
 */
export function toursDits(avant, apres, pasVus) {
    const deMode = (dit) => Object.keys(MODES).find((m) => MODES[m] === dit);
    const tours = (l, nom, mode) => l.map((r) => (r.measured ?? []).filter((m) => m.name === nom && m.mode === mode).map((m) => m.ms).join('/')).join(' ');
    return pasVus.map((geste) => {
        const [nom, dit] = geste.split(', ');
        return `\ntour par tour, ${geste} — neuf ${tours(apres, nom, deMode(dit))} ; ancien ${tours(avant, nom, deMode(dit))}`;
    }).join('');
}

/**
 * Ce que cette machine ne sait pas dire (run 52384079148 : son ralenti exprès pas vu, TABLEAU.md) : jugé ici comme les autres, mais c'est le PC
 * qui en décide. Nommé à chaque jugement, juste ou non.
 */
export const RESTE_AU_PC = ['plein-ecran-choisir, sans animations'];
export const resteDit = (gestes) => {
    const la = RESTE_AU_PC.filter((n) => n in gestes);
    return la.length ? `\nRESTE AU PC : ${la.join(' ; ')}` : '';
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [geste, partie, ou, attendu] = process.argv.slice(2);
    const lire = (f) => JSON.parse(readFileSync(f, 'utf8'));
    try {
        if (geste === 'lire') passagesDe(partie, lire(ou));
        else if (geste === 'juger') {
            const cote = (c) => readdirSync(ou).filter((f) => f.startsWith(`${c}-`) && f.endsWith('.json')).sort().map((f) => lire(path.join(ou, f)));
            const [avant, apres] = [cote('avant'), cote('apres')];
            const passages = (l) => l.flatMap((r) => passagesDe(partie, r));
            const j = juger(partie, passages(avant), passages(apres), JSON.parse(attendu));
            console.log(j.dit + resteDit(j.gestes) + toursDits(avant, apres, j.pasVus) + temoinsDits(partie, avant, apres, JSON.parse(attendu), j.gestes));
            process.exitCode = j.juste ? 0 : 1;
        } else throw new Error(`« ${geste} » : lire ou juger`);
    } catch (e) {
        console.log(e.message);
        process.exitCode = geste === 'juger' ? 2 : 1;
    }
}
