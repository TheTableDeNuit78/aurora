// node --test tools/aurora-speed/run-speed-locks.test.cjs (window 2, 22 Dec 2026, C605 A) — which locks run-speed-locks.sh runs again,
// without any exe: a throwaway copy of the script beside stand-ins of every bench, which only write their name and leave with the code
// they are told. What it proves: without --parties, every part runs, in the order of always; with it, only the parts asked for, and
// the code of a part that fell comes out; an unknown or an empty part runs nothing (64), never a silent « tout tient ».
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

// RUN_SPEED_LOCKS_SOURCE: another run-speed-locks.sh to test in its place (its mutants).
const SOURCE =
    process.env.RUN_SPEED_LOCKS_SOURCE ||
    path.join(__dirname, 'run-speed-locks.sh');
const slash = (p) => p.replace(/\\/g, '/');
const BENCHES = {
    'pass.sh': 'passage',
    'audio-relay-start.sh': 'son',
    'live-list-speed.sh': 'liste',
    'import-speed.sh': 'import',
    'backdrop-fill-speed.sh': 'fond',
    'background-click-speed.sh': 'clic-fond',
    'refresh-speed.sh': 'actualiser',
    'refresh-click-speed.sh': 'clic',
    'epg-refresh-speed.sh': 'guide',
};
const CEILINGS = [
    'gestes-ceilings-f1.json',
    'refresh-click-ceilings-f3.json',
    'background-click-ceilings-f3.json',
];
const SIX_PASSES = Array(6).fill('passage');
const THREE_PASSES = Array(3).fill('passage-series');
const GESTURES = [...Array(6).fill('passage-gestes'), 'juge-gestes'];
const EVERYTHING = [
    ...SIX_PASSES,
    'juge-ecrans',
    ...THREE_PASSES,
    'juge-series',
    'son',
    'liste',
    'import',
    'fond',
    'clic-fond',
    'actualiser',
    'clic',
    'guide',
    ...GESTURES,
];

/** Runs the script on stand-ins; `codes` gives the exit code of a part by its name, `ceilings` the ceilings already here. */
function run(args, codes = {}, ceilings = CEILINGS) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-speed-locks-'));
    try {
        const speed = path.join(root, 'copie', 'tools', 'aurora-speed');
        const main = path.join(root, 'principal');
        const trace = path.join(root, 'trace.txt');
        fs.mkdirSync(speed, { recursive: true });
        fs.mkdirSync(main);
        fs.writeFileSync(trace, '');
        fs.copyFileSync(SOURCE, path.join(speed, 'run-speed-locks.sh'));
        fs.copyFileSync(
            path.join(__dirname, 'main-folder.sh'),
            path.join(speed, 'main-folder.sh')
        );
        for (const file of ceilings) {
            fs.writeFileSync(path.join(speed, file), '{}');
        }
        for (const [file, name] of Object.entries(BENCHES)) {
            fs.writeFileSync(
                path.join(speed, file),
                `nom=${name}\n[ -n "\${MESURE_SERIES_D_ABORD:-}" ] && nom=$nom-series\n` +
                    `[ "\${SPEED_PROBE:-}" = measure-gestes.cjs ] && nom=$nom-gestes\n` +
                    `echo "$nom" >> "$TRACE"\nexit ${codes[name] || 0}\n`
            );
        }
        fs.writeFileSync(
            path.join(speed, 'check-speed-locks.mjs'),
            `import fs from 'node:fs';\nconst p = process.argv[4] ?? '';\n` +
                `const nom = p.endsWith('gestes-ceilings-f1.json') ? 'juge-gestes' : p ? 'juge-series' : 'juge-ecrans';\n` +
                `fs.appendFileSync(process.env.TRACE, nom + '\\n');\n` +
                `process.exit((${JSON.stringify(codes)})[nom] || 0);\n`
        );
        const r = spawnSync(
            'bash',
            [slash(path.join(speed, 'run-speed-locks.sh')), ...args],
            {
                encoding: 'utf8',
                windowsHide: true,
                env: {
                    ...process.env,
                    AURORA_MAIN: slash(main),
                    TRACE: slash(trace),
                },
            }
        );
        return {
            code: r.status,
            ran: fs.readFileSync(trace, 'utf8').split('\n').filter(Boolean),
            out: r.stdout + r.stderr,
        };
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}

test('without --parties, every part runs, in the order of always', () => {
    const r = run([]);
    assert.deepEqual(r.ran, EVERYTHING, r.out);
    assert.equal(r.code, 0);
});

test('with --parties, only the parts asked for run', () => {
    const r = run(['--parties=import,guide', 'exe', 'nom']);
    assert.deepEqual(r.ran, ['import', 'guide'], r.out);
    assert.equal(r.code, 0);
    const series = run(['--parties=series']);
    assert.deepEqual(series.ran, [...THREE_PASSES, 'juge-series'], series.out);
    const ecrans = run(['--parties=ecrans']);
    assert.deepEqual(ecrans.ran, [...SIX_PASSES, 'juge-ecrans'], ecrans.out);
    const gestes = run(['--parties=gestes']);
    assert.deepEqual(gestes.ran, GESTURES, gestes.out);
});

test('the code of a part that fell comes out, alone or among all', () => {
    assert.equal(run(['--parties=guide'], { guide: 1 }).code, 1);
    assert.equal(run(['--parties=son,liste'], { liste: 5 }).code, 5);
    assert.equal(run(['--parties=series'], { 'juge-series': 3 }).code, 3);
    assert.equal(run([], { 'juge-ecrans': 1, guide: 5 }).code, 1);
    assert.equal(run([], { 'juge-gestes': 1 }).code, 1);
    assert.equal(run(['--parties=ecrans'], { passage: 6 }).code, 4);
});

test('the gestures without their ceilings say so, measure nothing and hold no other part back', () => {
    const r = run(['--parties=import,gestes'], { import: 1 }, []);
    assert.deepEqual(r.ran, ['import'], r.out);
    assert.equal(r.code, 1);
    assert.match(r.out, /partie gestes : pas encore de plafonds/);
    assert.equal(run(['--parties=gestes'], {}, []).code, 0);
});

test('« actualiser » : the click made meanwhile is judged once the update held, and only on its ceilings', () => {
    const held = run(['--parties=actualiser'], { clic: 1 });
    assert.deepEqual(held.ran, ['actualiser', 'clic'], held.out);
    assert.equal(held.code, 1);
    // The last line of the part's output is the one read: a click that holds must not hide an update that fell.
    const fell = run(['--parties=actualiser'], { actualiser: 1 });
    assert.deepEqual(fell.ran, ['actualiser'], fell.out);
    assert.equal(fell.code, 1);
    const none = run(['--parties=actualiser'], {}, []);
    assert.deepEqual(none.ran, ['actualiser'], none.out);
    assert.equal(none.code, 0);
    assert.match(
        none.out,
        /un clic pendant « Actualiser » : pas encore de plafonds/
    );
});

test('« fond » : the click made during the background work is judged once the backdrop fill held, and only on its ceilings', () => {
    const held = run(['--parties=fond'], { 'clic-fond': 1 });
    assert.deepEqual(held.ran, ['fond', 'clic-fond'], held.out);
    assert.equal(held.code, 1);
    const fell = run(['--parties=fond'], { fond: 1 });
    assert.deepEqual(fell.ran, ['fond'], fell.out);
    assert.equal(fell.code, 1);
    const none = run(['--parties=fond'], {}, []);
    assert.deepEqual(none.ran, ['fond'], none.out);
    assert.equal(none.code, 0);
    assert.match(
        none.out,
        /un clic pendant les travaux de fond : pas encore de plafonds/
    );
});

test('an unknown or an empty part runs nothing', () => {
    for (const args of [
        ['--parties=import,gide'],
        ['--parties='],
        ['--partie=import'],
    ]) {
        const r = run(args);
        assert.equal(r.code, 64, r.out);
        assert.deepEqual(r.ran, []);
    }
});
