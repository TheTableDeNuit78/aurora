// node missing-steps.cjs <passage-N.json> — the steps a pass could not measure, on one line (nothing when all of them were).
// pass.sh reads the first pass with it (window 2, 23 Dec 2026, 5-MESURE-ETAPE-MANQUANTE-ARRET-F2). A step the probe could not do carries
// « erreur » in the passage's JSON, at any depth; one that only says « absent » is not a failure (an older exe without that button).
// A file that cannot be read says nothing: the pass then leaves as before.
'use strict';
const fs = require('node:fs');

/** « <screen or dotted place> (<why>) » of every step that failed, in the order of the file. */
function missingSteps(passage, place = '') {
    if (!passage || typeof passage !== 'object') return [];
    const own =
        !Array.isArray(passage) && passage.erreur && !passage.absent
            ? [
                  `${passage.ecran || passage.nom || place || '?'} (${passage.erreur})`,
              ]
            : [];
    return own.concat(
        Object.entries(passage).flatMap(([key, value]) =>
            missingSteps(value, place ? `${place}.${key}` : key)
        )
    );
}

module.exports = { missingSteps };

if (require.main === module) {
    let passage = null;
    try {
        passage = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
    } catch {
        // said in the header: no answer, no refusal
    }
    const steps = missingSteps(passage);
    if (steps.length) console.log(steps.join(', '));
}
