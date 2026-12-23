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
    'lecteur-passages.sh': 'passages-lecteur',
    'live-list-speed.sh': 'liste',
    'import-speed.sh': 'import',
    'backdrop-fill-speed.sh': 'fond',
    'refresh-speed.sh': 'actualiser',
    'epg-refresh-speed.sh': 'guide',
    'card-titles-speed.sh': 'noms',
};
const SIX_PASSES = Array(6).fill('passage');
const THREE_PASSES = Array(3).fill('passage-series');
const PLAYER = ['passages-lecteur', 'juge-lecteur'];
const GESTURES = [...Array(6).fill('passage-gestes'), 'juge-gestes'];
const DIRECT = [...Array(6).fill('passage-direct'), 'juge-direct'];
const EVERYTHING = [
    ...SIX_PASSES,
    'juge-ecrans',
    ...THREE_PASSES,
    'juge-series',
    'son',
    ...PLAYER,
    'liste',
    'import',
    'fond',
    'actualiser',
    'guide',
    ...GESTURES,
    ...DIRECT,
    'noms',
];

const CEILINGS = [
    'gestes-ceilings-f1.json',
    'direct-guide-ceilings-f5.json',
    'card-titles-ceilings-f5.json',
    'lecteur-ceilings-f5.json',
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
                    `[ "\${SPEED_PROBE:-}\${SPEED_BEFORE_EXE:-}" = gestures-f6/measure-suite-4.cjsgestures-f6/semer.cjs ] && nom=$nom-cadre-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}\${SPEED_BEFORE_EXE:-}" = gestures-f6/measure-suite-5.cjs ] && nom=$nom-colonne-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}" = measure-gestes.cjs ] && nom=$nom-gestes\n` +
                    `[ "\${SPEED_PROBE:-}" = measure-direct-guide.cjs ] && nom=$nom-direct\n` +
                    `echo "$nom" >> "$TRACE"\nexit ${codes[name] || 0}\n`
            );
        }
        fs.writeFileSync(
            path.join(speed, 'check-speed-locks.mjs'),
            `import fs from 'node:fs';\nconst p = process.argv[4] ?? '';\n` +
                `const nom = p.endsWith('gestes-ceilings-f1.json') ? 'juge-gestes' : p.endsWith('direct-guide-ceilings-f5.json') ? 'juge-direct' : p.endsWith('lecteur-ceilings-f5.json') ? 'juge-lecteur' : p.endsWith('cadre-ceilings-f6.json') ? 'juge-cadre' : p.endsWith('colonne-ceilings-f6.json') ? 'juge-colonne' : p ? 'juge-series' : 'juge-ecrans';\n` +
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
    const lecteur = run(['--parties=lecteur']);
    assert.deepEqual(lecteur.ran, PLAYER, lecteur.out);
    const ecrans = run(['--parties=ecrans']);
    assert.deepEqual(ecrans.ran, [...SIX_PASSES, 'juge-ecrans'], ecrans.out);
    const gestes = run(['--parties=gestes']);
    assert.deepEqual(gestes.ran, GESTURES, gestes.out);
    const direct = run(['--parties=direct']);
    assert.deepEqual(direct.ran, DIRECT, direct.out);
});

test('the code of a part that fell comes out, alone or among all', () => {
    assert.equal(run(['--parties=guide'], { guide: 1 }).code, 1);
    assert.equal(run(['--parties=son,liste'], { liste: 5 }).code, 5);
    assert.equal(run(['--parties=series'], { 'juge-series': 3 }).code, 3);
    assert.equal(run([], { 'juge-ecrans': 1, guide: 5 }).code, 1);
    assert.equal(run([], { 'juge-gestes': 1 }).code, 1);
    assert.equal(run([], { 'juge-direct': 1 }).code, 1);
    assert.equal(run([], { noms: 1 }).code, 1);
    assert.equal(run([], { 'juge-lecteur': 1 }).code, 1);
    assert.equal(run(['--parties=lecteur'], { 'passages-lecteur': 1 }).code, 4);
    assert.equal(run(['--parties=ecrans'], { passage: 6 }).code, 4);
});

test('a part without its ceilings says so, measures nothing and holds no other part back', () => {
    for (const part of ['gestes', 'direct', 'noms', 'lecteur']) {
        const r = run([`--parties=import,${part}`], { import: 1 }, []);
        assert.deepEqual(r.ran, ['import'], r.out);
        assert.equal(r.code, 1);
        assert.match(
            r.out,
            new RegExp(`partie ${part} : pas encore de plafonds`)
        );
        assert.equal(run([`--parties=${part}`], {}, []).code, 0);
    }
});

test("window 6's gestures: each part its own probe and its own ceilings; without them, nothing measured", () => {
    for (const part of ['cadre', 'colonne']) {
        const ceilings = [`${part}-ceilings-f6.json`];
        const r = run([`--parties=${part}`], {}, ceilings);
        const both = [
            `passage-${part}-0-${part}-normal`,
            `passage-${part}-1-${part}-reduit`,
        ];
        assert.deepEqual(
            r.ran,
            [...both, ...both, ...both, `juge-${part}`],
            r.out
        );
        assert.equal(r.code, 0);
        const fell = run(
            [`--parties=import,${part}`],
            { [`juge-${part}`]: 1 },
            ceilings
        );
        assert.equal(fell.code, 1);
        assert.equal(
            run([`--parties=${part}`], { passage: 4 }, ceilings).code,
            4
        );
        const mute = run([`--parties=import,${part}`], { import: 5 }, []);
        assert.deepEqual(mute.ran, ['import'], mute.out);
        assert.equal(mute.code, 5);
        assert.match(
            mute.out,
            new RegExp(`partie ${part} : pas encore de plafonds`)
        );
    }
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
