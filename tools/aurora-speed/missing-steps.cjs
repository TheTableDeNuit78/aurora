// node missing-steps.cjs <passage-N.json> [<lourd.json>] — the steps a pass could not measure, on one line (nothing when all of them were).
// pass.sh reads the first pass with it (window 2, 23 Dec 2026, 5-MESURE-ETAPE-MANQUANTE-ARRET-F2). A step the probe could not do carries
// « erreur » in the passage's JSON, at any depth; one that only says « absent » is not a failure (an older exe without that button).
// A file that cannot be read says nothing: the pass then leaves as before.
// Given the heavy lock (.aurora/lourd.json), only a pass of the measure that holds it speaks (window 7, 25 Dec 2026): a measure replayed in the same
// folders finds there the passes of the time before, which may have failed on a step mended since.
// Given rien-<N>.txt, the note of a pass that wrote nothing at all, what that note says (window 6, 26 Dec 2026).
'use strict';
const fs = require('node:fs');

const NOTHING_WRITTEN = /(^|[\\/])rien-\d+\.txt$/;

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

/** Whether this pass was written since the measure that holds the heavy lock began; no lock, or another heavy than a measure: no. */
function ofThisMeasure(file, lockFile) {
    try {
        const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
        return lock.mesure === true && fs.statSync(file).mtimeMs >= lock.debut;
    } catch {
        return false;
    }
}

module.exports = { missingSteps };

if (require.main === module) {
    const [file, lockFile] = process.argv.slice(2);
    let passage = null;
    try {
        if (!lockFile || ofThisMeasure(file, lockFile)) {
            const text = fs.readFileSync(file, 'utf8');
            if (NOTHING_WRITTEN.test(file)) console.log(text.trim());
            else passage = JSON.parse(text);
        }
    } catch {
        // said in the header: no answer, no refusal
    }
    const steps = missingSteps(passage);
    if (steps.length) console.log(steps.join(', '));
}
