// node --test tools/aurora-speed/telephone-passages.test.cjs (window 8, 23 Dec 2026) — the phone's gestures, without any browser: what the
// essay wrote becomes the passes the judge reads, and nothing incomplete, failed or measured at full speed passes for a measure; then
// telephone-gestes.sh, on stand-ins of the build and of the essay.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

// TELEPHONE_PASSAGES, TELEPHONE_GESTES: another one to test in its place (its mutants).
const PASSAGES =
    process.env.TELEPHONE_PASSAGES ||
    path.join(__dirname, 'telephone-passages.cjs');
const LAUNCHER =
    process.env.TELEPHONE_GESTES || path.join(__dirname, 'telephone-gestes.sh');
const { passes, TWO_ROUNDS, ONE_ROUND, WITNESS, alsoOf } = require(PASSAGES);
const slash = (p) => p.replace(/\\/g, '/');

/** A whole pass as the essay writes it; `ms`: the same time everywhere. */
function written(n, ms) {
    const line = (mode, geste, tour) => {
        const l = { passage: n, mode, frein: 4, geste, ligne: 12, tour };
        if (geste.startsWith('frein-')) return { ...l, rapport: 4, boucle: ms };
        const also = Object.fromEntries(alsoOf(geste).map((w) => [w, ms + 1]));
        return { ...l, contenu: ms, complet: ms, ...also };
    };
    return ['normal', 'reduit'].flatMap((mode) => [
        ...TWO_ROUNDS.flatMap((g) => [line(mode, g, 1), line(mode, g, 2)]),
        ...ONE_ROUND.map((g) => line(mode, g, 1)),
    ]);
}
const three = () => [1, 2, 3].flatMap((n) => written(n, 100 * n));
const is = (geste, tour) => (l) =>
    l.geste === geste &&
    l.tour === tour &&
    l.passage === 2 &&
    l.mode === 'reduit';
const spoil = (geste, tour, change) =>
    passes(
        three().map((l) => (is(geste, tour)(l) ? { ...l, ...change } : l)),
        3
    ).faults;

test('three whole passes: every gesture twice, its times, and the slowed loop as the witness', () => {
    const { faults, normal, reduit } = passes(three(), 3);
    assert.deepEqual(faults, []);
    assert.equal(normal.length, 3);
    assert.equal(reduit.length, 3);
    const seen = (p, ecran, tour) =>
        p.etapes.filter((e) => e.ecran === ecran && e.tour === tour);
    for (const p of [...normal, ...reduit])
        for (const g of [...TWO_ROUNDS, ...ONE_ROUND])
            for (const tour of [1, 2])
                assert.equal(seen(p, g, tour).length, 1, `${g} ${tour}`);
    assert.equal(seen(reduit[1], WITNESS, 2)[0].contenu, 200);
    assert.equal(seen(normal[2], 'films-defiler', 2)[0].pireImage, 301);
    assert.equal(seen(normal[2], 'tiroir-ouvrir', 1)[0].pose, 301);
    assert.equal(seen(normal[0], 'direct-categories-ouvrir', 1)[0].pose, 101);
    assert.equal(seen(normal[0], 'pc-relie', 2)[0].demande, 101);
});

test('a gesture that failed, is missing or has no time is said, with its pass', () => {
    assert.deepEqual(
        spoil('tiroir-ouvrir', 2, { contenu: null, erreur: 'jamais venu' }),
        ['passage 2, reduit, tiroir-ouvrir 2 : jamais venu']
    );
    assert.deepEqual(spoil('tiroir-ouvrir', 2, { pose: null }), [
        'passage 2, reduit, tiroir-ouvrir 2 : sans son temps (pose)',
    ]);
    assert.deepEqual(spoil('frein-compte', 1, { boucle: undefined }), [
        'passage 2, reduit, frein-compte 1 : sans son temps (contenu)',
    ]);
    const without = three().filter((l) => !is('films-defiler', 1)(l));
    assert.deepEqual(passes(without, 3).faults, [
        'passage 2, reduit, films-defiler 1 : 0 fois au lieu d’une',
    ]);
    // A step of the way that failed is no gesture, and is said all the same
    const away = { passage: 1, mode: 'normal', geste: 'aller x', tour: 1 };
    assert.deepEqual(
        passes([...three(), { ...away, erreur: 'Timeout' }], 3).faults,
        ['passage 1, normal, aller x 1 : Timeout']
    );
    // A whole pass that never ran
    const all = 2 * TWO_ROUNDS.length + ONE_ROUND.length;
    assert.equal(passes(three(), 4).faults.length, 2 * all);
});

test('the gestures expected are the essay’s: none less, none more', () => {
    const essay = [
        path.join(
            __dirname,
            '../../apps/web-e2e/src/aurora-telephone-gestes-vitesse.e2e.ts'
        ),
        process.env.TELEPHONE_ESSAI ?? '',
    ].find((f) => fs.existsSync(f));
    const text = fs.readFileSync(essay, 'utf8');
    const all = (re) => [...text.matchAll(re)].map((m) => m[1]);
    const rounds = all(/(?:\{|^)\s*(?:geste|defile): '([^']+)',\s*ligne/gm);
    const once = [
        ...all(/noter\(\s*page,\s*'([^']+)'/g),
        ...all(/freinTient\(\s*page,\s*avant,\s*c,\s*'([^']+)'/g).map(
            (e) => `frein-${e}`
        ),
    ];
    const twice = rounds.filter((g) => !once.includes(g));
    assert.deepEqual([...twice].sort(), [...TWO_ROUNDS].sort());
    assert.deepEqual([...once].sort(), [...ONE_ROUND].sort());
});

/** The launcher on stand-ins; `lines`: what the essay writes; `codes`: how the build and the essay leave; `plays`: before, or during. */
function launch({ lines = three(), codes = {}, plays = '' } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'telephone-gestes-'));
    try {
        const speed = path.join(root, 'copie', 'tools', 'aurora-speed');
        const bin = path.join(root, 'bin');
        const out = path.join(root, 'sortie');
        for (const d of [speed, bin]) fs.mkdirSync(d, { recursive: true });
        fs.copyFileSync(LAUNCHER, path.join(speed, 'telephone-gestes.sh'));
        fs.copyFileSync(PASSAGES, path.join(speed, 'telephone-passages.cjs'));
        fs.copyFileSync(
            path.join(__dirname, 'main-folder.sh'),
            path.join(speed, 'main-folder.sh')
        );
        fs.writeFileSync(
            path.join(speed, 'hugo-joue.sh'),
            'joue() { [ -f "$MAIN/il-joue" ]; }\njoue_dit() { echo "Hugo $1"; }\n'
        );
        if (plays === 'avant') fs.writeFileSync(path.join(root, 'il-joue'), '');
        fs.writeFileSync(
            path.join(root, 'lignes.ndjson'),
            lines.map((l) => `${JSON.stringify(l)}\n`).join('')
        );
        fs.writeFileSync(
            path.join(bin, 'pnpm'),
            '#!/usr/bin/env bash\necho "$*" >> "$AURORA_MAIN/trace.txt"\ncase "$*" in\n' +
                `*build:pwa*) exit ${codes.build ?? 0} ;;\nesac\n` +
                'echo "${BASE_URL-rien} $SONDE_PASSAGES $SONDE_FREIN" >> "$AURORA_MAIN/trace.txt"\n' +
                'cp "$AURORA_MAIN/lignes.ndjson" "$SONDE_SORTIE/brut.ndjson"\n' +
                (plays === 'pendant' ? 'touch "$AURORA_MAIN/il-joue"\n' : '') +
                `exit ${codes.essay ?? 0}\n`,
            { mode: 0o755 }
        );
        const r = spawnSync(
            'bash',
            [
                '-c',
                'PATH="$(cygpath -u "$1"):$PATH" bash "$2" "$3"',
                'x',
                slash(bin),
                slash(path.join(speed, 'telephone-gestes.sh')),
                slash(out),
            ],
            {
                encoding: 'utf8',
                windowsHide: true,
                env: {
                    ...process.env,
                    AURORA_MAIN: slash(root),
                    BASE_URL: 'http://ailleurs',
                },
            }
        );
        const trace = path.join(root, 'trace.txt');
        const files = (mode) => {
            const d = path.join(out, `telephone-${mode}`);
            return fs.existsSync(d) ? fs.readdirSync(d).sort() : [];
        };
        return {
            code: r.status,
            out: r.stdout + r.stderr,
            ran: fs.existsSync(trace) ? fs.readFileSync(trace, 'utf8') : '',
            normal: files('normal'),
            reduit: files('reduit'),
        };
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}
const THREE_FILES = ['passage-1.json', 'passage-2.json', 'passage-3.json'];

test('the launcher: the build, then the essay on the built app, then three passes of each side', () => {
    const r = launch();
    assert.equal(r.code, 0, r.out);
    assert.deepEqual([r.normal, r.reduit], [THREE_FILES, THREE_FILES]);
    const [build, essay, seen] = r.ran.split('\n');
    assert.match(build, /web:build:pwa/);
    assert.match(essay, /web-e2e:e2e.* aurora-telephone-gestes-vitesse$/);
    assert.equal(seen, 'rien 3 4');
});

test('the launcher says why it measured nothing, and never leaves passes behind', () => {
    const cases = [
        [{ plays: 'avant' }, 5, /Hugo joue/],
        [{ plays: 'pendant' }, 6, /Hugo a joué/],
        [{ codes: { build: 1 } }, 2, /web:build:pwa en échec/],
        [{ lines: three().slice(1), codes: { essay: 1 } }, 4, /à refaire/],
        [{ lines: [] }, 4, /à refaire/],
    ];
    for (const [how, code, why] of cases) {
        const r = launch(how);
        assert.equal(r.code, code, r.out);
        assert.match(r.out, why);
        assert.deepEqual([r.normal, r.reduit], [[], []]);
    }
    // Every gesture is there, but the essay fell all the same: not a measure
    const late = launch({ codes: { essay: 1 } });
    assert.equal(late.code, 4, late.out);
    assert.match(late.out, /tombé après ses gestes/);
});
