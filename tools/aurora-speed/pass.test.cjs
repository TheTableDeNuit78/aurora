// node --test tools/aurora-speed/pass.test.cjs (window 5, 27 Nov 2026) — pass.sh between two passes, without Electron: a throwaway
// MAIN (a small profil-copie, a stand-in bureau-cache.ps1 that only waits), a throwaway copy of tools/aurora-speed whose measure.cjs
// only writes its passage-N.json, and a stand-in mode-jeu.cjs (HUGO_JOUE_MODE_JEU) that counts its reads and answers from a list.
// What it proves: the profile comes back byte-identical to profil-copie, by the mirror (and whole with PASS_ANCIEN=1), whatever the
// previous pass left; `joue` is read before and after every pass (Hugo's rule, 26 Nov 2026 at 01:00), once between two passes in a row; a
// game seen before measures nothing (5), a game seen after throws the pass away (6).
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const test = require('node:test');

const { beforePage, fromProgram, programStart } = require('./before-page.cjs');
const { generationOf } = require('./schema-generation.cjs');
// INTERNET_COUPE: another tool to test in its place (its mutants).
const { changesOf, cutsBetween, say } = require(
    process.env.INTERNET_COUPE || './internet-coupe.cjs'
);

// PAGE_CACHEE_SOURCE: another tool to test in its place (its mutants).
const { brancher, dire } = require(
    process.env.PAGE_CACHEE_SOURCE || './page-cachee.cjs'
);

const SPEED = __dirname;
// PASS_SH_SOURCE: another pass.sh to test in its place (its mutants: a test that passes on them proves nothing).
const PASS_SH = process.env.PASS_SH_SOURCE || path.join(SPEED, 'pass.sh');
const slash = (p) => p.replace(/\\/g, '/');

const STANDIN = `'use strict';
const fs = require('node:fs');
const f = process.env.STANDIN_COMPTE;
const n = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').length : 0;
fs.appendFileSync(f, 'x');
const reponses = (process.env.STANDIN_REPONSES || 'false').split(',');
const r = reponses[Math.min(n, reponses.length - 1)];
if (r === 'muet') console.error('place : encore prise');
else console.log(JSON.stringify({ jeu: r === 'true', raison: 'stand-in' }));
`;
// One change of the Internet as Windows writes it in its journal (level: 0 nothing, 1 the local network only, 2 the Internet).
const ncsi = (at, family, level, of = '{carte}') =>
    `<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><Provider Name='Microsoft-Windows-NCSI'/><EventID>4042</EventID><TimeCreated SystemTime='${at}'/></System><EventData><Data Name='InterfaceGuid'>${of}</Data><Data Name='Family'>${family}</Data><Data Name='Capability'>${level}</Data></EventData></Event>`;
// STANDIN_GENERATION: the generation the stand-in exe leaves in the profile's base (bytes 60-63 of its SQLite header), as an exe
// newer than the copy does when it migrates it. STANDIN_RIEN: the probe falls before it writes anything, on these last words.
// STANDIN_COUPE: how many plays lose the Internet, the first ones, for a millisecond.
const MEASURE = `'use strict';
const fs = require('node:fs');
const ncsi = ${ncsi};
const journal = process.env.INTERNET_JOURNAL;
if (process.env.STANDIN_COUPE) {
    const deja = fs.readFileSync(journal, 'utf8').split("'Capability'>0<").length - 1;
    const now = Date.now();
    if (deja < Number(process.env.STANDIN_COUPE))
        for (const [i, level] of [0, 2].entries())
            fs.appendFileSync(journal, ncsi(new Date(now + i).toISOString(), 0, level));
}
if (process.env.STANDIN_RIEN) {
    console.error(process.env.STANDIN_RIEN);
    process.exit(1);
}
if (process.env.STANDIN_GENERATION) {
    const fd = fs.openSync(process.env.STANDIN_BASE, 'r+');
    const b = Buffer.alloc(4);
    b.writeUInt32BE(Number(process.env.STANDIN_GENERATION));
    fs.writeSync(fd, b, 0, 4, 60);
    fs.closeSync(fd);
}
fs.writeFileSync(process.argv[3], JSON.stringify({ port: process.argv[2], etapes: JSON.parse(process.env.STANDIN_ETAPES || '[]') }));
`;
// pass.sh refuses to measure beside a running Aurora.exe (exit 3). Read on the real machine, an app opened by Hugo skipped every test
// here (green, nothing proved) or, opened halfway, made three of them fall (window 6, 23 Dec 2026 at 13:03).
const TASKLIST = `#!/usr/bin/env bash
[ -n "\${STANDIN_AURORA:-}" ] && echo "Aurora.exe  4242 Console  1  100 K"
exit 0
`;
// What page-cachee.cjs writes at each play (STANDIN_CACHEE, one word per play; « rien »: no file). One x per play it was loaded in: the probe
// alone must load it, not the other tools of the pass.
const CACHEE = `'use strict';
const fs = require('node:fs');
const DITS = {
    cachee: 'cachée de 01:58:03 à 01:58:41',
    jamais: 'jamais vue',
    vue: 'vue de bout en bout',
    illisible: 'illisible : Target closed',
};
if (process.env.STANDIN_CACHEE) {
    const f = process.env.STANDIN_COMPTE + '.cachee';
    const n = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').length : 0;
    fs.appendFileSync(f, 'x');
    const dit = DITS[process.env.STANDIN_CACHEE.split(',')[n]];
    if (dit) fs.writeFileSync(process.env.PAGE_CACHEE, dit + '\\n');
}
`;
// BUREAU_TRACE: where the stand-in writes the folder, the line it was given (the relative exe dir, below) and its own priority.
const BUREAU = `param($Bureau, $Dossier, $Ligne)
if ($env:BUREAU_TRACE) { [IO.File]::WriteAllText($env:BUREAU_TRACE, "$Dossier\`n$Ligne\`n" + (Get-Process -Id $PID).PriorityClass) }
Start-Sleep -Milliseconds 200
exit 0
`;

function snapshot(root) {
    const out = {};
    const stack = [''];
    while (stack.length) {
        const rel = stack.pop();
        for (const e of fs.readdirSync(path.join(root, rel), {
            withFileTypes: true,
        })) {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) {
                out[`${r}/`] = 'folder';
                stack.push(r);
            } else
                out[r] = crypto
                    .createHash('sha256')
                    .update(fs.readFileSync(path.join(root, r)))
                    .digest('hex');
        }
    }
    return out;
}

function write(root, rel, content) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
}

function setup() {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'pass-sh-'));
    const main = path.join(t, 'main');
    const speed = path.join(t, 'copie', 'tools', 'aurora-speed');
    write(
        main,
        '.aurora/profil-copie/databases/iptvnator.db',
        Buffer.alloc(2 * (1 << 20) + 17, 5)
    );
    write(main, '.aurora/profil-copie/config/config.json', '{"a":1}');
    write(main, '.aurora/profil-copie/user-data/Preferences', '{}');
    write(main, 'notes/mesures-hooks/bureau-cache.ps1', BUREAU);
    for (const f of [
        'check-speed-locks.mjs',
        'hugo-joue.sh',
        'internet-coupe.cjs',
        'main-folder.sh',
        'mirror-profile.cjs',
        'missing-steps.cjs',
        'passes-enough.mjs',
        'schema-generation.cjs',
    ])
        write(speed, f, fs.readFileSync(path.join(SPEED, f)));
    if (process.env.INTERNET_COUPE)
        write(
            speed,
            'internet-coupe.cjs',
            fs.readFileSync(process.env.INTERNET_COUPE)
        );
    write(speed, 'pass.sh', fs.readFileSync(PASS_SH));
    write(speed, 'measure.cjs', MEASURE);
    write(
        speed,
        'avant-exe.cjs',
        `const la = require('node:fs').existsSync(process.argv[2] + '/config/config.json');
process.exit(la ? Number(process.env.STANDIN_AVANT || 0) : 3);`
    );
    write(
        speed,
        'lecteur-brancher.cjs',
        'process.exit(process.argv[3] === process.env.STANDIN_PORT ? 0 : 4);'
    );
    write(t, 'standin/mode-jeu.cjs', STANDIN);
    write(t, 'exe/Aurora.exe', '');
    write(t, 'standin/bin/tasklist', TASKLIST);
    write(speed, 'page-cachee.cjs', CACHEE);
    write(speed, 'measure-cachee.cjs', MEASURE);
    // Never the real journal: a cut of this PC while the tests run would change what they count.
    write(t, 'standin/journal.xml', ncsi('2026-12-26T00:30:00Z', 0, 2));
    return {
        t,
        main,
        speed,
        profil: path.join(main, '.aurora/profil-mesure-speed-test'),
        compte: path.join(t, 'standin/compte'),
        lectures() {
            return fs.existsSync(this.compte)
                ? fs.readFileSync(this.compte, 'utf8').length
                : 0;
        },
        // The read after the last pass is too old to serve the next one.
        attendre: () =>
            write(
                main,
                '.aurora/joue-libre-test',
                String(Math.floor(Date.now() / 1000) - 601)
            ),
        // exe: the exe dir as given to pass.sh (relative to cwd if it is not whole); out: the folder of its passes
        pass(
            n,
            env = {},
            { exe = slash(path.join(t, 'exe')), cwd, out = 'out' } = {}
        ) {
            const p = spawnSync(
                'bash',
                [
                    slash(path.join(speed, 'pass.sh')),
                    String(n),
                    slash(path.join(t, out)),
                    exe,
                ],
                {
                    cwd,
                    encoding: 'utf8',
                    env: {
                        ...process.env,
                        PATH: `${path.join(t, 'standin/bin')}${path.delimiter}${process.env.PATH}`,
                        AURORA_MAIN: slash(main),
                        SPEED_WINDOW: 'test',
                        HUGO_JOUE_MODE_JEU: slash(
                            path.join(t, 'standin/mode-jeu.cjs')
                        ),
                        HUGO_JOUE_GARDE: slash(
                            path.join(main, '.aurora/mode-jeu.json')
                        ),
                        STANDIN_COMPTE: this.compte,
                        INTERNET_JOURNAL: path.join(t, 'standin/journal.xml'),
                        // 5 s for real (hugo-joue.test.cjs); a slow machine must not change what is counted here
                        HUGO_JOUE_LIBRE_S: '600',
                        ...env,
                    },
                }
            );
            return { code: p.status, out: `${p.stdout}${p.stderr}` };
        },
        done: () => fs.rmSync(t, { recursive: true, force: true }),
    };
}

const skip =
    process.platform === 'win32'
        ? false
        : 'pass.sh needs Windows (cygpath, powershell.exe)';

// What a pass leaves behind: the SQLite companions, a changed byte inside the database, a new cache entry, a new folder.
function salir(profil) {
    write(profil, 'databases/iptvnator.db-wal', 'wal');
    const fd = fs.openSync(path.join(profil, 'databases/iptvnator.db'), 'r+');
    fs.writeSync(fd, Buffer.from([9]), 0, 1, (1 << 20) + 3);
    fs.closeSync(fd);
    write(profil, 'user-data/Cache/f_000001', 'new');
}

test(
    'two passes in a row: the mirror brings the profile back identical, and joue is read before, between and after',
    { skip },
    () => {
        const s = setup();
        try {
            const p1 = s.pass(1);
            assert.equal(p1.code, 0, p1.out);
            assert.equal(s.lectures(), 4, 'pass 1: 2 reads before, 2 after');
            assert.match(p1.out, /profil copié \(miroir \d+ ms\)/);
            assert.deepEqual(
                snapshot(s.profil),
                snapshot(path.join(s.main, '.aurora/profil-copie'))
            );
            salir(s.profil);
            const p2 = s.pass(2);
            assert.equal(p2.code, 0, p2.out);
            assert.equal(s.lectures(), 6, 'pass 2: none before, 2 after');
            assert.ok(fs.existsSync(path.join(s.t, 'out/miroir-2.json')));
            assert.deepEqual(
                snapshot(s.profil),
                snapshot(path.join(s.main, '.aurora/profil-copie'))
            );
            s.attendre();
            assert.equal(s.pass(3).code, 0);
            assert.equal(s.lectures(), 10, 'pass 3, later: 2 before, 2 after');
        } finally {
            s.done();
        }
    }
);

// 27 Nov 2026 at 22:04: run-speed-locks given `.aurora/exe-a-tester` — every pass « bureau caché : code 1 en 0 s ». The exe is launched
// from its own folder, where a relative path leads nowhere: pass.sh makes the exe dir whole first.
test(
    'a relative exe dir is made whole before the hidden desktop gets it',
    { skip },
    () => {
        const s = setup();
        const avant = os.getPriority();
        os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
        try {
            const trace = path.join(s.t, 'bureau-trace.txt');
            const p = s.pass(
                1,
                { BUREAU_TRACE: trace },
                { exe: 'exe', cwd: s.t }
            );
            assert.equal(p.code, 0, p.out);
            const [dossier, ligne, priorite] = fs
                .readFileSync(trace, 'utf8')
                .split(/\r?\n/);
            // the exe at the priority of Hugo's own, from a window's command below normal (window 1, 25 Dec 2026)
            assert.equal(priorite, 'Normal');
            const exe = path.join(s.t, 'exe');
            assert.ok(path.isAbsolute(dossier), `-Dossier ${dossier}`);
            assert.equal(
                path.resolve(dossier).toLowerCase(),
                exe.toLowerCase()
            );
            const lance = (ligne.match(/"([^"]*Aurora\.exe)"/) || [])[1] || '';
            assert.ok(path.isAbsolute(lance), `-Ligne ${ligne}`);
            assert.equal(
                path.resolve(lance).toLowerCase(),
                path.join(exe, 'Aurora.exe').toLowerCase()
            );
            // SPEED_PROVIDER_PORT: the exe may reach this PC, once the copy is plugged on it; not plugged, nothing opens (4)
            assert.doesNotMatch(ligne, /PRIVATE_NETWORK/);
            const local = { BUREAU_TRACE: trace, SPEED_PROVIDER_PORT: '3968' };
            const branche = s.pass(3, {
                ...local,
                STANDIN_PORT: '3968',
                PASS_BASSE: '1',
            });
            assert.equal(branche.code, 0, branche.out);
            assert.match(fs.readFileSync(trace, 'utf8'), /\nBelowNormal$/);
            assert.match(
                fs.readFileSync(trace, 'utf8'),
                /\nset IPTVNATOR_ALLOW_PRIVATE_NETWORK_URLS=1&& set IPTVNATOR_E2E_DATA_DIR=/
            );
            fs.rmSync(trace);
            const refuse = s.pass(4, local);
            assert.equal(refuse.code, 4, refuse.out);
            assert.ok(!fs.existsSync(trace), refuse.out);
            // SPEED_BEFORE_EXE: run on the pass's copy before the exe; refused, nothing opens (4)
            fs.rmSync(trace, { force: true });
            const avantExe = {
                BUREAU_TRACE: trace,
                SPEED_BEFORE_EXE: 'avant-exe.cjs',
            };
            const pose = s.pass(5, avantExe);
            assert.equal(pose.code, 0, pose.out);
            assert.ok(fs.existsSync(trace), pose.out);
            fs.rmSync(trace);
            const nonPose = s.pass(6, { ...avantExe, STANDIN_AVANT: '4' });
            assert.equal(nonPose.code, 4, nonPose.out);
            assert.ok(!fs.existsSync(trace), nonPose.out);
            // The app's intro: skipped before a probe of gestures alone, never before what times the start; SPEED_INTRO=1 keeps it
            const gestures = { SPEED_PROBE: 'measure-gestes.cjs' };
            const start = { SPEED_PROBE: 'measure-chargement.cjs' };
            for (const { SPEED_PROBE } of [gestures, start])
                write(s.speed, SPEED_PROBE, MEASURE);
            const skipsIntro = (n, env) => {
                const r = s.pass(n, { BUREAU_TRACE: trace, ...env });
                assert.equal(r.code, 0, r.out);
                const line = fs
                    .readFileSync(trace, 'utf8')
                    .split(/\r?\n/)[1]
                    .trim();
                const skips = line.endsWith(
                    ' --mute-audio --enable-automation'
                );
                assert.equal(/enable-automation/.test(line), skips, line);
                assert.equal(/sans l'intro/.test(r.out), skips, r.out);
                return skips;
            };
            assert.equal(skipsIntro(7, gestures), true);
            assert.equal(skipsIntro(8, {}), false);
            assert.equal(skipsIntro(9, start), false);
            assert.equal(
                skipsIntro(10, { ...gestures, SPEED_INTRO: '1' }),
                false
            );
            // a dir that does not exist: nothing launched
            const q = s.pass(2, {}, { exe: 'nulle-part', cwd: s.t });
            assert.equal(q.code, 2, q.out);
            assert.match(q.out, /aucun dossier nulle-part/);
        } finally {
            os.setPriority(avant);
            s.done();
        }
    }
);

test(
    'a game seen before measures nothing (5), nor beside an open Aurora (3): the profile is not touched',
    { skip },
    () => {
        const s = setup();
        try {
            assert.equal(s.pass(1).code, 0);
            salir(s.profil);
            const avant = snapshot(s.profil);
            s.attendre();
            const p = s.pass(2, {
                STANDIN_REPONSES: 'false,false,false,false,true',
            });
            assert.equal(p.code, 5, p.out);
            assert.match(p.out, /^Hugo joue : pas de mesure$/m);
            assert.equal(s.lectures(), 5);
            assert.ok(!fs.existsSync(path.join(s.t, 'out/passage-2.json')));
            assert.deepEqual(snapshot(s.profil), avant);
            const ouverte = s.pass(3, { STANDIN_AURORA: '1' });
            assert.equal(ouverte.code, 3, ouverte.out);
            assert.equal(s.lectures(), 5);
            assert.ok(!fs.existsSync(path.join(s.t, 'out/passage-3.json')));
            assert.deepEqual(snapshot(s.profil), avant);
        } finally {
            s.done();
        }
    }
);

test(
    'SPEED_PROBE measures in the place of measure.cjs and its code comes out; the line the own measures replace is still there',
    { skip },
    () => {
        const s = setup();
        try {
            write(
                s.t,
                'copie/tools/aurora-speed/autre.cjs',
                `require('node:fs').writeFileSync(process.argv[3], '"autre"');
process.exit(Number(process.env.STANDIN_CODE || 0));`
            );
            const passage = (n) =>
                JSON.parse(
                    fs.readFileSync(
                        path.join(s.t, `out/passage-${n}.json`),
                        'utf8'
                    )
                );
            const autre = { SPEED_PROBE: 'autre.cjs' };
            const p1 = s.pass(1, autre);
            assert.equal(p1.code, 0, p1.out);
            assert.equal(passage(1), 'autre');
            const p2 = s.pass(2, { ...autre, STANDIN_CODE: '3' });
            assert.equal(p2.code, 3, p2.out);
            assert.equal(s.pass(3).code, 0);
            assert.deepEqual(passage(3).etapes, []);
            // The probe is told the pass's own copy of the profile, even when nobody named the window (the folder « copie » names none)
            write(
                s.t,
                'copie/tools/aurora-speed/profil.cjs',
                `const fs = require('node:fs');
fs.writeFileSync(process.argv[3], JSON.stringify(process.env.SPEED_WINDOW ?? null));
process.exit(fs.existsSync(process.env.AURORA_MAIN + '/.aurora/profil-mesure-speed-' + process.env.SPEED_WINDOW) ? 0 : 1);`
            );
            const p4 = s.pass(4, {
                SPEED_PROBE: 'profil.cjs',
                SPEED_WINDOW: '',
            });
            assert.equal(p4.code, 0, p4.out);
            assert.equal(passage(4), 'main');
            const lignes = fs
                .readFileSync(PASS_SH, 'utf8')
                .split('\n')
                .filter((l) => l.includes('node "$HERE/measure.cjs"'));
            assert.equal(lignes.length, 1);
            assert.match(lignes[0], /^node /);
        } finally {
            s.done();
        }
    }
);

// 5-LANCEMENT-AVANT-LA-PAGE-SANS-CHIFFRE-F1 (window 1, 24 Dec 2026): what the main process holds before opening its page (before-page.cjs).
// 5-LANCEMENT-AVANT-ELECTRON-SANS-CHIFFRE-F4 (window 4, 25 Dec 2026): and what it reads before that, from the start Windows keeps for it.
test(
    'the time before the page: from the port file this launch wrote in the pass’s profile, never the copy’s old one, and from the program’s own start; never made up',
    { skip },
    async (t) => {
        const s = setup();
        t.after(() => s.done());
        const old = '.aurora/profil-copie/user-data/DevToolsActivePort';
        write(s.main, old, 'the port of the last launch of the copied app');
        for (const f of ['before-page.cjs', 'main-folder.cjs'])
            write(
                s.t,
                `copie/tools/aurora-speed/${f}`,
                fs.readFileSync(path.join(SPEED, f))
            );
        write(
            s.t,
            'copie/tools/aurora-speed/avant-page.cjs',
            `const { beforePage, portFile } = require('./before-page.cjs');
const file = portFile();
require('node:fs').writeFileSync(process.argv[3], JSON.stringify({ file, ms: beforePage(Date.now(), file) }));`
        );
        const p = s.pass(1, { SPEED_PROBE: 'avant-page.cjs' });
        assert.equal(p.code, 0, p.out);
        const seen = JSON.parse(
            fs.readFileSync(path.join(s.t, 'out/passage-1.json'), 'utf8')
        );
        const file = path.join(s.profil, 'user-data/DevToolsActivePort');
        assert.equal(slash(seen.file).toLowerCase(), slash(file).toLowerCase());
        assert.equal(seen.ms, null, 'the copy’s old file was read');
        // This launch's own file: 38 ms on 24 Dec 2026, about 40 more with the clean-up of 085e51b911 back before the page.
        const ready = Date.UTC(2026, 11, 24, 6, 41, 47, 569);
        fs.writeFileSync(file, '9342');
        fs.utimesSync(file, new Date(ready), new Date(ready));
        assert.equal(beforePage(ready + 38.4, file), 38);
        assert.equal(beforePage(ready + 78, file), 78);
        assert.equal(beforePage(ready - 5, file), null, 'a later launch');
        assert.equal(beforePage(ready + 60_001, file), null, 'an old one');
        assert.equal(beforePage(undefined, file), null, 'no origin');
        assert.equal(beforePage(ready, null), null, 'no profile named');

        // From the program's start: a program of its own name, started twice, as an exe has several processes: the first one counts.
        const name = `aurora-essai-${process.pid}`;
        const exe = path.join(s.t, `${name}.exe`);
        fs.copyFileSync(process.execPath, exe);
        const running = [];
        const start = async () => {
            const p = spawn(
                exe,
                [
                    '-e',
                    'console.log(performance.timeOrigin); setTimeout(() => {}, 60_000)',
                ],
                { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true }
            );
            running.push(p);
            const [said] = await once(p.stdout, 'data');
            return Number(said);
        };
        try {
            const before = Date.now();
            const origin = await start();
            await start();
            const started = programStart(name);
            // Windows dates a process by its own clock, up to 16 ms behind; the second one started after this origin.
            assert.ok(
                started >= before - 50 && started <= origin,
                `started ${started - before} ms after the call, ${origin - started} ms before its origin`
            );
            assert.equal(fromProgram(started + 207.4, started), 207);
            assert.equal(
                fromProgram(started - 5, started),
                null,
                'a later one'
            );
            assert.equal(
                fromProgram(started + 60_001, started),
                null,
                'an old one'
            );
            assert.equal(fromProgram(undefined, started), null, 'no origin');
        } finally {
            for (const p of running) {
                const gone = once(p, 'exit');
                p.kill();
                await gone;
            }
        }
        const none = programStart(name);
        assert.equal(none, null, 'a program that does not run');
        assert.equal(fromProgram(ready, none), null, 'no start');
    }
);

// 5-MESURE-PASSAGE-SANS-INTERNET-PAS-VU-F6: what Windows wrote that night (window 7, 26 Dec 2026), its times kept, the interface's name replaced.
test('the Internet cut, as the journal of Windows dates it: two in the pass of 02:15, none in the calm ones', () => {
    const at = (time) => `2026-12-26T${time}Z`;
    const journal = (...events) =>
        events.map(([time, ...rest]) => ncsi(at(time), ...rest)).join('\r\n');
    const night = [
        ['00:30:00.0000000', 0, 2],
        ['00:30:01.0000000', 1, 2],
        ['01:06:38.4180726', 0, 0],
        ['01:06:38.4181726', 1, 0],
        ['01:06:47.8710702', 0, 2],
        ['01:06:48.7097685', 1, 2],
        ['01:15:16.6832484', 0, 0],
        ['01:15:16.6833269', 1, 0],
        ['01:15:20.3432217', 0, 2],
        ['01:15:21.2086237', 1, 2],
        ['01:15:25.5267218', 0, 0],
        ['01:15:25.5267676', 1, 0],
        ['01:15:39.2821652', 0, 2],
        ['01:15:40.5912088', 1, 2],
    ];
    const cuts = (from, to, ...more) =>
        cutsBetween(
            changesOf(journal(...night, ...more)),
            Date.parse(at(from)),
            Date.parse(at(to))
        );
    const seen = (...given) =>
        cuts(...given).map((cut) =>
            cut.map((t) =>
                t === Infinity
                    ? 'open'
                    : new Date(t).toISOString().slice(11, 19)
            )
        );
    assert.deepEqual(seen('01:15:12.000', '01:15:46.000'), [
        ['01:15:16', '01:15:20'],
        ['01:15:25', '01:15:39'],
    ]);
    assert.match(
        say(cuts('01:15:12.000', '01:15:46.000')),
        /^de \d\d:15:16 à \d\d:15:20, puis de \d\d:15:25 à \d\d:15:39$/
    );
    assert.deepEqual(seen('01:07:00.000', '01:15:10.000'), []);
    assert.deepEqual(seen('01:16:00.000', '01:20:00.000'), []);
    // Begun before the pass and ended after it, then never ended.
    assert.deepEqual(seen('01:15:30.000', '01:15:32.000'), [
        ['01:15:25', '01:15:39'],
    ]);
    const lost = (level, of) =>
        [0, 1].map((family) => ['01:30:00.0000000', family, level, of]);
    const later = (...more) => seen('02:00:00.000', '02:01:00.000', ...more);
    assert.deepEqual(later(...lost(0)), [['01:30:00', 'open']]);
    // The local network alone is a cut; IPv6 alone lost, or another interface without the Internet, is none.
    assert.deepEqual(later(...lost(1)), [['01:30:00', 'open']]);
    assert.deepEqual(later(lost(0)[1]), []);
    assert.deepEqual(later(...lost(0, '{autre}')), []);
    // The other interface alone, the card's own events gone from the journal: no cut can be told.
    assert.deepEqual(
        cutsBetween(
            changesOf(journal(...lost(1, '{autre}'))),
            Date.parse(at('02:00:00.000')),
            Date.parse(at('02:01:00.000'))
        ),
        []
    );
});

// 5-MESURE-ECRAN-QUI-CHANGE-PAS-VU-F6: page-cachee.cjs without an app, a stand-in browser whose page answers a history.
const h = (etat, a) => ({ etat, a });
const origine = new Date(2026, 11, 26, 1, 58, 0).getTime();

test('only what is hidden after the first visible one counts, up to the next visible one or to the end', () => {
    const cas = [
        // the window is made hidden, then shown: a pass like any other
        [[h('hidden', 0), h('visible', 300)], 'vue de bout en bout'],
        [[h('visible', 0)], 'vue de bout en bout'],
        [
            [
                h('hidden', 0),
                h('visible', 300),
                h('hidden', 3000),
                h('visible', 41000),
            ],
            'cachée de 01:58:03 à 01:58:41',
        ],
        [[h('visible', 0), h('hidden', 5000)], 'cachée de 01:58:05 à la fin'],
        // the screens off before the exe opened: never seen, not « seen from end to end »
        [[h('hidden', 0)], 'jamais vue'],
        // told twice, one hidden time
        [
            [
                h('visible', 0),
                h('hidden', 5000),
                h('hidden', 6000),
                h('visible', 7000),
            ],
            'cachée de 01:58:05 à 01:58:07',
        ],
        [
            [
                h('visible', 0),
                h('hidden', 1000),
                h('visible', 2000),
                h('hidden', 9000),
            ],
            'cachée de 01:58:01 à 01:58:02\ncachée de 01:58:09 à la fin',
        ],
    ];
    for (const [etats, attendu] of cas)
        assert.equal(dire({ origine, etats }), attendu);
});

/** A stand-in chromium: what the page answers (or throws), and every order the browser receives, in its order. */
function faux(reponse, url = 'file:///app/index.html') {
    const ordres = [];
    const page = {
        url: () => url,
        evaluate: async () => {
            // Later than the call, as a real page: a close that does not wait for the answer goes first.
            await new Promise((r) => setImmediate(r));
            ordres.push('lu');
            if (reponse instanceof Error) throw reponse;
            return reponse;
        },
    };
    const chromium = {
        connectOverCDP: async () => ({
            contexts: () => [{ pages: () => [page] }],
            newBrowserCDPSession: async () => ({
                send: async (m) => {
                    ordres.push(m);
                    return m;
                },
            }),
        }),
    };
    return { chromium, ordres };
}

test('read once, just before the app is asked to close, and the order still goes through', async (t) => {
    const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'page-cachee-'));
    const cas = [
        [
            { origine, etats: [h('visible', 0), h('hidden', 5000)] },
            /^cachée de 01:58:05 à la fin\n$/,
        ],
        [{ origine, etats: [h('visible', 0)] }, /^vue de bout en bout\n$/],
        // never a verdict on what could not be read
        [{ origine, etats: [] }, /^illisible : /],
        [new Error('Target closed\nmore'), /^illisible : Target closed\n$/],
    ];
    try {
        for (const [i, [reponse, attendu]] of cas.entries()) {
            const sortie = path.join(dossier, `ecran-${i}.txt`);
            const { chromium, ordres } = faux(reponse);
            brancher(chromium, sortie);
            const nav = await chromium.connectOverCDP('http://127.0.0.1:1');
            const cdp = await nav.newBrowserCDPSession();
            assert.equal(
                await cdp.send('Browser.getVersion'),
                'Browser.getVersion'
            );
            assert.ok(!fs.existsSync(sortie), 'read before the end');
            const minuteries = () =>
                process.getActiveResourcesInfo().filter((r) => r === 'Timeout')
                    .length;
            const avant = minuteries();
            assert.equal(await cdp.send('Browser.close'), 'Browser.close');
            assert.equal(minuteries(), avant, 'the probe held open 3 s more');
            assert.deepEqual(ordres, [
                'Browser.getVersion',
                'lu',
                'Browser.close',
            ]);
            assert.match(fs.readFileSync(sortie, 'utf8'), attendu);
        }
        const autre = faux(
            { origine, etats: [h('visible', 0)] },
            'about:blank'
        );
        const sortie = path.join(dossier, 'autre.txt');
        brancher(autre.chromium, sortie);
        const nav = await autre.chromium.connectOverCDP('http://127.0.0.1:1');
        await (await nav.newBrowserCDPSession()).send('Browser.close');
        assert.match(
            fs.readFileSync(sortie, 'utf8'),
            /^illisible : aucune page/
        );
        assert.deepEqual(autre.ordres, ['Browser.close']);
        // a page that never answers: 3 s, then the app is closed all the same
        const muette = faux(new Promise(() => undefined));
        const muet = path.join(dossier, 'muet.txt');
        brancher(muette.chromium, muet);
        const nav2 = await muette.chromium.connectOverCDP('http://127.0.0.1:1');
        const cdp2 = await nav2.newBrowserCDPSession();
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const ferme = cdp2.send('Browser.close');
        t.mock.timers.tick(3000);
        assert.equal(await ferme, 'Browser.close');
        assert.match(
            fs.readFileSync(muet, 'utf8'),
            /^illisible : pas de réponse en 3 s/
        );
    } finally {
        fs.rmSync(dossier, { recursive: true, force: true });
    }
});

test(
    'a game seen after a pass throws it away (6), and so do four reads that say nothing, without a word against Hugo; the app hidden meanwhile, or the Internet cut: played again once',
    { skip },
    () => {
        const s = setup();
        try {
            // Reads 1-2 free (before), read 3 a game (after).
            const p = s.pass(1, { STANDIN_REPONSES: 'false,false,true' });
            assert.equal(p.code, 6, p.out);
            assert.match(p.out, /^Hugo a joué pendant le passage 1 : jeté$/m);
            assert.equal(s.lectures(), 3);
            assert.ok(!fs.existsSync(path.join(s.t, 'out/passage-1.json')));
            fs.rmSync(s.compte);
            const muet = s.pass(1, { STANDIN_REPONSES: 'false,false,muet' });
            assert.equal(muet.code, 6, muet.out);
            assert.match(
                muet.out,
                /^Personne ne peut dire si Hugo a joué pendant le passage 1 : jeté$/m
            );
            assert.match(
                muet.out,
                /lecture 4 : \(aucune réponse\) — code 0, place : encore prise/
            );
            assert.ok(!fs.existsSync(path.join(s.t, 'out/passage-1.json')));
            // One word a pass for run-speed-locks.sh, however many times it was played.
            const told = path.join(s.t, 'lancements.txt');
            const suite = { SPEED_SUITE: slash(told) };
            // 5-MESURE-ECRAN-QUI-CHANGE-PAS-VU-F6 (window 6, 26 Dec 2026): what the page says of itself, [code, plays, is it kept]
            const pages = [
                ['vue', [0, 1, true]],
                ['cachee,vue', [0, 2, true]],
                ['cachee,jamais,vue', [6, 2, false]],
                ['illisible', [0, 1, true]],
                ['rien', [0, 1, true]],
                ['jamais', [6, 1, false], { GARDER_PROFIL: '1' }],
                // it hides the app itself: the tool is not even loaded
                ['cachee', [0, 0, true], { SPEED_PROBE: 'measure-cachee.cjs' }],
            ];
            for (const [dits, attendu, env = {}] of pages) {
                fs.rmSync(`${s.compte}.cachee`, { force: true });
                fs.rmSync(told, { force: true });
                const e = s.pass(1, { ...suite, STANDIN_CACHEE: dits, ...env });
                const joues = fs.existsSync(`${s.compte}.cachee`)
                    ? fs.readFileSync(`${s.compte}.cachee`, 'utf8').length
                    : 0;
                assert.deepEqual(
                    [
                        e.code,
                        joues,
                        fs.existsSync(path.join(s.t, 'out/passage-1.json')),
                    ],
                    attendu,
                    `${dits} : ${e.out}`
                );
                assert.equal(
                    fs.readFileSync(told, 'utf8').trim(),
                    attendu[0] === 6 ? 'ecran out' : 'mesure out'
                );
                assert.equal(
                    /écran éteint, jeté pour de bon/.test(e.out),
                    attendu[0] === 6,
                    e.out
                );
                assert.equal(
                    /l'app n'a pas été à l'écran jusqu'au bout \((cachée de|jamais vue)/.test(
                        e.out
                    ),
                    attendu[1] === 2 || !attendu[2],
                    e.out
                );
            }
            // 5-MESURE-PASSAGE-SANS-INTERNET-PAS-VU-F6: how many plays lose the Internet, [code, plays thrown away, is it kept]
            const journal = path.join(s.t, 'standin/journal.xml');
            const calme = fs.readFileSync(journal);
            const vide = path.join(s.t, 'standin/journal-vide.xml');
            fs.writeFileSync(vide, '');
            const autre = path.join(s.t, 'standin/journal-autre.xml');
            fs.writeFileSync(
                autre,
                ncsi('2026-12-26T00:30:00Z', 0, 1, '{autre}')
            );
            const coupes = [
                [{ STANDIN_COUPE: '1' }, [0, 1, true]],
                [{ STANDIN_COUPE: '2' }, [6, 2, false]],
                [{ STANDIN_COUPE: '2', GARDER_PROFIL: '1' }, [6, 1, false]],
                [{ INTERNET_JOURNAL: vide }, [0, 0, true]],
                [{ INTERNET_JOURNAL: autre }, [0, 0, true]],
                // the first event the journal kept is the loss itself (window 4's review)
                [{ INTERNET_JOURNAL: vide, STANDIN_COUPE: '1' }, [0, 0, true]],
            ];
            for (const [env, attendu] of coupes) {
                fs.writeFileSync(journal, calme);
                fs.rmSync(told, { force: true });
                const e = s.pass(1, { ...suite, ...env });
                const jetes =
                    e.out.match(
                        /^passage 1 : internet coupé de [\d:]{8} à [\d:]{8} : jeté$/gm
                    ) ?? [];
                assert.deepEqual(
                    [
                        e.code,
                        jetes.length,
                        fs.existsSync(path.join(s.t, 'out/passage-1.json')),
                    ],
                    attendu,
                    `${JSON.stringify(env)} : ${e.out}`
                );
                assert.equal(
                    fs.readFileSync(told, 'utf8').trim(),
                    attendu[0] === 6 ? 'internet out' : 'mesure out'
                );
                assert.equal(
                    /internet coupé, jeté pour de bon/.test(e.out),
                    attendu[0] === 6,
                    e.out
                );
                // Nobody could tell, in the last three alone: the pass says why.
                assert.equal(
                    /personne ne peut le dire/.test(
                        fs.readFileSync(
                            path.join(s.t, 'out/internet-1.txt'),
                            'utf8'
                        )
                    ),
                    'INTERNET_JOURNAL' in env,
                    JSON.stringify(env)
                );
            }
        } finally {
            s.done();
        }
    }
);

// 5-MESURE-ETAPE-MANQUANTE-ARRET-F2 (window 2, 23 Dec 2026): 12 of the 13 steps that failed in a first pass failed to the last.
test(
    'a step that failed in the first pass: the next ones do not start (8), and say it; PASS_MALGRE=1 measures the rest',
    { skip },
    () => {
        const s = setup();
        const etapes = (...e) => ({ STANDIN_ETAPES: JSON.stringify(e) });
        const manque = { ecran: 'fiche', erreur: 'rien à cliquer' };
        const second = path.join(s.t, 'out/passage-2.json');
        try {
            const p1 = s.pass(1, etapes({ ecran: 'accueil' }, manque));
            assert.equal(p1.code, 0, p1.out);
            const p2 = s.pass(2);
            assert.equal(p2.code, 8, p2.out);
            assert.match(p2.out, /il manque : fiche \(rien à cliquer\)\./);
            assert.ok(!fs.existsSync(second));
            const malgre = s.pass(2, { PASS_MALGRE: '1' });
            assert.equal(malgre.code, 0, malgre.out);
            assert.ok(fs.existsSync(second));
            // the first pass again, whole this time — a step only absent from an older exe is not a failure
            const refait = s.pass(1, etapes({ ...manque, absent: true }));
            assert.equal(refait.code, 0, refait.out);
            const suite = s.pass(2);
            assert.equal(suite.code, 0, suite.out);
            // window 6, 26 Dec 2026: a first pass that wrote NOTHING stops the next ones, PASS_MALGRE=1 or not — and never leaves the file of
            // the pass played there before; what each launch gave is told to run-speed-locks.sh
            const told = path.join(s.t, 'lancements.txt');
            const all = { PASS_MALGRE: '1', SPEED_SUITE: slash(told) };
            const muet = s.pass(1, {
                ...all,
                STANDIN_RIEN: 'ERREUR CDP 9340 jamais prêt (60 s)\n',
            });
            assert.equal(muet.code, 1, muet.out);
            assert.match(muet.out, /RIEN MESURÉ — ERREUR CDP 9340 jamais/);
            assert.ok(!fs.existsSync(path.join(s.t, 'out/passage-1.json')));
            fs.rmSync(second);
            for (const env of [all, {}]) {
                const p = s.pass(2, env);
                assert.equal(p.code, 8, p.out);
                assert.match(
                    p.out,
                    /pas parti — au passage 1, rien n'a été mesuré : ERREUR CDP 9340 jamais prêt \(60 s\)\./
                );
                assert.ok(!fs.existsSync(second));
            }
            // mended, the first pass again: the next ones start
            assert.equal(s.pass(1, all).code, 0);
            assert.equal(s.pass(2, all).code, 0);
            assert.deepEqual(
                fs.readFileSync(told, 'utf8').trim().split(/\r?\n/),
                ['rien out', 'mesure out', 'mesure out']
            );
        } finally {
            s.done();
        }
    }
);

// 5-MESURE-JUMEAU-D-UN-PASSAGE-RATE-F7 (window 7, 25 Dec 2026): in the night of the 24th, the twin of a first pass that had failed went all
// the same, about 29 min. « It starts » is read on the next refusal, a game (5): no pass is measured here.
test(
    'a step that failed in the first pass of the twin (with or without animations), in this very measure: this one does not start either (8)',
    { skip },
    () => {
        const s = setup();
        const lock = path.join(s.main, '.aurora/lourd.json');
        const holds = (debut, mesure = true) =>
            fs.writeFileSync(lock, JSON.stringify({ mesure, debut }));
        const pass = (out, env = {}, n = 1) =>
            s.pass(n, { STANDIN_REPONSES: 'true', ...env }, { out });
        const failed = { ecran: 'fiche', erreur: 'rien à cliquer' };
        const twins = [
            ['gestes-normal', 'gestes-reduit'],
            ['reduit', 'normal'],
            ['avec-animations', 'sans-animations'],
            ['sans-animations', 'avec-animations'],
        ];
        try {
            holds(Date.now() - 60_000);
            for (const [first, twin] of twins) {
                const folder = path.join(s.t, first);
                write(folder, 'passage-1.json', JSON.stringify([failed]));
                const p = pass(twin);
                assert.equal(p.code, 8, `${twin} : ${p.out}`);
                assert.ok(
                    p.out.includes(
                        `au passage 1 de « ${first} », il manque : fiche (rien à cliquer).`
                    ),
                    p.out
                );
                if (first !== 'gestes-normal')
                    fs.rmSync(folder, { recursive: true });
            }
            assert.equal(pass('gestes-reduit', {}, 2).code, 8);
            const told = path.join(s.t, 'lancements.txt');
            const malgre = pass('gestes-reduit', {
                PASS_MALGRE: '1',
                SPEED_SUITE: slash(told),
            });
            assert.equal(malgre.code, 5, malgre.out);
            assert.equal(fs.readFileSync(told, 'utf8').trim(), 'joue gestes');
            // the twin wrote nothing at all: not even with PASS_MALGRE=1, in this very measure only
            const rien = path.join(s.t, 'gestes-normal', 'rien-1.txt');
            fs.writeFileSync(rien, 'ERREUR CDP 9340 jamais prêt (60 s)\n');
            const muet = pass('gestes-reduit', { PASS_MALGRE: '1' });
            assert.equal(muet.code, 8, muet.out);
            assert.match(
                muet.out,
                /au passage 1 de « gestes-normal », rien n'a été mesuré : ERREUR CDP/
            );
            // a twin of the time before, another heavy than a measure, no lock: nothing is known of this measure, it starts
            holds(Date.now() + 60_000);
            const before = pass('gestes-reduit');
            assert.equal(before.code, 5, before.out);
            holds(Date.now() - 60_000, false);
            const other = pass('gestes-reduit');
            assert.equal(other.code, 5, other.out);
            fs.rmSync(lock);
            const none = pass('gestes-reduit');
            assert.equal(none.code, 5, none.out);
        } finally {
            s.done();
        }
    }
);

// 3R-VERROUS-MIGRATION-MESUREE-SANS-ALERTE-F2 (window 2, 21 Dec 2026): the copy at generation 0 under a generation-3 exe — every pass
// migrated it (start-up 3815 ms instead of 528), and nothing said so.
function sqliteBase(generation) {
    const b = Buffer.alloc(4096);
    b.write('SQLite format 3\u0000', 0, 'latin1');
    b.writeUInt32BE(generation, 60);
    return b;
}

test(
    'an exe that raises the base generation during the pass throws it away (7); the same generation measures',
    { skip },
    () => {
        const s = setup();
        try {
            write(
                s.main,
                '.aurora/profil-copie/databases/iptvnator.db',
                sqliteBase(3)
            );
            const env = {
                STANDIN_BASE: path.join(s.profil, 'databases/iptvnator.db'),
            };
            const p1 = s.pass(1, { ...env, STANDIN_GENERATION: '4' });
            assert.equal(p1.code, 7, p1.out);
            assert.match(p1.out, /MIGRATION MESURÉE/);
            assert.match(p1.out, /génération 3 à 4/);
            assert.ok(!fs.existsSync(path.join(s.t, 'out/passage-1.json')));
            // The next pass mirrors the copy back (generation 3): an exe that leaves it there measures.
            const p2 = s.pass(2, { ...env, STANDIN_GENERATION: '3' });
            assert.equal(p2.code, 0, p2.out);
            assert.doesNotMatch(p2.out, /MIGRATION/);
            assert.ok(fs.existsSync(path.join(s.t, 'out/passage-2.json')));
            // GARDER_PROFIL=1 on a profile already raised by an earlier pass: this pass raised nothing, it measures.
            write(s.profil, 'databases/iptvnator.db', sqliteBase(4));
            const p3 = s.pass(3, {
                ...env,
                GARDER_PROFIL: '1',
                STANDIN_GENERATION: '4',
            });
            assert.equal(p3.code, 0, p3.out);
            assert.ok(fs.existsSync(path.join(s.t, 'out/passage-3.json')));
        } finally {
            s.done();
        }
    }
);

// 23 Dec 2026 (window 4): an exe of generation 7 on the copy at 6 had every pass thrown away, an exe of 6 refuses a base at 7. The exe's
// generation is the one of its commit (resources/aurora-commit.txt), read in the main folder's git.
test(
    "the copy at the exe's own generation serves it, whole or by the mirror; profil-copie serves the others",
    { skip },
    () => {
        const s = setup();
        const git = (...args) => {
            const p = spawnSync('git', ['-C', s.main, ...args], {
                encoding: 'utf8',
            });
            assert.equal(p.status, 0, p.stderr);
            return p.stdout.trim();
        };
        const source = 'libs/shared/database/src/lib/schema-generation.ts';
        const commitOf = (generation) => {
            write(
                s.main,
                source,
                `export const SCHEMA_GENERATION = ${generation};\n`
            );
            git('add', source);
            git(
                '-c',
                'user.name=t',
                '-c',
                'user.email=t@t',
                'commit',
                '-qm',
                't'
            );
            return git('rev-parse', 'HEAD');
        };
        const copy = (name) => path.join(s.main, '.aurora', name);
        const served = (n, commit, env = {}) => {
            write(s.t, 'exe/resources/aurora-commit.txt', `${commit}\r\n`);
            const p = s.pass(n, env);
            assert.equal(p.code, 0, p.out);
            return [
                generationOf(s.profil),
                /profil-copie-gen\d+/.exec(p.out)?.[0] ?? 'profil-copie',
            ];
        };
        try {
            git('init', '-q');
            const six = commitOf(6);
            const seven = commitOf(7);
            const base = 'databases/iptvnator.db';
            write(copy('profil-copie'), base, sqliteBase(6));
            // Not there yet: the copy there is, as before (the pass itself says that the exe raises it).
            assert.deepEqual(served(1, seven), [6, 'profil-copie']);
            write(copy('profil-copie-gen7'), base, sqliteBase(7));
            write(copy('profil-copie-gen7'), 'config/config.json', '{"a":1}');
            assert.deepEqual(served(2, seven), [7, 'profil-copie-gen7']);
            assert.deepEqual(
                snapshot(s.profil),
                snapshot(copy('profil-copie-gen7'))
            );
            assert.deepEqual(served(3, six), [6, 'profil-copie']);
            // An exe built to compare says more than its commit (ab-commit.sh).
            assert.deepEqual(served(9, `${seven} ab-commit`), [
                7,
                'profil-copie-gen7',
            ]);
            assert.deepEqual(served(4, seven, { PASS_ANCIEN: '1' }), [
                7,
                'profil-copie-gen7',
            ]);
            // A folder that lies about its generation never serves, nor does an exe without a commit choose.
            write(copy('profil-copie-gen7'), base, sqliteBase(5));
            assert.deepEqual(served(5, seven), [6, 'profil-copie']);
            write(copy('profil-copie-gen7'), base, sqliteBase(7));
            assert.deepEqual(served(6, ''), [6, 'profil-copie']);
            // SPEED_COPY (window 1, 24 Dec 2026): the copy it names, and nothing but a copy that is safe to open.
            const big = copy('profil-copie-sienne');
            write(big, base, sqliteBase(7));
            write(big, 'config/config.json', '{"b":2}');
            write(copy('profil-case-f1'), base, sqliteBase(7));
            const named = (n, SPEED_COPY) => {
                write(s.t, 'exe/resources/aurora-commit.txt', `${seven}\r\n`);
                return s.pass(n, { SPEED_COPY });
            };
            const p7 = named(7, 'profil-copie-sienne');
            assert.equal(p7.code, 0, p7.out);
            assert.match(p7.out, /de profil-copie-sienne /);
            const left = snapshot(big);
            assert.deepEqual(snapshot(s.profil), left);
            const refused = (n, name, why) => {
                const p = named(n, name);
                assert.equal(p.code, 4, `${name}: ${p.out}`);
                assert.match(p.out, why);
                assert.ok(
                    !fs.existsSync(path.join(s.t, `out/passage-${n}.json`))
                );
                assert.deepEqual(snapshot(s.profil), left);
            };
            refused(8, 'profil-case-f1', /seulement une copie/);
            refused(8, '../profil-copie-sienne', /pas un chemin/);
            refused(8, 'profil-copie-absente', /aucun dossier/);
            refused(8, 'profil-copie', /génération 6, l'exe à la 7/);
            write(big, 'firebase-backup.json', '{}');
            refused(8, 'profil-copie-sienne', /sauvegarde en ligne/);
        } finally {
            s.done();
        }
    }
);

test(
    'PASS_ANCIEN=1: the whole copy, as before, and the profile identical too',
    { skip },
    () => {
        const s = setup();
        try {
            assert.equal(s.pass(1, { PASS_ANCIEN: '1' }).code, 0);
            salir(s.profil);
            const p2 = s.pass(2, { PASS_ANCIEN: '1' });
            assert.equal(p2.code, 0, p2.out);
            assert.equal(s.lectures(), 6);
            assert.match(p2.out, /profil copié \(copie entière\)/);
            assert.ok(!fs.existsSync(path.join(s.t, 'out/miroir-2.json')));
            assert.deepEqual(
                snapshot(s.profil),
                snapshot(path.join(s.main, '.aurora/profil-copie'))
            );
        } finally {
            s.done();
        }
    }
);

// 25 Dec 2026 (window 6): the judge reads medians, and after two passes a third can often change none of its locks. « Played », here: pass.sh got
// past its question and met the Aurora.exe that already runs (3) — nothing is opened, no game is read.
test('given its ceilings, a third pass is played only when it can still change what a lock says', () => {
    const s = setup();
    try {
        const at = (ecran, contenu) => ({ ecran, tour: 1, contenu });
        const series = (dir, times) =>
            times.forEach((ms, i) =>
                write(
                    s.t,
                    `out/${dir}/passage-${i + 1}.json`,
                    JSON.stringify({
                        etapes: [at('temoin', 20), at('geste', ms)],
                    })
                )
            );
        const read = { tour: 1, mesure: 'contenu' };
        write(
            s.speed,
            'geste-ceilings-f1.json',
            JSON.stringify({
                temoin: { ecran: 'temoin', ...read, reduitMax: 30 },
                verrous: [
                    { ecran: 'geste', ...read, reduitMax: 100, coutMax: 30 },
                ],
            })
        );
        const third = (dir, env = {}) =>
            s.pass(
                3,
                {
                    STANDIN_AURORA: '1',
                    SPEED_CEILINGS: 'geste-ceilings-f1.json',
                    SANS_ANIMATIONS: dir.endsWith('-normal') ? '0' : '1',
                    TROIS_PASSAGES: '',
                    ...env,
                },
                { out: `out/${dir}` }
            );
        const leftOut = (dir) => {
            const p = third(dir);
            assert.equal(p.code, 0, p.out);
            assert.match(p.out, /passage 3 : pas joué — .*1 verrous/);
        };
        const played = (dir, env) => {
            const p = third(dir, env);
            assert.equal(p.code, 3, p.out);
            assert.doesNotMatch(p.out, /pas joué/);
        };

        series('sur-normal', [90, 95]);
        series('sur-reduit', [80, 85]);
        leftOut('sur-normal');
        leftOut('sur-reduit');
        assert.equal(s.lectures(), 0, 'no game read for a pass left out');
        played('sur-reduit', { SPEED_CEILINGS: '' });
        played('sur-reduit', { TROIS_PASSAGES: '1' });
        played('sur-reduit', { SPEED_CEILINGS: 'absent-ceilings-f1.json' });

        // One side of the ceiling each: only the pass without animations can tell.
        series('un-normal', [105, 112]);
        series('un-reduit', [95, 110]);
        leftOut('un-normal');
        played('un-reduit');

        // The fades cost 35 at worst, 7 at best: both passes tell.
        series('cout-normal', [92, 95]);
        series('cout-reduit', [60, 85]);
        played('cout-normal');
        played('cout-reduit');

        // A pass thrown away: two are not there.
        series('jete-normal', [90, 95]);
        series('jete-reduit', [80]);
        played('jete-reduit');

        // One directory alone, given twice to the judge.
        series('seul', [80, 85]);
        leftOut('seul');
        series('seul-doute', [95, 110]);
        played('seul-doute');
    } finally {
        s.done();
    }
});
