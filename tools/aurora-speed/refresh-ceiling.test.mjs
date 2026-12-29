// node --test tools/aurora-speed/refresh-ceiling.test.mjs (window 5, 30 Nov 2026, R5-mesure)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { judgeRefresh, median, roundRatios } from './refresh-ceiling.mjs';

const CEILINGS = { rapport: { max: 3 }, temoin: { maxMs: 400 } };
const SHIPPED = JSON.parse(
    readFileSync(new URL('./refresh-ceilings-f5.json', import.meta.url), 'utf8')
);
const same = (value) => [value, value, value];

test('the rounds pair the update with the witness timed beside it, the median taken as the import lock does', () => {
    assert.deepEqual(
        roundRatios({ import: [900, 800, 1000], temoin: [300, 400, 250] }),
        [3, 2, 4]
    );
    assert.equal(median([3, 2, 4]), 3);
    const judged = judgeRefresh(
        { enPlace: [900, 800, 1000], temoin: [300, 400, 250] },
        CEILINGS
    );
    assert.equal(judged.rapport, 3);
    assert.equal(judged.mediane, 900);
    assert.equal(judged.temoin, 300);
});

test('an update at its ceiling passes, one over it falls, and the line says so in its own words', () => {
    const passes = judgeRefresh(
        { enPlace: same(900), temoin: same(300) },
        CEILINGS
    );
    assert.equal(passes.verdict, 'passe');
    assert.equal(passes.code, 0);
    assert.match(passes.ligne, /^passe : rapport mise à jour en place\/témoin 3,00 pour un plafond de 3 /);
    assert.match(passes.ligne, /\(mise à jour 900 ms, témoin 300,0 ms pour 400 ms\)$/);
    const falls = judgeRefresh(
        { enPlace: same(960), temoin: same(300) },
        CEILINGS
    );
    assert.equal(falls.verdict, 'tombé');
    assert.equal(falls.code, 1);
    assert.doesNotMatch(falls.ligne, /import/);
});

test('the old path — empty the catalog, then import it again — falls whatever the machine', () => {
    // Before R5 (1f4054351), « Actualiser » took several times the in-place update's time against the same witness.
    const before = judgeRefresh(
        { enPlace: same(6 * 900), temoin: same(300) },
        CEILINGS
    );
    assert.equal(before.code, 1);
});

test('a witness over its own ceiling says « machine chargée », whatever the ratio', () => {
    for (const enPlace of [same(100), same(9000)]) {
        const loaded = judgeRefresh({ enPlace, temoin: same(500) }, CEILINGS);
        assert.equal(loaded.verdict, 'machine chargée');
        assert.equal(loaded.code, 3);
    }
});

test('rounds that do not pair, or a ceiling without its numbers, are refused', () => {
    assert.throws(
        () => judgeRefresh({ enPlace: [900, 900], temoin: [300] }, CEILINGS),
        /do not pair/
    );
    assert.throws(
        () => judgeRefresh({ enPlace: same(900), temoin: same(300) }, { temoin: { maxMs: 400 } }),
        /rapport without max/
    );
});

test('the shipped ceilings: a ratio and a witness ceiling, each with the measures it was set on', () => {
    assert.ok(Number.isFinite(SHIPPED.rapport.max) && SHIPPED.rapport.max > 0);
    assert.ok(Number.isFinite(SHIPPED.temoin.maxMs) && SHIPPED.temoin.maxMs > 0);
    assert.match(SHIPPED.rapport.mesure_du, /\d+ nov\. 2026/);
    assert.match(SHIPPED.temoin.mesure_du, /\d+ nov\. 2026/);
    // The old path stays far over the ceiling: the lock tells a return to the re-import from noise.
    assert.ok(SHIPPED.rapport.avant_mesure > 2 * SHIPPED.rapport.max);
});
