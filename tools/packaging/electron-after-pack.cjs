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

function log(message) {
    console.log(`  - ${message}`);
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
module.exports.ensureSnapGraphicsContentMount = ensureSnapGraphicsContentMount;
module.exports.getResourceDir = getResourceDir;
module.exports.resolveLinuxTargetNames = resolveLinuxTargetNames;
