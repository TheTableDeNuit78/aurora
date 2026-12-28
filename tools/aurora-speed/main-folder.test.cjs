// node --test tools/aurora-speed/main-folder.test.cjs (window 4, 16 Dec 2026) — main-folder.sh and main-folder.cjs give the main
// `nouvelle-aurora` folder from every kind of copy, the same answer each. A throwaway Desktop: a main folder with one commit, a
// worktree beside it, one in `aurora-taches/en-cours` (the case that stopped stalker-reload-speed.sh in 0 s, window 2's 12 m at 05:06),
// a clone of its own, a folder without git. MAIN_FOLDER_SH / MAIN_FOLDER_CJS may point at another version (to see the old one fail).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const SH = process.env.MAIN_FOLDER_SH || path.join(__dirname, 'main-folder.sh');
const CJS =
    process.env.MAIN_FOLDER_CJS || path.join(__dirname, 'main-folder.cjs');

// Its long name, the one git answers with: GitHub's temporary folder is a short one (`RUNNER~1`).
const top = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'main-folder-'))
);
const desk = path.join(top, 'Desktop');
const main = path.join(desk, 'nouvelle-aurora');
const env = { ...process.env, GIT_CEILING_DIRECTORIES: top };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'AURORA_MAIN']) {
    delete env[k];
}

function git(...args) {
    const r = spawnSync('git', args, { env, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
}

/** C:\a\b → c:/a/b: the two forms compared as one. */
const norm = (p) => p.replace(/\\/gu, '/').replace(/\/$/u, '').toLowerCase();

/**
 * main-folder.sh as the benches use it: ROOT from `cd … && pwd`, the answer turned back into a Windows path by cygpath, which
 * also turns a folder that does not exist (`pwd -W` cannot: « no git » gave /tmp/…, 16 Dec 2026 at 05:28).
 */
function fromSh(root, extra = {}) {
    const r = spawnSync(
        'bash',
        [
            '-c',
            '. "$1"; ROOT=$(cd "$2" && pwd); m=$(aurora_main_folder "$ROOT"); cygpath -m "$m"',
            '_',
            SH,
            root,
        ],
        { env: { ...env, ...extra }, encoding: 'utf8' }
    );
    assert.equal(r.status, 0, r.stderr);
    return norm(r.stdout.trim());
}

function fromCjs(root, extra = {}) {
    delete require.cache[require.resolve(CJS)];
    const { mainFolder } = require(CJS);
    return norm(mainFolder(root, { ...env, ...extra }));
}

test.before(() => {
    fs.mkdirSync(main, { recursive: true });
    git('-C', main, 'init', '-q');
    git(
        '-C',
        main,
        '-c',
        'user.name=essai',
        '-c',
        'user.email=essai@exemple.invalid',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'un'
    );
    git(
        '-C',
        main,
        'worktree',
        'add',
        '-q',
        '--detach',
        path.join(desk, 'nouvelle-aurora-f4')
    );
    fs.mkdirSync(path.join(desk, 'aurora-taches', 'en-cours'), {
        recursive: true,
    });
    git(
        '-C',
        main,
        'worktree',
        'add',
        '-q',
        '--detach',
        path.join(
            desk,
            'aurora-taches',
            'en-cours',
            'nouvelle-aurora-f4-tstalk'
        )
    );
    git('clone', '-q', main, path.join(desk, 'nouvelle-aurora-lecture'));
    fs.mkdirSync(path.join(top, 'ailleurs', 'copie'), { recursive: true });
});

test.after(() => {
    fs.rmSync(top, { recursive: true, force: true });
});

const both = (root, extra) => [fromSh(root, extra), fromCjs(root, extra)];

test('a task folder in aurora-taches/en-cours: the main folder whose .git it shares (it named en-cours/nouvelle-aurora)', () => {
    const root = path.join(
        desk,
        'aurora-taches',
        'en-cours',
        'nouvelle-aurora-f4-tstalk'
    );
    assert.deepEqual(both(root), [norm(main), norm(main)]);
});

test('a copy beside the main folder (nouvelle-aurora-f4): the main folder, as before', () => {
    assert.deepEqual(both(path.join(desk, 'nouvelle-aurora-f4')), [
        norm(main),
        norm(main),
    ]);
});

test('the main folder itself: itself', () => {
    assert.deepEqual(both(main), [norm(main), norm(main)]);
});

test('a clone of its own beside the main folder: the main folder beside it, as before (not the clone)', () => {
    assert.deepEqual(both(path.join(desk, 'nouvelle-aurora-lecture')), [
        norm(main),
        norm(main),
    ]);
});

test('no git at all: the folder beside, as before', () => {
    const want = norm(path.join(top, 'ailleurs', 'nouvelle-aurora'));
    assert.deepEqual(both(path.join(top, 'ailleurs', 'copie')), [want, want]);
});

test('AURORA_MAIN wins, from anywhere', () => {
    const other = path.join(top, 'ailleurs');
    const root = path.join(
        desk,
        'aurora-taches',
        'en-cours',
        'nouvelle-aurora-f4-tstalk'
    );
    assert.deepEqual(both(root, { AURORA_MAIN: other }), [
        norm(other),
        norm(other),
    ]);
});

// The rule lives in the two helpers only: a bench that writes its own `dirname "$ROOT"/nouvelle-aurora` again breaks from a task
// folder again. Every script here that names the main folder goes through them.
test('no bench keeps the old rule; each one that sets MAIN asks main-folder', () => {
    const old = [];
    const without = [];
    for (const f of fs.readdirSync(__dirname)) {
        if (!/\.(sh|cjs|mjs|mts)$/u.test(f) || /^main-folder\./u.test(f))
            continue;
        const text = fs.readFileSync(path.join(__dirname, f), 'utf8');
        if (
            /dirname "\$ROOT"\)\/nouvelle-aurora|path\.dirname\(ROOT\), 'nouvelle-aurora'/u.test(
                text
            )
        ) {
            old.push(f);
        }
        if (
            /^MAIN=/mu.test(text) &&
            !/aurora_main_folder "\$ROOT"/u.test(text)
        ) {
            without.push(f);
        }
        if (/^const MAIN\b/mu.test(text) && !/mainFolder\(ROOT\)/u.test(text)) {
            without.push(f);
        }
    }
    assert.deepEqual({ old, without }, { old: [], without: [] });
});
