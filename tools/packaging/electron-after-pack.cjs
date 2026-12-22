const linuxAfterPack = require('./linux-after-pack.cjs');
const fs = require('fs');
const path = require('path');

// C318 c (3b3b2b): the embedded MPV player and its runtime left Aurora. No
// package carries an electron-backend/native folder any more — no addon, no
// runtime, no "unavailable" marker — on any platform, Linux included.
const EMBEDDED_MPV_NATIVE_DIR = path.join(
    'app.asar.unpacked',
    'electron-backend',
    'native'
);

// Electron's security checklist (« Use Electron Fuses ») against Aurora's
// Windows package, which flipped none (3R-ELECTRON-FUSES-SENDSYNC-F5, 12 Dec
// 2026): the shipped Aurora.exe ran as plain Node under ELECTRON_RUN_AS_NODE,
// took code from NODE_OPTIONS, loaded an app folder put beside its app.asar,
// and never checked app.asar against the hash electron-builder writes into
// the exe (ElectronFramework, addWinAsarIntegrity). Nothing in Aurora needs
// them: its server runs through utilityProcess.fork, not a fork of the exe.
// Windows only: a Linux package may swap its executable for a loader script
// (linux-after-pack.cjs), and macOS is not Aurora's; electron-builder's own
// `electronFuses` would flip every platform. Kept on: --inspect (the case
// checks drive the exe's main process through it) and the file:// privileges
// (the app is served from file://). Cookie encryption stays off: turning it
// back off later corrupts the cookie store.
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

function resolveLinuxTargetNames(params) {
    if (params.electronPlatformName !== 'linux') {
        return null;
    }

    const targetNames = [];
    for (const target of params.targets ?? []) {
        const targetName = String(target?.name ?? '')
            .trim()
            .toLowerCase();
        if (!targetName) {
            throw new Error(
                'Linux Electron Builder targets must expose a non-empty name.'
            );
        }
        if (targetNames.includes(targetName)) {
            throw new Error(
                `Linux Electron Builder target "${targetName}" is duplicated.`
            );
        }
        targetNames.push(targetName);
    }
    if (targetNames.length === 0) {
        throw new Error(
            'Linux Electron Builder must provide at least one packaging target.'
        );
    }
    return targetNames;
}

function ensureSnapGraphicsContentMount(appOutDir, targetNames) {
    if (!targetNames.includes('snap')) {
        return null;
    }

    const mountPath = path.join(appOutDir, 'graphics');
    if (!fs.existsSync(mountPath)) {
        fs.mkdirSync(mountPath, { mode: 0o755 });
    }
    const stat = fs.lstatSync(mountPath);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
        throw new Error(
            `Snap graphics content mount must be a real empty directory: ${mountPath}`
        );
    }
    if (fs.readdirSync(mountPath).length > 0) {
        throw new Error(
            `Snap graphics content mount directory must be empty: ${mountPath}`
        );
    }
    fs.chmodSync(mountPath, 0o755);
    return mountPath;
}

// A native folder in a package can only come from a stale local build or a
// packaging rule that came back: fail the build rather than ship it.
function assertNoEmbeddedMpvNativeFolder(resourceDir) {
    const nativeDir = path.join(resourceDir, EMBEDDED_MPV_NATIVE_DIR);
    let present = false;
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

async function afterPackHook(params) {
    const linuxTargetNames = resolveLinuxTargetNames(params);

    await linuxAfterPack(params, {
        targetNames: linuxTargetNames ?? undefined,
    });
    if (linuxTargetNames) {
        const graphicsMountPath = ensureSnapGraphicsContentMount(
            params.appOutDir,
            linuxTargetNames
        );
        if (graphicsMountPath) {
            log(
                `prepared empty Snap graphics content mount at ${graphicsMountPath}`
            );
        }
    }

    assertNoEmbeddedMpvNativeFolder(getResourceDir(params));
    await flipWindowsFuses(params);
}

function getResourceDir(params) {
    if (params.electronPlatformName !== 'darwin') {
        return path.join(params.appOutDir, 'resources');
    }

    const appPath = params.appOutDir.endsWith('.app')
        ? params.appOutDir
        : fs
              .readdirSync(params.appOutDir)
              .find((entry) => entry.endsWith('.app'));

    return appPath
        ? path.join(
              params.appOutDir.endsWith('.app')
                  ? params.appOutDir
                  : path.join(params.appOutDir, appPath),
              'Contents',
              'Resources'
          )
        : params.appOutDir;
}

module.exports = afterPackHook;
module.exports.WINDOWS_FUSES = WINDOWS_FUSES;
module.exports.flipWindowsFuses = flipWindowsFuses;
module.exports.ensureSnapGraphicsContentMount = ensureSnapGraphicsContentMount;
module.exports.getResourceDir = getResourceDir;
module.exports.resolveLinuxTargetNames = resolveLinuxTargetNames;
