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

const SQLITE_DIR = path.join(
    'resources',
    'app.asar.unpacked',
    'node_modules',
    'better-sqlite3'
);
const FFMPEG_DIR = path.join(
    'resources',
    'app.asar.unpacked',
    'node_modules',
    'ffmpeg-static'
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
    const engines = path.join(appOutDir, SQLITE_DIR, 'prebuilds');
    await fs.mkdir(engines, { recursive: true });
    await fs.writeFile(path.join(engines, 'win32-x64.node'), 'engine');
    await fs.mkdir(path.join(appOutDir, FFMPEG_DIR), { recursive: true });
    await fs.writeFile(
        path.join(appOutDir, FFMPEG_DIR, 'ffmpeg.exe'),
        'ffmpeg'
    );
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

    // One place flips them, afterPack: electron-builder's own
    // `electronFuses` stays unset.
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

// 3R-EXE-MOTEURS-SQLITE-AUTRES-SYSTEMES-F5: the package carried the seven
// engines of better-sqlite3 for other systems and the C sources of SQLite.
test('afterPack refuses a package whose SQLite engine is not the one of Windows, alone', async () => {
    const pack = async (change) => {
        const { appOutDir } = await createWindowsPackage();
        const calls = [];
        try {
            await change(path.join(appOutDir, SQLITE_DIR));
            await afterPack({
                electronPlatformName: 'win32',
                appOutDir,
                arch: 1,
                targets: [],
                packager: {
                    generateFuseConfig: async () => calls.push('generate'),
                    addElectronFuses: async () => calls.push('add'),
                },
            });
        } finally {
            await fs.rm(appOutDir, { recursive: true, force: true });
        }
        return calls;
    };
    const add =
        (...file) =>
        async (sqlite) => {
            const at = path.join(sqlite, ...file);
            await fs.mkdir(path.dirname(at), { recursive: true });
            await fs.writeFile(at, 'x');
        };

    assert.deepEqual(await pack(async () => undefined), ['generate', 'add']);
    await assert.rejects(
        pack(add('prebuilds', 'linux-x64.node')),
        /found: linux-x64\.node, win32-x64\.node/
    );
    await assert.rejects(
        pack((sqlite) =>
            fs.rm(path.join(sqlite, 'prebuilds', 'win32-x64.node'))
        ),
        /found: none/
    );
    await assert.rejects(
        pack(add('deps', 'sqlite3', 'sqlite3.c')),
        /C sources of SQLite \(deps\)/
    );
    await assert.rejects(
        pack(add('src', 'better_sqlite3.cpp')),
        /C sources of SQLite \(src\)/
    );
});

// 3R-FFMPEG-6-1-1-AUTRE-SOURCE-F5: an install without scripts leaves the
// folder of ffmpeg-static without its program, and Aurora stays silent on it.
test('afterPack refuses a package without the ffmpeg of the sound relay', async () => {
    const { appOutDir } = await createWindowsPackage();
    try {
        await fs.rm(path.join(appOutDir, FFMPEG_DIR, 'ffmpeg.exe'));
        await fs.writeFile(path.join(appOutDir, FFMPEG_DIR, 'install.js'), '');
        await assert.rejects(
            afterPack({
                electronPlatformName: 'win32',
                appOutDir,
                arch: 1,
                targets: [],
                packager: windowsPackager(),
            }),
            /must carry the ffmpeg of the sound relay, .*ffmpeg-static[\\/]ffmpeg\.exe/
        );
    } finally {
        await fs.rm(appOutDir, { recursive: true, force: true });
    }
});

// The packages only the screens use stay out of the package (« files » in
// electron-builder.json): one left out too many stops Aurora at launch.
test('afterPack refuses a package without a module its main process loads', async () => {
    const { createPackage } = await import('@electron/asar');
    const pack = async (files) => {
        const { appOutDir } = await createWindowsPackage();
        const app = path.join(appOutDir, 'app');
        try {
            for (const [file, text] of Object.entries(files)) {
                const at = path.join(app, file);
                await fs.mkdir(path.dirname(at), { recursive: true });
                await fs.writeFile(at, text);
            }
            await createPackage(
                app,
                path.join(appOutDir, 'resources', 'app.asar')
            );
            await afterPack({
                electronPlatformName: 'win32',
                appOutDir,
                arch: 1,
                targets: [],
                packager: windowsPackager(),
            });
        } finally {
            await fs.rm(appOutDir, { recursive: true, force: true });
        }
    };
    const main = { 'electron-backend/main.app.js': 'require("axios")' };
    const axios = {
        'node_modules/axios/package.json':
            '{"dependencies":{"follow-redirects":"1"}}',
    };
    const redirects = { 'node_modules/follow-redirects/package.json': '{}' };

    await pack({ ...main, ...axios, ...redirects });
    await assert.rejects(
        pack({ ...main, ...redirects }),
        /misses what Aurora loads: axios \(\/electron-backend\/main\.app\.js\)/
    );
    await assert.rejects(
        pack({ ...main, ...axios }),
        /misses what Aurora loads: follow-redirects \(\/node_modules\/axios\)/
    );
    // An archive laid out another way must not pass unread.
    await assert.rejects(
        pack({ ...axios, ...redirects }),
        /No main-process bundle found/
    );
});

test('a package that is not for Windows never reaches the fuses', async () => {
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
