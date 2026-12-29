// V1 — le juge des gestes du téléphone, avant contre après (la 3, 28 déc. 2026). Posé à côté d'ab-telephone-*.e2e.ts sur la machine de GitHub.
//   node ab-telephone-juge.mjs lire <morceau> <dossier d'un passage>            code 0 : un passage entier ; 1 : sa raison
//   node ab-telephone-juge.mjs juger <morceau> <dossier des passages> <attendu, JSON>   code 0 : comme attendu ; 1 : non ; 2 : pas jugeable
//   morceau : compte-normal, compte-reduit, reste-normal, reste-reduit ; un passage : brut.ndjson, une ligne par geste et par tour, écrit par l'essai
// LA RÈGLE est celle des neuf bancs, par le juge du Direct (ab-juge.mjs, juger) ; les gestes et ce que chacun mesure : tools/aurora-speed/telephone-passages.cjs.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ICI = path.dirname(fileURLToPath(import.meta.url));
// AB_JUGE_DIRECT, AB_TELEPHONE_PASSAGES : leurs chemins sur ce PC, pour l'essai de ce fichier
const { juger: jugerPassages } = await import(pathToFileURL(process.env.AB_JUGE_DIRECT || path.join(ICI, 'ab-juge.mjs')).href);
const { TWO_ROUNDS, ONE_ROUND, alsoOf } = createRequire(import.meta.url)(process.env.AB_TELEPHONE_PASSAGES || path.join(ICI, '../../../tools/aurora-speed/telephone-passages.cjs'));

// les quatre essais d'un passage, et les gestes de chacun ; son témoin : « frein-<essai> », la boucle ralentie jouée à sa fin, sans rien de l'app dedans
const ESSAIS = { compte: /^(films|fiche|direct|accueil|doigt)-/, tiroir: /^tiroir-/, pc: /^pc-/, copies: /^copie-/ };
const MORCEAUX = { compte: ['compte'], reste: ['tiroir', 'pc', 'copies'] };
// le 2e tour, celui que lisent les plafonds du PC ; un geste joué une fois : le seul
const GESTES = [...TWO_ROUNDS.map((g) => [g, 2]), ...ONE_ROUND.filter((g) => !g.startsWith('frein-')).map((g) => [g, 1])].filter(([g]) => !g.startsWith('films-boite-'));
const perdu = GESTES.find(([g]) => Object.values(ESSAIS).filter((r) => r.test(g)).length !== 1);
if (perdu) throw new Error(`${perdu[0]} : dans aucun essai, ou dans deux`);
const temps = (v) => Number.isFinite(v) && v >= 0;

/** Un passage : { « geste » ou « geste, ce qu'il mesure de plus » : { ms, rapport au témoin de son essai } } ; une erreur dit ce qui manque. */
export function passageDe(morceau, lignes) {
    const [quoi, mode] = morceau.split('-');
    if (!MORCEAUX[quoi] || !['normal', 'reduit'].includes(mode)) throw new Error(`morceau inconnu : ${morceau}`);
    const siennes = lignes.filter((l) => l.mode === mode);
    // tous, pas le premier seul : un essai de 29 min qui n'en dit qu'un en coûte un autre pour chacun des suivants
    const ratees = siennes.filter((l) => l.erreur);
    if (ratees.length) throw new Error(ratees.map((l) => `${l.geste}, tour ${l.tour} : ${l.erreur}`).join(' ; '));
    const une = (geste, tour) => {
        const vues = siennes.filter((l) => l.geste === geste && l.tour === tour);
        if (vues.length !== 1) throw new Error(`${geste}, tour ${tour} : ${vues.length} fois au lieu d’une`);
        return vues[0];
    };
    const p = {};
    for (const essai of MORCEAUX[quoi]) {
        const temoin = une(`frein-${essai}`, 1).boucle;
        if (!temps(temoin) || temoin === 0) throw new Error(`frein-${essai} : pas de témoin`);
        for (const [geste, tour] of GESTES.filter(([g]) => ESSAIS[essai].test(g))) {
            const l = une(geste, tour);
            for (const mesure of ['contenu', ...alsoOf(geste)]) {
                if (!temps(l[mesure])) throw new Error(`${geste}, tour ${tour} : sans son temps (${mesure})`);
                p[mesure === 'contenu' ? geste : `${geste}, ${mesure}`] = { ms: l[mesure], rapport: l[mesure] / temoin };
            }
        }
    }
    return p;
}

/** Les passages d'un dossier, d'un côté : avant-1, avant-2… */
const cote = (morceau, dossier, c) => readdirSync(dossier).filter((d) => d.startsWith(`${c}-`)).sort().map((d) => passageDe(morceau, lignesDe(path.join(dossier, d))));
function lignesDe(dossier) {
    const f = path.join(dossier, 'brut.ndjson');
    if (!existsSync(f)) throw new Error('aucun geste écrit');
    return readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [geste, morceau, ou, attendu] = process.argv.slice(2);
    try {
        if (geste === 'lire') passageDe(morceau, lignesDe(ou));
        else if (geste === 'juger') {
            const j = jugerPassages(`telephone-${morceau}`, cote(morceau, ou, 'avant'), cote(morceau, ou, 'apres'), JSON.parse(attendu));
            console.log(j.dit);
            process.exitCode = j.juste ? 0 : 1;
        } else throw new Error(`« ${geste} » : lire ou juger`);
    } catch (e) {
        console.log(e.message);
        process.exitCode = geste === 'juger' ? 2 : 1;
    }
}
