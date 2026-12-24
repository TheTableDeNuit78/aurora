const fs = require('fs');
const path = require('path');
const { addHints, removeHints } = require('./startup-code-hints.cjs');

// 5-LANCEMENT-CODE-GARDE-F4: V8 compiled the 4,335 functions of the launch one
// by one on the page's thread (about 100 ms, trace of 23 Dec 2026). Each file of
// the screens now says first which of its functions the launch calls
// (startup-code-hints.cjs), so V8 compiles them in the background while it loads.
// Only the files inside app.asar carry it: electron-after-pack.cjs gives
// dist/apps/web back as nx built it.

/** What the window loads from file://. */
const SCREEN_CODE = /^(main|chunk|polyfills)-[\w-]+\.js$/;
const WEB_DIR = path.join(__dirname, '..', '..', 'dist', 'apps', 'web');
const STARTUP_FUNCTIONS = path.join(__dirname, 'startup-functions.txt');
/** Under it the code moved too far from the list: the launch gains less. */
const FRESH_SHARE = 0.8;

/** The fingerprints of the functions the launch calls. */
function readStartupFunctions(file = STARTUP_FUNCTIONS) {
    return new Set(
        fs
            .readFileSync(file, 'utf8')
            .split(/\r?\n/)
            .filter((line) => line && !line.startsWith('#'))
    );
}

/** Rewrites the screens' files that `change` changes; their number. */
function rewriteScreens(webDir, change) {
    let changed = 0;
    const names = fs.existsSync(webDir) ? fs.readdirSync(webDir) : [];
    for (const name of names.filter((name) => SCREEN_CODE.test(name))) {
        const file = path.join(webDir, name);
        const before = fs.readFileSync(file, 'utf8');
        const after = change(before);
        if (after === before) continue;
        fs.writeFileSync(file, after);
        changed++;
    }
    return changed;
}

/** Each file with its list first; how much of the list the build still holds. */
function hintScreens(webDir = WEB_DIR, fingerprints = readStartupFunctions()) {
    const found = new Set();
    let functions = 0;
    const files = rewriteScreens(webDir, (code) => {
        const hinted = addHints(code, fingerprints);
        functions += hinted.matched.length;
        for (const fingerprint of hinted.matched) found.add(fingerprint);
        return hinted.code;
    });
    return { files, functions, share: found.size / fingerprints.size };
}

const restoreScreens = (webDir = WEB_DIR) =>
    rewriteScreens(webDir, removeHints);

async function beforePackHook() {
    const { files, functions, share } = hintScreens();
    const percent = Math.round(share * 100);
    console.log(
        `  - startup code: ${functions} functions named in ${files} files, ${percent} % of the list found`
    );
    if (share < FRESH_SHARE)
        console.warn(
            `  - startup code: only ${percent} % of tools/packaging/startup-functions.txt is in this build, measure it again`
        );
}

module.exports = beforePackHook;
module.exports.hintScreens = hintScreens;
module.exports.readStartupFunctions = readStartupFunctions;
module.exports.restoreScreens = restoreScreens;
