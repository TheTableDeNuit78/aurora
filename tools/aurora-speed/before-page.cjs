// The launch before its page (window 1, 24 Dec 2026, 5-LANCEMENT-AVANT-LA-PAGE-SANS-CHIFFRE-F1). Every launch time of measure.cjs starts at
// the page's origin, so whatever the main process waits for before opening its page never showed: the clean-up of 085e51b911 (38 to 42 ms)
// or the phone's server of ed074c3afe could come back under every ceiling. Chromium writes `DevToolsActivePort` in the profile when its
// debugging port opens — Electron is ready, the window not made yet —, and pass.sh takes the previous one away before each launch: from
// that file's time to the page's origin lies what those two held. Nothing is added to the app nor to the gestures.
// Before that port, the program reads and runs its own code: nothing above sees it (window 4, 25 Dec 2026,
// 5-LANCEMENT-AVANT-ELECTRON-SANS-CHIFFRE-F4: 61 ms with or without 130 ms of packages read too early). Its start is the one Windows keeps
// for the exe's first process, asked once the pass is over: a PowerShell takes about half a second, that no tour must carry.
// Its test: node --test tools/aurora-speed/pass.test.cjs (« the time before the page »)
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { mainFolder } = require('./main-folder.cjs');

/** Over a minute, the file is another launch's. */
const MAX_MS = 60_000;

/** The file Chromium writes in the profile this pass opened (pass.sh's `PROFIL`); null when pass.sh did not launch the exe. */
function portFile(env = process.env) {
    if (!env.SPEED_WINDOW) return null;
    return path.join(
        mainFolder(path.join(__dirname, '..', '..'), env),
        '.aurora',
        `profil-mesure-speed-${env.SPEED_WINDOW}`,
        'user-data',
        'DevToolsActivePort'
    );
}

/** The ms from one time to another; null when one is missing, or when they are not of the same launch. */
function elapsed(from, to) {
    if (typeof from !== 'number' || typeof to !== 'number') return null;
    const ms = Math.round(to - from);
    return ms >= 0 && ms <= MAX_MS ? ms : null;
}

/**
 * The ms between the debugging port opened and the page's origin (`performance.timeOrigin`). Null when one of them is missing or when
 * the file is another launch's: a ceiling then says « rien mesuré », never a made-up time.
 */
function beforePage(origin, file) {
    let written = null;
    try {
        if (file) written = fs.statSync(file).mtimeMs;
    } catch {
        // No file: the port was not asked, or this is another profile.
    }
    return elapsed(written, origin);
}

/** When the exe was started, its first process's own start (ms since 1970); null when Windows does not say. */
function programStart(name = 'Aurora') {
    const asked = `(Get-Process -Name '${name}' | Sort-Object StartTime | Select-Object -First 1).StartTime.ToUniversalTime().ToString('o')`;
    const said = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', asked],
        { encoding: 'utf8', timeout: 20_000, windowsHide: true }
    );
    const started = Date.parse(String(said.stdout).trim());
    return Number.isFinite(started) ? started : null;
}

/** The ms between the program started and the page's origin. Null, never a made-up time, as above. */
function fromProgram(origin, started) {
    return elapsed(started, origin);
}

module.exports = { beforePage, fromProgram, portFile, programStart };
