const fs = require('fs');
const path = require('path');
const { addHints, removeHints } = require('./startup-code-hints.cjs');

// 5-LANCEMENT-CODE-GARDE-F4: V8 compiled the 4,335 functions of the launch one
// by one on the page's thread (about 100 ms, trace of 23 Dec 2026). Each file of
// the screens now says first which of its functions the launch calls
// (startup-code-hints.cjs), so V8 compiles them in the background while it loads.
// 5-LECTEUR-1RE-FOIS-CODE-COMPILE-F7: and those each screen calls the first time
// it opens. The first film, sheet or page of the evening compiled its own under
// the click, which waited for it.
// Only the files inside app.asar carry it: electron-after-pack.cjs gives
// dist/apps/web back as nx built it.

/** What the window loads from file://. */
const SCREEN_CODE = /^(main|chunk|polyfills)-[\w-]+\.js$/;
const WEB_DIR = path.join(__dirname, '..', '..', 'dist', 'apps', 'web');
/** The launch's, then those of the first time each screen opens. */
const LISTS = ['startup-functions.txt', 'first-use-functions.txt'];
/** Under it the code moved too far from a list: its screens gain less. */
const FRESH_SHARE = 0.8;

/** The fingerprints of each list. */
function readLists() {
    return LISTS.map(
        (name) =>
            new Set(
                fs
                    .readFileSync(path.join(__dirname, name), 'utf8')
                    .split(/\r?\n/)
                    .filter((line) => line && !line.startsWith('#'))
            )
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

/** Each file with its functions first; how much of each list the build holds. */
function hintScreens(webDir = WEB_DIR, lists = readLists()) {
    const fingerprints = new Set(lists.flatMap((list) => [...list]));
    const found = new Set();
    let functions = 0;
    const files = rewriteScreens(webDir, (code) => {
        const hinted = addHints(code, fingerprints);
        functions += hinted.matched.length;
        for (const fingerprint of hinted.matched) found.add(fingerprint);
        return hinted.code;
    });
    const shareOf = (list) =>
        [...list].filter((one) => found.has(one)).length / list.size;
    return { files, functions, shares: lists.map(shareOf) };
}

const restoreScreens = (webDir = WEB_DIR) =>
    rewriteScreens(webDir, removeHints);

async function beforePackHook() {
    const { files, functions, shares } = hintScreens();
    const percents = shares.map((share) => Math.round(share * 100));
    console.log(
        `  - screen code: ${functions} functions named in ${files} files, ${percents.join(' and ')} % of the lists found`
    );
    for (const [at, name] of LISTS.entries())
        if (shares[at] < FRESH_SHARE)
            console.warn(
                `  - screen code: only ${percents[at]} % of tools/packaging/${name} is in this build, measure it again`
            );
}

module.exports = beforePackHook;
module.exports.hintScreens = hintScreens;
module.exports.readLists = readLists;
module.exports.restoreScreens = restoreScreens;
