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
    'chaine-passages.sh': 'passages-chaine',
    'defile-passages.sh': 'passages-defile',
    'live-list-speed.sh': 'liste',
    'telephone-gestes.sh': 'telephone',
    'import-speed.sh': 'import',
    'backdrop-fill-speed.sh': 'fond',
    'background-click-speed.sh': 'clic-fond',
    'refresh-speed.sh': 'actualiser',
    'refresh-click-speed.sh': 'clic',
    'epg-refresh-speed.sh': 'guide',
    'card-titles-speed.sh': 'noms',
    'phone-page-speed.sh': 'ouverture',
};
const SIX_PASSES = Array(6).fill('passage');
const THREE_PASSES = Array(3).fill('passage-series');
const PLAYER = ['passages-lecteur', 'juge-lecteur'];
const GESTURES = [...Array(6).fill('passage-gestes'), 'juge-gestes'];
const DIRECT = [...Array(6).fill('passage-direct'), 'juge-direct'];
const CHANNEL = ['passages-chaine', 'juge-chaine'];
const SCROLLED = ['passages-defile', 'juge-defile'];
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
    'clic-fond',
    'actualiser',
    'clic',
    'guide',
    ...GESTURES,
    ...DIRECT,
    ...CHANNEL,
    ...SCROLLED,
    'noms',
    'ouverture',
];

const CEILINGS = [
    'gestes-ceilings-f1.json',
    'direct-guide-ceilings-f5.json',
    'card-titles-ceilings-f5.json',
    'phone-page-ceilings-f4.json',
    'lecteur-ceilings-f5.json',
    'chaine-ceilings-f5.json',
    'defile-ceilings-f3.json',
    'refresh-click-ceilings-f3.json',
    'background-click-ceilings-f3.json',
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
                    `[ "\${SPEED_PROBE:-}\${SPEED_BEFORE_EXE:-}" = measure-m3u.cjssemer-m3u.cjs ] && nom=$nom-m3u-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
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
                `const nom = p.endsWith('gestes-ceilings-f1.json') ? 'juge-gestes' : p.endsWith('m3u-ceilings-f8.json') ? 'juge-m3u' : p.endsWith('telephone-ceilings-f8.json') ? 'juge-telephone' : p.endsWith('direct-guide-ceilings-f5.json') ? 'juge-direct' : p.endsWith('lecteur-ceilings-f5.json') ? 'juge-lecteur' : p.endsWith('cadre-ceilings-f6.json') ? 'juge-cadre' : p.endsWith('colonne-ceilings-f6.json') ? 'juge-colonne' : p.endsWith('chaine-ceilings-f5.json') ? 'juge-chaine' : p.endsWith('defile-ceilings-f3.json') ? 'juge-defile' : p ? 'juge-series' : 'juge-ecrans';\n` +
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
    const chaine = run(['--parties=chaine']);
    assert.deepEqual(chaine.ran, CHANNEL, chaine.out);
    const defile = run(['--parties=defile']);
    assert.deepEqual(defile.ran, SCROLLED, defile.out);
});

test('the code of a part that fell comes out, alone or among all', () => {
    assert.equal(run(['--parties=guide'], { guide: 1 }).code, 1);
    assert.equal(run(['--parties=son,liste'], { liste: 5 }).code, 5);
    assert.equal(run(['--parties=series'], { 'juge-series': 3 }).code, 3);
    assert.equal(run([], { 'juge-ecrans': 1, guide: 5 }).code, 1);
    assert.equal(run([], { 'juge-gestes': 1 }).code, 1);
    assert.equal(run([], { 'juge-direct': 1 }).code, 1);
    assert.equal(run([], { 'juge-chaine': 1 }).code, 1);
    assert.equal(run(['--parties=chaine'], { 'passages-chaine': 1 }).code, 4);
    assert.equal(run([], { 'juge-defile': 1 }).code, 1);
    assert.equal(run(['--parties=defile'], { 'passages-defile': 1 }).code, 4);
    assert.equal(run([], { noms: 1 }).code, 1);
    assert.equal(run([], { ouverture: 1 }).code, 1);
    assert.equal(run(['--parties=ouverture'], { ouverture: 3 }).code, 3);
    assert.equal(run([], { 'juge-lecteur': 1 }).code, 1);
    assert.equal(run(['--parties=lecteur'], { 'passages-lecteur': 1 }).code, 4);
    assert.equal(run(['--parties=ecrans'], { passage: 6 }).code, 4);
});

test('a part without its ceilings says so, measures nothing and holds no other part back', () => {
    for (const part of [
        'gestes',
        'direct',
        'chaine',
        'defile',
        'noms',
        'lecteur',
        'ouverture',
    ]) {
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
