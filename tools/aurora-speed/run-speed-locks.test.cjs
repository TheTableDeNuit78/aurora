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
    'telephone-gestes.sh': 'telephone',
    'import-speed.sh': 'import',
    'backdrop-fill-speed.sh': 'fond',
    'refresh-speed.sh': 'actualiser',
    'epg-refresh-speed.sh': 'guide',
};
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
    'actualiser',
    'guide',
    ...GESTURES,
];

/** Runs the script on stand-ins; `codes` gives the exit code of a part by its name, `ceilings` the gesture ceilings already here. */
function run(args, codes = {}, ceilings = ['gestes-ceilings-f1.json']) {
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
                    `[ "\${SPEED_PROBE:-}\${SPEED_BEFORE_EXE:-}" = measure-m3u.cjssemer-m3u.cjs ] && nom=$nom-m3u-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}" = measure-gestes.cjs ] && nom=$nom-gestes\n` +
                    `echo "$nom" >> "$TRACE"\nexit ${codes[name] || 0}\n`
            );
        }
        fs.writeFileSync(
            path.join(speed, 'check-speed-locks.mjs'),
            `import fs from 'node:fs';\nconst p = process.argv[4] ?? '';\n` +
                `const nom = p.endsWith('gestes-ceilings-f1.json') ? 'juge-gestes' : p.endsWith('m3u-ceilings-f8.json') ? 'juge-m3u' : p.endsWith('telephone-ceilings-f8.json') ? 'juge-telephone' : p ? 'juge-series' : 'juge-ecrans';\n` +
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

test('the M3U gestures: their own list, their own probe, their own ceilings; without them, nothing measured', () => {
    const ceilings = ['m3u-ceilings-f8.json'];
    const r = run(['--parties=m3u'], {}, ceilings);
    const both = ['passage-m3u-0-m3u-normal', 'passage-m3u-1-m3u-reduit'];
    assert.deepEqual(r.ran, [...both, ...both, ...both, 'juge-m3u'], r.out);
    assert.equal(r.code, 0);
    const fell = run(['--parties=import,m3u'], { 'juge-m3u': 1 }, ceilings);
    assert.equal(fell.code, 1);
    assert.equal(run(['--parties=m3u'], { passage: 4 }, ceilings).code, 4);
    const mute = run(['--parties=import,m3u'], { import: 5 }, []);
    assert.deepEqual(mute.ran, ['import'], mute.out);
    assert.equal(mute.code, 5);
    assert.match(mute.out, /partie m3u : pas encore de plafonds/);
});

test('the phone’s gestures: measured, then judged on their own ceilings; without them, nothing measured', () => {
    const ceilings = ['telephone-ceilings-f8.json'];
    const only = ['--parties=telephone'];
    const r = run(only, {}, ceilings);
    assert.deepEqual(r.ran, ['telephone', 'juge-telephone'], r.out);
    assert.equal(r.code, 0);
    assert.equal(run(only, { 'juge-telephone': 1 }, ceilings).code, 1);
    // A measure that failed, or that he played through, is never judged
    for (const code of [4, 6]) {
        const none = run(only, { telephone: code }, ceilings);
        assert.deepEqual(none.ran, ['telephone'], none.out);
        assert.equal(none.code, code);
    }
    const mute = run(['--parties=guide,telephone'], { guide: 1 }, []);
    assert.deepEqual(mute.ran, ['guide'], mute.out);
    assert.equal(mute.code, 1);
    assert.match(mute.out, /partie telephone : pas encore de plafonds/);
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
