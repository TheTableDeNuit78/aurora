const fs = require('fs');
const path = require('path');
const { restoreScreens } = require('./electron-before-pack.cjs');

// C318 c (3b3b2b): the embedded MPV player and its runtime left Aurora. No
// package carries an electron-backend/native folder any more — no addon, no
// runtime, no "unavailable" marker.
const EMBEDDED_MPV_NATIVE_DIR = path.join(
    'app.asar.unpacked',
    'electron-backend',
    'native'
);

// better-sqlite3 comes with one prebuilt engine per system and the C sources
// of SQLite, and the app loads one file of it (lib/binding.js): the package
// carried 14.9 MB of engines for other systems and 10.4 MB of sources
// (measured in win-unpacked, 18 Dec 2026). electron-builder.json leaves them
// out (« files »).
const SQLITE_DIR = path.join(
    'app.asar.unpacked',
    'node_modules',
    'better-sqlite3'
);
const SQLITE_ENGINE = 'win32-x64.node';

// The sound relay's ffmpeg (audio-relay-binary.ts looks for it there). Only
// the install step of ffmpeg-static lays it: after an install without scripts
// the folder is there and the program is not, and Aurora says nothing — it
// plays the films in AC-3 or DTS without a sound (3R-FFMPEG-6-1-1-AUTRE-SOURCE-F5).
const FFMPEG = path.join(
    'app.asar.unpacked',
    'node_modules',
    'ffmpeg-static',
    'ffmpeg.exe'
);

// Electron's security checklist (« Use Electron Fuses ») against Aurora's
// Windows package, which flipped none (3R-ELECTRON-FUSES-SENDSYNC-F5, 12 Dec
// 2026): the shipped Aurora.exe ran as plain Node under ELECTRON_RUN_AS_NODE,
// took code from NODE_OPTIONS, loaded an app folder put beside its app.asar,
// and never checked app.asar against the hash electron-builder writes into
// the exe (ElectronFramework, addWinAsarIntegrity). Nothing in Aurora needs
// them: its server runs through utilityProcess.fork, not a fork of the exe.
// Aurora is built for Windows only (C571, 18 Dec 2026). Kept on: --inspect
// (the case checks drive the exe's main process through it) and the file://
// privileges (the app is served from file://). Cookie encryption stays off:
// turning it back off later corrupts the cookie store.
const WINDOWS_FUSES = Object.freeze({
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: true,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: true,
});

function log(message) {
    console.log(`  - ${message}`);
}

// electron-builder's documented way to flip fuses from afterPack: before the
// package is signed (doSignAfterPack runs after this hook).
async function flipWindowsFuses(params) {
    if (params.electronPlatformName !== 'win32') {
        return false;
    }
    const fuses = await params.packager.generateFuseConfig(WINDOWS_FUSES);
    await params.packager.addElectronFuses(params, fuses);
    log('flipped the Windows Electron fuses');
    return true;
}

// A native folder in a package can only come from a stale local build or a
// packaging rule that came back: fail the build rather than ship it.
function assertNoEmbeddedMpvNativeFolder(resourceDir) {
    const nativeDir = path.join(resourceDir, EMBEDDED_MPV_NATIVE_DIR);
    let present;
    try {
        fs.lstatSync(nativeDir);
        present = true;
    } catch {
        present = false;
    }
    if (present) {
        throw new Error(
            `The embedded MPV player left Aurora (C318 c): packages must not carry ${nativeDir}.`
        );
    }
}

// Without its engine Aurora cannot open its database; with another one or the
// sources, the filter no longer holds. Either way: no package.
function assertOnlyTheWindowsSqliteEngine(resourceDir) {
    const sqliteDir = path.join(resourceDir, SQLITE_DIR);
    const list = (folder) => {
        const at = path.join(sqliteDir, folder);
        return fs.existsSync(at) ? fs.readdirSync(at).sort() : [];
    };
    const engines = list('prebuilds');
    if (engines.length !== 1 || engines[0] !== SQLITE_ENGINE) {
        throw new Error(
            `The package must carry the SQLite engine ${SQLITE_ENGINE} and no other, in ${sqliteDir}; found: ${engines.join(', ') || 'none'}.`
        );
    }
    const sources = ['deps', 'src'].filter((folder) => list(folder).length > 0);
    if (sources.length > 0) {
        throw new Error(
            `The package must not carry the C sources of SQLite (${sources.join(', ')}) in ${sqliteDir}.`
        );
    }
}

function assertSoundRelayFfmpeg(resourceDir) {
    const ffmpeg = path.join(resourceDir, FFMPEG);
    if (!fs.existsSync(ffmpeg)) {
        throw new Error(
            `The package must carry the ffmpeg of the sound relay, ${ffmpeg}: run node node_modules/ffmpeg-static/install.js.`
        );
    }
}

// electron-builder.json leaves out the packages only the screens use: they are
// already inside web/ and hosted-pwa/ (72 packages of 126, 77.6 MB, measured in
// win-unpacked, 22 Dec 2026). Without one the main process loads, Aurora stops
// at launch: no package then.
async function assertNodePackages(resourceDir) {
    const asarPath = path.join(resourceDir, 'app.asar');
    // electron-builder refuses a package without its archive itself, right
    // after this hook (sanityCheckPackage).
    if (!fs.existsSync(asarPath)) {
        return;
    }
    const { inspectPackagedDependencyClosure, inspectRequiredPackages } =
        await import('./asar-dependency-closure.mjs');
    const { extractFile, listPackage } = require('@electron/asar');
    const io = { extractFile, listPackage };
    const { bundleCount, missing } = inspectRequiredPackages(asarPath, io);
    if (bundleCount === 0) {
        throw new Error(
            `No main-process bundle found in ${asarPath}: its packages cannot be checked.`
        );
    }
    missing.push(...inspectPackagedDependencyClosure(asarPath, io).missing);
    if (missing.length > 0) {
        const details = missing
            .map((entry) => `${entry.dependency} (${entry.requiredBy})`)
            .join(', ');
        throw new Error(
            `The package misses what Aurora loads: ${details}. Look at « files » in electron-builder.json.`
        );
    }
}

async function afterPackHook(params) {
    restoreScreens();
    assertNoEmbeddedMpvNativeFolder(getResourceDir(params));
    assertOnlyTheWindowsSqliteEngine(getResourceDir(params));
    assertSoundRelayFfmpeg(getResourceDir(params));
    await assertNodePackages(getResourceDir(params));
    await flipWindowsFuses(params);
}

function getResourceDir(params) {
    return path.join(params.appOutDir, 'resources');
}

module.exports = afterPackHook;
module.exports.WINDOWS_FUSES = WINDOWS_FUSES;
module.exports.flipWindowsFuses = flipWindowsFuses;
module.exports.getResourceDir = getResourceDir;
