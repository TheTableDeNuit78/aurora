import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
    judge,
    median,
    readPasses,
    sheetSeen,
    stat,
    windows,
} from './check-speed-locks.mjs';

import { stillOpen } from './passes-enough.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, 'fixtures');
/**
 * The ceilings the frozen series below were posed with. Those of the exe came down on 23 Dec 2026 (Hugo: « Pas mettre des verrous
 * trop hauts »), under what an exe of November took: a frozen series keeps the ceilings of its day, and « today's ceilings are the
 * ones posed then, or lower » ties the two.
 */
const POSED = path.join(FIX, 'ceilings-posed');
const CEILINGS = path.join(POSED, 'ceilings-f1.json');
const series = (name) => readPasses(path.join(FIX, name));
const live = JSON.parse(
    fs.readFileSync(path.join(HERE, 'ceilings-f1.json'), 'utf8')
);
const posedF1 = JSON.parse(fs.readFileSync(CEILINGS, 'utf8'));
/**
 * The posed ceilings, plus the locks retired since (`retires`): Nouveautés (e) left with its page (R3b; Hugo, 29 Nov 2026 at 20:42
 * and 20:48, C215 a). The frozen series of 27 and 28 Nov measured it, and these tests keep judging them as they were.
 */
const ceilings = {
    ...posedF1,
    verrous: [...posedF1.verrous, ...posedF1.retires],
};
/** The same ceilings, with only the locks of one screen or more. */
const only = (...screens) => ({
    ...ceilings,
    verrous: ceilings.verrous.filter((v) => screens.includes(v.ecran)),
});
const home = only('accueil');
const grid = only('films', 'series');
/**
 * The same ceilings without the locks posed after a frozen series was measured, each named by its screen, its tour and, when two
 * locks share them, its measure. Such a series never measured their step, and the judge rightly makes a lock with nothing measured
 * fall ('rien mesuré'): a test on an older series judges only the locks that existed then, never « what happens to be measured »,
 * which would hide a real 'rien mesuré'. The series of 27 Nov 2026 at 11:10 (fin-1110) judges them all.
 */
const without = (c, posed) => ({
    ...c,
    verrous: c.verrous.filter(
        (v) =>
            !posed.some(
                ([ecran, tour, mesure]) =>
                    v.ecran === ecran &&
                    v.tour === tour &&
                    (mesure === undefined || v.mesure === mesure)
            )
    ),
});
/** The locks of the 1 posed on 27 Nov 2026 at 11:23, on the series of 11:10: a, the reopened sheet; e, Nouveautés. */
const POSED_F1_1123 = [
    ['fiche', 2],
    ['nouveautes', 1],
];
/**
 * 1-m's Direct « Tout » (lock 7 of ceilings-f1.json) reads « apresImage » since 27 Nov 2026 at 16:45: its « contenu » has two modes,
 * ~31-35 or ~40-46 ms, in every exe — whether Angular's tick wins its setTimeout/requestAnimationFrame race decides whether the probe
 * reads before or after it — while the frame that shows the channels ends at 49-58 ms in every exe (notes/fenetre-1-27nov/verrou-1m/
 * p4.txt, 24 passes, 16:33-16:41). The series before measure.cjs gave « apresImage » never measured it.
 */
const POSED_F1_1645 = [['direct', 1, 'apresImage']];
/**
 * Nouveautés (e) reads « apresImage » since 28 Nov 2026 (A 4 of series 1, notes/fenetre-1-28nov/a4-modes.txt): without animations its
 * « contenu » rang 35 ms before the first card's image was finished (contenu 33-44, image 66-86 over 12 passes) — one mode, not 1-m's
 * race. The series measured before (fin-1110) judged its « contenu » under the ceilings of 11:23 (90, 50 on a quiet machine):
 * `asPosedAt1123` gives them back to those series, as they were then.
 */
const asPosedAt1123 = (c) => ({
    ...c,
    verrous: c.verrous.map((v) =>
        v.ecran === 'nouveautes' && v.tour === 1
            ? {
                  ...v,
                  mesure: 'contenu',
                  reduitMax: 90,
                  calme: { ...v.calme, reduitMax: 50 },
              }
            : v
    ),
});
const before1123 = without(ceilings, [...POSED_F1_1123, ...POSED_F1_1645]);
const beforeImage = asPosedAt1123(without(ceilings, POSED_F1_1645));

test('median of odd and even lists', () => {
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([1, 2, 3, 4]), 3);
});

// The series measured on 27 Nov 2026, 00:32-00:39 (3 passes each, hidden desktop): the exe before 1-a and the exe with it.
test('the Home locks fall on the exe before 1-a (its fades cost 34 and 37 ms)', () => {
    const r = judge(
        series('1-a/before-normal'),
        series('1-a/before-reduced'),
        home
    );
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, true);
    assert.deepEqual(
        r.rows.map((row) => row.cost),
        [34, 37]
    );
    assert.ok(
        r.rows.every((row) => row.faults.some((f) => f.startsWith('coût')))
    );
});

test('the Home locks pass on the exe with 1-a (its fades cost 3 and 13 ms)', () => {
    const r = judge(
        series('1-a/after-normal'),
        series('1-a/after-reduced'),
        home
    );
    assert.equal(r.fell, false);
    assert.deepEqual(
        r.rows.map((row) => row.cost),
        [3, 13]
    );
});

// The series measured on 27 Nov 2026, 01:04-01:10: the exe with 1-a alone and the exe with 1-h too, in turns.
test('every lock passes on the exe with 1-h (the posters cost 21, 21 and 11 ms)', () => {
    const r = judge(
        series('1-h/after-normal'),
        series('1-h/after-reduced'),
        before1123
    );
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, false);
    assert.deepEqual(
        r.rows.map((row) => [row.lock.ecran, row.lock.tour, row.cost]),
        [
            ['accueil', 1, 25],
            ['accueil', 2, -2],
            ['films', 2, 21],
            ['series', 1, 21],
            ['series', 2, 11],
            // The launch (no coutMax): sans animations 536, under the loose 600; the witness 32 is over the calm 27.
            ['demarrage', undefined, 53],
            // Films' 1st visit (#11, B and A): no coutMax, only its ceilings without animations. (1-m's Direct « Tout » reads
            // « apresImage » since 16:45, which this series never measured: POSED_F1_1645.)
            ['films', 1, 101],
        ]
    );
    const launch = r.rows.find((row) => row.lock.ecran === 'demarrage');
    assert.deepEqual(launch.reduced, { med: 536, min: 498, max: 555 });
    assert.equal(launch.quiet, false);
});

// The series measured on 27 Nov 2026 on a quiet machine (witness 23): 05:29, the exe before B (51eed4ccb) and A (e52bfc674);
// 07:38, the exe with both.
const step = (ecran, tour) => ({
    ...ceilings,
    verrous: ceilings.verrous.filter(
        (v) => v.ecran === ecran && v.tour === tour
    ),
});

test('the lock of Films’ 1st visit falls on a quiet machine on the exe before B and A (515 > 490)', () => {
    const r = judge(
        series('films-t1/before-normal'),
        series('films-t1/before-reduced'),
        step('films', 1)
    );
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, true);
    const [row] = r.rows;
    assert.deepEqual(row.reduced, { med: 515, min: 484, max: 535 });
    assert.equal(row.quiet, true);
    assert.deepEqual(row.faults, [
        'au calme (témoin 23 ≤ 27) sans animations 515 > 490',
    ]);
});

// (Until 16:45 this test also read 1-m's Direct « Tout » here, « contenu » 32: the fast mode of its race; POSED_F1_1645.)
test('every lock of the 1 passes on the exe with B and A (Films’ 1st visit 421)', () => {
    const r = judge(
        series('films-t1/after-normal'),
        series('films-t1/after-reduced'),
        before1123
    );
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, false);
    const films = r.rows.find(
        (row) => row.lock.ecran === 'films' && row.lock.tour === 1
    );
    assert.deepEqual(films.reduced, { med: 421, min: 421, max: 428 });
    assert.equal(films.quiet, true);
});

// The short passes where Series is visited first (MESURE_SERIES_D_ABORD=1, 27 Nov 2026, 08:03-08:06, quiet machine): the exe
// before A (B alone) and the exe with it, alternated, without animations. Judged on series-first-ceilings-f1.json, the same
// directory given twice, as run-speed-locks.sh does.
const SERIES_FIRST = JSON.parse(
    fs.readFileSync(path.join(POSED, 'series-first-ceilings-f1.json'), 'utf8')
);

test('the lock of Series visited first falls on a quiet machine on the exe before A (588 > 500)', () => {
    const before = series('series-first/before');
    const r = judge(before, before, SERIES_FIRST);
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, true);
    assert.deepEqual(r.rows[0].reduced, { med: 588, min: 544, max: 628 });
    assert.deepEqual(r.rows[0].faults, [
        'au calme (témoin 30 ≤ 33) sans animations 588 > 500',
    ]);
});

test('the lock of Series visited first passes on the exe with A (424)', () => {
    const after = series('series-first/after');
    const r = judge(after, after, SERIES_FIRST);
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, false);
    assert.deepEqual(r.rows[0].reduced, { med: 424, min: 400, max: 443 });
    assert.equal(r.rows[0].quiet, true);
});

test('no ceilings-*.json glob takes the Series-first ceilings: the full series never judges them', () => {
    assert.equal(
        /^ceilings-.+\.json$/.test('series-first-ceilings-f1.json'),
        false
    );
});

test('the grid locks fall on the posters of before 1-a (their fade cost 94 and 104 ms)', () => {
    const r = judge(
        series('1-a/before-normal'),
        series('1-a/before-reduced'),
        grid
    );
    assert.equal(r.fell, true);
    const fell = r.rows
        .filter((row) => row.faults.some((f) => f.startsWith('coût')))
        .map((row) => [row.lock.ecran, row.lock.tour, row.cost]);
    assert.deepEqual(fell, [
        ['films', 2, 94],
        ['series', 1, 104],
    ]);
});

test('a loaded machine (witness over its ceiling) skips the absolute ceilings, not the costs', () => {
    const loaded = {
        ...home,
        temoin: { ...home.temoin, reduitMax: 10 },
        verrous: home.verrous.map((v) => ({ ...v, reduitMax: 1 })),
    };
    const after = judge(
        series('1-a/after-normal'),
        series('1-a/after-reduced'),
        loaded
    );
    assert.equal(after.witness.loaded, true);
    assert.equal(after.fell, false);
    const before = judge(
        series('1-a/before-normal'),
        series('1-a/before-reduced'),
        loaded
    );
    assert.equal(before.fell, true);
});

test('a pass that saw nothing makes its lock fall', () => {
    const normal = series('1-a/after-normal');
    normal[0].etapes.find(
        (e) => e.ecran === 'accueil' && e.tour === 1
    ).contenu = null;
    const r = judge(normal, series('1-a/after-reduced'), home);
    assert.equal(r.fell, true);
    assert.deepEqual(r.rows[0].faults, ['rien mesuré']);
});

test('a part played alone: only its screens are judged, what it saw nothing of falls, and two parts are no part', () => {
    const lock = (ecran) => ({
        nom: ecran,
        ecran,
        tour: 1,
        mesure: 'contenu',
        reduitMax: 50,
    });
    const ceilings = {
        temoin: { ...lock('temoin') },
        verrous: ['a', 'b', 'c'].map(lock),
    };
    const pass = (seen, partie) => ({
        partie,
        etapes: Object.entries({ temoin: 20, ...seen }).map(
            ([ecran, contenu]) => ({ ecran, tour: 1, contenu })
        ),
    });
    const read = (...passes) => {
        const r = judge(passes, passes, ceilings);
        return [r.fell, r.rows.map((x) => x.lock.ecran).join(''), r.notAsked];
    };
    const ab = { nom: 'ab', ecrans: ['temoin', 'a', 'b'] };
    const both = { a: 30, b: 30 };
    assert.deepEqual(read(pass(both, ab), pass(both, ab)), [false, 'ab', 1]);
    // Asked for and never seen, or too slow: it falls
    assert.deepEqual(read(pass({ a: 30 }, ab)), [true, 'ab', 1]);
    assert.deepEqual(read(pass({ a: 30, b: 51 }, ab)), [true, 'ab', 1]);
    // Nothing said, said by one pass only, two parts, or a part this file knows nothing of: the whole file, and what is missing falls
    const c = { nom: 'c', ecrans: ['temoin', 'c'] };
    const other = { nom: 'd', ecrans: ['temoin', 'd'] };
    for (const passes of [
        [pass(both)],
        [pass(both, ab), pass(both)],
        [pass(both, ab), pass(both, c)],
        [pass(both, other)],
        [pass(both, { nom: 'rien', ecrans: [] })],
    ])
        assert.deepEqual(read(...passes), [true, 'abc', 0]);
});

test('a button drawn only with the animations is judged on them alone, and only when its lock says so', () => {
    const pass = (pause, witness = 30) => ({
        etapes: [
            { ecran: 'temoin', tour: 2, contenu: witness },
            { ecran: 'pause', tour: 2, ...pause },
        ],
    });
    const three = (p) => [p, p, p];
    const absent = three(pass({ absent: true, passe: 'absent' }));
    const lock = {
        nom: 'pause',
        ecran: 'pause',
        tour: 2,
        mesure: 'contenu',
        normalMax: 26,
        seulAvecAnimations: true,
    };
    const faults = (normal, plus = {}, reduced = absent) =>
        judge(normal, reduced, {
            temoin: {
                ecran: 'temoin',
                tour: 2,
                mesure: 'contenu',
                reduitMax: 53,
            },
            verrous: [{ ...lock, ...plus }],
        }).rows[0].faults;
    assert.deepEqual(faults(three(pass({ contenu: 26 }))), []);
    assert.deepEqual(faults(three(pass({ contenu: 27 }))), ['normal 27 > 26']);
    // Gone with the animations too: the button is lost, not spared
    assert.deepEqual(faults(absent), ['rien mesuré']);
    // The word is what spares the other side, and it needs its ceiling
    assert.deepEqual(
        faults(three(pass({ contenu: 5 })), { seulAvecAnimations: undefined }),
        ['rien mesuré']
    );
    assert.deepEqual(
        faults(three(pass({ contenu: 5 })), { normalMax: undefined }),
        ['aucun plafond à juger']
    );
    // Under load, no absolute ceiling is judged, this one neither
    assert.deepEqual(
        faults(
            three(pass({ contenu: 90 })),
            {},
            three(pass({ absent: true }, 80))
        ),
        []
    );
});

test('ceilings posed on passes of four rounds: the 2nd round and the later ones judged together, three values a side or nothing', (t) => {
    /** One pass, the times of « grille » round after round (null: a round that failed), a quiet witness beside. */
    const pass = (...times) => ({
        etapes: times.flatMap((contenu, i) => [
            { ecran: 'temoin', tour: i + 1, contenu: 30 },
            contenu === null
                ? {
                      ecran: 'grille',
                      tour: i + 1,
                      contenu,
                      erreur: 'jamais venu',
                  }
                : { ecran: 'grille', tour: i + 1, contenu },
        ]),
    });
    const temoin = {
        nom: 'témoin',
        ecran: 'temoin',
        tour: 2,
        mesure: 'contenu',
        reduitMax: 53,
    };
    const lock = {
        nom: 'grille',
        ecran: 'grille',
        tour: 2,
        mesure: 'contenu',
        reduitMax: 60,
    };
    const judged = (passes, plus = {}, file = { tours: 4 }) => {
        const r = judge(passes, passes, {
            temoin,
            verrous: [{ ...lock, ...plus }],
            ...file,
        });
        const [{ reduced, faults, notJudged }] = r.rows;
        return { med: reduced?.med, faults, notJudged, few: r.few };
    };
    const held = { faults: [], notJudged: null, few: false };
    // One launch: its cold round never counts, its three warm ones do
    assert.deepEqual(judged([pass(90, 50, 40, 58)]), { med: 50, ...held });
    assert.deepEqual(judged([pass(90, 50, 61, 70)]).faults, [
        'sans animations 61 > 60',
    ]);
    // A later round that failed drops itself alone; under three values nothing is judged, however slow
    assert.deepEqual(judged([pass(90, 50, null, 58, 55)], {}, { tours: 5 }), {
        med: 55,
        ...held,
    });
    assert.deepEqual(judged([pass(90, 80, null, 80)]), {
        med: 80,
        faults: [],
        notJudged: '2 valeurs seulement, il en faut 3',
        few: true,
    });
    // The 2nd round lost is still a fault: later rounds never stand for it
    assert.deepEqual(judged([pass(90, null, 40, 41, 42)]).faults, [
        'rien mesuré',
    ]);
    // A 1st round is timed once a launch: one launch never judges it, three do
    const cold = { tour: 1, reduitMax: 95 };
    assert.equal(judged([pass(90, 50, 40, 58)], cold).few, true);
    const three = [pass(90, 1, 1, 1), pass(91, 1, 1, 1), pass(99, 1, 1, 1)];
    assert.deepEqual(judged(three, cold), { med: 91, ...held });
    // Without the word in the ceilings, the 2nd round alone, whatever was played
    assert.deepEqual(judged([pass(90, 50, 1, 1)], {}, {}), {
        med: 50,
        ...held,
    });

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verrous-tours-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const run = (one) => {
        fs.writeFileSync(path.join(dir, 'passage-1.json'), JSON.stringify(one));
        const file = path.join(dir, 'essai.json');
        fs.writeFileSync(
            file,
            JSON.stringify({ temoin, tours: 4, verrous: [lock] })
        );
        return spawnSync(
            process.execPath,
            [path.join(HERE, 'check-speed-locks.mjs'), dir, dir, file],
            { encoding: 'utf8' }
        );
    };
    const good = run(pass(90, 50, 40, 58));
    assert.equal(good.status, 0, good.stdout + good.stderr);
    assert.match(good.stdout, /les tours 2 à 4 jugés ensemble/);
    // Played with two rounds only: one value, nothing judged, and it is said
    const short = run(pass(90, 50));
    assert.equal(short.status, 3, short.stdout + short.stderr);
    assert.match(short.stdout, /1 valeur seulement, il en faut 3/);
    assert.match(short.stdout, /TROP PEU DE VALEURS/);
    assert.doesNotMatch(short.stdout, /UNE MESURE N’EST PAS JUGÉE/);
});

test('the launch has no step: its measures are read from each pass’s demarrage', () => {
    const passes = [835, 812, 860].map((ms) => ({
        demarrage: { premierRegard: 370, accueilContenu: ms },
        etapes: [{ ecran: 'demarrage', tour: 1, accueilContenu: 1 }],
    }));
    const launch = { ecran: 'demarrage', mesure: 'accueilContenu' };
    assert.deepEqual(stat(passes, launch), { med: 835, min: 812, max: 860 });
    // A pass whose launch was not seen makes the lock fall, as a step does.
    assert.equal(stat([...passes, { etapes: [] }], launch), null);
    const lock = { nom: 'démarrage', ...launch, coutMax: 30, reduitMax: 820 };
    const reduced = [790, 800, 805].map((ms) => ({
        demarrage: { accueilContenu: ms },
        etapes: [{ ecran: 'direct', tour: 2, contenu: 30 }],
    }));
    const faults = (normal, sans, verrou) =>
        judge(normal, sans, {
            temoin: {
                nom: 'témoin',
                ecran: 'direct',
                tour: 2,
                mesure: 'contenu',
                reduitMax: 45,
            },
            verrous: [verrou],
        }).rows[0].faults;
    assert.deepEqual(faults(passes, reduced, lock), ['coût 35 > 30']);

    // Counted from the program's start (5-LANCEMENT-CHRONO-PART-DE-LA-PAGE-F4), pass by pass; the page's own time does not move.
    const from = (list, [a, b, c]) =>
        list.map((p, i) => ({
            ...p,
            demarrage: { ...p.demarrage, duProgramme: [a, b, c][i] },
        }));
    const started = from(passes, [170, 160, 300]);
    const whole = { ...launch, depuis: 'programme' };
    assert.deepEqual(stat(started, whole), { med: 1005, min: 972, max: 1160 });
    assert.deepEqual(stat(started, launch), { med: 835, min: 812, max: 860 });
    const early = from(reduced, [150, 150, 150]);
    assert.deepEqual(faults(started, early, { ...whole, reduitMax: 940 }), [
        'sans animations 950 > 940',
    ]);
    // One pass that does not say it: nothing measured, never the page's time alone, which would hold.
    for (const unknown of [null, undefined]) {
        const missing = from(passes, [170, 160, unknown]);
        assert.equal(stat(missing, whole), null);
        assert.deepEqual(
            faults(missing, early, { ...whole, reduitMax: 5000 }),
            ['rien mesuré']
        );
    }
});

test('the launch judged alone: the very ceilings of the four screens, each one falls 1 ms over, and nothing is judged without its witness', () => {
    const read = (f) => JSON.parse(fs.readFileSync(path.join(HERE, f), 'utf8'));
    const limits = ({ nom, ecran, mesure, depuis, reduitMax, calme }) => ({
        nom,
        ecran,
        mesure,
        depuis,
        reduitMax,
        calme,
    });
    const own = read('lancement-ceilings-f1.json');
    assert.deepEqual(
        own.verrous.map(limits),
        fs
            .readdirSync(HERE)
            .filter((f) => /^ceilings-.+\.json$/.test(f))
            .sort()
            .flatMap((f) => read(f).verrous)
            .filter((v) => v.ecran === 'demarrage')
            .map(limits),
        'a launch ceiling moved in ceilings-*.json moves in lancement-ceilings-f1.json too'
    );
    const [home, intro, page] = own.verrous.map((v) => v.reduitMax);
    const { reduitMax: witness } = own.temoin;
    const judged = (over = {}, contenu = witness) => {
        const at = { home, intro, page, ...over };
        const passes = [0, 1, 2].map(() => ({
            demarrage: {
                duProgramme: at.page,
                accueilContenu: at.home - page,
                introPartie: at.intro - page,
            },
            etapes: contenu ? [{ ecran: 'direct', tour: 2, contenu }] : [],
        }));
        const r = judge(passes, passes, own);
        return [r.witness.loaded, ...r.rows.map((x) => x.faults.length)];
    };
    assert.deepEqual(judged(), [false, 0, 0, 0]);
    assert.deepEqual(judged({ home: home + 1 }), [false, 1, 0, 0]);
    assert.deepEqual(judged({ intro: intro + 1 }), [false, 0, 1, 0]);
    // The program's own time counts in the two others
    assert.deepEqual(judged({ page: page + 1 }), [false, 1, 1, 1]);
    const slow = { home: 2 * home, intro: 2 * intro };
    assert.deepEqual(judged(slow, witness + 1), [true, 0, 0, 0]);
    assert.deepEqual(judged(slow, null), [true, 0, 0, 0]);
});

test('a calm ceiling is judged only when the witness is at or under its temoinMax', () => {
    const passes = (launch, witness) =>
        [0, 1, 2].map(() => ({
            demarrage: { accueilContenu: launch },
            etapes: [{ ecran: 'direct', tour: 2, contenu: witness }],
        }));
    const twoTiers = {
        temoin: {
            nom: 'témoin',
            ecran: 'direct',
            tour: 2,
            mesure: 'contenu',
            reduitMax: 45,
        },
        verrous: [
            {
                nom: 'démarrage',
                ecran: 'demarrage',
                mesure: 'accueilContenu',
                coutMax: 60,
                reduitMax: 600,
                calme: { temoinMax: 27, reduitMax: 480 },
            },
        ],
    };
    const judged = (launch, witness, c = twoTiers) =>
        judge(passes(launch, witness), passes(launch, witness), c);
    // A quiet machine (witness 23): 520 is over the calm 480, so the lock falls.
    assert.deepEqual(judged(520, 23).rows[0].faults, [
        'au calme (témoin 23 ≤ 27) sans animations 520 > 480',
    ]);
    assert.equal(judged(520, 23).rows[0].quiet, true);
    assert.equal(judged(520, 23).fell, true);
    // The other windows' load (witness 33): the same 520 is only judged against 600, and passes.
    assert.deepEqual(judged(520, 33).rows[0].faults, []);
    assert.equal(judged(520, 33).rows[0].quiet, false);
    // At exactly temoinMax the calm ceiling is judged; under it, 470 passes.
    assert.deepEqual(judged(470, 27).rows[0].faults, []);
    assert.equal(judged(470, 27).rows[0].quiet, true);
    // Over the loose ceiling, even under load, the lock still falls.
    assert.deepEqual(judged(640, 33).rows[0].faults, [
        'sans animations 640 > 600',
    ]);
    // No calm block: nothing changes for the locks that have none.
    const plain = {
        ...twoTiers,
        verrous: [{ ...twoTiers.verrous[0], calme: undefined }],
    };
    assert.deepEqual(judged(520, 23, plain).rows[0].faults, []);
});

// The real lock of ceilings-f1.json on the series of 01:04 (sans animations 536, witness 32: under load).
test('the launch lock of the 1 passes under load at 536 and falls on the same launch on a quiet machine', () => {
    const launchOnly = only('demarrage');
    assert.equal(launchOnly.verrous.length, 1);
    const ok = judge(
        series('1-h/after-normal'),
        series('1-h/after-reduced'),
        launchOnly
    );
    assert.equal(ok.fell, false);
    // The same passes with the witness at 23 (05:30, a quiet machine): 536 is over the calm 480.
    const quiet = (passes) =>
        passes.map((p) => ({
            ...p,
            etapes: p.etapes.map((e) =>
                e.ecran === 'direct' && e.tour === 2 ? { ...e, contenu: 23 } : e
            ),
        }));
    const r = judge(
        quiet(series('1-h/after-normal')),
        quiet(series('1-h/after-reduced')),
        launchOnly
    );
    assert.equal(r.fell, true);
    assert.deepEqual(r.rows[0].faults, [
        'au calme (témoin 23 ≤ 27) sans animations 536 > 480',
    ]);
});

// The whole ceilings file, as run-speed-locks.sh gives it: 1-h's series (01:04) never measured the locks posed at 11:23 (its 0 is in
// « every lock passes on the exe with 1-h », on before1123); the series of 11:10 measured every lock but 1-m's « apresImage »
// (POSED_F1_1645), so the command falls on it (« rien mesuré »: a probe that stops giving the measure cannot pass unseen); the same
// exe measured again at 16:41 with the probe that gives it (fin-1110-image) measures every lock of today.
test('the command exits 1 before 1-a, 1 on the series of 11:10 (no « apresImage ») and 0 on the same exe measured at 16:41', () => {
    const run = (n, r) =>
        spawnSync(
            process.execPath,
            [
                path.join(HERE, 'check-speed-locks.mjs'),
                path.join(FIX, n),
                path.join(FIX, r),
                CEILINGS,
            ],
            {
                encoding: 'utf8',
            }
        ).status;
    assert.equal(run('1-a/before-normal', '1-a/before-reduced'), 1);
    assert.equal(run('fin-1110/after-normal', 'fin-1110/after-reduced'), 1);
    assert.equal(
        run('fin-1110-image/after-normal', 'fin-1110-image/after-reduced'),
        0
    );
});

// The series of the end of series 1 (27 Nov 2026, 11:10-11:16, run-speed-locks.sh on the exe of 11:08, built on 10309b2d8, hidden
// desktop, 3 passes with and 3 without animations, witness 24): the reopened sheet (a, 0bbc56f70) and Nouveautés (e, 86a512b60)
// have their ceilings, posed at 11:23 on this very series.
const fin = () => [
    series('fin-1110/after-normal'),
    series('fin-1110/after-reduced'),
];
const lockOf = (r, ecran, tour) =>
    r.rows.find((row) => row.lock.ecran === ecran && row.lock.tour === tour);

test('every lock of the 1 passes on the exe of 11:10 (the reopened sheet 23, Nouveautés 36, both on a quiet machine)', () => {
    const r = judge(...fin(), beforeImage);
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, false);
    assert.equal(r.rows.length, ceilings.verrous.length - 1);
    const a = lockOf(r, 'fiche', 2);
    const e = lockOf(r, 'nouveautes', 1);
    assert.deepEqual(
        [a.reduced, a.cost, a.quiet],
        [{ med: 23, min: 23, max: 24 }, 1, true]
    );
    assert.deepEqual(
        [e.reduced, e.cost, e.quiet],
        [{ med: 36, min: 35, max: 36 }, 25, true]
    );
});

/** The same passes with `ms` more on one step, with and without animations: its cause back, as a mutant would bring it. */
const slower = (passes, ecran, tour, ms) =>
    passes.map((p) => ({
        ...p,
        etapes: p.etapes.map((s) =>
            s.ecran === ecran && s.tour === tour
                ? {
                      ...s,
                      contenu: s.contenu + ms,
                      complet: s.complet + ms,
                      ...(typeof s.apresImage === 'number'
                          ? { apresImage: s.apresImage + ms }
                          : {}),
                  }
                : s
        ),
    }));
const judgedSlower = (ecran, tour, ms, c = asPosedAt1123(ceilings)) => {
    const [n, r] = fin();
    return judge(slower(n, ecran, tour, ms), slower(r, ecran, tour, ms), {
        ...c,
        verrous: c.verrous.filter((v) => v.ecran === ecran && v.tour === tour),
    });
};

// The same exe of 11:10 measured again on 27 Nov 2026 at 16:41-16:48 by measure.cjs with « apresImage » (hidden desktop, 3 passes with
// and 3 without animations, alternated, witness 24): every lock of today, 1-m on its finished frame (POSED_F1_1645).
const finImage = () => [
    series('fin-1110-image/after-normal'),
    series('fin-1110-image/after-reduced'),
];
const lock1m = {
    ...ceilings,
    verrous: ceilings.verrous.filter(
        (v) => v.ecran === 'direct' && v.tour === 1
    ),
};

test('every lock of the 1 passes on the exe of 11:10 measured at 16:41, 1-m on its finished frame (50, under 63 on a quiet machine)', () => {
    const r = judge(...finImage(), ceilings);
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, false);
    assert.equal(r.rows.length, ceilings.verrous.length);
    const m = lockOf(r, 'direct', 1);
    assert.equal(m.lock.mesure, 'apresImage');
    assert.deepEqual(
        [m.reduced, m.quiet],
        [{ med: 50, min: 48, max: 51 }, true]
    );
});

test('the 1-m lock falls 14 ms over its finished frame on a quiet machine, not 13, and falls when the probe stops giving it', () => {
    const [n, r] = finImage();
    const at = (ms) =>
        judge(slower(n, 'direct', 1, ms), slower(r, 'direct', 1, ms), lock1m);
    assert.deepEqual(at(14).rows[0].faults, [
        'au calme (témoin 24 ≤ 27) sans animations 64 > 63',
    ]);
    assert.equal(at(13).fell, false);
    // The series of 11:10, before measure.cjs gave the finished frame: « contenu » alone is no longer judged, so the lock falls.
    assert.deepEqual(judge(...fin(), lock1m).rows[0].faults, ['rien mesuré']);
});

test('the reopened sheet lock falls when its cause comes back (the catalogue renormalised: 41 ms more), not within its margin', () => {
    const back = judgedSlower('fiche', 2, 41);
    assert.equal(back.fell, true);
    assert.deepEqual(back.rows[0].faults, [
        'sans animations 64 > 55',
        'au calme (témoin 24 ≤ 27) sans animations 64 > 38',
    ]);
    assert.equal(judgedSlower('fiche', 2, 14).fell, false);
    assert.equal(judgedSlower('fiche', 2, 16).fell, true);
});

test('the Nouveautés lock as posed at 11:23 (« contenu ») fell on a quiet machine 15 ms over its 36, not within its margin', () => {
    const back = judgedSlower('nouveautes', 1, 20);
    assert.equal(back.fell, true);
    assert.deepEqual(back.rows[0].faults, [
        'au calme (témoin 24 ≤ 27) sans animations 56 > 50',
    ]);
    assert.equal(judgedSlower('nouveautes', 1, 14).fell, false);
    assert.equal(judgedSlower('nouveautes', 1, 15).fell, true);
});

// A 4 (28 Nov 2026): the same lock on the first card's finished image, judged on the exe of 11:10 measured at 16:41 (fin-1110-image:
// without animations 66, 66, 70; with, 63, 60, 61 — the fades cost nothing here, -5). On a quiet machine it falls 16 ms over, not 15
// (66 + 16 > 81); under load, 56 over (66 + 56 > 121). The series of 11:10 has no « apresImage »: the lock falls there (« rien mesuré »).
test('the Nouveautés lock reads the finished image: 66 on a quiet machine, falls 16 ms over, not 15, and falls when the probe stops giving it', () => {
    const lockE = {
        ...ceilings,
        verrous: ceilings.verrous.filter(
            (v) => v.ecran === 'nouveautes' && v.tour === 1
        ),
    };
    assert.equal(lockE.verrous[0].mesure, 'apresImage');
    const [n, r] = finImage();
    const at = (ms) =>
        judge(
            slower(n, 'nouveautes', 1, ms),
            slower(r, 'nouveautes', 1, ms),
            lockE
        );
    const now = at(0);
    assert.equal(now.fell, false);
    assert.deepEqual(
        [now.rows[0].reduced, now.rows[0].cost, now.rows[0].quiet],
        [{ med: 66, min: 66, max: 70 }, -5, true]
    );
    assert.equal(at(15).fell, false);
    assert.deepEqual(at(16).rows[0].faults, [
        'au calme (témoin 24 ≤ 27) sans animations 82 > 81',
    ]);
    assert.deepEqual(judge(...fin(), lockE).rows[0].faults, ['rien mesuré']);
});

// The locks of the 4 (ceilings-f4.json), on the series measured on 27 Nov 2026, 06:00-06:12 (the 4, H26 4-11, hidden desktop, 12
// passes in turns): the exe before 4-11 (the poster flew from its card for 380 ms while the sheet's own poster stayed hidden) and the
// exe with it, 3 passes each, with and without animations.
const CEILINGS_F4 = path.join(POSED, 'ceilings-f4.json');
const allCeilingsF4 = JSON.parse(
    (await import('node:fs')).readFileSync(CEILINGS_F4, 'utf8')
);
/**
 * Without the two twins for the sheet drawn whole, posed on 23 Dec 2026 (3R-VERROUS-VITESSE-APRES-G22-F4): every series below is of
 * November and does not say which sheet it saw. The last test of this file holds the twins.
 */
const ceilingsF4 = {
    ...allCeilingsF4,
    verrous: allCeilingsF4.verrous.filter((v) => v.fiche !== 'entiere'),
};
/**
 * The locks of the 4 posed after these series (06:15): H26 4-7 (0f3eb04f0, the address) and 4-6 (70e8ba192, the first image), both
 * on the sheet's 1st tour, posed at 08:45-08:46 on their own series. Both sides here are before them: the tests of 4-11 judge the
 * locks of 06:15, and the series of 11:10 judges them all.
 */
const POSED_F4_0845 = [
    ['fiche', 1, 'adresse'],
    ['fiche', 1, 'contenu'],
];
/** The lock of the 4 posed at 16:00 on its own series (4-9, below): H26 4-9, C156 b (53239dbd4), the hovered series' first image. */
const POSED_F4_1600 = [['fiche-survol-serie', 1, 'contenu']];
const ceilingsF4At0615 = without(ceilingsF4, [
    ...POSED_F4_0845,
    ...POSED_F4_1600,
]);
const ceilingsF4At1110 = without(ceilingsF4, POSED_F4_1600);
/** The locks of the 4 of 06:15, with only those of one screen or more. */
const onlyF4 = (...screens) => ({
    ...ceilingsF4At0615,
    verrous: ceilingsF4At0615.verrous.filter((v) => screens.includes(v.ecran)),
});

// The three sheets opened as Hugo does (the pointer 1 s on a card never opened, then a real click: H26 4-2 and 4-9), measured from
// the press. A series' whole may be missing: its provider can still be on its way at 3 s (« Stick », one pass of after-normal).
for (const [tour, mesures] of [
    ['fiche-survol-accueil', ['contenu', 'complet']],
    ['fiche-survol', ['contenu', 'complet']],
    ['fiche-survol-serie', ['contenu']],
]) {
    test(`the hover tour ${tour} is measured in every pass, both sides, with and without animations`, () => {
        for (const side of [
            'before-normal',
            'before-reduced',
            'after-normal',
            'after-reduced',
        ]) {
            const passes = series(`4-11/${side}`);
            for (const mesure of mesures) {
                // stat() is null as soon as one pass misses it: a value in every pass, never before the press.
                const s = stat(passes, { ecran: tour, tour: 1, mesure });
                assert.ok(s, `${side} ${tour} ${mesure}`);
                assert.ok(s.min >= 0, `${side} ${tour} ${mesure} min ${s.min}`);
            }
        }
    });
}

test('the sheet lock of the 4 falls on the exe before 4-11 (its flight cost 187 ms)', () => {
    const r = judge(
        series('4-11/before-normal'),
        series('4-11/before-reduced'),
        onlyF4('fiche')
    );
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, true);
    assert.deepEqual(
        r.rows.map((row) => row.cost),
        [187]
    );
    assert.deepEqual(r.rows[0].faults, ['coût 187 > 25']);
});

test('every lock of the 4 passes on the exe with 4-11 (the sheet costs 2 ms, the Home sheet its 6 px rise)', () => {
    const r = judge(
        series('4-11/after-normal'),
        series('4-11/after-reduced'),
        ceilingsF4At0615
    );
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, false);
    assert.deepEqual(
        r.rows.map((row) => [row.lock.ecran, row.lock.tour, row.cost]),
        [
            ['fiche', 1, 2],
            ['fiche-survol-accueil', 1, 119],
        ]
    );
});

test('every lock of the 4 passes on the exe of 11:10 (4-11, 4-2, 4-7 and 4-6)', () => {
    const r = judge(...fin(), ceilingsF4At1110);
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, false);
    assert.deepEqual(
        r.rows.map((row) => [
            row.lock.ecran,
            row.lock.tour,
            row.lock.mesure,
            row.cost,
            row.reduced.med,
        ]),
        [
            ['fiche', 1, 'complet', 1, 31],
            ['fiche-survol-accueil', 1, 'complet', 116, 21],
            ['fiche', 1, 'adresse', 0, 5],
            ['fiche', 1, 'contenu', 1, 31],
        ]
    );
});

test('a hover pass whose press never came makes its lock fall', () => {
    const normal = series('4-11/after-normal');
    const step = normal[0].etapes.find(
        (e) => e.ecran === 'fiche-survol-accueil' && e.tour === 1
    );
    step.contenu = null;
    step.complet = null;
    const r = judge(
        normal,
        series('4-11/after-reduced'),
        onlyF4('fiche-survol-accueil')
    );
    assert.equal(r.fell, true);
    assert.deepEqual(r.rows[0].faults, ['rien mesuré']);
});

test('the command exits 1 before 4-11 and 0 with it, on the ceilings of the 4', () => {
    const run = (n, r) =>
        spawnSync(
            process.execPath,
            [
                path.join(HERE, 'check-speed-locks.mjs'),
                path.join(FIX, n),
                path.join(FIX, r),
                CEILINGS_F4,
            ],
            { encoding: 'utf8' }
        ).status;
    assert.equal(run('4-11/before-normal', '4-11/before-reduced'), 1);
    assert.equal(run('4-11/after-normal', '4-11/after-reduced'), 0);
});

// H26 4-9, C156 b (53239dbd4): a series hovered 1 s then pressed keeps the grid until the provider's answer asked on the hover, at most
// 0.15 s. Measured on 27 Nov 2026, 15:47-15:59 (the 4, hidden desktop, 12 passes in turns): the exe of 53239dbd4 against the one of
// 3f0dfaa31. The answer lands from 80 ms before to 150 ms after the press depending on the pass (the address 5 to 155 ms): the lock
// judges the first image, the price of that wait; the return of the cause (the sheet « pending », then another head) draws earlier,
// and its own lock is the e2e aurora-series-opening-wait.
const seriesHover = {
    ...ceilingsF4,
    verrous: ceilingsF4.verrous.filter((v) => v.ecran === 'fiche-survol-serie'),
};
const hover49 = (side) => [
    series(`4-9/${side}-normal`),
    series(`4-9/${side}-reduced`),
];

test('the C156 b lock passes on its exe: the first image after the wait, 85 ms and 171 ms without animations', () => {
    const r = judge(...hover49('after'), seriesHover);
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, false);
    assert.deepEqual(
        r.rows.map((row) => [row.normal.med, row.reduced.med, row.faults]),
        [[85, 171, []]]
    );
});

test('the C156 b lock does not price the return of its cause: the exe before it draws its first image earlier', () => {
    const r = judge(...hover49('before'), seriesHover);
    assert.equal(r.fell, false);
    assert.deepEqual(
        r.rows.map((row) => [row.normal.med, row.reduced.med]),
        [[26, 22]]
    );
});

test('60 ms more on the hovered series first image (a longer wait, a slower sheet) makes the C156 b lock fall', () => {
    const [n, r] = hover49('after');
    const judged = judge(
        slower(n, 'fiche-survol-serie', 1, 60),
        slower(r, 'fiche-survol-serie', 1, 60),
        seriesHover
    );
    assert.equal(judged.fell, true);
    assert.deepEqual(judged.rows[0].faults, ['sans animations 231 > 230']);
});

test('the C156 b lock of today reads the drawing alone: a later answer never moves it, a slower drawing makes it fall', () => {
    const today = JSON.parse(
        fs.readFileSync(path.join(HERE, 'ceilings-f4.json'), 'utf8')
    ).verrous.find((v) => v.ecran === 'fiche-survol-serie');
    // Its own ceiling goes down with the app: 80 ms here, only to see what it reads.
    const lock = { ...today, normalMax: 80, reduitMax: 80 };
    const ceilings80 = { ...ceilingsF4, verrous: [lock] };
    const [n, r] = hover49('after');
    const meds = (j) => [j.rows[0].normal.med, j.rows[0].reduced.med];
    const seen = judge(n, r, ceilings80);
    assert.deepEqual(meds(seen), [59, 54]);
    const drawn = (passes, ms) => slower(passes, lock.ecran, 1, ms);
    const answered = (passes, ms) =>
        drawn(passes, ms).map((p) => ({
            ...p,
            etapes: p.etapes.map((e) =>
                e.ecran === lock.ecran ? { ...e, adresse: e.adresse + ms } : e
            ),
        }));
    const late = judge(answered(n, 100), answered(r, 100), ceilings80);
    assert.deepEqual(meds(late), [59, 54]);
    assert.equal(late.fell, false);
    const slow = judge(drawn(n, 30), drawn(r, 30), ceilings80);
    assert.deepEqual(slow.rows[0].faults, [
        'sans animations 84 > 80',
        'normal 89 > 80',
    ]);
    // No address read: nothing measured, and that is a fault.
    const noAddress = n.map((p) => ({
        ...p,
        etapes: p.etapes.map((e) => ({ ...e, adresse: null })),
    }));
    assert.deepEqual(judge(noAddress, r, ceilings80).rows[0].faults, [
        'rien mesuré',
    ]);
});

test('every lock of the 4 passes on the exe of C156 b (16:00), witness quiet', () => {
    const r = judge(...hover49('after'), ceilingsF4);
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, false);
    assert.equal(r.rows.length, ceilingsF4.verrous.length);
});

// R3b (Hugo, 29 Nov 2026 at 20:42 and 20:48, C215 a): the « Recently added » page left the app, and its ceiling with it — kept,
// with its reason, under « retires »; its cause's lock stays on the account search, which reads the same whole-account scope.
test('Nouveautés left with its page: no live lock, no tour in measure.cjs, its ceiling kept with its reason', async () => {
    assert.equal(
        live.verrous.some((v) => v.ecran === 'nouveautes'),
        false
    );
    const e = live.retires.find((v) => v.ecran === 'nouveautes');
    assert.equal(e.reduitMax, 121);
    assert.match(e.retire, /C215 a/);
    const measure = (await import('node:fs')).readFileSync(
        path.join(HERE, 'measure.cjs'),
        'utf8'
    );
    // The page's route, its probe and its « ⋯ » step; the Accueil's own « Nouveautés » rail
    // (dashboard-xtream-recently-added-rail) stays, with its ceilings.
    assert.equal(
        /\/recently-added|nouveautes:|'nouveautes'|'plus:|startsWith\('plus:'\)/.test(
            measure
        ),
        false
    );
});

// 3R-VERROUS-TOMBES-12DEC-F5 (the 4, 15 Dec 2026): three ceilings fell on 12 Dec without animations (H26 4-6, H26-5-8 Direct's 1st
// tour, A 6 a logos), to be measured again on a quiet machine AND a known screen — on the screen switched off, the hidden desktop is
// 1024×768 (C541), and nothing proved that two passes measured the same window. measure.cjs now reads it once per pass (« vue »),
// and the command judges nothing when it changed. The window below is the one window 2's probe saw on the hidden desktop.
const VUE = {
    largeur: 1264,
    hauteur: 681,
    dpr: 1,
    ecran: { largeur: 1024, hauteur: 768 },
    place: { x: -54, y: 132 },
};
const withView = (passes, vue) => passes.map((p) => ({ ...p, vue }));

test('measure.cjs reads the window once after the launch: the page in CSS px, its density, the screen and the place', () => {
    const src = fs.readFileSync(path.join(HERE, 'measure.cjs'), 'utf8');
    const fn = src.match(/^function vueDansLaPage\(\) \{[\s\S]*?^\}/m);
    assert.ok(fn, 'vueDansLaPage in measure.cjs');
    const fake = {
        innerWidth: 1264,
        innerHeight: 681,
        devicePixelRatio: 1,
        screen: { width: 1024, height: 768 },
        screenX: -54,
        screenY: 132,
    };
    assert.deepEqual(new Function('window', `return (${fn[0]})();`)(fake), VUE);
    assert.match(src, /vue: await page\.evaluate\(vueDansLaPage\)/);
});

// 5-LANCEMENT-INTRO-PART-TARD-F1 (window 1, 24 Dec 2026): the probe may plug in before the intro is on the page, and read its end there
// (270 and 324 ms in two series of 23 Dec, where the others say 3.4 to 3.7 s). Its end counts only once it was seen.
test('measure.cjs reads when the intro moves, and its end only once it saw it; never seen, it says nothing and ends', async () => {
    const src = fs.readFileSync(path.join(HERE, 'measure.cjs'), 'utf8');
    const fn = src.match(/^function demarrageDansLaPage\(\) \{[\s\S]*?^\}/m);
    assert.ok(fn, 'demarrageDansLaPage in measure.cjs');
    /**
     * A page of five posters already there, whose intro is up from `de` to `a` ms, its scene drawn frozen 200 ms after and moving from
     * `part` ms; one frame every 100 ms from 200 ms.
     */
    const launch = async (de, a, part) => {
        let now = 200;
        const frames = [];
        const intro = {
            classList: {
                contains: (c) =>
                    now >= de + 200 &&
                    (c === 'is-ready' || (c === 'is-warming' && now < part)),
            },
        };
        const poster = {
            isConnected: true,
            complete: true,
            naturalWidth: 300,
            getBoundingClientRect: () => ({
                width: 200,
                height: 300,
                top: 10,
                bottom: 310,
            }),
        };
        const read = new Function(
            'document',
            'performance',
            'requestAnimationFrame',
            'innerHeight',
            'location',
            `return (${fn[0]})();`
        )(
            {
                querySelector: () => (now >= de && now < a ? intro : null),
                querySelectorAll: () => Array(5).fill(poster),
            },
            { now: () => now },
            (cb) => frames.push(cb),
            681,
            { href: 'file:///index.html#/home' }
        );
        while (frames.length && now < 60000) {
            now += 100;
            frames.splice(0).forEach((cb) => cb(now));
        }
        return { ...(await read), lue: now };
    };
    const seen = await launch(400, 3500, 900);
    assert.equal(seen.introPartie, 900);
    assert.equal(seen.introFinie, 3500);
    assert.equal(seen.accueilContenu, 300);
    // Already moving when the probe plugs in: its first look, and the same end.
    const late = await launch(0, 3500, 100);
    assert.equal(late.introPartie, 300);
    assert.equal(late.introFinie, 3500);
    const never = await launch(Infinity, Infinity, Infinity);
    assert.equal(never.introPartie, null);
    assert.equal(never.introFinie, null);
    assert.ok(never.lue < 6000, `read at ${never.lue}`);
});

test('windows(): one window over every pass, its screen listed once', () => {
    assert.deepEqual(windows(withView(series('4-11/after-normal'), VUE)), {
        views: [{ fenetre: '1264×681 à 1', ecrans: ['1024×768'], passes: 3 }],
        unknown: 0,
        same: true,
    });
});

test('windows(): the same window on two screens is one window; a bigger one, or another density, is another', () => {
    const [a, b, c] = series('4-11/after-normal');
    const r = windows([
        { ...a, vue: VUE },
        { ...b, vue: { ...VUE, ecran: { largeur: 2560, hauteur: 1440 } } },
        { ...c, vue: { ...VUE, largeur: 1280, hauteur: 720 } },
    ]);
    assert.deepEqual(
        r.views.map((v) => [v.fenetre, v.ecrans, v.passes]),
        [
            ['1264×681 à 1', ['1024×768', '2560×1440'], 2],
            ['1280×720 à 1', ['1024×768'], 1],
        ]
    );
    assert.equal(r.same, false);
    const dense = windows([
        { ...a, vue: VUE },
        { ...b, vue: { ...VUE, dpr: 1.25 } },
    ]);
    assert.equal(dense.views.length, 2);
    assert.equal(dense.same, false);
});

test('windows(): a series measured before the « vue » is unknown and judged as before; a known window beside an unknown one is not the same', () => {
    assert.deepEqual(windows(series('4-11/after-normal')), {
        views: [],
        unknown: 3,
        same: true,
    });
    const [a, ...rest] = series('4-11/after-normal');
    const r = windows([{ ...a, vue: VUE }, ...rest]);
    assert.equal(r.unknown, 2);
    assert.equal(r.same, false);
});

/** The series of 4-11 (the command exits 0 on them, ceilings of the 4), written again in a temporary folder, each pass's window from `vueOf`. */
function seriesWithViews(t, vueOf) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verrous-vue-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const side of ['normal', 'reduced']) {
        fs.mkdirSync(path.join(dir, side));
        series(`4-11/after-${side}`).forEach((p, i) => {
            const vue = vueOf(side, i);
            fs.writeFileSync(
                path.join(dir, side, `passage-${i + 1}.json`),
                JSON.stringify(vue ? { ...p, vue } : p)
            );
        });
    }
    return dir;
}
const runOn = (normal, reduced) =>
    spawnSync(
        process.execPath,
        [
            path.join(HERE, 'check-speed-locks.mjs'),
            normal,
            reduced,
            CEILINGS_F4,
        ],
        { encoding: 'utf8' }
    );

test('the command says the window, and judges as before when every pass measured the same one (exit 0)', (t) => {
    const dir = seriesWithViews(t, () => VUE);
    const r = runOn(path.join(dir, 'normal'), path.join(dir, 'reduced'));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(
        r.stdout,
        /fenêtre mesurée : 1264×681 à 1 \(écran 1024×768\) sur 6 passages\n/
    );
    assert.doesNotMatch(r.stdout, /LA FENÊTRE A CHANGÉ/);
    assert.match(r.stdout, /\| Verrou \|/);
});

test('the command judges nothing and exits 3 when one pass measured a bigger window', (t) => {
    const dir = seriesWithViews(t, (side, i) =>
        side === 'reduced' && i === 1
            ? { ...VUE, largeur: 1280, hauteur: 720 }
            : VUE
    );
    const r = runOn(path.join(dir, 'normal'), path.join(dir, 'reduced'));
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(
        r.stdout,
        /fenêtre mesurée : 1264×681 à 1 \(écran 1024×768\) sur 5 passages ; 1280×720 à 1 \(écran 1024×768\) sur 1 passage\n/
    );
    assert.match(r.stdout, /LA FENÊTRE A CHANGÉ d’un passage à l’autre/);
    assert.doesNotMatch(r.stdout, /\| Verrou \|/);
});

test('the command exits 3 when one pass of a series that has the window lacks it', (t) => {
    const dir = seriesWithViews(t, (side, i) =>
        side === 'normal' && i === 2 ? null : VUE
    );
    const r = runOn(path.join(dir, 'normal'), path.join(dir, 'reduced'));
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout, /; 1 passage sans elle/);
    assert.match(r.stdout, /LA FENÊTRE A CHANGÉ/);
});

test('the command on a series measured before the « vue »: « inconnue », judged as before', () => {
    const r = runOn(
        path.join(FIX, '4-11/after-normal'),
        path.join(FIX, '4-11/after-reduced')
    );
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(
        r.stdout,
        /fenêtre mesurée : inconnue ; 6 passages sans elle \(mesurés avant qu’elle se relève\)\n/
    );
});

test('the command on a part played alone: exit 0, its other locks said not asked for; without its word, exit 1', (t) => {
    const { temoin, verrous } = JSON.parse(
        fs.readFileSync(CEILINGS_F4, 'utf8')
    );
    const ecrans = [temoin.ecran, verrous[0].ecran];
    const mine = verrous.filter((v) => ecrans.includes(v.ecran)).length;
    assert.ok(mine < verrous.length);
    const dir = seriesWithViews(t, () => VUE);
    const sides = ['normal', 'reduced'].map((s) => path.join(dir, s));
    const rewrite = (partie) => {
        for (const side of sides)
            for (const f of fs.readdirSync(side)) {
                const file = path.join(side, f);
                const p = JSON.parse(fs.readFileSync(file, 'utf8'));
                const etapes = p.etapes.filter((e) => ecrans.includes(e.ecran));
                fs.writeFileSync(
                    file,
                    JSON.stringify({ ...p, etapes, partie })
                );
            }
        return runOn(...sides);
    };
    const said = rewrite({ nom: 'une fiche', ecrans });
    assert.equal(said.status, 0, said.stdout + said.stderr);
    assert.ok(
        said.stdout.includes(
            `partie « une fiche » jouée seule : ${mine} verrous jugés, ${verrous.length - mine} pas demandés\n`
        ),
        said.stdout
    );
    const unsaid = rewrite();
    assert.equal(unsaid.status, 1, unsaid.stdout + unsaid.stderr);
    assert.doesNotMatch(unsaid.stdout, /jouée seule/);
});

test('the same directory given twice (Series first) counts its passes once', (t) => {
    const dir = seriesWithViews(t, () => VUE);
    const r = runOn(path.join(dir, 'reduced'), path.join(dir, 'reduced'));
    assert.match(r.stdout, /sur 3 passages\n/);
});

// The locks of the 3 (ceilings-f3.json: Movies and Series shown again), on two series of 22 Dec 2026 (window 2, hidden desktop, 3 passes
// each, with and without animations): the exe of 09:32, before 5-SERIES-F3, and the exe with it (23:18).
const CEILINGS_F3 = path.join(POSED, 'ceilings-f3.json');
const ceilingsF3 = JSON.parse(fs.readFileSync(CEILINGS_F3, 'utf8'));
const series5 = (side) => [
    series(`5-series/${side}-normal`),
    series(`5-series/${side}-reduced`),
];
const named = (r) =>
    r.rows.map((row) => [row.lock.ecran, row.lock.tour, row.reduced.med]);

test('every lock of the 3 falls on the exe before 5-SERIES-F3', () => {
    const r = judge(...series5('before'), ceilingsF3);
    assert.equal(r.witness.loaded, false);
    assert.deepEqual(named(r), [
        ['series', 2, 94],
        ['films', 2, 89],
    ]);
    for (const row of r.rows)
        assert.deepEqual(row.faults, [
            `sans animations ${row.reduced.med} > ${row.lock.reduitMax}`,
        ]);
});

test('every lock of the 3 passes on the exe with it, and falls 1 ms above its ceiling', () => {
    const [normal, reduced] = series5('after');
    const r = judge(normal, reduced, ceilingsF3);
    assert.equal(r.witness.loaded, false);
    assert.equal(r.fell, false);
    assert.equal(r.rows.length, 2);
    for (const { lock, reduced: now } of r.rows) {
        const at = (ms) =>
            judge(
                normal,
                slower(reduced, lock.ecran, lock.tour, ms - now.med),
                { ...ceilingsF3, verrous: [lock] }
            ).fell;
        assert.equal(at(lock.reduitMax), false, lock.nom);
        assert.equal(at(lock.reduitMax + 1), true, lock.nom);
    }
});

test('the command exits 1 before it and 0 with it, on the ceilings of the 3', () => {
    const run = (side) =>
        spawnSync(
            process.execPath,
            [
                path.join(HERE, 'check-speed-locks.mjs'),
                path.join(FIX, `5-series/${side}-normal`),
                path.join(FIX, `5-series/${side}-reduced`),
                CEILINGS_F3,
            ],
            { encoding: 'utf8' }
        ).status;
    assert.equal(run('before'), 1);
    assert.equal(run('after'), 0);
});

// 5-SONDE-FICHE-TETE-OU-ENTIERE-F4 (the 4, 22 Dec 2026): on 28 Nov at 19:48 the film of the « fiche » tour was opened in the profile's
// copy, which keeps its detail since. The probe then measured the whole sheet, drawn at once, against ceilings posed on the head alone,
// and read a slowdown the app never had. The pass now says which sheet it saw, and a lock which one its ceiling was measured on.
/** measure.cjs's step run in a page of fakes, one state per frame: `shell` (the sheet and its title), `chip` (still pending), `image`;
 *  `top`, where the grid's cards and their posters stand (0 without it). */
function stepInFakePage(
    ecran,
    cible,
    frames,
    { href = 'file:///index.html#/vod' } = {}
) {
    const src = fs.readFileSync(path.join(HERE, 'measure.cjs'), 'utf8');
    const fn = src.match(/^function etapeDansLaPage\([\s\S]*?^\}/m);
    assert.ok(fn, 'etapeDansLaPage in measure.cjs');
    let frame = 0;
    const now = () => frames[Math.min(frame, frames.length - 1)];
    const seen = {
        isConnected: true,
        parentElement: null,
        textContent: 'Un titre',
        complete: true,
        naturalWidth: 100,
        click: () => undefined,
        getAttribute: () => '/workspace/vod',
        getBoundingClientRect: () => ({
            width: 100,
            height: 100,
            top: 0,
            bottom: 100,
            left: 0,
            right: 100,
        }),
    };
    const card = {
        ...seen,
        getBoundingClientRect: () => {
            const top = now().top ?? 0;
            return { ...seen.getBoundingClientRect(), top, bottom: top + 100 };
        },
    };
    const shell = { querySelectorAll: () => [seen] };
    const page = {
        document: {
            body: {},
            querySelector: (s) =>
                s === 'app-portal-detail-shell'
                    ? now().shell
                        ? shell
                        : null
                    : s === '[data-test-id="hero-pending-chip"]' && now().chip
                      ? seen
                      : null,
            querySelectorAll: (s) =>
                s === 'app-portal-detail-shell img' && !now().image
                    ? []
                    : Array(5).fill(
                          s.startsWith('app-grid-list') ? card : seen
                      ),
        },
        location: { href, pathname: '/vod' },
        history: { pushState: () => undefined },
        innerWidth: 1264,
        innerHeight: 681,
        getComputedStyle: () => ({
            visibility: 'visible',
            display: 'block',
            opacity: '1',
        }),
        requestAnimationFrame: (f) =>
            setImmediate(() => {
                frame++;
                f();
            }),
        MessageChannel: class {
            port1 = {};
            port2 = { postMessage: () => setImmediate(this.port1.onmessage) };
        },
    };
    return new Function(...Object.keys(page), `return (${fn[0]});`)(
        ...Object.values(page)
    )({ ecran, cible });
}

test('measure.cjs says which sheet its « fiche » tour saw, on the very frame that shows the title', async () => {
    const none = {};
    const head = { shell: true, chip: true };
    const whole = { shell: true, image: true };
    // The head first, the whole sheet one frame later: « contenu » measured the head.
    const r = await stepInFakePage('fiche', 'carte', [none, none, head, whole]);
    assert.equal(typeof r.contenu, 'number');
    assert.equal(r.pending, true);
    const kept = await stepInFakePage('fiche', 'carte', [none, none, whole]);
    assert.equal(typeof kept.contenu, 'number');
    assert.equal(kept.pending, false);
    // A screen that is no sheet says nothing of it.
    const films = await stepInFakePage('films', '/vod$', [none]);
    assert.equal(typeof films.contenu, 'number');
    assert.equal('pending' in films, false);
});

// 5-SONDE-FILMS-AFFICHES-SOUS-LE-BORD-F5 (the 5, 23 Dec 2026): the showcase and the row of platforms push Films' cards under the edge of
// the hidden desktop's window. The probe waited 15 s for a card inside it, then found none to open: a red the app never earned.
test('measure.cjs counts a card drawn under the window’s edge, and opens it; one above the page never counts', async () => {
    for (const [ecran, cible] of [
        ['films', '/vod$'],
        ['series', '/vod$'],
    ]) {
        const under = await stepInFakePage(ecran, cible, [{ top: 700 }], {
            href: `file:///index.html#/${ecran === 'films' ? 'vod' : 'series'}`,
        });
        assert.equal(typeof under.contenu, 'number', ecran);
        assert.equal(typeof under.complet, 'number', ecran);
    }
    const sheet = await stepInFakePage('fiche', 'carte', [
        { top: 700 },
        { top: 700, shell: true, image: true },
    ]);
    assert.equal(sheet.erreur, undefined);
    assert.equal(typeof sheet.complet, 'number');
    const above = await stepInFakePage('fiche', 'carte', [{ top: -200 }]);
    assert.match(above.erreur, /rien à cliquer/);
});

/** The same passes, the « fiche » tour's 1st visit saying its card, and that it saw the head alone (true), the whole sheet (false), or not. */
const withSheet = (passes, pendingOf) =>
    passes.map((p, i) => ({
        ...p,
        etapes: p.etapes.map((s) =>
            s.ecran === 'fiche' && s.tour === 1
                ? {
                      ...s,
                      carte: 'Un film (2026)',
                      ...(pendingOf(i) === undefined
                          ? {}
                          : { pending: pendingOf(i) }),
                  }
                : s
        ),
    }));
const HEAD = () => true;
const WHOLE = () => false;
const sheetAt = (tour) => ({ ecran: 'fiche', tour });
const stateOf = (pendingOf) =>
    sheetSeen(withSheet(series('4-11/after-normal'), pendingOf), sheetAt(1))
        .state;

test('sheetSeen(): the head, the whole sheet, a mix, an older series, and a screen that is no sheet', () => {
    assert.deepEqual(
        sheetSeen(withSheet(series('4-11/after-normal'), HEAD), sheetAt(1)),
        {
            tete: 3,
            entiere: 0,
            unknown: 0,
            cartes: ['Un film (2026)'],
            state: 'tete',
        }
    );
    assert.equal(stateOf(WHOLE), 'entiere');
    assert.equal(
        stateOf((i) => i === 1),
        'melange'
    );
    // A pass that says beside one that does not proves nothing.
    assert.equal(
        stateOf((i) => (i === 1 ? undefined : true)),
        'melange'
    );
    assert.equal(
        stateOf(() => undefined),
        'inconnue'
    );
    assert.equal(
        sheetSeen(series('4-11/after-normal'), sheetAt(9)).state,
        null
    );
    assert.equal(
        sheetSeen(series('4-11/after-normal'), { ecran: 'films', tour: 1 })
            .state,
        null
    );
});

test('sheetSeen(): a pass whose title never showed says no sheet, and its lock still falls for it', () => {
    const passes = withSheet(series('4-11/after-normal'), HEAD);
    const step = passes[0].etapes.find((e) => e.ecran === 'fiche');
    step.contenu = null;
    step.complet = null;
    delete step.pending;
    assert.equal(sheetSeen(passes, sheetAt(1)).state, 'tete');
    const r = judge(
        passes,
        withSheet(series('4-11/after-reduced'), HEAD),
        sheetLocks({ fiche: 'entiere' })
    );
    assert.deepEqual(r.rows[0].faults, ['rien mesuré']);
    assert.equal(r.rows[0].notJudged, null);
    assert.equal(r.fell, true);
});

/** The witness of the 4 and one lock on the sheet's whole image per given part, 36 ms at most (the series of 4-11 measured 37). */
function sheetLocks(...parts) {
    return {
        temoin: ceilingsF4.temoin,
        verrous: parts.map((part, i) => ({
            nom: `la fiche ${i + 1}`,
            ecran: 'fiche',
            tour: 1,
            mesure: 'complet',
            coutMax: 25,
            reduitMax: 36,
            ...part,
        })),
    };
}
const judgedSheet = (pendingOf, ...parts) =>
    judge(
        withSheet(series('4-11/after-normal'), pendingOf),
        withSheet(series('4-11/after-reduced'), pendingOf),
        sheetLocks(...parts)
    );

test('a lock is judged on the sheet its ceiling was measured on, and not on the other one', () => {
    const own = judgedSheet(HEAD, { fiche: 'tete' });
    assert.deepEqual(own.rows[0].faults, ['sans animations 37 > 36']);
    assert.equal(own.fell, true);
    assert.equal(own.unjudged, false);
    const other = judgedSheet(WHOLE, { fiche: 'tete' });
    assert.deepEqual(other.rows[0].faults, []);
    assert.equal(
        other.rows[0].notJudged,
        'son plafond vaut pour la tête seule, la mesure a vu la fiche entière'
    );
    assert.equal(other.fell, false);
    assert.equal(other.unjudged, true);
});

test('two locks, one per sheet: the one of the sheet measured judges, the other is covered', () => {
    const r = judgedSheet(
        WHOLE,
        { fiche: 'tete' },
        { fiche: 'entiere', reduitMax: 60 }
    );
    assert.deepEqual(
        r.rows.map((row) => [Boolean(row.notJudged), row.covered, row.faults]),
        [
            [true, true, []],
            [false, true, []],
        ]
    );
    assert.equal(r.unjudged, false);
    // Another measure of the same tour covers nothing, nor does a lock that does not say its sheet.
    for (const beside of [
        { fiche: 'entiere', mesure: 'contenu', reduitMax: 60 },
        { reduitMax: 60 },
    ])
        assert.equal(
            judgedSheet(WHOLE, { fiche: 'tete' }, beside).unjudged,
            true
        );
});

test('passes that saw different sheets judge no lock of that tour, even one that does not say its sheet; the others are judged', () => {
    const mix = (i) => i === 1;
    const r = judge(
        withSheet(series('4-11/after-normal'), mix),
        withSheet(series('4-11/after-reduced'), mix),
        ceilingsF4At0615
    );
    assert.deepEqual(
        r.rows.map((row) => [row.lock.ecran, row.notJudged]),
        [
            ['fiche', 'les passages n’ont pas tous mesuré la même fiche'],
            ['fiche-survol-accueil', null],
        ]
    );
    assert.equal(r.unjudged, true);
    // One side all head, the other all whole: each side agrees with itself, their cost would compare two drawings.
    const sides = judge(
        withSheet(series('4-11/after-normal'), HEAD),
        withSheet(series('4-11/after-reduced'), WHOLE),
        sheetLocks({ fiche: 'tete' })
    );
    assert.equal(sides.unjudged, true);
});

test('a series measured before « pending » is judged as before, whatever sheet its lock says', () => {
    for (const fiche of ['tete', 'entiere', undefined]) {
        const r = judgedSheet(() => undefined, { fiche });
        assert.deepEqual(r.rows[0].faults, ['sans animations 37 > 36'], fiche);
        assert.equal(r.unjudged, false);
    }
});

/** The command on the series of 4-11, each « fiche » tour saying its sheet, with these locks. */
function runOnSheets(t, pendingOf, locks) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verrous-fiche-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const side of ['normal', 'reduced']) {
        fs.mkdirSync(path.join(dir, side));
        withSheet(series(`4-11/after-${side}`), pendingOf).forEach((p, i) =>
            fs.writeFileSync(
                path.join(dir, side, `passage-${i + 1}.json`),
                JSON.stringify(p)
            )
        );
    }
    const file = path.join(dir, 'ceilings-essai.json');
    fs.writeFileSync(file, JSON.stringify(locks));
    return spawnSync(
        process.execPath,
        [
            path.join(HERE, 'check-speed-locks.mjs'),
            path.join(dir, 'normal'),
            path.join(dir, 'reduced'),
            file,
        ],
        { encoding: 'utf8' }
    );
}

test('the command says the sheet measured and exits 3 when no lock is judged on it, 0 when one is, 1 when another lock falls', (t) => {
    const high = { reduitMax: 60 };
    const alone = runOnSheets(t, WHOLE, sheetLocks({ fiche: 'tete', ...high }));
    assert.equal(alone.status, 3, alone.stdout + alone.stderr);
    assert.match(
        alone.stdout,
        /fiche mesurée, tour 1, par passage : la fiche entière \(6\) — Un film \(2026\)\n/
    );
    assert.match(
        alone.stdout,
        /\| \*\*PAS JUGÉ\*\* : son plafond vaut pour la tête seule, la mesure a vu la fiche entière \|\n/
    );
    assert.match(alone.stdout, /UNE MESURE N’EST PAS JUGÉE/);

    const both = runOnSheets(
        t,
        WHOLE,
        sheetLocks({ fiche: 'tete', ...high }, { fiche: 'entiere', ...high })
    );
    assert.equal(both.status, 0, both.stdout + both.stderr);
    assert.match(
        both.stdout,
        /\| pas jugé : .* \(un autre verrou la juge\) \|/
    );
    assert.doesNotMatch(both.stdout, /UNE MESURE N’EST PAS JUGÉE/);

    const fallen = runOnSheets(
        t,
        WHOLE,
        sheetLocks(
            { fiche: 'tete' },
            { fiche: 'entiere', mesure: 'contenu', reduitMax: 1 }
        )
    );
    assert.equal(fallen.status, 1, fallen.stdout + fallen.stderr);
    assert.match(fallen.stdout, /UNE MESURE N’EST PAS JUGÉE/);
});

test('the command says « inconnue » for the sheet of an older series, and nothing where no sheet was opened', (t) => {
    const older = runOnSheets(
        t,
        () => undefined,
        sheetLocks({ fiche: 'entiere', reduitMax: 60 })
    );
    assert.equal(older.status, 0, older.stdout + older.stderr);
    assert.match(
        older.stdout,
        /fiche mesurée, tour 1, par passage : inconnue \(6\) — /
    );
    assert.doesNotMatch(older.stdout, /fiche mesurée, tour 2/);
});

test('every ceilings file: a lock says its sheet only on a « fiche » tour, by a name the judge knows, and a time of the launch counts from the program', () => {
    const files = fs
        .readdirSync(HERE)
        .filter((f) => /^(series-first-)?ceilings-.+\.json$/.test(f));
    assert.ok(files.length >= 4, files.join(', '));
    // What happens before the page has its own times, which are not the page's.
    const beforeThePage = ['avantLaPage', 'duProgramme'];
    for (const f of files)
        for (const v of JSON.parse(fs.readFileSync(path.join(HERE, f), 'utf8'))
            .verrous) {
            if ('fiche' in v)
                assert.deepEqual(
                    [v.ecran, ['tete', 'entiere'].includes(v.fiche)],
                    ['fiche', true],
                    `${f} : ${v.nom}`
                );
            assert.equal(
                v.depuis,
                v.ecran === 'demarrage' && !beforeThePage.includes(v.mesure)
                    ? 'programme'
                    : undefined,
                `${f} : ${v.nom}`
            );
        }
    // A ceiling posed on the 2nd round alone, judged on faster rounds, would be too loose and nothing would say it (window 1, 25 Dec 2026).
    for (const f of fs
        .readdirSync(HERE)
        .filter((x) => /ceilings-.+\.json$/.test(x))) {
        const { tours, verrous } = JSON.parse(
            fs.readFileSync(path.join(HERE, f), 'utf8')
        );
        if (tours === undefined) continue;
        assert.ok(Number.isInteger(tours) && tours > 2 && tours < 7, f);
        for (const v of verrous) {
            assert.equal(v.tour, 2, `${f} : ${v.nom}`);
            assert.ok(
                v.mesure_du?.includes(`tours 2 à ${tours}`),
                `${f} : ${v.nom}, posé sur d’autres tours`
            );
        }
    }
    // 3R-VERROUS-VITESSE-APRES-G22-F4: the head keeps its ceilings of 27 Nov, and the sheet drawn whole has its own, under 100 ms.
    assert.deepEqual(
        allCeilingsF4.verrous
            .filter((v) => 'fiche' in v)
            .map((v) => [v.tour, v.mesure, v.fiche, v.coutMax, v.reduitMax]),
        [
            [1, 'complet', 'tete', 25, 60],
            [1, 'complet', 'entiere', 25, 96],
            [1, 'contenu', 'tete', 25, 52],
            [1, 'contenu', 'entiere', 25, 96],
        ]
    );
});

test("today's ceilings are the ones posed then, or lower: what fell on a frozen series still falls", () => {
    const read = (dir, f) =>
        JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const limits = (v) => ({
        coutMax: v.coutMax,
        normalMax: v.normalMax,
        reduitMax: v.reduitMax,
        calme: v.calme && Math.min(v.calme.reduitMax, v.reduitMax ?? Infinity),
    });
    const files = fs.readdirSync(POSED);
    assert.equal(files.length, 4);
    for (const f of files) {
        const now = read(HERE, f).verrous;
        for (const then of read(POSED, f).verrous) {
            const lock = now.find((v) => v.nom === then.nom);
            assert.ok(lock, `${f}: no lock « ${then.nom} » any more`);
            // Counted from the program since: other ms. A series frozen before « duProgramme » makes it fall, whatever it reads.
            if (lock.depuis !== then.depuis) {
                const frozen = series('1-h/after-reduced');
                assert.ok(stat(frozen, then), then.nom);
                assert.equal(stat(frozen, lock), null, then.nom);
                continue;
            }
            const today = limits(lock);
            for (const [limit, max] of Object.entries(limits(then)))
                if (max !== undefined)
                    assert.ok(
                        today[limit] <= max,
                        `${f}, ${then.nom}: ${limit} ${today[limit]} > ${max}`
                    );
        }
    }
});

// 5-SONDE-LECTURE-DEUX-GESTES-AU-HASARD-F3 (window 3, 29 Dec 2026): changing the season in the full screen writes its text before or after
// the drawing, by luck, and its image always comes after. Each pass of 29 Dec 2026 at 07:06: its text, its image. An app 40 ms slower is
// read before the drawing most of the time (its fast round, 13 ms, plus 40), as GitHub's machines read it 10 times out of 12.
const SEASON = {
    normal: [
        [48, 58],
        [63, 74],
        [77, 89],
    ],
    reduced: [
        [12, 51],
        [17, 82],
        [13, 51],
    ],
};

test('changing the season is judged on its image: 40 ms more make its lock fall on both sides, where its text hid them', () => {
    const { temoin, verrous } = JSON.parse(
        fs.readFileSync(path.join(HERE, 'lecture-ceilings-f4.json'), 'utf8')
    );
    // Its own ceilings go down with the app: those of that day here, only to see what it reads.
    const today = {
        ...verrous.find((v) => v.ecran === 'panneau-saison'),
        normalMax: 94,
        reduitMax: 71,
    };
    const text = { ...today, mesure: 'contenu', normalMax: 79, reduitMax: 79 };
    const passes = (side, slower) =>
        side.map(([contenu, apresImage]) => ({
            etapes: [
                { ecran: temoin.ecran, tour: temoin.tour, contenu: 18 },
                {
                    ecran: today.ecran,
                    tour: today.tour,
                    contenu: slower ? 13 + slower : contenu,
                    apresImage: apresImage + slower,
                },
            ],
        }));
    const faults = (lock, slower) =>
        judge(passes(SEASON.normal, slower), passes(SEASON.reduced, slower), {
            temoin,
            verrous: [lock],
        }).rows[0].faults;
    assert.deepEqual(faults(today, 0), []);
    assert.deepEqual(faults(today, 40), [
        'sans animations 91 > 71',
        'normal 114 > 94',
    ]);
    assert.deepEqual(faults(text, 40), [], 'the text hides them');
});

// passes-enough.mjs (window 6, 25 Dec 2026): two passes there, can a third one still change what a lock says?
const lap = (witness, ms) => ({
    etapes: [
        { ecran: 'temoin', tour: 1, contenu: witness },
        { ecran: 'geste', tour: 1, contenu: ms },
    ],
});
const lockedBy = (max, reduitMax = 30) => ({
    temoin: { ecran: 'temoin', tour: 1, mesure: 'contenu', reduitMax },
    verrous: [{ ecran: 'geste', tour: 1, mesure: 'contenu', ...max }],
});

test('a third pass counts only when it can still tip a lock, and the normal one only when the lock reads it', () => {
    const open = (normal, reduced, max, witness = [20, 22]) =>
        stillOpen(
            normal.map((ms) => lap(20, ms)),
            reduced.map((ms, i) => lap(witness[i] ?? 21, ms)),
            lockedBy(max)
        );
    const settled = { normal: false, reduced: false };
    const reducedOnly = { normal: false, reduced: true };
    const both = { normal: true, reduced: true };
    const max = { coutMax: 20, reduitMax: 100 };
    assert.deepEqual(open([90, 95], [85, 88], max), settled, 'it holds');
    assert.deepEqual(open([118, 120], [105, 110], max), settled, 'it falls');
    assert.deepEqual(open([90, null], [85, 88], max), settled, 'not measured');
    assert.deepEqual(open([100, 104], [95, 103], max), reducedOnly);
    assert.deepEqual(open([100, 112], [90, 95], max), both, 'the cost');
    assert.deepEqual(open([100, 112, 103], [90, 95], max), settled);
    assert.deepEqual(open([98, 104], [90, 95], { normalMax: 100 }), both);
    assert.deepEqual(
        open([90, 95], [85, 88], max, [28, 33]),
        reducedOnly,
        'the witness says whether anything absolute is judged'
    );
    const calme = { temoinMax: 21, reduitMax: 86 };
    assert.deepEqual(open([90, 95], [87, 88], { ...max, calme }), reducedOnly);
    // 95 falls on its cost, 101 and 106 on the ceiling: at 99, it holds.
    assert.deepEqual(
        open([108, 108], [95, 106], { coutMax: 10, reduitMax: 100 }),
        both
    );
    const button = { normalMax: 100, seulAvecAnimations: true };
    assert.deepEqual(open([90, 95], [null, null], button), settled);
    assert.deepEqual(open([90, 105], [null, null], button), both);
});

test('a third pass left out never changes what the judge says, whatever it would have read (4000 series drawn)', () => {
    let seed = 20261225;
    const draw = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const between = (a, b) => a + Math.floor(draw() * (b - a + 1));
    const maybe = (make) => (draw() < 0.6 ? make() : undefined);
    const time = (a, b) => between(a, b) + (draw() < 0.3 ? 0.4 : 0);
    const drawn = () => lap(time(15, 36), time(85, 120));
    const left = { normal: 0, reduced: 0 };
    const total = 4000;
    for (let i = 0; i < total; i++) {
        const ceilings = lockedBy(
            {
                coutMax: maybe(() => between(0, 20)),
                reduitMax: maybe(() => between(85, 120)),
                normalMax: maybe(() => between(85, 120)),
                calme: maybe(() => ({
                    temoinMax: between(15, 30),
                    reduitMax: between(85, 120),
                })),
            },
            between(20, 36)
        );
        const normal = [drawn(), drawn()];
        const reduced = [drawn(), drawn()];
        const all = {
            normal: [...normal, lap(time(0, 60), time(0, 200))],
            reduced: [...reduced, lap(time(0, 60), time(0, 200))],
        };
        // The order of the bench: the normal pass, then the one without animations, asked again with what is known then.
        const n = stillOpen(normal, reduced, ceilings).normal
            ? all.normal
            : normal;
        const r = stillOpen(n, reduced, ceilings).reduced
            ? all.reduced
            : reduced;
        if (n === normal) left.normal++;
        if (r === reduced) left.reduced++;
        const says = (a, b) => {
            const { fell, witness } = judge(a, b, ceilings);
            return { fell, loaded: witness.loaded };
        };
        assert.deepEqual(
            says(n, r),
            says(all.normal, all.reduced),
            JSON.stringify({ ceilings, all })
        );
    }
    for (const side of ['normal', 'reduced'])
        assert.ok(
            left[side] > total / 10 && left[side] < total * 0.9,
            `${side}: ${left[side]} left out of ${total}, the draw proves nothing`
        );
});
