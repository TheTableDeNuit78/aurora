// node --test tools/aurora-speed/backdrop-fill-ceiling.test.mjs (window 4, 27 Nov 2026, C158 a)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { judgeBackdropFill } from './backdrop-fill-ceiling.mjs';

const CEILINGS = { rapport: { max: 0.5 }, temoin: { maxMs: 40 } };
const SHIPPED = JSON.parse(
    readFileSync(
        new URL('./backdrop-fill-ceilings-f4.json', import.meta.url),
        'utf8'
    )
);
const same = (value) => [value, value, value];

test('each round is the longest block over the witness timed beside it', () => {
    const verdict = judgeBackdropFill(
        { lot: [6, 4, 9], temoin: [20, 20, 30] },
        CEILINGS
    );
    assert.equal(verdict.rapport, 0.3);
    assert.equal(verdict.mediane, 6);
    assert.equal(verdict.temoin, 20);
});

test('passes at the ceiling, falls just above it on a calm machine', () => {
    const at = judgeBackdropFill({ lot: same(10), temoin: same(20) }, CEILINGS);
    assert.equal(at.verdict, 'passe');
    assert.equal(at.code, 0);
    const above = judgeBackdropFill(
        { lot: same(10.2), temoin: same(20) },
        CEILINGS
    );
    assert.equal(above.verdict, 'tombé');
    assert.equal(above.code, 1);
    assert.equal(
        above.ligne,
        'tombé : plus long bloc du worker / témoin 0,51 pour un plafond de 0,5 (bloc 10,2 ms, témoin 20,0 ms pour 40 ms)'
    );
});

test('the old title-index trigger falls on the shipped ceilings, the narrowed one passes', () => {
    // notes/fenetre-4-travail/h26/4-8/plafond-1930/1-A, f4 at 19:30: the trigger of 5295b2967 (BACKDROP_FILL_SCHEMA_SQL).
    const legacy = {
        lot: [33.33, 40.78, 32.01, 32.04, 31.76, 39.54, 30.47],
        temoin: [29.57, 29.21, 30.07, 30.73, 30.84, 31.19, 29.82],
    };
    const verdict = judgeBackdropFill(legacy, SHIPPED);
    assert.equal(verdict.verdict, 'tombé', verdict.ligne);
    assert.equal(verdict.code, 1);
    // notes/fenetre-4-travail/h26/4-8/plafond-1930/2-B: 9411e9e95, the same rounds.
    const today = {
        lot: [3.12, 12.16, 3.17, 2.36, 3.67, 4.28, 2.54],
        temoin: [29.68, 29.35, 28.41, 34.11, 28.89, 29.66, 29.28],
    };
    assert.equal(judgeBackdropFill(today, SHIPPED).code, 0);
});

test('one slow round does not make it fall, a slow median does', () => {
    assert.equal(
        judgeBackdropFill({ lot: [5, 6, 90], temoin: same(20) }, CEILINGS).code,
        0
    );
    assert.equal(
        judgeBackdropFill({ lot: [5, 90, 90], temoin: same(20) }, CEILINGS)
            .code,
        1
    );
});

test('the witness above its own: the machine is loaded, run again, whatever the ratio', () => {
    const loaded = judgeBackdropFill(
        { lot: same(3), temoin: same(80) },
        CEILINGS
    );
    assert.equal(loaded.verdict, 'machine chargée');
    assert.equal(loaded.code, 3);
    assert.equal(
        judgeBackdropFill({ lot: same(200), temoin: same(80) }, CEILINGS).code,
        3
    );
});

test('nothing measured never passes; unpaired rounds and ceilings without a value are refused', () => {
    assert.notEqual(
        judgeBackdropFill({ lot: [], temoin: [] }, CEILINGS).code,
        0
    );
    assert.throws(
        () => judgeBackdropFill({ lot: [5, 6], temoin: [20] }, CEILINGS),
        /backdrop fill ceilings: the rounds do not pair \(2 fills, 1 witnesses\)/
    );
    assert.throws(
        () =>
            judgeBackdropFill(
                { lot: [5], temoin: [20] },
                { temoin: { maxMs: 40 } }
            ),
        /rapport without max/
    );
    assert.throws(
        () =>
            judgeBackdropFill(
                { lot: [5], temoin: [20] },
                { rapport: { max: 0.5 } }
            ),
        /temoin without maxMs/
    );
});
