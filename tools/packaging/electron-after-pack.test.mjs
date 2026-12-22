import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// 3R-ELECTRON-FUSES-SENDSYNC-F5: the Windows package flips Electron's fuses
// from afterPack. These checks run electron-builder's own fuse code and
// @electron/fuses against the fuse wire of the Electron Aurora ships, so a
// fuse the wire cannot hold, or a flip that stops happening, fails here.
const require = createRequire(import.meta.url);
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const afterPack = require('./electron-after-pack.cjs');
const { WINDOWS_FUSES, flipWindowsFuses } = afterPack;

const requireFromBuilder = createRequire(require.resolve('electron-builder'));
const { PlatformPackager } = requireFromBuilder('app-builder-lib');
const requireFromLib = createRequire(
    requireFromBuilder.resolve('app-builder-lib')
);
const { getCurrentFuseWire, FuseV1Options } = requireFromLib('@electron/fuses');
const { SENTINEL, FuseState } = requireFromLib(
    '@electron/fuses/dist/constants'
);

// Only the sentinel and the fuse wire of the real binary: a 2 kB stand-in
// instead of a 230 MB copy, with the very bytes flipFuses reads and writes.
let realWirePromise;
function realElectronFuseWire() {
    realWirePromise ??= fs.readFile(require('electron')).then((binary) => {
        const at = binary.indexOf(SENTINEL);
        assert.notEqual(at, -1, 'the Electron binary carries no fuse wire');
        const wireLength = binary[at + SENTINEL.length + 1];
        return Buffer.from(
            binary.subarray(at, at + SENTINEL.length + 2 + wireLength)
        );
    });
    return realWirePromise;
}

function windowsPackager() {
    return {
        appInfo: { productFilename: 'Aurora' },
        generateFuseConfig: PlatformPackager.prototype.generateFuseConfig,
        addElectronFuses: PlatformPackager.prototype.addElectronFuses,
    };
}

async function createWindowsPackage() {
    const appOutDir = await fs.mkdtemp(
        path.join(os.tmpdir(), 'aurora-after-pack-fuses-')
    );
    await fs.mkdir(path.join(appOutDir, 'resources'), { recursive: true });
    const exePath = path.join(appOutDir, 'Aurora.exe');
    const padding = Buffer.alloc(1024, 0x5a);
    const exe = Buffer.concat([padding, await realElectronFuseWire(), padding]);
    await fs.writeFile(exePath, exe);
    return { appOutDir, exePath, exe };
}

test('the Windows package keeps the reviewed fuse set', async () => {
    assert.ok(Object.isFrozen(WINDOWS_FUSES));
    assert.deepEqual(WINDOWS_FUSES, {
        runAsNode: false,
        enableNodeOptionsEnvironmentVariable: false,
        enableNodeCliInspectArguments: true,
        enableEmbeddedAsarIntegrityValidation: true,
        onlyLoadAppFromAsar: true,
        grantFileProtocolExtraPrivileges: true,
    });

    // electron-builder's own `electronFuses` would flip Linux too, whose
    // package swaps its executable for a loader script.
    const builderConfig = JSON.parse(
        await fs.readFile(
            path.join(currentDir, '..', '..', 'electron-builder.json'),
            'utf8'
        )
    );
    assert.equal('electronFuses' in builderConfig, false);
    assert.equal(
        builderConfig.afterPack,
        './tools/packaging/electron-after-pack.cjs'
    );
});

test('afterPack flips the fuses of Aurora.exe that Aurora does not use', async () => {
    const { appOutDir, exePath, exe } = await createWindowsPackage();

    try {
        const before = await getCurrentFuseWire(exePath);
        // Electron's defaults, so the flip below changes real bytes.
        assert.equal(before[FuseV1Options.RunAsNode], FuseState.ENABLE);
        assert.equal(
            before[FuseV1Options.EnableNodeOptionsEnvironmentVariable],
            FuseState.ENABLE
        );
        assert.equal(
            before[FuseV1Options.EnableEmbeddedAsarIntegrityValidation],
            FuseState.DISABLE
        );
        assert.equal(
            before[FuseV1Options.OnlyLoadAppFromAsar],
            FuseState.DISABLE
        );

        await afterPack({
            electronPlatformName: 'win32',
            appOutDir,
            arch: 1,
            targets: [],
            packager: windowsPackager(),
        });

        const after = await getCurrentFuseWire(exePath);
        assert.deepEqual(
            {
                runAsNode: after[FuseV1Options.RunAsNode],
                nodeOptions:
                    after[FuseV1Options.EnableNodeOptionsEnvironmentVariable],
                inspect: after[FuseV1Options.EnableNodeCliInspectArguments],
                asarIntegrity:
                    after[FuseV1Options.EnableEmbeddedAsarIntegrityValidation],
                onlyAsar: after[FuseV1Options.OnlyLoadAppFromAsar],
                fileProtocol:
                    after[FuseV1Options.GrantFileProtocolExtraPrivileges],
            },
            {
                runAsNode: FuseState.DISABLE,
                nodeOptions: FuseState.DISABLE,
                inspect: FuseState.ENABLE,
                asarIntegrity: FuseState.ENABLE,
                onlyAsar: FuseState.ENABLE,
                fileProtocol: FuseState.ENABLE,
            }
        );
        // Cookie encryption cannot be turned back off without corrupting
        // the cookie store: it keeps Electron's state.
        assert.equal(
            after[FuseV1Options.EnableCookieEncryption],
            before[FuseV1Options.EnableCookieEncryption]
        );
        assert.equal(
            after[FuseV1Options.LoadBrowserProcessSpecificV8Snapshot],
            before[FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]
        );

        // Nothing but the fuse wire moved.
        const flipped = await fs.readFile(exePath);
        assert.equal(flipped.length, exe.length);
        const wireStart = 1024 + SENTINEL.length + 2;
        const wireLength = exe[1024 + SENTINEL.length + 1];
        for (let i = 0; i < exe.length; i++) {
            if (i < wireStart || i >= wireStart + wireLength) {
                assert.equal(flipped[i], exe[i], `byte ${i} moved`);
            }
        }
    } finally {
        await fs.rm(appOutDir, { recursive: true, force: true });
    }
});

test('Linux and macOS packages keep their fuses', async () => {
    for (const platform of ['linux', 'darwin']) {
        const calls = [];
        const flipped = await flipWindowsFuses({
            electronPlatformName: platform,
            appOutDir: os.tmpdir(),
            packager: {
                generateFuseConfig: async () => calls.push('generate'),
                addElectronFuses: async () => calls.push('add'),
            },
        });
        assert.equal(flipped, false, `${platform} must not be flipped`);
        assert.deepEqual(calls, [], `${platform} must not reach the fuses`);
    }
});
