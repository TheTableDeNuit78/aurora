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
    return { juste: j.etat === 'vert' && !pasVus.length, gestes: j.gestes, dit: `${pasVus.length ? `PAS VU BAISSER : ${pasVus.join(' ; ')}\n` : ''}${j.dit}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [geste, partie, ou, attendu] = process.argv.slice(2);
    const lire = (f) => passagesDe(partie, JSON.parse(readFileSync(f, 'utf8')));
    try {
        if (geste === 'lire') lire(ou);
        else if (geste === 'juger') {
            const cote = (c) => readdirSync(ou).filter((f) => f.startsWith(`${c}-`) && f.endsWith('.json')).sort().flatMap((f) => lire(path.join(ou, f)));
            const j = juger(partie, cote('avant'), cote('apres'), JSON.parse(attendu));
            console.log(j.dit);
            process.exitCode = j.juste ? 0 : 1;
        } else throw new Error(`« ${geste} » : lire ou juger`);
    } catch (e) {
        console.log(e.message);
        process.exitCode = geste === 'juger' ? 2 : 1;
    }
}
