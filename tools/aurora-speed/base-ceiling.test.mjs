// node --test tools/aurora-speed/base-ceiling.test.mjs (window 6, 23 Dec 2026)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DEMANDS, judgeBase } from './base-ceiling.mjs';

const KEYS = Object.keys(DEMANDS);
const CEILINGS = Object.fromEntries(
    ['temoin', ...KEYS].map((key) => [key, { maxMs: 30 }])
);
const times = (more = {}) => ({
    ...Object.fromEntries(
        ['temoin', ...KEYS].map((key) => [key, [10, 30, 90]])
    ),
    ...more,
});

test('each request is judged on its median: at its ceiling it holds, whatever the witness says', () => {
    const calm = judgeBase(times(), CEILINGS);
    assert.equal(calm.verdict, 'passe');
    assert.equal(calm.code, 0);
    assert.equal(calm.medianes.pays, 30);
    const slow = judgeBase(times({ temoin: [80, 90, 95] }), CEILINGS);
    assert.equal(slow.code, 0);
});

test('one over its ceiling falls, and is told first', () => {
    const { verdict, code, ligne } = judgeBase(
        times({ titres: [31, 31.5, 60] }),
        CEILINGS
    );
    assert.equal(verdict, 'tombé');
    assert.equal(code, 1);
    assert.ok(
        ligne.startsWith(`tombé : ${DEMANDS.titres} 31,5 ms pour 30 ms ; `),
        ligne
    );
    // Not timed at all is not held.
    assert.equal(judgeBase(times({ lot: [] }), CEILINGS).code, 1);
});

test('over its ceiling beside a slow witness, the machine is loaded: run again', () => {
    const { verdict, code } = judgeBase(
        times({ titres: [40, 41, 42], temoin: [31, 32, 33] }),
        CEILINGS
    );
    assert.equal(verdict, 'machine chargée');
    assert.equal(code, 3);
});

test('a ceilings file that forgets one of them is refused', () => {
    for (const key of ['temoin', ...KEYS])
        assert.throws(
            () => judgeBase(times(), { ...CEILINGS, [key]: {} }),
            new RegExp(`${key} without maxMs`)
        );
});

test('each shipped ceiling says its measure, and the old way falls on it', () => {
    const { _lire, temoin, ...shipped } = JSON.parse(
        readFileSync(
            new URL('./base-ceilings-f6.json', import.meta.url),
            'utf8'
        )
    );
    assert.match(_lire, /base-speed\.sh/);
    assert.ok(Number.isFinite(temoin.maxMs));
    assert.deepEqual(Object.keys(shipped), KEYS);
    for (const { nom, maxMs, mesure, avant, mesure_du } of Object.values(
        shipped
    )) {
        assert.match(mesure_du, /\d+ déc\. 2026/, nom);
        assert.ok(mesure <= maxMs, nom);
        assert.ok(
            avant > maxMs,
            `${nom}: the old way, ${avant} ms, passes under ${maxMs} ms`
        );
    }
});
