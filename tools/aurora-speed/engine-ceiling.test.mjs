// node --test tools/aurora-speed/engine-ceiling.test.mjs (window 5, 23 Dec 2026, 5-PLAFONDS-DU-MOTEUR-F5)
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { judgeEngine } from './engine-ceiling.mjs';

const CEILINGS = {
    temoin: { nom: 'le témoin', max: 70 },
    verrous: [
        { nom: 'le guide entier', geste: 'guide-entier', max: 25 },
        { nom: 'en ce moment', geste: 'en-ce-moment', max: 44 },
    ],
};
const SHIPPED = new URL('./engine-ceilings-f5.json', import.meta.url);
const same = (value) => [value, value, value];
const judge = (guide, airing, temoin = 60) =>
    judgeEngine(
        {
            temoin: same(temoin),
            gestes: {
                'guide-entier': same(guide),
                'en-ce-moment': same(airing),
            },
        },
        CEILINGS
    );

test('passes at the ceiling, falls just above it on a calm machine', () => {
    assert.equal(judge(25, 44).code, 0);
    const fell = judge(25.1, 44);
    assert.equal(fell.code, 1);
    assert.deepEqual(fell.lignes, [
        'tombé : le guide entier 25,1 ms pour un plafond de 25 ms',
        'passe : en ce moment 44,0 ms pour un plafond de 44 ms',
        'témoin 60,0 ms pour 70 ms',
        'tombé : le guide entier 25,1 ms pour un plafond de 25 ms',
    ]);
});

test('a loaded machine never makes one fall, and never undoes a pass', () => {
    assert.equal(judge(40, 44, 70.1).code, 3);
    assert.equal(judge(20, 30, 70.1).code, 0);
});

// The alert after a new exe reads that line alone: a gesture that fell before one that held must be on it.
test('the last line is one verdict for all, naming each gesture that fell', () => {
    const last = (...times) => judge(...times).lignes.at(-1);
    assert.equal(
        last(20, 30),
        'passe : 2 geste(s) du moteur, chacun sous son plafond'
    );
    assert.match(last(40, 44), /^tombé : le guide entier 40,0 ms [^;]+$/);
    assert.match(last(40, 50), /^tombé : le guide .+ ; en ce moment 50,0 ms/);
    assert.match(last(40, 44, 70.1), /^machine chargée : le guide entier/);
});

test('each is judged on its median: one slow round out of three changes nothing', () => {
    const judged = judgeEngine(
        {
            temoin: same(60),
            gestes: { 'guide-entier': [5, 90, 6], 'en-ce-moment': same(20) },
        },
        CEILINGS
    );
    assert.deepEqual([judged.verrous[0].mediane, judged.code], [6, 0]);
});

test('a gesture nobody measured never passes; one without a ceiling is said', () => {
    const judged = judgeEngine(
        {
            temoin: same(60),
            gestes: { 'guide-entier': same(5), nouveautes: same(5) },
        },
        CEILINGS
    );
    assert.equal(judged.code, 1);
    assert.match(judged.lignes[1], /^tombé : en ce moment rien mesuré/);
    assert.ok(judged.lignes.includes('sans plafond : nouveautes'));
    assert.equal(judgeEngine({ temoin: [], gestes: {} }, CEILINGS).code, 3);
});

test('ceilings without a value are refused', () => {
    const times = { temoin: same(60), gestes: {} };
    assert.throws(() => judgeEngine(times, {}), /temoin without max/);
    assert.throws(
        () => judgeEngine(times, { temoin: { max: 70 }, verrous: [] }),
        /no verrous/
    );
    assert.throws(
        () =>
            judgeEngine(times, {
                temoin: { max: 70 },
                verrous: [{ nom: 'le guide entier', geste: 'guide-entier' }],
            }),
        /le guide entier without max/
    );
});

// Written by the first measure: until then run-speed-locks.sh says « pas encore de plafonds », and there is nothing to judge here.
const shippedOnly = {
    skip: existsSync(SHIPPED) ? false : 'engine-ceilings-f5.json: not yet',
};
test(
    'each shipped ceiling says its measure, and the old way falls on it',
    shippedOnly,
    () => {
        const shipped = JSON.parse(readFileSync(SHIPPED, 'utf8'));
        assert.ok(Number.isFinite(shipped.temoin.max));
        for (const lock of shipped.verrous) {
            assert.match(lock.mesure_du, /\d+ déc\. 2026/, lock.nom);
            assert.ok(lock.mesure <= lock.max, lock.nom);
            assert.ok(
                lock.avant > lock.max,
                `${lock.nom}: the old way, ${lock.avant} ms, passes under ${lock.max} ms`
            );
        }
    }
);
