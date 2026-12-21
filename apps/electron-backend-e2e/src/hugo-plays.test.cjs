// node --test apps/electron-backend-e2e/src/hugo-plays.test.cjs (window 5, 27 Nov 2026) — `hugoPlays` of hugo-plays.cjs against a
// stand-in mode-jeu.cjs that answers the lines it is given, one per call (then repeats its last), and a guard of mode-jeu written in
// a throwaway main folder: the eleven cases of tools/aurora-speed/hugo-joue.test.cjs (window 1, 18:19), so the JS twin and `joue`
// of hugo-joue.sh answer alike. HUGO_PLAYS_CJS may point at another version (to see the old fail).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const MODULE =
    process.env.HUGO_PLAYS_CJS || path.join(__dirname, 'hugo-plays.cjs');
const { hugoPlays } = require(MODULE);

const STANDIN = `'use strict';
const fs = require('node:fs');
const note = process.env.AURORA_PLEINE_PUISSANCE;
if (note && fs.existsSync(note)) {
    console.log(JSON.stringify({ jeu: false, pleine: true, raison: 'pleine puissance demandée par Hugo' }));
    process.exit(0);
}
const compte = process.env.STANDIN_COMPTE;
const c = fs.existsSync(compte) ? JSON.parse(fs.readFileSync(compte, 'utf8')) : { appels: 0, lues: 0 };
const k = process.argv.indexOf('--lectures');
const fenetres = k < 0 ? 1 : Number(process.argv[k + 1]);
const lignes = JSON.parse(process.env.STANDIN_LIGNES);
c.appels += 1;
for (let w = 0; w < fenetres; w++) {
    const l = lignes[Math.min(c.lues, lignes.length - 1)];
    c.lues += 1;
    // like mode-jeu.cjs: the raw read, then the decision after « \\n » (console.log of three arguments: "{…} \\n {"jeu":…}")
    if (l !== '') console.log('{"etat":5,"premierPlan":"Discord","jeuConnu":null}', '\\n', l);
}
fs.writeFileSync(compte, JSON.stringify(c));
`;

const JEU =
    '{"jeu":true,"qui":"RocketLeague","raison":"RocketLeague prend 76,1 % du GPU 3D"}';
const LIBRE = '{"jeu":false,"raison":"aucun jeu"}';
const INCOMPLET =
    '{"jeu":false,"raison":"RocketLeague en plein écran ; non lu : le GPU 3D","incomplet":true}';

/** How many reads the stand-in gave in the last `plays` (`lus` counts its calls). */
let lectures = 0;

// garde: the age in ms of a game guarded by mode-jeu (`.aurora/mode-jeu.json` of the main folder), or a string written as it is;
// parAppel: the reads asked of one call of mode-jeu (`HUGO_JOUE_ARGS=--lectures N`); 'defaut': the module's own default (unset)
function plays(lignes, { note = false, garde, parAppel } = {}) {
    const main = fs.mkdtempSync(path.join(os.tmpdir(), 'hugo-plays-'));
    const saved = { ...process.env };
    try {
        const hooks = path.join(main, '.claude', 'hooks');
        fs.mkdirSync(hooks, { recursive: true });
        const standin = path.join(hooks, 'mode-jeu.cjs');
        fs.writeFileSync(standin, STANDIN);
        process.env.STANDIN_LIGNES = JSON.stringify(lignes);
        process.env.STANDIN_COMPTE = path.join(main, 'compte');
        delete process.env.AURORA_PLEINE_PUISSANCE;
        delete process.env.HUGO_JOUE_GARDE;
        // one read per call unless asked, like tools/aurora-speed/hugo-joue.test.cjs
        process.env.HUGO_JOUE_ARGS = parAppel ? `--lectures ${parAppel}` : '';
        if (parAppel === 'defaut') delete process.env.HUGO_JOUE_ARGS;
        if (note) {
            const f = path.join(main, 'pleine-puissance.json');
            fs.writeFileSync(f, JSON.stringify({ t: Date.now() }));
            process.env.AURORA_PLEINE_PUISSANCE = f;
        }
        if (garde !== undefined) {
            fs.mkdirSync(path.join(main, '.aurora'));
            fs.writeFileSync(
                path.join(main, '.aurora', 'mode-jeu.json'),
                typeof garde === 'string'
                    ? garde
                    : JSON.stringify({
                          t: Date.now() - garde,
                          jeu: true,
                          qui: 'RocketLeague',
                          raison: 'RocketLeague prend 69,9 % du GPU 3D',
                      })
            );
        }
        const dit = hugoPlays(standin) ? 'joue' : 'libre';
        const c = fs.existsSync(process.env.STANDIN_COMPTE)
            ? JSON.parse(fs.readFileSync(process.env.STANDIN_COMPTE, 'utf8'))
            : { appels: 0, lues: 0 };
        lectures = c.lues;
        return { dit, lus: c.appels };
    } finally {
        for (const key of Object.keys(process.env)) {
            if (!(key in saved)) delete process.env[key];
        }
        Object.assign(process.env, saved);
        fs.rmSync(main, { recursive: true, force: true });
    }
}

test('a game seen: he plays', () => {
    assert.deepEqual(plays([JEU]), { dit: 'joue', lus: 1 });
});

test('no game, two reads in full: free', () => {
    assert.deepEqual(plays([LIBRE]), { dit: 'libre', lus: 2 });
});

test('one read in full that says free is not enough: a dip in his game (window 5, 18:08:26)', () => {
    assert.deepEqual(plays([LIBRE, JEU]), { dit: 'joue', lus: 2 });
});

test('the full-power note does not hide his game (the note made mode-jeu say "jeu":false without looking)', () => {
    assert.deepEqual(plays([JEU], { note: true }), { dit: 'joue', lus: 1 });
});

test('an incomplete read is read again: then the game is seen', () => {
    assert.deepEqual(plays([INCOMPLET, JEU]), { dit: 'joue', lus: 2 });
});

test('an incomplete read tells nothing: then two free reads in full', () => {
    assert.deepEqual(plays([INCOMPLET, INCOMPLET, LIBRE]), {
        dit: 'libre',
        lus: 4,
    });
});

test('free, incomplete, free: two free reads in full', () => {
    assert.deepEqual(plays([LIBRE, INCOMPLET, LIBRE]), {
        dit: 'libre',
        lus: 3,
    });
});

test('four reads without two free in full: he may be playing, no measure', () => {
    assert.deepEqual(plays([INCOMPLET]), { dit: 'joue', lus: 4 });
    assert.deepEqual(plays([INCOMPLET, INCOMPLET, INCOMPLET, LIBRE]), {
        dit: 'joue',
        lus: 4,
    });
});

test('no answer at all: he may be playing, no measure', () => {
    assert.deepEqual(plays(['']), { dit: 'joue', lus: 4 });
});

test('a game guarded by mode-jeu less than 60 s ago: he plays, nothing read', () => {
    assert.deepEqual(plays([LIBRE], { garde: 10_000 }), {
        dit: 'joue',
        lus: 0,
    });
});

test('a guard older than 60 s, or unreadable: the games are read', () => {
    assert.deepEqual(plays([LIBRE], { garde: 61_000 }), {
        dit: 'libre',
        lus: 2,
    });
    assert.deepEqual(plays([LIBRE], { garde: '{"t":' }), {
        dit: 'libre',
        lus: 2,
    });
});

// The twin of hugo-joue.sh's `--lectures 2` (da113859b; window 4's `mode-jeu.cjs --lectures N`, 5463b5ea9): one PowerShell for
// two windows of 1 s. Each decision line is one read, judged in order by the same rule — two free in full, a game seen ends it,
// four reads at most. The same cases as tools/aurora-speed/hugo-joue.test.cjs.
test('several reads per call (--lectures 2): each line is one read, the same rule', () => {
    assert.deepEqual(plays([LIBRE, LIBRE], { parAppel: 2 }), {
        dit: 'libre',
        lus: 1,
    });
    assert.deepEqual(plays([LIBRE, JEU], { parAppel: 2 }), {
        dit: 'joue',
        lus: 1,
    });
    assert.deepEqual(plays([JEU, LIBRE], { parAppel: 2 }), {
        dit: 'joue',
        lus: 1,
    });
    assert.deepEqual(plays([INCOMPLET, LIBRE, LIBRE], { parAppel: 2 }), {
        dit: 'libre',
        lus: 2,
    });
    assert.deepEqual(
        plays([INCOMPLET, LIBRE, INCOMPLET, JEU], { parAppel: 2 }),
        {
            dit: 'joue',
            lus: 2,
        }
    );
    assert.deepEqual(plays([INCOMPLET], { parAppel: 2 }), {
        dit: 'joue',
        lus: 2,
    });
    assert.equal(lectures, 4);
    // a call that gives no decision line is one read without answer
    assert.deepEqual(plays([''], { parAppel: 2 }), { dit: 'joue', lus: 4 });
});

test('by default, two reads per call (`--lectures 2`); an empty HUGO_JOUE_ARGS keeps one', () => {
    assert.deepEqual(plays([LIBRE, LIBRE], { parAppel: 'defaut' }), {
        dit: 'libre',
        lus: 1,
    });
    assert.equal(lectures, 2);
    assert.deepEqual(plays([INCOMPLET, JEU], { parAppel: 'defaut' }), {
        dit: 'joue',
        lus: 1,
    });
    assert.deepEqual(plays([LIBRE, LIBRE]), { dit: 'libre', lus: 2 });
    assert.equal(lectures, 2);
});
