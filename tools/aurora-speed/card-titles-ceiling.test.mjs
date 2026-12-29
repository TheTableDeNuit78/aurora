// node --test tools/aurora-speed/card-titles-ceiling.test.mjs (window 8, 22 Dec 2026, 5-NOMS-DES-CARTES-PLAFOND-25)
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { judgeCardTitles } from './card-titles-ceiling.mjs';

const CEILINGS = { noms: { maxMs: 25 }, temoin: { maxMs: 10 } };
const SHIPPED = new URL('./card-titles-ceilings-f5.json', import.meta.url);
const same = (value) => [value, value, value];

test('passes at the ceiling, falls just above it on a calm machine', () => {
    const at = judgeCardTitles({ noms: same(25), temoin: same(8) }, CEILINGS);
    assert.deepEqual([at.verdict, at.code], ['passe', 0]);
    const above = judgeCardTitles(
        { noms: same(25.1), temoin: same(8) },
        CEILINGS
    );
    assert.deepEqual([above.verdict, above.code], ['tombé', 1]);
    assert.equal(
        above.ligne,
        'tombé : les noms des cartes au lancement 25,1 ms pour un plafond de 25 ms (témoin 8,0 ms pour 10 ms)'
    );
});

test('it is judged on the median: one slow round out of three changes nothing', () => {
    const verdict = judgeCardTitles(
        { noms: [14, 90, 16], temoin: same(8) },
        CEILINGS
    );
    assert.deepEqual([verdict.mediane, verdict.code], [16, 0]);
});

test('a loaded machine never makes it fall, and never undoes a pass', () => {
    const slow = judgeCardTitles(
        { noms: same(40), temoin: same(10.1) },
        CEILINGS
    );
    assert.deepEqual([slow.verdict, slow.code], ['machine chargée', 3]);
    const fast = judgeCardTitles(
        { noms: same(20), temoin: same(10.1) },
        CEILINGS
    );
    assert.deepEqual([fast.verdict, fast.code], ['passe', 0]);
});

test('nothing measured never passes; unpaired rounds and ceilings without a value are refused', () => {
    const nothing = judgeCardTitles({ noms: [], temoin: [] }, CEILINGS);
    assert.notEqual(nothing.code, 0);
    assert.match(nothing.ligne, /rien mesuré/);
    assert.throws(
        () => judgeCardTitles({ noms: [20, 21], temoin: [8] }, CEILINGS),
        /the rounds do not pair \(2 reads, 1 witnesses\)/
    );
    assert.throws(
        () => judgeCardTitles({ noms: [20], temoin: [8] }, { noms: {} }),
        /noms without maxMs/
    );
    assert.throws(
        () =>
            judgeCardTitles(
                { noms: [20], temoin: [8] },
                { noms: { maxMs: 25 } }
            ),
        /temoin without maxMs/
    );
});

// Written by the first measure: until then run-speed-locks.sh says « pas encore de plafonds », and there is nothing to judge here.
const shippedOnly = {
    skip: existsSync(SHIPPED) ? false : 'card-titles-ceilings-f5.json: not yet',
};
test(
    'the shipped ceiling is the one Hugo gave, and the read without its index falls on it',
    shippedOnly,
    () => {
        const shipped = JSON.parse(readFileSync(SHIPPED, 'utf8'));
        assert.equal(shipped.noms.maxMs, 25);
        assert.ok(Number.isFinite(shipped.temoin.maxMs));
        assert.match(shipped.temoin.mesure_du, /\d+ déc\. 2026/);
        const { noms, temoin } = shipped.sans_index;
        assert.equal(
            judgeCardTitles({ noms, temoin }, shipped).verdict,
            'tombé'
        );
    }
);
