// The main `nouvelle-aurora` folder for a speed bench run in node or Electron — main-folder.sh's rule, the same answers (its comment
// says why: the old `path.join(path.dirname(ROOT), 'nouvelle-aurora')` named a folder that does not exist from a task folder).
// In order: AURORA_MAIN when set; else the folder whose `.git` this copy shares (a worktree of the main folder); else — no git, or
// a clone of its own — the main folder beside this copy. Window 4, 16 Dec 2026. Test: node --test tools/aurora-speed/main-folder.test.cjs
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function same(a, b) {
    try {
        return (
            fs.realpathSync(a).toLowerCase() ===
            fs.realpathSync(b).toLowerCase()
        );
    } catch {
        return false;
    }
}

/** @param {string} root this copy's root; @param {NodeJS.ProcessEnv} [env] */
function mainFolder(root, env = process.env) {
    if (env.AURORA_MAIN) return env.AURORA_MAIN;
    const git = spawnSync(
        'git',
        ['-C', root, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
        { encoding: 'utf8', windowsHide: true }
    );
    const common = git.status === 0 ? git.stdout.trim() : '';
    let main = /[\\/]\.git$/u.test(common) ? path.dirname(common) : '';
    if (!main || same(main, root)) {
        main = path.join(path.dirname(root), 'nouvelle-aurora');
    }
    return path.resolve(main);
}

module.exports = { mainFolder };
