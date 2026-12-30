// node --test tools/aurora-speed/run-speed-locks.test.cjs (window 2, 22 Dec 2026, C605 A) — which locks run-speed-locks.sh runs again,
// without any exe: a throwaway copy of the script beside stand-ins of every bench, which only write their name and leave with the code
// they are told. What it proves: without --parties, every part runs, in the order of always; with it, only the parts asked for, and
// the code of a part that fell comes out; an unknown or an empty part runs nothing (64), never a silent « tout tient ».
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const vm = require('node:vm');

// RUN_SPEED_LOCKS_SOURCE: another run-speed-locks.sh to test in its place (its mutants).
const SOURCE =
    process.env.RUN_SPEED_LOCKS_SOURCE ||
    path.join(__dirname, 'run-speed-locks.sh');
const slash = (p) => p.replace(/\\/g, '/');
const BENCHES = {
    'pass.sh': 'passage',
    'audio-relay-start.sh': 'son',
    'lecteur-passages.sh': 'passages-lecteur',
    'fiches-rouvertes-passages.sh': 'passages-rouvertes',
    'chaine-passages.sh': 'passages-chaine',
    'defile-passages.sh': 'passages-defile',
    'ts-passages.sh': 'passages-ts',
    'f4-passages.sh': 'passages-f4',
    'programmes-passages.sh': 'passages-programmes',
    'chargement-passages.sh': 'passages-chargement',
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
    'engine-speed.sh': 'moteur',
    'base-speed.sh': 'base',
    'film-picture-speed.sh': 'petite-image',
};
const SIX_PASSES = Array(6).fill('passage');
const THREE_PASSES = Array(3).fill('passage-series');
const PLAYER = ['passages-lecteur', 'juge-lecteur'];
const GESTURES = [...Array(6).fill('passage-gestes'), 'juge-gestes'];
const REOPENED = ['passages-rouvertes', 'juge-rouvertes'];
const DIRECT = [...Array(6).fill('passage-direct'), 'juge-direct'];
const CHANNEL = ['passages-chaine', 'juge-chaine'];
const SCROLLED = ['passages-defile', 'juge-defile'];
const OPENED = ['passages-ts', 'juge-ts'];
const CLICKED = [
    ...Array(3)
        .fill(['normal', 'reduit'])
        .flat()
        .map((how, n) => `passage-premier-clic-${n % 2}-premier-clic-${how}`),
    'juge-premier-clic',
];
const PROGRAMMES = ['passages-programmes', 'juge-programmes'];
const LOADED = ['passages-chargement', 'juge-chargement'];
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
    ...REOPENED,
    ...DIRECT,
    ...CHANNEL,
    ...SCROLLED,
    ...OPENED,
    ...CLICKED,
    ...PROGRAMMES,
    ...LOADED,
    'noms',
    'moteur',
    'base',
    'petite-image',
    'ouverture',
];

const CEILINGS = [
    'gestes-ceilings-f1.json',
    'direct-guide-ceilings-f5.json',
    'card-titles-ceilings-f5.json',
    'phone-page-ceilings-f4.json',
    'lecteur-ceilings-f5.json',
    'fiches-rouvertes-ceilings-f2.json',
    'chaine-ceilings-f5.json',
    'engine-ceilings-f5.json',
    'base-ceilings-f6.json',
    'film-picture-ceilings-f2.json',
    'defile-ceilings-f3.json',
    'ts-ceilings-f3.json',
    'premier-clic-ceilings-f3.json',
    'programmes-ceilings-f2.json',
    'chargement-ceilings-f1.json',
    'refresh-click-ceilings-f3.json',
    'background-click-ceilings-f3.json',
];

/** What the stand-in of pass.sh writes in SPEED_SUITE, one line a launch: its word, then its part. */
const TOLD = `p=$(basename "$2"); p=\${p%normal}; p=\${p%reduit}; p=\${p%-}; p=\${p:-ecrans}
mot=mesure
case " \${STANDIN_RIEN:-} " in *" $p "* | " tout ") mot=rien ;; esac
[ -z "\${STANDIN_JOUE:-}" ] || [ "$STANDIN_JOUE" = "$p" ] || mot=joue
mot=\${STANDIN_MOT:-$mot}
if [ "$1" = 1 ] && [ "\${2%reduit}" = "$2" ] || [ "\${STANDIN_RIEN:-}" != tout ]; then echo "$mot $p" >> "$SPEED_SUITE"; fi
`;

/**
 * Runs the script on stand-ins;`codes` gives the exit code of a part by its name, `ceilings` the ceilings already here. `given`: what the stand-in
 * of pass.sh tells the control of its launches (SPEED_SUITE), like the real one — STANDIN_JOUE: he plays in every part but the one it names (« 1 »
 * names none); STANDIN_RIEN: the parts, « a b », that
 * measure nothing at any pass, or « tout »: none does, and the passes after the first do not start; STANDIN_MOT: the word of every launch.
 * Without them: measured.
 */
function run(args, codes = {}, ceilings = CEILINGS, given = {}) {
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
        for (const [file, text = '{}'] of ceilings.map((c) => [c].flat())) {
            fs.writeFileSync(path.join(speed, file), text);
        }
        for (const [file, name] of Object.entries(BENCHES)) {
            fs.writeFileSync(
                path.join(speed, file),
                (file === 'pass.sh' ? TOLD : '') +
                    `nom=${name}\n[ -n "\${PASS_MALGRE:-}" ] || nom=$nom-qui-s-arrete\n[ -n "\${MESURE_SERIES_D_ABORD:-}" ] && nom=$nom-series\n` +
                    `[ "\${MESURE_DIRECT_D_ABORD:-}\${SPEED_PROBE:-}" = 1measure.cjs ] && nom=$nom-abord-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${MESURE_HORS_ACCUEIL:-}\${SPEED_PROBE:-}" = 1measure.cjs ] && nom=$nom-hors-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}\${SPEED_BEFORE_EXE:-}" = measure-m3u.cjssemer-m3u.cjs ] && nom=$nom-m3u-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}\${SPEED_BEFORE_EXE:-}" = gestures-f6/measure-suite-4.cjsgestures-f6/semer.cjs ] && nom=$nom-cadre-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}\${SPEED_BEFORE_EXE:-}" = gestures-f6/measure-suite-5.cjs ] && nom=$nom-colonne-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}" = measure-gestes.cjs ] && nom=$nom-gestes\n` +
                    `[ -n "\${GESTES_SUITE:-}" ] && nom=$nom-suite-$GESTES_SUITE\${SPEED_BEFORE_EXE:+-seme}-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}" = measure-listes.cjs ] && nom=$nom-listes\${GESTES:+-choisis}-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}" = measure-premier-clic.cjs ] && nom=$nom-premier-clic-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}" = measure-pages.cjs ] && nom=$nom-pages-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}" = measure-vitrine.cjs ] && nom=$nom-vitrine-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}" = gestures-f4/gestes-fiche/measure-fiches.cjs ] && nom=$nom-fiche-$FICHES_SUITE-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ ${name} = passages-f4 ] && nom=$nom-$1\n` +
                    `[ "\${SPEED_PROBE:-}\${GUIDE_IMPORTE:-}\${SPEED_BEFORE_EXE:-}" = measure-direct-guide.cjs1guide-importe.cjs ] && nom=$nom-direct\n` +
                    `echo "${name.split('-')[0]} \${SPEED_CEILINGS:-none}" >> "$TRACE.ceilings"\n` +
                    `[ "\${MESURE_DEMARRAGE_SEUL:-}\${MESURE_SERVEUR_TELEPHONE:-}\${SPEED_PROBE:-}\${SPEED_BEFORE_EXE:-}" = 11measure.cjsphone-server-on.cjs ] && nom=$nom-serveur-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `[ "\${SPEED_PROBE:-}\${CACHEE_EXE:+-exe}\${AURORA_MAIN:+-main}" = measure-cachee.cjs-exe-main ] && nom=$nom-cachee-\${SANS_ANIMATIONS:-0}-$(basename "$2")\n` +
                    `nom=$nom\${SPEED_ROUNDS:+-tours-$SPEED_ROUNDS}\n` +
                    `echo "$nom" >> "$TRACE"\nexit ${codes[name] || 0}\n`
            );
        }
        fs.writeFileSync(
            path.join(speed, 'check-speed-locks.mjs'),
            `import fs from 'node:fs';\nconst p = process.argv[4] ?? '';\n` +
                `const nom = p.endsWith('gestes-ceilings-f1.json') ? 'juge-gestes' : p.endsWith('fiches-rouvertes-ceilings-f2.json') ? 'juge-rouvertes' : p.endsWith('m3u-ceilings-f8.json') ? 'juge-m3u' : p.endsWith('telephone-ceilings-f8.json') ? 'juge-telephone' : p.endsWith('direct-guide-ceilings-f5.json') ? 'juge-direct' : p.endsWith('lecteur-ceilings-f5.json') ? 'juge-lecteur' : p.endsWith('cadre-ceilings-f6.json') ? 'juge-cadre' : p.endsWith('colonne-ceilings-f6.json') ? 'juge-colonne' : p.endsWith('chaine-ceilings-f5.json') ? 'juge-chaine' : p.endsWith('defile-ceilings-f3.json') ? 'juge-defile' : p.endsWith('/ts-ceilings-f3.json') ? 'juge-ts' : p.endsWith('premier-clic-ceilings-f3.json') ? 'juge-premier-clic' : p.endsWith('programmes-ceilings-f2.json') ? 'juge-programmes' : p.endsWith('chargement-ceilings-f1.json') ? 'juge-chargement' : /(gestes-[^-]+|direct-abord|hors-accueil|lancement-serveur|lancement|pages|vitrine|fiches|vu|lecture|telechargement|places|listes|molette)-ceilings/.test(p) ? 'juge-' + /(listes|molette|gestes-[^-]+|direct-abord|hors-accueil|lancement-serveur|lancement|pages|vitrine|fiches|vu|lecture|telechargement|places)-ceilings/.exec(p)[1] : p.endsWith('cachee-ceilings-f3.json') ? 'juge-cachee' : p ? 'juge-series' : 'juge-ecrans';\n` +
                `fs.appendFileSync(process.env.TRACE, nom + '\\n');\n` +
                `fs.appendFileSync(process.env.TRACE + '.ceilings', 'juge ' + (process.argv.slice(4).map((f) => f.split(/[\\\\/]/).pop()).join(',') || 'all') + '\\n');\n` +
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
                    ...given,
                },
            }
        );
        const series = path.join(main, '.aurora', 'speed-locks');
        const told = fs.existsSync(series)
            ? path.join(series, fs.readdirSync(series)[0], 'lancements.txt')
            : '';
        return {
            code: r.status,
            // what each launch gave (SPEED_SUITE): « mesure guide », « joue gestes »
            told: fs.existsSync(told)
                ? fs.readFileSync(told, 'utf8').split('\n').filter(Boolean)
                : [],
            ran: fs.readFileSync(trace, 'utf8').split('\n').filter(Boolean),
            ceilings: fs.existsSync(`${trace}.ceilings`)
                ? fs
                      .readFileSync(`${trace}.ceilings`, 'utf8')
                      .split('\n')
                      .filter(Boolean)
                      .map((line) => line.split(' '))
                : [],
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
    const rouvertes = run(['--parties=fiches-rouvertes']);
    assert.deepEqual(rouvertes.ran, REOPENED, rouvertes.out);
    const direct = run(['--parties=direct']);
    assert.deepEqual(direct.ran, DIRECT, direct.out);
    const chaine = run(['--parties=chaine']);
    assert.deepEqual(chaine.ran, CHANNEL, chaine.out);
    const defile = run(['--parties=defile']);
    assert.deepEqual(defile.ran, SCROLLED, defile.out);
    const ts = run(['--parties=ts']);
    assert.deepEqual(ts.ran, OPENED, ts.out);
    const clic = run(['--parties=premier-clic']);
    assert.deepEqual(clic.ran, CLICKED, clic.out);
    const programmes = run(['--parties=programmes']);
    assert.deepEqual(programmes.ran, PROGRAMMES, programmes.out);
    const chargement = run(['--parties=chargement']);
    assert.deepEqual(chargement.ran, LOADED, chargement.out);
    // The launch alone: Live first, so that its witness is there, and no pass with the animations
    const launch = (codes) =>
        run(['--parties=lancement'], codes, ['lancement-ceilings-f1.json']);
    const lancement = launch();
    assert.deepEqual(
        lancement.ran,
        [...Array(3).fill('passage-abord-1-lancement'), 'juge-lancement'],
        lancement.out
    );
    assert.equal(launch({ 'juge-lancement': 1 }).code, 1);
    assert.equal(launch({ passage: 1 }).code, 4);
});

// Window 2, 28 Dec 2026: « the app before », asked for by its exe from the new code's copy, was the new code once more, and nothing said so.
test("the parts that play this copy's code, never the exe given, are named, and an exe of another code is told", () => {
    const sh = fs.readFileSync(SOURCE, 'utf8');
    const list = (name) =>
        new RegExp(`^${name}=(.+)$`, 'm').exec(sh)[1].split(',');
    const withoutExe = list('ALL_PARTS').filter((part) => {
        const block = new RegExp(
            `^(?:el)?if wanted ${part}; then\\r?\\n([\\s\\S]*?)^fi`,
            'm'
        ).exec(sh);
        assert.ok(block, part);
        return !/"\$EXE"|probe_part /.test(block[1]);
    });
    assert.deepEqual(list('COPY_PARTS').sort(), withoutExe.sort());

    const git = (...args) =>
        spawnSync('git', ['-C', __dirname, 'rev-parse', ...args], {
            encoding: 'utf8',
        }).stdout.trim();
    const exe = fs.mkdtempSync(path.join(os.tmpdir(), 'exe-donne-'));
    const told = (parts, commit) => {
        fs.mkdirSync(path.join(exe, 'resources'), { recursive: true });
        fs.writeFileSync(
            path.join(exe, 'resources/aurora-commit.txt'),
            `${commit}\n`
        );
        const r = run([`--parties=${parts}`, slash(exe)], {}, CEILINGS, {
            GIT_DIR: git('--absolute-git-dir'),
        });
        assert.equal(r.code, 0, r.out);
        return r.out;
    };
    const head = git('--short=10', 'HEAD');
    const named = `(${head}, `;
    try {
        const same = told('ecrans,liste,guide', head);
        assert.ok(same.includes(named), same);
        assert.match(same, /jamais sur l'exe donné : liste,guide\r?\n/);
        assert.doesNotMatch(same, /ATTENTION/);
        assert.match(
            told('liste', '0000000000'),
            /ATTENTION : l'exe donné est 0000000000, un autre code/
        );
        assert.doesNotMatch(
            told('ecrans', '0000000000'),
            /jamais sur l'exe donné|ATTENTION/
        );
    } finally {
        fs.rmSync(exe, { recursive: true, force: true });
    }
});

// Window 6, 25 Dec 2026: told the ceilings of another part, a third pass would be left out on locks it does not hold (« rien mesuré » everywhere: all
// settled); told none, it is always played.
test('every part tells its passes the ceilings it is judged on, so that a third pass is played only when it counts', () => {
    const sh = fs.readFileSync(SOURCE, 'utf8');
    const r = run([], {}, [
        ...new Set(sh.match(/[\w-]+-ceilings-f\d+\.json/g)),
    ]);
    assert.equal(r.code, 0, r.out);
    let told = [];
    let parts = 0;
    for (const [what, ceilings] of r.ceilings) {
        if (/^passages?$/.test(what)) told.push(ceilings);
        if (what !== 'juge') continue;
        if (told.length) {
            parts++;
            assert.deepEqual([...new Set(told)], [ceilings]);
        }
        told = [];
    }
    assert.deepEqual(told, [], 'passes nobody judges');
    // Every part of the list but those without a pass.
    const benches = [
        ...['son', 'liste', 'import', 'telephone', 'fond', 'actualiser'],
        ...['guide', 'noms', 'moteur', 'base', 'petite-image', 'ouverture'],
    ];
    const all = /^ALL_PARTS=(.+)$/m.exec(sh)[1].split(',');
    assert.equal(parts, all.length - benches.length, r.ceilings.join(' | '));
    // Those tell what they gave themselves, or a stop after them would say that nothing was measured (window 4's review, 26 Dec 2026).
    assert.deepEqual(
        [...new Set(r.told)].filter((x) => benches.includes(x.split(' ')[1])),
        benches.map((part) => `mesure ${part}`)
    );
});

test('the code of a part that fell comes out, alone or among all', () => {
    assert.equal(run(['--parties=guide'], { guide: 1 }).code, 1);
    assert.equal(run(['--parties=liste'], { liste: 5 }).code, 5);
    assert.equal(run(['--parties=series'], { 'juge-series': 3 }).code, 3);
    assert.equal(run([], { 'juge-ecrans': 1, guide: 5 }).code, 1);
    assert.equal(run([], { 'juge-gestes': 1 }).code, 1);
    assert.equal(run([], { 'juge-rouvertes': 1 }).code, 1);
    assert.equal(
        run(['--parties=fiches-rouvertes'], { 'passages-rouvertes': 1 }).code,
        4
    );
    assert.equal(run([], { 'juge-direct': 1 }).code, 1);
    assert.equal(run([], { 'juge-chaine': 1 }).code, 1);
    assert.equal(run(['--parties=chaine'], { 'passages-chaine': 1 }).code, 4);
    assert.equal(run([], { 'juge-defile': 1 }).code, 1);
    assert.equal(run(['--parties=defile'], { 'passages-defile': 1 }).code, 4);
    assert.equal(run([], { 'juge-ts': 1 }).code, 1);
    assert.equal(run(['--parties=ts'], { 'passages-ts': 1 }).code, 4);
    assert.equal(run([], { 'juge-premier-clic': 1 }).code, 1);
    assert.equal(run(['--parties=premier-clic'], { passage: 1 }).code, 4);
    assert.equal(run([], { 'juge-programmes': 1 }).code, 1);
    assert.equal(
        run(['--parties=programmes'], { 'passages-programmes': 1 }).code,
        4
    );
    assert.equal(run([], { 'juge-chargement': 1 }).code, 1);
    assert.equal(
        run(['--parties=chargement'], { 'passages-chargement': 1 }).code,
        4
    );
    assert.equal(run([], { noms: 1 }).code, 1);
    assert.equal(run([], { ouverture: 1 }).code, 1);
    assert.equal(run(['--parties=ouverture'], { ouverture: 3 }).code, 3);
    assert.equal(run([], { moteur: 1 }).code, 1);
    assert.equal(run([], { base: 1 }).code, 1);
    assert.equal(run(['--parties=base'], { base: 3 }).code, 3);
    assert.equal(run([], { 'juge-lecteur': 1 }).code, 1);
    assert.equal(run(['--parties=lecteur'], { 'passages-lecteur': 1 }).code, 4);
    assert.equal(run(['--parties=ecrans'], { passage: 6 }).code, 4);
});

// 5-MESURE-RIEN-ECRIT-CONTINUE-F6 (window 6, 26 Dec 2026), Hugo at 01:31: « faudrait corrige les trucs sil continue alors qu'il y a une erreur ou rien
// mesure ». The whole control went on through its forty parts when the app no longer opened, or while he played.
test('nothing measured in two parts in a row, or he plays: the control stops there and names what it left out; one part alone: the others go on', () => {
    const sh = fs.readFileSync(SOURCE, 'utf8');
    const all = /^ALL_PARTS=(.+)$/m.exec(sh)[1].split(',');
    // why it stopped, then the parts left out, sorted: the script does not play them in the order of its list
    const left = (r) => {
        const said = /^ARRÊT : (.+) ; parties pas jouées : (.+)$/m.exec(r.out);
        return said && [said[1], said[2].split(',').sort()];
    };

    const none = run([], { passage: 1 }, CEILINGS, { STANDIN_RIEN: 'tout' });
    assert.deepEqual(
        none.ran,
        [...SIX_PASSES, 'juge-ecrans', ...THREE_PASSES, 'juge-series'],
        none.out
    );
    assert.equal(none.code, 4);
    assert.match(left(none)[0], /^rien mesuré dans deux parties de suite/);
    assert.deepEqual(left(none)[1], all.slice(2).sort());

    // the screens off for long, or no Internet: every pass is played twice, then thrown away (window 2's review of 5-MESURE-ECRAN-QUI-CHANGE-PAS-VU-F6)
    for (const [mot, why] of [
        ['ecran', 'écran éteint dans deux parties de suite'],
        ['internet', 'internet coupé dans deux parties de suite'],
    ]) {
        const thrown = run([], { passage: 6 }, CEILINGS, { STANDIN_MOT: mot });
        assert.deepEqual(thrown.ran, none.ran, thrown.out);
        assert.equal(thrown.code, 4);
        assert.deepEqual(left(thrown), [why, all.slice(2).sort()]);
    }

    // six launches refused in one part are one part: he may have closed his game since
    const plays = run([], { passage: 5 }, CEILINGS, { STANDIN_JOUE: '1' });
    assert.deepEqual(plays.ran, none.ran, plays.out);
    assert.equal(plays.code, 5);
    assert.deepEqual(left(plays), ['Hugo joue', all.slice(2).sort()]);
    // a part was judged before: 4, never the 5 that throws the whole series away; every code here is 0, the parts left out alone give the 4
    const after = run([], {}, CEILINGS, { STANDIN_JOUE: 'ecrans' });
    // Series refused, then five benches measured, then the gestures refused: not in a row
    assert.deepEqual(
        after.ran,
        EVERYTHING.slice(0, EVERYTHING.indexOf('juge-direct') + 1),
        after.out
    );
    assert.equal(after.code, 4);
    assert.equal(left(after)[0], 'Hugo joue');
    assert.ok(!left(after)[1].includes('ecrans'), after.out);
    // a bench judged before he plays counts like a pass measured, held (0), fallen (1) or on a loaded machine (3)
    for (const code of [0, 1, 3]) {
        const bench = run(
            ['--parties=guide,gestes,direct,noms'],
            { guide: code },
            CEILINGS,
            { STANDIN_JOUE: '1' }
        );
        assert.equal(bench.code, 4, bench.out);
        assert.deepEqual(left(bench), ['Hugo joue', ['noms']]);
    }
    // a bench he refuses (5), or plays beside (6): two in a row stop the control; alone after a part judged, it throws nothing away
    const refused = run(['--parties=noms,moteur,base'], { noms: 5, moteur: 6 });
    assert.equal(refused.code, 5, refused.out);
    assert.deepEqual(left(refused), ['Hugo joue', ['base']]);
    const late = run(['--parties=son,liste'], { liste: 5 });
    assert.equal(late.code, 4, late.out);

    // two probes that fall, each at all its passes, parts that measure between them
    const two = run([], {}, CEILINGS, { STANDIN_RIEN: 'ecrans direct' });
    assert.deepEqual(two.ran, EVERYTHING, two.out);
    assert.equal(left(two), null);
});

test('a part without its ceilings says so, measures nothing and holds no other part back', () => {
    for (const part of [
        'gestes',
        'fiches-rouvertes',
        'direct',
        'chaine',
        'noms',
        'lecteur',
        'moteur',
        'base',
        'petite-image',
        'defile',
        'ts',
        'premier-clic',
        'programmes',
        'chargement',
        'ouverture',
        'lancement',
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

test("the other suites of window 1's gestures, the pages, Movies' big picture, window 4's sheets, Live first, Series after a change and the launch with the phone's server: each its own suite and ceilings; without them, nothing measured", () => {
    const parts = {
        'gestes-2': ['gestes-2-ceilings-f1.json', 'gestes-suite-2'],
        cachee: ['cachee-ceilings-f3.json', 'cachee'],
        'gestes-3': ['gestes-3-ceilings-f1.json', 'gestes-suite-3-seme'],
        'gestes-4': ['gestes-4-ceilings-f1.json', 'gestes-suite-4-f1'],
        'gestes-5': ['gestes-5-ceilings-f1.json', 'gestes-suite-5-f1-seme'],
        'gestes-rouvrir': [
            'gestes-rouvrir-ceilings-f4.json',
            'gestes-suite-rouvrir-seme',
        ],
        pages: ['pages-ceilings-f2.json', 'pages'],
        vu: ['vu-ceilings-f4.json', 'fiche-vu'],
        vitrine: ['vitrine-ceilings-f6.json', 'vitrine'],
        fiches: ['fiches-ceilings-f4.json', 'fiche-fiches'],
        'direct-abord': ['direct-abord-ceilings-f4.json', 'abord'],
        'hors-accueil': ['hors-accueil-ceilings-f4.json', 'hors'],
        'lancement-serveur': ['lancement-serveur-ceilings-f4.json', 'serveur'],
        listes: ['listes-ceilings-f3.json', 'listes'],
        molette: ['molette-ceilings-f8.json', 'listes-choisis'],
    };
    for (const [part, [file, probe]] of Object.entries(parts)) {
        const r = run([`--parties=${part}`], {}, [file]);
        const both = [
            `passage-${probe}-0-${part}-normal`,
            `passage-${probe}-1-${part}-reduit`,
        ];
        assert.deepEqual(
            r.ran,
            [...both, ...both, ...both, `juge-${part}`],
            r.out
        );
        assert.equal(r.code, 0);
        // Its ceilings posed on four rounds: one launch a side, and the probe is told
        const four = run([`--parties=${part}`], {}, [[file, '{ "tours": 4 }']]);
        assert.deepEqual(
            four.ran,
            [...both.map((x) => `${x}-tours-4`), `juge-${part}`],
            four.out
        );
        const fell = { [`juge-${part}`]: 1 };
        assert.equal(run([`--parties=import,${part}`], fell, [file]).code, 1);
        assert.equal(
            run([`--parties=${part}`], { passage: 4 }, [file]).code,
            4
        );
        // Among all of them, its ceilings alone: the gestures' own part stays mute
        const all = run([], fell, [file]);
        assert.equal(
            all.ran.filter((x) => x.startsWith('juge-gestes')).length,
            part.startsWith('gestes') ? 1 : 0,
            all.out
        );
        assert.equal(all.code, 1);
        const mute = run([`--parties=import,${part}`], { import: 5 }, []);
        assert.deepEqual(mute.ran, ['import'], mute.out);
        assert.equal(mute.code, 5);
        assert.match(
            mute.out,
            new RegExp(`partie ${part} : pas encore de plafonds`)
        );
    }
});

/** A page of 50 cards, five to a row of 300 px, in a box 1 000 px high: what the wheel's probe reads, frame by frame, without a browser. */
function pageOfCards() {
    let now = 0;
    const waiting = [];
    const nothing = () => undefined;
    const box = {
        scrollTop: 0,
        scrollHeight: 3000,
        clientHeight: 1000,
        clientWidth: 1500,
        clientLeft: 0,
        offsetWidth: 1510,
        parentElement: null,
        getBoundingClientRect: () => ({
            top: 0,
            bottom: 1000,
            left: 0,
            right: 1510,
            height: 1000,
        }),
        querySelectorAll: () => [],
    };
    const cards = Array.from({ length: 50 }, (_, i) => ({
        getBoundingClientRect: () => ({ top: Math.floor(i / 5) * 300 }),
    }));
    const page = vm.createContext({
        document: {
            querySelectorAll: (s) =>
                s === 'grid' ? [box] : s === 'card' ? cards : [],
            querySelector: () => null,
        },
        getComputedStyle: () => ({ overflowY: 'auto' }),
        MutationObserver: class {
            observe = nothing;
            disconnect = nothing;
        },
        MessageChannel: class {
            port1 = { close: nothing };
            port2 = { postMessage: nothing };
        },
        performance: { now: () => now },
        requestAnimationFrame: (f) => waiting.push(f),
    });
    page.window = page;
    return {
        box,
        play: (f, step) => vm.runInContext(`(${f})`, page)(step),
        frames: (n, ms) => {
            for (let i = 0; i < n; i++) {
                now += ms;
                for (const f of waiting.splice(0)) f(now);
            }
        },
    };
}

test("the wheel's part: six screens, each one down then back up, and what its frames lose for 1 000 px", async () => {
    const {
        TOUT,
        garder,
        suivreImages,
        direImages,
    } = require('./measure-listes.cjs');
    const [, asked] = /^ +GESTES='([^']+)' probe_part molette /m.exec(
        fs.readFileSync(SOURCE, 'utf8')
    );
    assert.deepEqual(
        garder(TOUT, asked).map((e) => e.geste ?? 'aller'),
        [
            'aller',
            'films-categories-tri-ouvrir',
            'films-categories-tri-choisir',
            'films-molette-descente',
            'films-molette-remontee',
            'aller',
            'series-molette-descente',
            'series-molette-remontee',
            'aller',
            'nouveautes-molette-descente',
            'nouveautes-molette-remontee',
            'aller',
            'accueil-molette-descente',
            'accueil-molette-remontee',
            'aller',
            'direct-tuiles-molette-descente',
            'direct-tuiles-molette-remontee',
            'aller',
            'direct-categories-molette-descente',
            'direct-categories-molette-remontee',
        ]
    );
    assert.ok(
        !garder(TOUT).some(
            (e) => e.glisse || e.semer || /brand|live/.test(e.va)
        ),
        'the wheel, Nouveautés, Home and Live only when asked for'
    );
    // Two ways in a row before a gesture (Films at its very top, then Series): both are kept. The first one lost, Films came back scrolled down and
    // its showcase was said « absent » (window 3's trace, 26 Dec 2026, 13:04); a way whose own gestures are not asked for is still left out.
    assert.deepEqual(
        garder(TOUT, '^films-vitrine-images$|^recherche-recente-relancer$').map(
            (e) => e.geste ?? e.mot ?? (e.haut ? 'top of Films' : 'a way')
        ),
        [
            'star',
            '',
            'recherche-recente-relancer',
            'top of Films',
            'a way',
            'films-vitrine-images',
        ]
    );
    const wheel = (name) => ({
        ...TOUT.find((e) => e.geste === name),
        sur: 'grid',
        glisse: 'card',
    });
    const down = wheel('films-molette-descente');
    // 200 cards, five to a row of 300 px: 12 000 px, past the end the list has now
    const page = pageOfCards();
    const ready = page.play(suivreImages, down);
    page.frames(31, 10);
    assert.equal((await ready).crans, 120);
    // 12 000 px in ten frames, two of them 70 ms long instead of 10: 120 ms lost, 10 for 1 000 px
    page.box.scrollTop = 12000;
    page.frames(8, 10);
    page.frames(2, 70);
    const said = page.play(direImages, down);
    page.frames(50, 10);
    const { parcouru, perdu, perdu1000, erreur } = await said;
    assert.deepEqual(
        { parcouru, perdu, perdu1000, erreur },
        { parcouru: 12000, perdu: 120, perdu1000: 10, erreur: undefined }
    );
    // Back up: never further than the top
    const above = pageOfCards();
    above.box.scrollTop = 900;
    const up = above.play(suivreImages, wheel('films-molette-remontee'));
    above.frames(31, 10);
    assert.equal((await up).crans, 9);
    // Nouveautés grows no more: down to its end, 2 000 px, never past it
    const ending = pageOfCards();
    const end = ending.play(suivreImages, wheel('nouveautes-molette-descente'));
    ending.frames(31, 10);
    assert.equal((await end).crans, 20);
    // Elsewhere no card is counted: 5 000 px, or down to the end
    for (const [scrollHeight, crans] of [
        [9000, 50],
        [3000, 20],
    ]) {
        const rails = pageOfCards();
        rails.box.scrollHeight = scrollHeight;
        const far = rails.play(suivreImages, {
            ...wheel('accueil-molette-descente'),
            glisse: 'none',
        });
        rails.frames(31, 10);
        assert.equal((await far).crans, crans);
    }
    // Live's tiles with their programmes, then the TV guide, in their own probe: down then back up, by the same wheel
    const guide = require('./measure-direct-guide.cjs');
    const turns = guide.SUITE.filter((e) => e.par === 'molette');
    assert.deepEqual(
        turns.map((e) => [e.geste, e.sens, e.px]),
        [
            ['direct-tuiles-programmes-molette-descente', 1, 5000],
            ['direct-tuiles-programmes-molette-remontee', -1, 5000],
            ['guide-molette-descente', 1, 6000],
            ['guide-molette-remontee', -1, 6000],
        ]
    );
    const at = turns.map((e) => guide.SUITE.indexOf(e));
    assert.equal(guide.SUITE[at[0] - 1].geste, 'direct-vue-retour');
    assert.match(guide.SUITE[at[2] - 1].va, /xtream-epg-guide/);
    assert.deepEqual([at[1] - at[0], at[3] - at[2]], [1, 1]);
    // Its last four, once the guide is closed: no gesture before them changes place. A button renamed in the app would only be told
    // « pas joué », night after night: its name is read there.
    const [info, infoShut, hide, show] = guide.GESTES.slice(-4);
    assert.deepEqual(
        [info, infoShut, hide, show].map((e) => [e.geste, e.neuf]),
        [
            ['direct-chaine-programme', true],
            ['direct-chaine-programme-fermer', true],
            ['direct-categories-cacher', true],
            ['direct-categories-montrer', true],
        ]
    );
    assert.equal(infoShut.parti, info.vu);
    // Hidden, the categories come back in the same round: the next one starts on them.
    assert.deepEqual([show.sur, show.parti], [hide.vu, hide.vu]);
    for (const [file, { sur }] of [
        [
            'ui/components/src/lib/channel-list-container/channel-list-item/channel-list-item.component.html',
            info,
        ],
        [
            'workspace/shell/feature/src/lib/workspace-context-panel/workspace-context-panel.component.html',
            hide,
        ],
        [
            'portal/xtream/feature/src/lib/live-stream-layout/live-stream-layout.component.html',
            show,
        ],
    ]) {
        const [name] = /[\w-]+(?="\]$|:not)/.exec(sur);
        const template = path.join(__dirname, '../../libs', file);
        assert.ok(
            fs.readFileSync(template, 'utf8').includes(`"${name}"`),
            `${name}: ${file}`
        );
    }
    const lane = pageOfCards();
    lane.box.scrollHeight = 9000;
    // A tile without its programme has no red dot: the wheel waits for one, before its first notch
    const waited = [];
    const hand = {
        locator: (s) => ({
            first: () => ({
                waitFor: async () => waited.push([s, lane.box.scrollTop]),
            }),
        }),
        evaluate: (f, step) => lane.play(f, step),
        mouse: {
            move: async () => undefined,
            wheel: async (_, y) => (lane.box.scrollTop += y),
        },
    };
    const clock = setInterval(() => lane.frames(1, 10), 1);
    const moved = [];
    try {
        for (const turn of turns) {
            const r = await guide.jouer(hand, {
                ...turn,
                sur: 'grid',
                glisse: 'card',
                px: 500,
            });
            moved.push([r.erreur, r.parcouru, r.perdu1000, lane.box.scrollTop]);
        }
    } finally {
        clearInterval(clock);
    }
    assert.deepEqual(moved, [
        [undefined, 500, 0, 500],
        [undefined, 500, 0, 0],
        [undefined, 500, 0, 500],
        [undefined, 500, 0, 0],
    ]);
    const dot = 'app-grid-list .channel-tile-live-dot';
    assert.deepEqual(waited, [
        [dot, 0],
        [dot, 500],
    ]);
});

test("window 4's gestures on a provider of this PC: measured by f4-passages.sh, then judged; without their ceilings, nothing measured", () => {
    const onThisPc = {
        telechargement: 'gestes-telechargement',
        lecture: 'gestes-lecture',
        places: 'gestes-place',
    };
    for (const [part, probe] of Object.entries(onThisPc)) {
        // A ceiling on a gesture the stored probe no longer plays would fall every night (window 4, 26 Dec 2026)
        const stored = require(`./gestures-f4/${probe}/sonde.cjs`);
        const played = (
            stored.GESTES ??
            stored.PLACES ??
            stored.TETE.gestes
        ).map((gesture) => gesture.geste);
        assert.ok(played.length);
        const posed = path.join(__dirname, `${part}-ceilings-f4.json`);
        if (fs.existsSync(posed)) {
            const { verrous } = JSON.parse(fs.readFileSync(posed, 'utf8'));
            assert.deepEqual(
                verrous
                    .map((lock) => lock.ecran)
                    .filter((screen) => !played.includes(screen)),
                [],
                part
            );
        }
        const file = [`${part}-ceilings-f4.json`];
        const only = [`--parties=${part}`];
        const r = run(only, {}, file);
        assert.deepEqual(r.ran, [`passages-f4-${part}`, `juge-${part}`], r.out);
        assert.equal(r.code, 0);
        assert.equal(run(only, { [`juge-${part}`]: 1 }, file).code, 1);
        assert.equal(run(only, { 'passages-f4': 1 }, file).code, 4);
        const mute = run([`--parties=import,${part}`], { import: 5 }, []);
        assert.deepEqual(mute.ran, ['import'], mute.out);
        assert.equal(mute.code, 5);
        assert.match(
            mute.out,
            new RegExp(`partie ${part} : pas encore de plafonds`)
        );
    }

    // A measured download is written inside the pass's own copy of the profile, asked of this PC alone; any other profile keeps its list
    const downloads = './gestures-f4/gestes-telechargement';
    const { poser, dossierDeMesure } = require(
        `${downloads}/poser-dossier.cjs`
    );
    const { refusDe } = require(`${downloads}/sonde.cjs`);
    const { DatabaseSync } = require('node:sqlite');
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'downloads-f4-'));
    const profile = (name) => {
        const own = path.join(folder, name);
        fs.mkdirSync(path.join(own, 'databases'), { recursive: true });
        const db = new DatabaseSync(
            path.join(own, 'databases', 'iptvnator.db')
        );
        db.exec(
            "CREATE TABLE downloads (status TEXT); INSERT INTO downloads VALUES ('paused')"
        );
        db.close();
        return own;
    };
    const left = (own) => {
        const db = new DatabaseSync(
            path.join(own, 'databases', 'iptvnator.db')
        );
        const { n } = db.prepare('SELECT count(*) AS n FROM downloads').get();
        db.close();
        return n;
    };
    try {
        const own = profile('profil-mesure-speed-essai');
        const { dossier } = poser(own);
        assert.ok(dossierDeMesure(dossier), dossier);
        assert.equal(left(own), 0);
        const allowed = path.join(
            own,
            'user-data',
            'download-directory-authorization.json'
        );
        assert.equal(
            JSON.parse(fs.readFileSync(allowed, 'utf8')).directory,
            dossier
        );
        for (const name of ['nouvelle-aurora', 'profil-copie']) {
            const other = profile(name);
            assert.throws(() => poser(other), /copie de mesure/);
            assert.equal(left(other), 1, name);
        }
        const here = 'http://127.0.0.1:3970';
        const file =
            'C:\\x\\profil-mesure-speed-essai\\mesure-telechargements\\a.mp4';
        assert.equal(
            refusDe({ url: `${here}/movie/1.mp4`, filePath: file }, here),
            ''
        );
        assert.match(
            refusDe(
                { url: 'http://elsewhere.example/1.mp4', filePath: file },
                here
            ),
            /hors de ce PC/
        );
        assert.match(
            refusDe(
                {
                    url: `${here}/movie/1.mp4`,
                    filePath: 'C:\\x\\Downloads\\a.mp4',
                },
                here
            ),
            /hors de la copie/
        );
    } finally {
        fs.rmSync(folder, { recursive: true, force: true });
    }
});

test("every suite of the gestures' probe loads from this folder, each with its own gestures", () => {
    const seen = new Set();
    for (const suite of ['', '2', '3', '4-f1', '5-f1', 'rouvrir']) {
        const r = spawnSync(
            process.execPath,
            [path.join(__dirname, 'measure-gestes.cjs'), '--liste'],
            {
                encoding: 'utf8',
                windowsHide: true,
                env: { ...process.env, GESTES_SUITE: suite },
            }
        );
        assert.equal(r.status, 0, r.stderr);
        // The witness opens every suite; the rest of the list is the suite's own
        const [witness, ...own] = r.stdout.trim().split('\n');
        assert.match(witness, /reglages-page$/);
        assert.ok(own.length >= 5, r.stdout);
        assert.equal(seen.has(own.join()), false, `suite ${suite}`);
        seen.add(own.join());
    }
    const {
        preparer,
        DANS_LA_BASE,
        DANS_LA_PAGE,
    } = require('./gestes-semer.cjs');
    assert.equal(typeof preparer, 'function');
    // The 5th suite: each of its preparations exists, and a suggestion of the Favorites is only touched when it is a film seen — a channel would play
    const prepared = require('./gestes-suite-5.cjs').filter((e) => e.prepare);
    assert.ok(prepared.length > 0);
    for (const e of prepared)
        assert.ok(
            Object.hasOwn(DANS_LA_PAGE, e.prepare) ||
                Object.hasOwn(DANS_LA_BASE, e.prepare),
            e.prepare
        );
    const named = (name) => ({ dataset: {}, getAttribute: () => name });
    const marked = (seen, suggested) => {
        const found = suggested.map(named);
        const lists = {
            'app-content-card .content-card__activation': seen.map(named),
            '.fav-suggestions__item': found,
        };
        globalThis.window = {};
        globalThis.document = { querySelectorAll: (s) => lists[s] };
        try {
            DANS_LA_PAGE['noms-des-films']();
            DANS_LA_PAGE['suggestion-d-un-film']();
        } finally {
            delete globalThis.window;
            delete globalThis.document;
        }
        return found.map((e) => e.dataset.mesure);
    };
    assert.deepEqual(marked(['Titanic'], ['TF1', 'Titanic']), [
        undefined,
        'film',
    ]);
    assert.deepEqual(marked(['Titanic'], ['TF1', 'Arte']), [
        undefined,
        undefined,
    ]);
    // The copy has no guide: before a channel is bound to one, four are written there, once, and only there
    for (const suite of [2, 5]) {
        const steps = require(`./gestes-suite-${suite}.cjs`);
        const written = steps.findIndex(
            (e) => e.prepare === 'chaines-au-guide'
        );
        const looked = steps.findIndex((e) => (e.texte ?? e.mot) === 'tf1');
        assert.ok(written >= 0 && written < looked, `suite ${suite}`);
    }
    const { DatabaseSync } = require('node:sqlite');
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gestes-guide-'));
    try {
        const profile = path.join(folder, 'profil-essai');
        fs.mkdirSync(path.join(profile, 'databases'), { recursive: true });
        const db = new DatabaseSync(
            path.join(profile, 'databases', 'iptvnator.db')
        );
        db.exec(
            'CREATE TABLE epg_channels (id TEXT PRIMARY KEY, display_name TEXT NOT NULL, source_url TEXT NOT NULL)'
        );
        DANS_LA_BASE['chaines-au-guide'](profile);
        DANS_LA_BASE['chaines-au-guide'](profile);
        const found = db
            .prepare(
                "SELECT count(*) AS n FROM epg_channels WHERE display_name LIKE '%tf1%'"
            )
            .get().n;
        db.close();
        assert.equal(found, 4);
        assert.throws(() => DANS_LA_BASE['chaines-au-guide'](folder), /REFUS/);
    } finally {
        fs.rmSync(folder, { recursive: true, force: true });
    }
    // Kept in tools/, the probe looks for the pass's copy of the profile in the main folder, like pass.sh; none there: refused, nothing opened
    const { mainFolder } = require('./main-folder.cjs');
    const lost = spawnSync(
        process.execPath,
        [path.join(__dirname, 'measure-gestes.cjs'), '1', 'none.json'],
        {
            encoding: 'utf8',
            windowsHide: true,
            env: { ...process.env, SPEED_WINDOW: 'no-such-copy' },
        }
    );
    const copy = path.join(
        mainFolder(path.resolve(__dirname, '../..')),
        '.aurora',
        'profil-mesure-speed-no-such-copy'
    );
    assert.equal(lost.status, 4, lost.stderr);
    assert.ok(lost.stderr.includes(`REFUS : ${copy} absent`), lost.stderr);
});

test("the pages' probe refuses a content already there before the click: it would read 2 ms", async (t) => {
    const { etapeDansLaPage } = require('./measure-pages.cjs');
    let clicks = 0;
    const seen = {
        isConnected: true,
        parentElement: null,
        getBoundingClientRect: () => ({
            width: 9,
            height: 9,
            top: 0,
            left: 0,
            bottom: 9,
            right: 9,
        }),
        click: () => clicks++,
    };
    const page = {
        document: { body: null, querySelectorAll: () => [seen] },
        getComputedStyle: () => ({
            visibility: 'visible',
            display: 'block',
            opacity: '1',
        }),
        innerWidth: 100,
        innerHeight: 100,
    };
    Object.assign(globalThis, page);
    t.after(() => {
        for (const name of Object.keys(page)) delete globalThis[name];
    });
    const r = await etapeDansLaPage({
        ecran: 'comptes',
        cible: 'a',
        contenu: 'b',
    });
    assert.match(r.erreur, /déjà là avant le clic/);
    assert.equal(clicks, 0);
});

test("Movies' big picture: a thumbnail that moves or comes after the others, a picture built again and the time without it are counted; nothing seen is an error, never a zero", () => {
    const { jugerDepart, jugerCategorie } = require('./measure-vitrine.cjs');
    const seen = (ms, hero, image, rangee, cartes, petites = null) => ({
        ms,
        hero,
        image,
        rangee,
        cartes,
        petites,
    });
    const start = (...l) => jugerDepart({ l, fin: 7000 });
    const moved = start(
        seen(0, null, false, null, null),
        seen(1085, 1, false, null, 'a'),
        seen(1546, 1, true, '900+100', 'a'),
        seen(1623, 1, true, '800+200', 'a'),
        // The same place seen again is no jump
        seen(1700, 1, true, '800+200', 'b'),
        seen(2042, 1, true, '600+400', 'b')
    );
    assert.deepEqual(
        [moved.sauts, moved.montree, moved.posee, moved.contenu],
        [2, 1546, 2042, 1085]
    );
    const still = start(
        seen(0, null, false, null, null),
        seen(900, 1, false, '500+500', 'a'),
        seen(1400, 1, true, '500+500', 'a')
    );
    assert.deepEqual([still.sauts, still.posee], [0, 900]);
    assert.match(start(seen(0, 1, true, null, 'a')).erreur, /vignette/);
    assert.match(start(seen(0, 1, true, '500+500', null)).erreur, /affiche/);

    // Its small pictures, seen on 25 Dec 2026: four at 324 ms, the 5th at 381.
    const drawn = (...counts) =>
        start(
            seen(0, null, false, null, null),
            ...counts.map(([ms, n]) => seen(ms, 1, true, '500+500', 'a', n))
        );
    const fifth = drawn([236, '0/5'], [324, '4/5'], [350, '4/5'], [381, '5/5']);
    assert.deepEqual(
        [fifth.ecartImages, fifth.images],
        [57, ['236 ms 0/5', '324 ms 4/5', '381 ms 5/5']]
    );
    assert.equal(drawn([202, '0/5'], [268, '5/5']).ecartImages, 0);
    // One gone and come back is still on its way.
    assert.equal(
        drawn([268, '5/5'], [900, '4/5'], [950, '5/5']).ecartImages,
        682
    );
    // One that never came: no time, and the row is judged all the same.
    const never = drawn([236, '0/5'], [324, '4/5']);
    assert.deepEqual([never.ecartImages, never.sauts], [null, 0]);
    assert.equal(drawn([236, '0/5']).ecartImages, null);
    assert.equal(still.ecartImages, null);

    const opened = (...l) =>
        jugerCategorie('vitrine-categorie', { l, fin: 2500 });
    const rebuilt = opened(
        seen(0, 1, true, 'p', 'a'),
        seen(293, null, false, null, null),
        seen(348, 2, false, 'p', 'b'),
        seen(372, 2, true, 'p', 'b')
    );
    assert.deepEqual(
        [rebuilt.refaites, rebuilt.sansImage, rebuilt.contenu],
        [1, 79, 348]
    );
    const kept = opened(
        seen(0, 1, true, 'p', 'a'),
        seen(180, 1, true, 'p', 'b')
    );
    assert.deepEqual(
        [kept.refaites, kept.sansImage, kept.contenu],
        [0, 0, 180]
    );
    // Gone for good: counted to the end
    const gone = opened(
        seen(0, 1, true, 'p', 'a'),
        seen(500, 1, false, 'p', 'b')
    );
    assert.equal(gone.sansImage, 2000);
    assert.match(opened(seen(0, 1, true, 'p', 'a')).erreur, /cartes/);
    assert.match(
        opened(seen(0, 1, false, 'p', 'a'), seen(9, 1, false, 'p', 'b')).erreur,
        /avant le clic/
    );
});

test("a sheet's gestures (window 4): every one has its ceiling or the reason it has none, and no profile but the bench's own is opened", (t) => {
    const probe = path.join(
        __dirname,
        'gestures-f4',
        'gestes-fiche',
        'measure-fiches.cjs'
    );
    const played = (args, env) =>
        spawnSync(process.execPath, [probe, ...args], {
            encoding: 'utf8',
            windowsHide: true,
            env: { ...process.env, FICHES_SUITE: 'fiches', ...env },
        });
    const gesturesOf = (list) => {
        assert.equal(list.status, 0, list.stderr);
        return list.stdout
            .trim()
            .split('\n')
            .map((line) => line.trim().split(/\s+/)[1]);
    };
    const list = played(['--liste']);
    const gestures = gesturesOf(list);
    const { temoin, verrous, sansPlafond } = JSON.parse(
        fs.readFileSync(path.join(__dirname, 'fiches-ceilings-f4.json'), 'utf8')
    );
    const held = new Set(verrous.map((lock) => lock.ecran));
    assert.ok(gestures.includes(temoin.ecran), list.stdout);
    for (const screen of held) assert.ok(gestures.includes(screen), screen);
    for (const { ecran, raison } of sansPlafond) {
        assert.ok(gestures.includes(ecran), ecran);
        assert.ok(raison.length > 40, `${ecran}: no reason`);
        held.add(ecran);
    }
    held.add(temoin.ecran);
    assert.deepEqual([...held].sort(), [...gestures].sort());
    // The short suite, replayed by hand: each gesture once, none of its own, and a title opened from the actor's page last, never in the
    // middle — the ceiling of « acteur-retour » was measured with none before it.
    const short = gesturesOf(played(['--liste'], { FICHES_SUITE: 'cases' }));
    assert.deepEqual(
        short.filter(
            (screen, i) =>
                !gestures.includes(screen) || short.indexOf(screen) !== i
        ),
        []
    );
    assert.deepEqual(short.slice(-2), ['acteur-titre', 'acteur-titre-retour']);
    assert.equal(played(['--liste'], { FICHES_SUITE: 'case' }).status, 2);
    const seen = played(['--liste'], { FICHES_SUITE: 'vu' });
    assert.match(seen.stdout, /accueil-carte-vu/, seen.stderr);

    // A missing copy of the profile, then one still tied to the online backup: refused before any page is touched.
    const main = fs.mkdtempSync(path.join(os.tmpdir(), 'fiches-f4-'));
    t.after(() => fs.rmSync(main, { recursive: true, force: true }));
    const env = { AURORA_MAIN: main, SPEED_WINDOW: 'essai' };
    const measure = () => played(['1', path.join(main, 'out.json')], env);
    assert.equal(measure().status, 4);
    const profile = path.join(main, '.aurora', 'profil-mesure-speed-essai');
    fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(profile, 'firebase-backup.json'), '{}');
    const tied = measure();
    assert.equal(tied.status, 4, tied.stderr);
    assert.match(tied.stderr, /REFUS/);
});

// Window 4, 25 Dec 2026 (5-LANCEMENT-SERVEUR-TELEPHONE-SANS-ATTENDRE-F4). A test of its own: no other opens the settings of a copy of the profile,
// nor listens on a port of this PC.
test("the launch with the phone's server: switched on in the pass's copy alone, under the app's own names, and a server that never answers is no measure", async (t) => {
    const {
        ADDRESS,
        answers,
        free,
        switchOn,
    } = require('./phone-server-on.cjs');
    const said = (file, name) =>
        new RegExp(`export const ${name} =\\s*'?(\\w+)'?;`).exec(
            fs.readFileSync(path.join(__dirname, '../..', file), 'utf8')
        )?.[1];
    const [enabled, lan, previous] = [
        'ENABLED',
        'LAN_ADDRESS',
        'PREVIOUS_LAN_ADDRESS',
    ].map((name) =>
        said(
            'apps/electron-backend/src/app/services/store.service.ts',
            `HOSTED_SERVER_${name}`
        )
    );
    const port = said(
        'libs/shared/interfaces/src/lib/hosted-server.interface.ts',
        'HOSTED_SERVER_PORT'
    );
    assert.equal(ADDRESS, `http://127.0.0.1:${port}/`);
    assert.ok(enabled && lan && previous);
    // The folder a measured app reads its settings in: written beside it, the server stayed off and nothing said so (25 Dec 2026).
    const inside =
        /getElectronConfigDirectory\(\)[^]*?join\(e2eDataDir, '([\w-]+)'\)/.exec(
            fs.readFileSync(
                path.join(
                    __dirname,
                    '../../libs/shared/database/src/lib/path-utils.ts'
                ),
                'utf8'
            )
        )?.[1];
    assert.ok(inside);

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-server-'));
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    const before = {
        OTHER: 'é',
        [lan]: '192.168.1.2',
        [previous]: '192.168.1.3',
    };
    const settings = (name) => path.join(folder, name, inside, 'config.json');
    const read = (name) => JSON.parse(fs.readFileSync(settings(name), 'utf8'));
    for (const name of [
        'profil-mesure-speed-essai',
        'nouvelle-aurora',
        'profil-copie',
    ]) {
        const own = path.join(folder, name);
        for (const made of ['databases', inside])
            fs.mkdirSync(path.join(own, made), { recursive: true });
        fs.writeFileSync(path.join(own, 'databases', 'iptvnator.db'), '');
        fs.writeFileSync(settings(name), JSON.stringify(before));
        if (name.startsWith('profil-mesure')) {
            switchOn(own);
            assert.deepEqual(read(name), { OTHER: 'é', [enabled]: true });
        } else {
            assert.throws(() => switchOn(own), /copie de mesure/);
            assert.deepEqual(read(name), before, name);
        }
    }

    const server = http.createServer((_, response) =>
        response.writeHead(403).end()
    );
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const url = `http://127.0.0.1:${server.address().port}/`;
    assert.equal(await answers(url, 1000), true, 'a refusal is an answer');
    assert.equal(await free(url, 0), false, 'somebody listens there');
    await new Promise((done) => {
        server.close(done);
        server.closeAllConnections();
    });
    assert.equal(await answers(url, 100), false, 'nobody is there any more');
    assert.equal(await free(url, 0), true);

    // Asked once every time is read and before the pass is written: no time carries the wait, and a pass without that server is not kept.
    const probe = fs.readFileSync(path.join(__dirname, 'measure.cjs'), 'utf8');
    const places = [
        'resultat.demarrage.duProgramme = ',
        'await answers(ADDRESS, 30_000)',
        'fs.writeFileSync(sortie',
    ].map((text) => probe.indexOf(text));
    assert.ok(
        places[0] > 0 && places[1] > places[0] && places[2] > places[1],
        places.join(', ')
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
