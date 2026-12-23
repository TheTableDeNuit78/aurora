// node --test tools/aurora-speed/import-ceiling.test.mjs (window 4, 27 Nov 2026, 4-R4 ; the ratio, 4-R4b)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { judgeImport, median, roundRatios } from './import-ceiling.mjs';

const CEILINGS = { rapport: { max: 14 }, temoin: { maxMs: 55 } };
const SHIPPED = JSON.parse(
    readFileSync(new URL('./import-ceilings-f4.json', import.meta.url), 'utf8')
);
const same = (value) => [value, value, value];

test('the median of the rounds, the upper middle one for an even count', () => {
    assert.equal(median([640, 610, 700]), 640);
    assert.equal(median([600, 620, 640, 900]), 640);
    assert.equal(median([]), null);
});

test('each round is the import over the witness timed beside it', () => {
    assert.deepEqual(
        roundRatios({ import: [700, 650, 600], temoin: [50, 50, 40] }),
        [14, 13, 15]
    );
    assert.equal(
        judgeImport({ import: [700, 650, 600], temoin: [50, 50, 40] }, CEILINGS)
            .rapport,
        14
    );
});

test('passes at the ceiling, falls just above it on a calm machine', () => {
    const at = judgeImport({ import: same(700), temoin: same(50) }, CEILINGS);
    assert.equal(at.verdict, 'passe');
    assert.equal(at.code, 0);
    const above = judgeImport(
        { import: same(701), temoin: same(50) },
        CEILINGS
    );
    assert.equal(above.verdict, 'tombé');
    assert.equal(above.code, 1);
    assert.equal(
        above.ligne,
        'tombé : rapport import/témoin 14,02 pour un plafond de 14 (import 701 ms, témoin 50,0 ms pour 55 ms)'
    );
});

test('a machine a few % slower slows the witness too: window 1 at 11:20 (658 ms, over the old 645) passes', () => {
    // notes/fenetre-1-26nov/fin/import-seul-1121/m1/import.json, f1 on 10309b2d8 — « tombé » under the absolute ceiling.
    const f1 = {
        import: [636.4, 625.7, 674.3, 657.9, 669.6, 659.5, 657.4],
        temoin: [46.89, 46.48, 47.68, 49.1, 47.51, 48.48, 47.26],
    };
    assert.ok(median(f1.import) > 645);
    // At the ceiling of its day: the import of that code falls on today's.
    const verdict = judgeImport(f1, CEILINGS);
    assert.equal(verdict.verdict, 'passe', verdict.ligne);
});

test('the mutant that makes the import slower (100 → 10 rows a statement) falls on the shipped ceilings', () => {
    // notes/fenetre-4-travail/h26/r4/sortie/rouge-10/import.json, f4 at 10:46.
    const mutant = {
        import: [871.3, 857.2, 865.8, 855.8, 891, 875.7, 859.2],
        temoin: [46.49, 46.31, 46.02, 51.52, 46.7, 47.59, 45.93],
    };
    const verdict = judgeImport(mutant, SHIPPED);
    assert.equal(verdict.verdict, 'tombé', verdict.ligne);
    assert.equal(verdict.code, 1);
    // The code before 4409083f68 (21 Dec 2026), measured at 10:45 in f4, falls too.
    const before = {
        import: [634, 626, 621.9, 618.2, 625.7, 617.6, 619.4],
        temoin: [47.68, 45.82, 46.13, 46.61, 46.24, 46.29, 46.15],
    };
    assert.equal(judgeImport(before, SHIPPED).verdict, 'tombé');
    // And today's code passes: the highest of its calm measures
    // (notes/fenetre-2-plan-lourd/import-cliquet/0736/m4/import.json).
    const today = {
        import: [399.2, 400.76, 324.86, 340.77, 364.71, 407.16, 415.86],
        temoin: [49.64, 46.97, 49.69, 50.07, 52.24, 56.8, 48.5],
    };
    assert.equal(judgeImport(today, SHIPPED).code, 0);
});

test('one slow round does not make it fall, a slow median does', () => {
    assert.equal(
        judgeImport({ import: [630, 640, 2000], temoin: same(50) }, CEILINGS)
            .code,
        0
    );
    assert.equal(
        judgeImport({ import: [630, 2000, 2000], temoin: same(50) }, CEILINGS)
            .code,
        1
    );
});

test('the witness above its own: the machine is loaded, run again, whatever the ratio', () => {
    const loaded = judgeImport(
        { import: same(1900), temoin: same(120) },
        CEILINGS
    );
    assert.equal(loaded.verdict, 'machine chargée');
    assert.equal(loaded.code, 3);
    // A ratio under its ceiling on a loaded machine proves nothing either: f4 at 11:34, witness rounds of 48 to 82 ms,
    // ratio 12.83 (calm: 13.4) — it said « passe » before 4-R4b's second look.
    const at1134 = {
        import: [688.6, 683.6, 834.5, 815.7, 711, 788.8, 641.8],
        temoin: [48.23, 75.46, 82, 51.06, 57.68, 61.1, 50.03],
    };
    const verdict = judgeImport(at1134, CEILINGS);
    assert.ok(verdict.rapport < CEILINGS.rapport.max);
    assert.equal(verdict.verdict, 'machine chargée', verdict.ligne);
    assert.equal(verdict.code, 3);
});

test('nothing measured never passes; unpaired rounds and ceilings without a value are refused', () => {
    assert.notEqual(judgeImport({ import: [], temoin: [] }, CEILINGS).code, 0);
    assert.throws(
        () => judgeImport({ import: [600, 610], temoin: [45] }, CEILINGS),
        /rounds do not pair/
    );
    assert.throws(
        () =>
            judgeImport(
                { import: [600], temoin: [45] },
                { temoin: { maxMs: 55 } }
            ),
        /rapport without max/
    );
    assert.throws(
        () =>
            judgeImport(
                { import: [600], temoin: [45] },
                { rapport: { max: 14 } }
            ),
        /temoin without maxMs/
    );
});
