// The phone's gestures (window 8, 23 Dec 2026 ; 5-GESTES-F1 and 5-AUTRES-ECRANS-F1): from the raw lines the essay writes, one per
// gesture (brut.ndjson, aurora-telephone-gestes-vitesse.e2e.ts), to the passes check-speed-locks.mjs reads.
//   node telephone-passages.cjs <raw dir> <out dir> <passes>   → <out dir>/telephone-normal and telephone-reduit, passage-N.json
// Exit: 0 written; 1 a gesture failed, is missing or has no time, or the processor was no longer slowed down: said, nothing written.
// The witness is the slowed loop itself, in ms: none of the app's code runs in it, so it only tells how loaded the machine was.
// A gesture done once (joining the PC, the finger, the first channel) is given to both rounds: the judge and the ceilings read the second one.
// Its test: node --test tools/aurora-speed/telephone-passages.test.cjs
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const MODES = ['normal', 'reduit'];
const WITNESS = 'frein-compte';
// The essay's own gestures (its test compares the two): one that dies before its first gesture writes nothing, and nothing else would say it.
const TWO_ROUNDS = [
    'films-boite-ouvrir',
    'films-boite-fermer',
    'films-pastille-choisir',
    'films-pastille-tout',
    'films-defiler',
    'films-remonter',
    'fiche-resume-deplier',
    'fiche-resume-replier',
    'films-ouvrir-app-rouverte',
    'recherche-coller-app-rouverte',
    'films-mini-glisser',
    'accueil-mini-glisser',
    'direct-categories-ouvrir',
    'direct-categories-fermer',
    'direct-defiler',
    'direct-remonter',
    'accueil-defiler',
    'accueil-remonter',
    'tiroir-ouvrir',
    'tiroir-fermer',
    'copie-activite-allumer',
    'copie-activite-voir',
    'copie-activite-eteindre',
    'copie-favoris-allumer',
    'copie-favoris-voir',
    'copie-favoris-eteindre',
    'copie-historique-allumer',
    'copie-historique-voir',
    'copie-historique-eteindre',
];
const ONE_ROUND = [
    'doigt-jusquau-clic',
    'pc-code-refuse',
    'pc-connexion-dite',
    'pc-relie',
    'fiche-serie-ouvrir',
    'fiche-serie-rouvrir',
    'chaine-ouvrir',
    'frein-compte',
    'frein-app-rouverte',
    'frein-petit-lecteur',
    'frein-ouvrir',
    'frein-tiroir',
    'frein-pc',
    'frein-copies',
];
/** What each kind of gesture must have measured, besides `contenu`. */
const ALSO = [
    [/-(defiler|remonter|glisser)$/, ['pireImage']],
    [/-categories-(ouvrir|fermer)$|^tiroir-/, ['pose']],
    [/^pc-relie$/, ['demande']],
];
const alsoOf = (gesture) =>
    ALSO.filter(([which]) => which.test(gesture)).flatMap(([, what]) => what);

/** The passes of the two modes, or the reasons to give none. */
function passes(lines, wanted) {
    const faults = [];
    const one = (mode, n) => {
        const own = lines.filter((l) => l.passage === n && l.mode === mode);
        const say = (l, why) =>
            faults.push(
                `passage ${n}, ${mode}, ${l.geste} ${l.tour ?? 1} : ${why}`
            );
        for (const l of own) if (l.erreur) say(l, l.erreur);
        const step = (geste, tour) => {
            const seen = own.filter(
                (l) => l.geste === geste && l.tour === tour
            );
            if (seen.length !== 1) {
                say({ geste, tour }, `${seen.length} fois au lieu d’une`);
                return null;
            }
            const l = seen[0];
            const e = {
                ecran: geste,
                tour,
                ligne: l.ligne,
                contenu: geste.startsWith('frein-') ? l.boucle : l.contenu,
            };
            if (typeof l.complet === 'number') e.complet = l.complet;
            for (const what of alsoOf(geste)) e[what] = l[what];
            const without = ['contenu', ...alsoOf(geste)].filter(
                (what) => typeof e[what] !== 'number'
            );
            if (without.length && !l.erreur)
                say(l, `sans son temps (${without.join(', ')})`);
            return e;
        };
        const etapes = [
            ...TWO_ROUNDS.flatMap((g) => [step(g, 1), step(g, 2)]),
            ...ONE_ROUND.flatMap((g) => {
                const e = step(g, 1);
                return [e, e && { ...e, tour: 2 }];
            }),
        ];
        return { etapes: etapes.filter(Boolean) };
    };
    const of = (mode) =>
        Array.from({ length: wanted }, (_, i) => one(mode, i + 1));
    const [normal, reduit] = MODES.map(of);
    return { faults, normal, reduit };
}

module.exports = { passes, TWO_ROUNDS, ONE_ROUND, WITNESS, alsoOf };

function main([raw, out, count]) {
    const wanted = Number(count);
    if (!raw || !out || !Number.isInteger(wanted) || wanted < 1) {
        console.error(
            'usage : node telephone-passages.cjs <brut> <sortie> <passages>'
        );
        return 2;
    }
    const file = path.join(raw, 'brut.ndjson');
    const lines = fs.existsSync(file)
        ? fs
              .readFileSync(file, 'utf8')
              .split('\n')
              .filter(Boolean)
              .map((l) => JSON.parse(l))
        : [];
    const { faults, ...modes } = passes(lines, wanted);
    if (faults.length) {
        console.log(
            `TÉLÉPHONE, passages à refaire (${faults.length}) :\n${faults
                .slice(0, 12)
                .map((f) => `- ${f}`)
                .join('\n')}`
        );
        return 1;
    }
    for (const mode of MODES) {
        const dir = path.join(out, `telephone-${mode}`);
        fs.mkdirSync(dir, { recursive: true });
        modes[mode].forEach((p, i) =>
            fs.writeFileSync(
                path.join(dir, `passage-${i + 1}.json`),
                JSON.stringify(p)
            )
        );
    }
    console.log(`téléphone : ${wanted} passages lus, avec et sans animations`);
    return 0;
}
if (require.main === module) process.exitCode = main(process.argv.slice(2));
