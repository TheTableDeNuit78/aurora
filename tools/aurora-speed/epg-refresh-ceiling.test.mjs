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

test('the old guide-index trigger and « everything rewritten » fall on the shipped ceilings, comparing first passes', () => {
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
    // notes/fenetre-4-travail/guide-source-otee/plafond-1222-1147, f4 at 11:47 on
    // 22 Dec 2026, when the ceiling went from 9.3 to 2.08 (24e1ffdef1).
    // passage-5, --avant: every programme rewritten (10.46 times the witness).
    const rewritten = {
        refresh: [
            1676.33, 1385.73, 1444.89, 1336.81, 1438.54, 1772.38, 1533.08,
        ],
        temoin: [189.02, 134.79, 121.85, 176.99, 136.85, 131.46, 146.57],
    };
    assert.equal(judgeEpgRefresh(rewritten, SHIPPED).verdict, 'tombé');
    // passage-1: only what changed is written, the highest ratio of the 5.
    const today = {
        refresh: [297.27, 257.68, 347.34, 243.54, 379.96, 304.84, 317.18],
        temoin: [196.74, 165.32, 130.71, 174.38, 124.21, 158.94, 127.04],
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
