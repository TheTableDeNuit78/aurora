// node --test tools/aurora-speed/live-list-speed.test.cjs (3O-MESURES-VITESSE-RACCOURCIES-F3, window 3, 22 Dec 2026) — when
// live-list-speed.sh builds, and when it does not, without Electron: a throwaway copy with one commit, a stand-in pnpm that counts its
// builds and writes the two dist, a stand-in bureau-cache.ps1 that writes the essay's verdict, a stand-in mode-jeu.cjs that says free.
// Then when it measures Direct while a channel plays (series 5, window 7, 23 Dec 2026), and what it says of it.
// LIVE_LIST_SH_SOURCE: another live-list-speed.sh to test in its place (its mutants: a test that passes on them proves nothing).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const test = require('node:test');

const SOURCE =
    process.env.LIVE_LIST_SH_SOURCE ||
    path.join(__dirname, 'live-list-speed.sh');
const slash = (p) => p.replace(/\\/g, '/');

const PNPM = `#!/usr/bin/env bash
echo x >> "$STANDIN_BUILDS"
[ "\${STANDIN_BUILD_CODE:-0}" = 0 ] || exit "$STANDIN_BUILD_CODE"
mkdir -p "$STANDIN_ROOT/dist/apps/web" "$STANDIN_ROOT/dist/apps/electron-backend"
date +%s%N | tee "$STANDIN_ROOT/dist/apps/web/index.html" > "$STANDIN_ROOT/dist/apps/electron-backend/main.js"
`;
const BUREAU = `param($Bureau, $Dossier, $Ligne)
$sortie = [regex]::Match($Ligne, '> "([^"]+)"').Groups[1].Value
[IO.File]::WriteAllText($sortie, "1 passed")
$charge = 'machine charg' + [char]0xE9 + 'e'
if ($Ligne -match 'aurora-live-playing-speed') {
    $dit = if ($env:STANDIN_PLAYING) { $env:STANDIN_PLAYING } else { $charge }
    $r = '{ "verdict": "' + $dit + '", "temoin": 9, "times": { "guide": { "reduit": 8, "normal": 9 } }, "fallen": [] }'
    [IO.File]::WriteAllText("$env:AURORA_E2E_SORTIE-direct-joue.json", $r)
} else {
    $dit = if ($env:STANDIN_LIST) { $env:STANDIN_LIST } else { $charge }
    $r = '{ "verdict": "' + $dit + '", "attente": {}, "temoin": {} }'
    [IO.File]::WriteAllText("$env:AURORA_E2E_SORTIE-liste-vitesse.json", $r)
}
if ($dit -eq 'tombe') { exit 1 }
exit 0
`;

test('a run again on the same code does not build again; an edit, a commit, another build, other packages do; Direct while a channel plays follows, once it has ceilings', async () => {
    const top = fs.mkdtempSync(path.join(os.tmpdir(), 'live-list-'));
    const main = path.join(top, 'main');
    const root = path.join(top, 'copie');
    const counted = path.join(top, 'builds');
    const write = (file, content) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
    };
    const env = { ...process.env };
    const pathKey = Object.keys(env).find((k) => /^path$/i.test(k)) || 'PATH';
    env[pathKey] = path.join(top, 'bin') + path.delimiter + env[pathKey];
    for (const k of [
        'GIT_DIR',
        'GIT_WORK_TREE',
        'GIT_INDEX_FILE',
        'LIVE_LIST_BUILD',
        'LIVE_PLAYING',
    ])
        delete env[k];
    Object.assign(env, {
        AURORA_MAIN: slash(main),
        SPEED_WINDOW: 'test',
        HUGO_JOUE_MODE_JEU: slash(path.join(top, 'mode-jeu.cjs')),
        HUGO_JOUE_GARDE: slash(path.join(top, 'no-guard.json')),
        STANDIN_ROOT: slash(root),
        STANDIN_BUILDS: slash(counted),
    });
    const git = (...args) => {
        const r = spawnSync(
            'git',
            [
                '-C',
                root,
                '-c',
                'user.name=essai',
                '-c',
                'user.email=essai@exemple.invalid',
                ...args,
            ],
            { env, encoding: 'utf8' }
        );
        assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    };
    const run = (extra = {}) => {
        const r = spawnSync(
            'bash',
            [
                slash(path.join(root, 'tools/aurora-speed/live-list-speed.sh')),
                slash(path.join(top, 'out')),
            ],
            { env: { ...env, ...extra }, encoding: 'utf8' }
        );
        return { code: r.status, out: `${r.stdout}${r.stderr}` };
    };
    const builds = () =>
        fs.readFileSync(counted, 'utf8').trim().split('\n').length;
    /** One run, the essay's « machine chargée » (3), and how many builds there were since the start. */
    const after = (want, why) => {
        const r = run();
        assert.equal(r.code, 3, `${why}: ${r.out}`);
        assert.equal(builds(), want, `${why}: ${r.out}`);
        return r.out;
    };
    try {
        write(path.join(top, 'bin/pnpm'), PNPM);
        write(
            path.join(top, 'mode-jeu.cjs'),
            'console.log(JSON.stringify({ jeu: false }));'
        );
        write(path.join(main, 'notes/mesures-hooks/bureau-cache.ps1'), BUREAU);
        write(
            path.join(root, 'tools/aurora-speed/live-list-speed.sh'),
            fs.readFileSync(SOURCE)
        );
        for (const f of ['hugo-joue.sh', 'main-folder.sh'])
            write(
                path.join(root, 'tools/aurora-speed', f),
                fs.readFileSync(path.join(__dirname, f))
            );
        const source = path.join(root, 'libs/a.ts');
        write(source, 'un');
        write(path.join(root, '.gitignore'), 'dist\nnode_modules\n');
        const packages = path.join(root, 'node_modules/.pnpm/lock.yaml');
        write(packages, 'un');
        git('init', '-q');
        git('add', '.');
        git('commit', '-q', '-m', 'un');

        after(1, 'the first run builds');
        assert.match(after(1, 'the same code again'), /build-e2e pas refait/);
        fs.writeFileSync(source, 'deux');
        after(2, 'an edit');
        after(3, 'a changed copy, never told the same');
        git('commit', '-q', '-am', 'deux');
        after(4, 'a commit');
        after(4, 'the same code again, after the commit');
        fs.writeFileSync(path.join(root, 'dist/apps/web/index.html'), 'other');
        after(5, 'another build in this folder');
        fs.writeFileSync(packages, 'deux');
        after(6, 'other packages');
        fs.rmSync(path.join(root, 'dist/apps/electron-backend/main.js'));
        const failed = run({ STANDIN_BUILD_CODE: '1' });
        assert.equal(failed.code, 2, failed.out);
        after(8, 'after a build that failed');

        /** The list as told, on the build already there: the exit code, and whether Direct playing was measured. */
        let outs = 0;
        const then = async (want, measured, extra, last = 'verdict : ') => {
            const child = spawn(
                'bash',
                [
                    slash(
                        path.join(root, 'tools/aurora-speed/live-list-speed.sh')
                    ),
                    slash(path.join(top, `out-${++outs}`)),
                ],
                { env: { ...env, LIVE_LIST_BUILD: '0', ...extra } }
            );
            let out = '';
            for (const stream of [child.stdout, child.stderr])
                stream.setEncoding('utf8').on('data', (text) => (out += text));
            const [code] = await once(child, 'close');
            const why = `${JSON.stringify(extra)}: ${out}`;
            assert.equal(code, want, why);
            assert.equal(/guide : 8 ms/.test(out), measured, why);
            // The alert after a new exe reads the last line alone.
            assert.ok(out.trim().split(/\r?\n/).pop().startsWith(last), why);
        };
        const list = { STANDIN_LIST: 'tient' };
        const both = { ...list, STANDIN_PLAYING: 'tient' };
        // Side by side, a few at a time: none depends on another.
        await Promise.all([
            then(0, false, both),
            then(0, true, { ...both, LIVE_PLAYING: '1' }),
        ]);
        write(
            path.join(root, 'tools/aurora-speed/live-playing-ceilings-f7.json'),
            '{}'
        );
        await Promise.all([
            then(0, true, both),
            then(0, false, { ...both, LIVE_PLAYING: '0' }),
            then(3, true, list),
            then(
                6,
                true,
                { ...list, STANDIN_PLAYING: 'Hugo joue' },
                'Hugo a joué pendant la mesure, ou personne ne pouvait le dire'
            ),
        ]);
        // A list that falls keeps its code, the rest is measured all the same; his game stops there.
        await Promise.all([
            then(1, true, { ...list, STANDIN_PLAYING: 'tombe' }),
            then(
                1,
                true,
                { ...both, STANDIN_LIST: 'tombe' },
                'verdict : tombe ; liste'
            ),
            then(
                6,
                false,
                { ...both, STANDIN_LIST: 'Hugo joue' },
                'Hugo a joué pendant la mesure, ou personne ne pouvait le dire'
            ),
        ]);
    } finally {
        fs.rmSync(top, { recursive: true, force: true });
    }
});
