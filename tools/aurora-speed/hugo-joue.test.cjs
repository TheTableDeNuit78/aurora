// node --test tools/aurora-speed/hugo-joue.test.cjs (window 1, 27 Nov 2026) — `joue` of hugo-joue.sh, against a stand-in mode-jeu.cjs
// that answers the lines it is given, one per call, and a guard of mode-jeu written in a throwaway MAIN. HUGO_JOUE_SH may point at
// another version of the script (to see the old one fail).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const SCRIPT = process.env.HUGO_JOUE_SH || path.join(__dirname, 'hugo-joue.sh');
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

/** What the last `joue` wrote on stderr: why it said « he plays ». */
let pourquoi = '';
/** How many reads the stand-in gave in the last `joue` (`lus` counts its calls). */
let lectures = 0;
/** What the stand-in lock was asked in the last `joue`: one array of arguments per call. */
let demandes = [];

// The stand-in of .claude/hooks/verrou-lourd.cjs: notes what it is asked, says the line it is given, leaves with the code it is given.
const VERROU = `'use strict';
const fs = require('node:fs');
fs.appendFileSync(process.env.STANDIN_DEMANDES, JSON.stringify(process.argv.slice(2)) + require('node:os').EOL);
process.stdout.write(process.env.STANDIN_PAUSE);
process.exitCode = Number(process.env.STANDIN_CODE);
`;
const PAUSE =
    'pause entre deux passages : 2 express attendaient, reprise après 40 s';

// garde: the age in ms of a game guarded by mode-jeu (`.aurora/mode-jeu.json` of MAIN), or a string written as it is;
// parAppel: the reads asked of one call of mode-jeu (`HUGO_JOUE_ARGS=--lectures N`);
// verrou: what the lock says when the pause is asked ('': nobody waits), none in MAIN without it; code: its exit code;
// fenetre: the window that measures (AURORA_FENETRE); sansPause: PASS_SANS_PAUSE=1
function joue(
    lignes,
    { note = false, garde, parAppel, verrou, code = 0, fenetre, sansPause } = {}
) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hugo-joue-'));
    try {
        const standin = path.join(dir, 'mode-jeu.cjs');
        fs.writeFileSync(standin, STANDIN);
        const env = {
            ...process.env,
            MAIN: dir,
            HUGO_JOUE_MODE_JEU: standin,
            STANDIN_LIGNES: JSON.stringify(lignes),
            STANDIN_COMPTE: path.join(dir, 'compte'),
        };
        delete env.HUGO_JOUE_GARDE;
        delete env.AURORA_FENETRE;
        delete env.PASS_SANS_PAUSE;
        if (fenetre) env.AURORA_FENETRE = fenetre;
        if (sansPause) env.PASS_SANS_PAUSE = '1';
        env.STANDIN_DEMANDES = path.join(dir, 'demandes');
        if (verrou !== undefined) {
            const hooks = path.join(dir, '.claude', 'hooks');
            fs.mkdirSync(hooks, { recursive: true });
            fs.writeFileSync(path.join(hooks, 'verrou-lourd.cjs'), VERROU);
            env.STANDIN_PAUSE = verrou;
            env.STANDIN_CODE = String(code);
        }
        // one read per call unless asked; 'defaut': the script's own default (HUGO_JOUE_ARGS unset)
        env.HUGO_JOUE_ARGS = parAppel ? `--lectures ${parAppel}` : '';
        if (parAppel === 'defaut') delete env.HUGO_JOUE_ARGS;
        if (note) {
            const f = path.join(dir, 'pleine-puissance.json');
            fs.writeFileSync(f, JSON.stringify({ t: Date.now() }));
            env.AURORA_PLEINE_PUISSANCE = f;
        }
        if (garde !== undefined) {
            fs.mkdirSync(path.join(dir, '.aurora'));
            fs.writeFileSync(
                path.join(dir, '.aurora', 'mode-jeu.json'),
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
        const r = spawnSync(
            'bash',
            [
                '-c',
                '. "$1"; if joue; then echo joue; else echo libre; fi',
                '_',
                SCRIPT,
            ],
            { env, encoding: 'utf8' }
        );
        assert.equal(r.status, 0, r.stderr);
        pourquoi = r.stderr.trim();
        const c = fs.existsSync(env.STANDIN_COMPTE)
            ? JSON.parse(fs.readFileSync(env.STANDIN_COMPTE, 'utf8'))
            : { appels: 0, lues: 0 };
        lectures = c.lues;
        demandes = fs.existsSync(env.STANDIN_DEMANDES)
            ? fs
                  .readFileSync(env.STANDIN_DEMANDES, 'utf8')
                  .trim()
                  .split(os.EOL)
                  .map((l) => JSON.parse(l))
            : [];
        return { dit: r.stdout.trim(), lus: c.appels };
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('a game seen: he plays', () => {
    assert.deepEqual(joue([JEU]), { dit: 'joue', lus: 1 });
});

test('no game, two reads in full: free', () => {
    assert.deepEqual(joue([LIBRE]), { dit: 'libre', lus: 2 });
});

test('one read in full that says free is not enough: a dip in his game (window 5, 18:08:26)', () => {
    assert.deepEqual(joue([LIBRE, JEU]), { dit: 'joue', lus: 2 });
});

test('the full-power note does not hide his game (the note made mode-jeu say "jeu":false without looking)', () => {
    assert.deepEqual(joue([JEU], { note: true }), { dit: 'joue', lus: 1 });
});

test('an incomplete read is read again: then the game is seen', () => {
    assert.deepEqual(joue([INCOMPLET, JEU]), { dit: 'joue', lus: 2 });
});

test('an incomplete read tells nothing: then two free reads in full', () => {
    assert.deepEqual(joue([INCOMPLET, INCOMPLET, LIBRE]), {
        dit: 'libre',
        lus: 4,
    });
});

test('free, incomplete, free: two free reads in full', () => {
    assert.deepEqual(joue([LIBRE, INCOMPLET, LIBRE]), {
        dit: 'libre',
        lus: 3,
    });
});

test('four reads without two free in full: he may be playing, no measure', () => {
    assert.deepEqual(joue([INCOMPLET]), { dit: 'joue', lus: 4 });
    assert.deepEqual(joue([INCOMPLET, INCOMPLET, INCOMPLET, LIBRE]), {
        dit: 'joue',
        lus: 4,
    });
});

test('no answer at all: he may be playing, no measure', () => {
    assert.deepEqual(joue(['']), { dit: 'joue', lus: 4 });
});

test('a game guarded by mode-jeu less than 60 s ago: he plays, nothing read', () => {
    assert.deepEqual(joue([LIBRE], { garde: 10_000 }), {
        dit: 'joue',
        lus: 0,
    });
});

test('a guard older than 60 s, or unreadable: the games are read', () => {
    assert.deepEqual(joue([LIBRE], { garde: 61_000 }), {
        dit: 'libre',
        lus: 2,
    });
    assert.deepEqual(joue([LIBRE], { garde: '{"t":' }), {
        dit: 'libre',
        lus: 2,
    });
});

// A pass refused at 21:01 on 27 Nov 2026 kept only « Hugo joue : pas de mesure »: a game and a read come back incomplete could not
// be told apart. Each « he plays » now says why, with the lines that decided; « free » says nothing.
test('each « he plays » says why on stderr, with the lines read; « free » says nothing', () => {
    joue([LIBRE, JEU]);
    assert.equal(
        pourquoi,
        `joue : un jeu vu à la lecture 2\n  lecture 1 : ${LIBRE}\n  lecture 2 : ${JEU}`
    );

    joue([INCOMPLET, INCOMPLET, INCOMPLET, LIBRE]);
    assert.equal(
        pourquoi,
        'joue : 4 lectures sans deux libres en entier\n' +
            `  lecture 1 : ${INCOMPLET}\n  lecture 2 : ${INCOMPLET}\n` +
            `  lecture 3 : ${INCOMPLET}\n  lecture 4 : ${LIBRE}`
    );

    joue(['']);
    assert.match(
        pourquoi,
        /^joue : 4 lectures .*\n {2}lecture 1 : \(aucune réponse\)/
    );

    joue([LIBRE], { garde: 10_000 });
    assert.match(
        pourquoi,
        /^joue : un jeu gardé il y a moins de 60 s \(\{.*RocketLeague prend 69,9 % du GPU 3D.*\}\)$/
    );

    joue([LIBRE]);
    assert.equal(pourquoi, '');
});

// The window 4's `mode-jeu.cjs --lectures 2` (27 Nov 2026, 21:18): one PowerShell and one PDH start for two windows of 1 s. Each
// decision line is one read, judged in order by the same rule — two free in full, a game seen ends it, four reads at most.
test('several reads per call (--lectures 2): each line is one read, the same rule', () => {
    assert.deepEqual(joue([LIBRE, LIBRE], { parAppel: 2 }), {
        dit: 'libre',
        lus: 1,
    });
    assert.deepEqual(joue([LIBRE, JEU], { parAppel: 2 }), {
        dit: 'joue',
        lus: 1,
    });
    assert.match(
        pourquoi,
        /^joue : un jeu vu à la lecture 2\n {2}lecture 1 : .*\n {2}lecture 2 : .*RocketLeague/
    );
    assert.deepEqual(joue([JEU, LIBRE], { parAppel: 2 }), {
        dit: 'joue',
        lus: 1,
    });
    assert.deepEqual(joue([INCOMPLET, LIBRE, LIBRE], { parAppel: 2 }), {
        dit: 'libre',
        lus: 2,
    });
    assert.deepEqual(
        joue([INCOMPLET, LIBRE, INCOMPLET, JEU], { parAppel: 2 }),
        {
            dit: 'joue',
            lus: 2,
        }
    );
    assert.deepEqual(joue([INCOMPLET], { parAppel: 2 }), {
        dit: 'joue',
        lus: 2,
    });
    assert.equal(lectures, 4);
    // a call that gives no decision line is one read without answer
    assert.deepEqual(joue([''], { parAppel: 2 }), { dit: 'joue', lus: 4 });
});

test('by default, two reads per call (`--lectures 2`); an empty HUGO_JOUE_ARGS keeps one', () => {
    assert.deepEqual(joue([LIBRE, LIBRE], { parAppel: 'defaut' }), {
        dit: 'libre',
        lus: 1,
    });
    assert.equal(lectures, 2);
    assert.deepEqual(joue([INCOMPLET, JEU], { parAppel: 'defaut' }), {
        dit: 'joue',
        lus: 1,
    });
    assert.deepEqual(joue([LIBRE, LIBRE]), { dit: 'libre', lus: 2 });
    assert.equal(lectures, 2);
});

// 5-PAUSE-DANS-TOUTES-LES-MESURES-F2 (window 2, 23 Dec 2026): the pause for the short commands that wait was in pass.sh alone, and the
// measures with a script of their own never paused. Every measure asks `joue`: the pause is there.
test('short commands wait: they go by, then the games are read again', () => {
    assert.deepEqual(joue([LIBRE], { verrou: PAUSE, fenetre: '2' }), {
        dit: 'libre',
        lus: 4,
    });
    assert.equal(pourquoi, PAUSE);
    assert.equal(demandes.length, 1);
    assert.deepEqual(demandes[0].slice(0, 2), ['respirer', '2']);
    // the Windows pid of the shell that measures: the pause dies with it
    assert.match(demandes[0][2], /^[1-9][0-9]*$/);
    // he starts a game during the pause: no measure
    assert.deepEqual(
        joue([LIBRE, LIBRE, JEU], { verrou: PAUSE, fenetre: '2' }),
        { dit: 'joue', lus: 3 }
    );
});

test('nobody waits, or the lock fails: no second reading, the measure goes on', () => {
    assert.deepEqual(joue([LIBRE], { verrou: '', fenetre: '2' }), {
        dit: 'libre',
        lus: 2,
    });
    assert.equal(demandes.length, 1);
    assert.equal(pourquoi, '');
    assert.deepEqual(joue([LIBRE], { verrou: '', code: 1, fenetre: '2' }), {
        dit: 'libre',
        lus: 2,
    });
    assert.match(pourquoi, /pas faite, la mesure continue$/);
});

test('no pause while he plays, without a window, nor with PASS_SANS_PAUSE', () => {
    joue([JEU], { verrou: PAUSE, fenetre: '2' });
    assert.deepEqual(demandes, []);
    joue([LIBRE], { verrou: PAUSE });
    assert.deepEqual(demandes, []);
    joue([LIBRE], { verrou: PAUSE, fenetre: '2', sansPause: true });
    assert.deepEqual(demandes, []);
});
