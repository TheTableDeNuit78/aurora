// The launch before its page (window 1, 24 Dec 2026, 5-LANCEMENT-AVANT-LA-PAGE-SANS-CHIFFRE-F1). Every launch time of measure.cjs starts at
// the page's origin, so whatever the main process waits for before opening its page never showed: the clean-up of 085e51b911 (38 to 42 ms)
// or the phone's server of ed074c3afe could come back under every ceiling. Chromium writes `DevToolsActivePort` in the profile when its
// debugging port opens — Electron is ready, the window not made yet —, and pass.sh takes the previous one away before each launch: from
// that file's time to the page's origin lies what those two held. Nothing is added to the app nor to the gestures.
// Its test: node --test tools/aurora-speed/pass.test.cjs (« the time before the page »)
'use strict';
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
    if (written === null || typeof origin !== 'number') return null;
    const ms = Math.round(origin - written);
    return ms >= 0 && ms <= MAX_MS ? ms : null;
}

module.exports = { beforePage, portFile };
