// node --test tools/aurora-speed/epg-refresh-ceiling.test.mjs (window 4, 12 Dec 2026, 4-17)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { judgeEpgRefresh } from './epg-refresh-ceiling.mjs';

const CEILINGS = { rapport: { max: 2 }, temoin: { maxMs: 100 } };
const SHIPPED = JSON.parse(
    readFileSync(
        new URL('./epg-refresh-ceilings-f4.json', import.meta.url),
        'utf8'
    )
);
const same = (value) => [value, value, value];

test('each round is the refresh over the witness timed beside it', () => {
    const verdict = judgeEpgRefresh(
        { refresh: [60, 40, 90], temoin: [40, 40, 45] },
        CEILINGS
    );
    assert.equal(verdict.rapport, 1.5);
    assert.equal(verdict.mediane, 60);
    assert.equal(verdict.temoin, 40);
});

test('passes at the ceiling, falls just above it on a calm machine', () => {
    const at = judgeEpgRefresh(
        { refresh: same(80), temoin: same(40) },
        CEILINGS
    );
    assert.equal(at.verdict, 'passe');
    assert.equal(at.code, 0);
    const above = judgeEpgRefresh(
        { refresh: same(82), temoin: same(40) },
        CEILINGS
    );
    assert.equal(above.verdict, 'tombé');
    assert.equal(above.code, 1);
    assert.equal(
        above.ligne,
        'tombé : rapport rafraîchissement du guide/témoin 2,05 pour un plafond de 2 (rafraîchissement 82 ms, témoin 40,0 ms pour 100 ms)'
    );
});

test('one slow round does not make it fall, a slow median does', () => {
    assert.equal(
        judgeEpgRefresh({ refresh: [50, 60, 900], temoin: same(40) }, CEILINGS)
            .code,
        0
    );
    assert.equal(
        judgeEpgRefresh({ refresh: [50, 900, 900], temoin: same(40) }, CEILINGS)
            .code,
        1
    );
});

test('the witness above its own: the machine is loaded, run again, whatever the ratio', () => {
    const loaded = judgeEpgRefresh(
        { refresh: same(30), temoin: same(150) },
        CEILINGS
    );
    assert.equal(loaded.verdict, 'machine chargée');
    assert.equal(loaded.code, 3);
    assert.equal(
        judgeEpgRefresh({ refresh: same(2000), temoin: same(150) }, CEILINGS)
            .code,
        3
    );
});

test('nothing measured never passes; unpaired rounds and ceilings without a value are refused', () => {
    const nothing = judgeEpgRefresh({ refresh: [], temoin: [] }, CEILINGS);
    assert.notEqual(nothing.code, 0);
    assert.match(nothing.ligne, /rien mesuré/);
    assert.throws(
        () => judgeEpgRefresh({ refresh: [50, 60], temoin: [40] }, CEILINGS),
        /the rounds do not pair \(2 imports, 1 witnesses\)/
    );
    assert.throws(
        () =>
            judgeEpgRefresh(
                { refresh: [50], temoin: [40] },
                { temoin: { maxMs: 100 } }
            ),
        /rapport without max/
    );
    assert.throws(
        () =>
            judgeEpgRefresh(
                { refresh: [50], temoin: [40] },
                { rapport: { max: 2 } }
            ),
        /temoin without maxMs/
    );
});

test('the old guide-index trigger falls on the shipped ceilings, the narrowed one passes', () => {
    // notes/fenetre-4-travail/serie4-cedees/417/mesure-0941/passage-1, f4 at 10:22 on 12 Dec 2026:
    // --avant (the trigger without OF/WHEN), its lowest ratio of the 5 passes.
    const legacy = {
        refresh: [
            2308.09, 2372.58, 2325.84, 2285.03, 2402.63, 2308.71, 2060.31,
        ],
        temoin: [174.47, 183.68, 175.88, 137.59, 119, 117.74, 130.47],
    };
    const verdict = judgeEpgRefresh(legacy, SHIPPED);
    assert.equal(verdict.verdict, 'tombé', verdict.ligne);
    assert.equal(verdict.code, 1);
    // passage-5 (10:28): 2c870d551, the narrowed trigger, its highest ratio.
    const today = {
        refresh: [1016.96, 970.99, 927.35, 1135.78, 1339.3, 1274.18, 978.05],
        temoin: [138.79, 116.86, 116.35, 125.55, 141.35, 119.46, 134.13],
    };
    assert.equal(judgeEpgRefresh(today, SHIPPED).code, 0);
});

test('the shipped ceilings: a ratio and a witness ceiling, each with the measures it was set on', () => {
    assert.ok(Number.isFinite(SHIPPED.rapport.max) && SHIPPED.rapport.max > 0);
    assert.ok(
        Number.isFinite(SHIPPED.temoin.maxMs) && SHIPPED.temoin.maxMs > 0
    );
    assert.match(SHIPPED.rapport.mesure_du, /5 passages de 7 tours/);
    assert.match(SHIPPED.temoin.mesure_du, /\d+ déc\. 2026/);
    // Before 4-17 the same rounds sat well above the ceiling.
    assert.ok(SHIPPED.rapport.avant_mesure > 1.5 * SHIPPED.rapport.max);
});
