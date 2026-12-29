// node --test tools/aurora-speed/refresh-ceiling.test.mjs (window 5, 30 Nov 2026, R5-mesure)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { judgeBackgroundClicks, WORKS } from './background-click-ceiling.mjs';
import {
    judgeClickDuringRefresh,
    judgeRefresh,
    median,
    roundRatios,
} from './refresh-ceiling.mjs';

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
    assert.match(
        passes.ligne,
        /^passe : rapport mise à jour en place\/témoin 3,00 pour un plafond de 3 /
    );
    assert.match(
        passes.ligne,
        /\(mise à jour 900 ms, témoin 300,0 ms pour 400 ms\)$/
    );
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
        () =>
            judgeRefresh(
                { enPlace: same(900), temoin: same(300) },
                { temoin: { maxMs: 400 } }
            ),
        /rapport without max/
    );
});

test('the shipped ceilings: a ratio and a witness ceiling, each with the measures it was set on', () => {
    assert.ok(Number.isFinite(SHIPPED.rapport.max) && SHIPPED.rapport.max > 0);
    assert.ok(
        Number.isFinite(SHIPPED.temoin.maxMs) && SHIPPED.temoin.maxMs > 0
    );
    assert.match(SHIPPED.rapport.mesure_du, /\d+ nov\. 2026/);
    assert.match(SHIPPED.temoin.mesure_du, /\d+ nov\. 2026/);
    // The old path stays far over the ceiling: the lock tells a return to the re-import from noise.
    assert.ok(SHIPPED.rapport.avant_mesure > 2 * SHIPPED.rapport.max);
});

// 5-ACTUALISER-CATALOGUE-A-PART-F3 (window 3, 23 Dec 2026).
test('a click made during the update is judged in ms on the slowest of each round, its witness the same clicks alone', () => {
    const ceilings = { clic: { maxMs: 40 }, temoin: { maxMs: 30 } };
    const passes = judgeClickDuringRefresh(
        { during: [20, 40, 900], alone: same(12) },
        ceilings
    );
    assert.deepEqual([passes.verdict, passes.code], ['passe', 0]);
    assert.equal(
        passes.ligne,
        'passe : le clic le plus lent pendant « Actualiser » 40,0 ms pour un plafond de 40 ms (sans mise à jour 12,0 ms pour 30 ms)'
    );
    // The way before: the click waited for the whole comparison.
    const falls = judgeClickDuringRefresh(
        { during: same(665), alone: same(12) },
        ceilings
    );
    assert.deepEqual([falls.verdict, falls.code], ['tombé', 1]);
    for (const alone of [same(31), []])
        assert.equal(
            judgeClickDuringRefresh({ during: same(20), alone }, ceilings).code,
            3
        );
    assert.equal(
        judgeClickDuringRefresh({ during: [], alone: same(12) }, ceilings).code,
        1
    );
});

// 5-PLAFONDS-TRAVAUX-DE-FOND-F3 (window 3, 23 Dec 2026).
const BACKGROUND = {
    temoin: { maxMs: 25 },
    choix: { maxMs: 30 },
    pistes: { maxMs: 25 },
    noms: { maxMs: 25 },
    relecture: { maxMs: 35 },
    lot: { maxMs: 22 },
};
const HOLDS = {
    alone: same(4),
    choix: [10, 30, 900],
    pistes: same(5),
    noms: same(6),
    relecture: same(15),
    lot: same(2),
};

test('a click during the background work: each work judged on the median of its rounds, the line names all four', () => {
    const judged = judgeBackgroundClicks(HOLDS, BACKGROUND);
    assert.deepEqual([judged.verdict, judged.code], ['passe', 0]);
    assert.deepEqual(judged.medianes, {
        temoin: 4,
        choix: 30,
        pistes: 5,
        noms: 6,
        relecture: 15,
        lot: 2,
    });
    assert.equal(
        judged.ligne,
        'passe : un clic pendant le choix des titres à écouter 30,0 ms pour 30 ms ; ' +
            'un clic pendant le choix des fichiers à lire 5,0 ms pour 25 ms ; ' +
            'un clic pendant le choix des titres à nommer 6,0 ms pour 25 ms ; ' +
            'un clic pendant la relecture des titres écoutés 15,0 ms pour 35 ms ; ' +
            'dix lots de 25 titres écoutés 2,0 ms pour 22 ms (sans travail de fond 4,0 ms pour 25 ms)'
    );
});

test('one background work over its ceiling, or never timed, falls, and the line begins with it', () => {
    for (const key of Object.keys(WORKS)) {
        const slow = judgeBackgroundClicks(
            { ...HOLDS, [key]: same(932) },
            BACKGROUND
        );
        assert.deepEqual([slow.verdict, slow.code], ['tombé', 1], key);
        assert.ok(slow.ligne.startsWith(`tombé : ${WORKS[key]} 932,0 ms`));
        const none = judgeBackgroundClicks({ ...HOLDS, [key]: [] }, BACKGROUND);
        assert.equal(none.code, 1, key);
        assert.ok(none.ligne.startsWith(`tombé : ${WORKS[key]} rien mesuré`));
    }
});

test('the background work: a loaded machine says so whatever the works, and a missing ceiling is refused', () => {
    for (const alone of [same(26), []]) {
        const loaded = judgeBackgroundClicks(
            { ...HOLDS, alone, choix: same(932) },
            BACKGROUND
        );
        assert.deepEqual([loaded.verdict, loaded.code], ['machine chargée', 3]);
    }
    for (const key of Object.keys(BACKGROUND))
        assert.throws(
            () => judgeBackgroundClicks(HOLDS, { ...BACKGROUND, [key]: {} }),
            new RegExp(`${key} without maxMs`)
        );
});

const SHIPPED_BACKGROUND = JSON.parse(
    readFileSync(
        new URL('./background-click-ceilings-f3.json', import.meta.url),
        'utf8'
    )
);

test('the shipped ceilings of the background work: tight on their own measure, and each way before falls on its own', () => {
    const { temoin } = SHIPPED_BACKGROUND;
    const works = Object.keys(WORKS);
    for (const key of ['temoin', ...works]) {
        const { maxMs, mediane, mesure_du } = SHIPPED_BACKGROUND[key];
        assert.ok(maxMs > mediane, key);
        // A sixth over the measure, 20 ms at least: a ceiling raised without a new measure falls here.
        assert.ok(
            maxMs <= Math.ceil(mediane + Math.max(20, mediane / 6)) + 1,
            key
        );
        assert.match(mesure_du, /\d+ déc\. 2026/);
    }
    const calm = Object.fromEntries(
        works.map((key) => [key, same(SHIPPED_BACKGROUND[key].mediane)])
    );
    const judged = (times) =>
        judgeBackgroundClicks(
            { alone: same(temoin.mediane), ...calm, ...times },
            SHIPPED_BACKGROUND
        ).code;
    assert.equal(judged({}), 0);
    for (const key of works)
        assert.equal(
            judged({ [key]: same(SHIPPED_BACKGROUND[key].avant_mesure) }),
            1,
            key
        );
});

const SHIPPED_CLICK = JSON.parse(
    readFileSync(
        new URL('./refresh-click-ceilings-f3.json', import.meta.url),
        'utf8'
    )
);

test('the shipped ceilings of the click: tight on their own measure, and the way before falls on them', () => {
    for (const { maxMs, mediane, mesure_du } of [
        SHIPPED_CLICK.clic,
        SHIPPED_CLICK.temoin,
    ]) {
        assert.ok(maxMs > mediane);
        // A sixth over the measure, 20 ms at least: a ceiling raised without a new measure falls here.
        assert.ok(maxMs <= Math.ceil(mediane + Math.max(20, mediane / 6)) + 1);
        assert.match(mesure_du, /\d+ déc\. 2026/);
    }
    const { clic, temoin } = SHIPPED_CLICK;
    assert.ok(clic.avant_mesure > 2 * clic.maxMs);
    const judged = (during) =>
        judgeClickDuringRefresh(
            { during: same(during), alone: same(temoin.mediane) },
            SHIPPED_CLICK
        ).code;
    assert.deepEqual([judged(clic.mediane), judged(clic.avant_mesure)], [0, 1]);
});
