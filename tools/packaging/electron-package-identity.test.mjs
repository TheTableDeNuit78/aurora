import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { packagedExecutableName } from './packaged-executable.mjs';

const currentDir = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const packageMetadata = JSON.parse(
    fs.readFileSync(join(currentDir, '..', '..', 'package.json'), 'utf8')
);
const buildAndMakeWorkflow = fs.readFileSync(
    join(currentDir, '..', '..', '.github', 'workflows', 'build-and-make.yaml'),
    'utf8'
);
const electronBuilderConfig = JSON.parse(
    fs.readFileSync(
        join(currentDir, '..', '..', 'electron-builder.json'),
        'utf8'
    )
);
const electronProjectConfig = JSON.parse(
    fs.readFileSync(
        join(
            currentDir,
            '..',
            '..',
            'apps',
            'electron-backend',
            'project.json'
        ),
        'utf8'
    )
);
const makerOptions = JSON.parse(
    fs.readFileSync(
        join(
            currentDir,
            '..',
            '..',
            'apps',
            'electron-backend',
            'src',
            'app',
            'options',
            'maker.options.json'
        ),
        'utf8'
    )
);
const generatedMetadataConfigPath =
    'apps/electron-backend/src/app/options/electron-builder.metadata.generated.json';
// A Windows checkout (core.autocrlf) has it in CRLF: the patterns below
// look for `\n}\n\n` (read in LF, as on Linux and macOS).
const packageLayoutVerifier = fs
    .readFileSync(
        join(currentDir, 'verify-electron-package-layout.mjs'),
        'utf8'
    )
    .replace(/\r\n/g, '\n');
const flatpakLauncherValidationSource = fs.readFileSync(
    join(currentDir, 'flatpak-launcher-validation.cjs'),
    'utf8'
);
const electronAfterPackSource = fs.readFileSync(
    join(currentDir, 'electron-after-pack.cjs'),
    'utf8'
);
const frameCopyFilesModulePath = join(
    currentDir,
    'embedded-mpv-frame-copy-files.cjs'
);
const { validatePackagedEmbeddedMpv } = require('./embedded-mpv-packaging.cjs');

function writeWindowsHelperFixture(helperPath, importedDllName) {
    const peOffset = 0x80;
    const optionalHeaderOffset = peOffset + 24;
    const optionalHeaderSize = 0xf0;
    const sectionTableOffset = optionalHeaderOffset + optionalHeaderSize;
    const importRva = 0x1000;
    const importRawOffset = 0x200;
    const importNameOffset = 0x30;
    const image = Buffer.alloc(0x400);

    image.write('MZ', 0, 'ascii');
    image.writeUInt32LE(peOffset, 0x3c);
    image.write('PE\0\0', peOffset, 'ascii');
    image.writeUInt16LE(0x8664, peOffset + 4);
    image.writeUInt16LE(1, peOffset + 6);
    image.writeUInt16LE(optionalHeaderSize, peOffset + 20);
    image.writeUInt16LE(0x20b, optionalHeaderOffset);
    image.writeUInt32LE(0x200, optionalHeaderOffset + 60);
    image.writeUInt32LE(16, optionalHeaderOffset + 108);
    image.writeUInt32LE(importRva, optionalHeaderOffset + 120);
    image.writeUInt32LE(40, optionalHeaderOffset + 124);
    image.write('.idata\0\0', sectionTableOffset, 'ascii');
    image.writeUInt32LE(0x200, sectionTableOffset + 8);
    image.writeUInt32LE(importRva, sectionTableOffset + 12);
    image.writeUInt32LE(0x200, sectionTableOffset + 16);
    image.writeUInt32LE(importRawOffset, sectionTableOffset + 20);
    image.writeUInt32LE(importRva + importNameOffset, importRawOffset + 12);
    image.write(`${importedDllName}\0`, importRawOffset + importNameOffset);
    fs.writeFileSync(helperPath, image);
}

test('Linux package identity does not expose the internal Electron backend project name', () => {
    assert.equal(electronBuilderConfig.productName, 'Aurora');
    assert.equal(electronBuilderConfig.extraMetadata?.name, 'iptvnator');
    assert.equal(electronBuilderConfig.extraMetadata?.productName, 'Aurora');
    assert.equal(electronBuilderConfig.linux?.executableName, 'iptvnator');
    assert.equal(electronBuilderConfig.extraMetadata?.desktopName, 'iptvnator');
    assert.ok(
        electronBuilderConfig.linux?.executableArgs?.includes(
            '--ozone-platform=x11'
        )
    );
});

test('Windows package identity is Aurora and updates the old Aurora app in place', () => {
    // Aurora replaces the old Aurora app (Hugo, 17 Nov 2026, C31 B). The NSIS
    // installer finds a previous installation by the GUID it derives from the
    // app id (NsisTarget: UUID.v5(appInfo.id, ...)), so Windows takes the old
    // app's id; with IPTVnator's it would replace an installed IPTVnator
    // instead. Linux keeps the top-level id: Flatpak names its metainfo and
    // launcher trust check after it.
    const builderRequire = createRequire(require.resolve('electron-builder'));
    const { AppInfo } = builderRequire('app-builder-lib/out/appInfo');
    const info = {
        config: electronBuilderConfig,
        metadata: {
            ...packageMetadata,
            ...electronBuilderConfig.extraMetadata,
        },
        framework: { defaultAppIdPrefix: 'com.electron.' },
    };
    const windows = new AppInfo(info, null, electronBuilderConfig.win);
    assert.equal(windows.id, 'com.hugo.aurora');
    assert.equal(windows.productName, 'Aurora');
    assert.equal(windows.productFilename, 'Aurora');

    const linux = new AppInfo(info, null, electronBuilderConfig.linux);
    assert.equal(linux.id, 'com.fourgray.iptvnator');
    assert.equal(
        electronBuilderConfig.flatpak.files[0][1],
        `/share/metainfo/${linux.id}.metainfo.xml`
    );
});

test("the Windows installer shows Hugo as publisher and leaves IPTVnator's file classes alone (C302)", async () => {
    // Measured on Hugo's PC on 3 Dec 2026 (an installer with another GUID,
    // everything restored after): Windows' « Applications » named 4gray,
    // IPTVnator's author, as Aurora's publisher (the old Aurora: « Hugo »);
    // and the file classes bore IPTVnator's names, « M3U Playlist »: the
    // uninstaller deletes its class keys whole (FileAssociation.nsh,
    // APP_UNASSOCIATE), so IPTVnator lost its .m3u files.
    const { buildElectronBuilderMetadata } =
        await import('./generate-electron-builder-metadata.mjs');
    const builderRequire = createRequire(require.resolve('electron-builder'));
    const { AppInfo } = builderRequire('app-builder-lib/out/appInfo');
    const libRequire = createRequire(
        builderRequire.resolve('app-builder-lib/out/appInfo')
    );
    const { UUID } = libRequire('builder-util-runtime');
    // What the packaging extends (maker.options.json): the generator writes
    // it from package.json before each make (generate-builder-metadata).
    const generated = buildElectronBuilderMetadata(
        packageMetadata,
        electronBuilderConfig
    );
    const windows = new AppInfo(
        {
            config: electronBuilderConfig,
            metadata: {
                ...packageMetadata,
                ...electronBuilderConfig.extraMetadata,
                ...generated.extraMetadata,
            },
            framework: { defaultAppIdPrefix: 'com.electron.' },
        },
        null,
        electronBuilderConfig.win
    );
    assert.equal(windows.companyName, 'Hugo');
    assert.equal(
        windows.copyright,
        `Copyright © ${new Date().getFullYear()} Hugo`
    );
    // Still the old Aurora's uninstall key (NsisTarget: UUID.v5 of the id in
    // electron-builder's namespace): the installer replaces it (C31 B).
    assert.equal(electronBuilderConfig.nsis.guid, undefined);
    assert.equal(
        UUID.v5(windows.id, UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3')),
        'cf77ccdb-19cd-57f9-a0c6-d3134ffc04a4'
    );
    for (const association of electronBuilderConfig.fileAssociations) {
        assert.notEqual(association.name, 'M3U Playlist');
        assert.notEqual(association.name, 'M3U8 Playlist');
        assert.match(association.name, /^Aurora /);
    }
    // The Linux packages keep their maintainer: an author without an e-mail
    // stops deb, rpm and pacman (FpmTarget: authorEmailIsMissed).
    assert.equal(
        electronBuilderConfig.linux.maintainer,
        '4gray <fourgray@proton.me>'
    );
});

test('uninstalling Aurora gives .m3u and .m3u8 back to the app that had them, never during an update', () => {
    // Measured on Hugo's PC on 3 Dec 2026 (an installer with another GUID,
    // everything restored after): electron-builder's APP_UNASSOCIATE only
    // deletes Aurora's class, so .m3u was left pointing at a class that no
    // longer existed, while IPTVnator's was still there. The real run of the
    // installer (install, update over it, uninstall) is the proof that it
    // works; this test keeps the script wired and makensis-safe.
    const include = electronBuilderConfig.nsis.include;
    assert.equal(include, 'tools/packaging/nsis/aurora-file-associations.nsh');
    const script = fs
        .readFileSync(join(currentDir, '..', '..', include), 'utf8')
        .replace(/\r\n/g, '\n');
    // makensis reads it without a byte order mark.
    // (Every code unit above 0x7f: the same check as "not ASCII", written
    // without a control character so the lint accepts it.)
    assert.doesNotMatch(script, /[\u0080-￿]/);
    const macro = (name) => {
        const found = script.match(
            new RegExp(`\\n!macro ${name}\\n([\\s\\S]*?)\\n!macroend`)
        );
        assert.ok(found, `macro ${name}`);
        return found[1];
    };
    const init = macro('customInit');
    const install = macro('customInstall');
    const uninstall = macro('customUnInstall');
    const keep = macro('auroraKeepPrevious EXT CLASS USER ALL');
    const giveBack = macro('auroraGiveBack EXT CLASS');
    // Each association of the installer, kept then given back by its class.
    const windowsAssociations = electronBuilderConfig.fileAssociations.map(
        ({ ext, name }) => ({ ext, name })
    );
    assert.deepEqual(windowsAssociations, [
        { ext: 'm3u', name: 'Aurora M3U Playlist' },
        { ext: 'm3u8', name: 'Aurora M3U8 Playlist' },
    ]);
    for (const { ext, name } of windowsAssociations) {
        assert.match(
            init,
            new RegExp(`HKCU "Software\\\\Classes\\\\\\.${ext}" ""`)
        );
        assert.match(
            init,
            new RegExp(`HKLM "Software\\\\Classes\\\\\\.${ext}" ""`)
        );
        assert.match(
            install,
            new RegExp(`auroraKeepPrevious "${ext}" "${name}" `)
        );
        assert.match(
            uninstall,
            new RegExp(`auroraGiveBack "${ext}" "${name}"`)
        );
    }
    // The class kept is the one before Aurora: an update finds Aurora's own.
    assert.match(keep, /\$installMode == "all"/);
    assert.match(keep, /\$\{if\} \$R9 != "\$\{CLASS\}"/);
    // Given back on a real uninstall only, and only while still Aurora's.
    assert.match(uninstall, /^\s*\$\{ifNot\} \$\{isUpdated\}/);
    assert.match(giveBack, /\$\{if\} \$R8 == "\$\{CLASS\}"/);
    assert.match(
        giveBack,
        /DeleteRegValue SHELL_CONTEXT "Software\\Classes\\\.\$\{EXT\}" "AuroraPrevious"/
    );
    // makensis runs with -WX: a variable the uninstaller never uses would stop
    // the build, so they exist only where the installer is compiled.
    assert.match(
        script,
        /!ifndef BUILD_UNINSTALLER\n(\s+Var auroraPrevious\w+\n){4}!endif/
    );
});

test('the packaged smoke launcher looks for the executable electron-builder builds (C31)', () => {
    // launch-packaged-electron.mjs looked for IPTVnator.exe and IPTVnator.app
    // after the product became « Aurora » (C31): it now asks
    // packagedExecutableName, checked here against app-builder-lib itself.
    const builderRequire = createRequire(require.resolve('electron-builder'));
    const { AppInfo } = builderRequire('app-builder-lib/out/appInfo');
    const info = {
        config: electronBuilderConfig,
        metadata: {
            ...packageMetadata,
            ...electronBuilderConfig.extraMetadata,
        },
        framework: { defaultAppIdPrefix: 'com.electron.' },
    };
    const windowsName = new AppInfo(info, null, electronBuilderConfig.win)
        .productFilename;
    const macName = new AppInfo(info, null, electronBuilderConfig.mac)
        .productFilename;

    assert.equal(
        packagedExecutableName(electronBuilderConfig, 'windows'),
        `${windowsName}.exe`
    );
    assert.equal(
        packagedExecutableName(electronBuilderConfig, 'windows'),
        'Aurora.exe'
    );
    assert.equal(
        packagedExecutableName(electronBuilderConfig, 'macos'),
        join(`${macName}.app`, 'Contents', 'MacOS', macName)
    );
    assert.equal(
        packagedExecutableName(electronBuilderConfig, 'linux'),
        'iptvnator'
    );
    assert.equal(
        packagedExecutableName(
            { productName: 'Aurora', win: { executableName: 'aurora-player' } },
            'windows'
        ),
        'aurora-player.exe'
    );
    assert.throws(
        () => packagedExecutableName(electronBuilderConfig, 'beos'),
        /Unknown platform/
    );
});

test('the packaged smoke launcher names no executable itself (C31)', () => {
    // Every executable name comes from packagedExecutableName: a name written
    // in the launcher is the IPTVnator.exe defect again at the next rename.
    const launcher = fs.readFileSync(
        join(currentDir, '..', 'testing', 'launch-packaged-electron.mjs'),
        'utf8'
    );

    assert.doesNotMatch(launcher, /IPTVnator|iptvnator|Aurora\.exe|\.app['"]/);
    assert.equal(
        launcher.match(/packagedExecutableName\(builderConfig, '(\w+)'\)/g)
            ?.length,
        3
    );
});

test('Windows installer is assisted and always installs into an Aurora folder', () => {
    // Without a previous install to reuse, a one-click per-user installer names
    // its folder after the package name, `iptvnator`: Programs\iptvnator is
    // the folder of an installed IPTVnator, which it would overwrite. The
    // assisted installer uses the product name (Hugo, 17 Nov 2026, C37 A).
    const builderRequire = createRequire(require.resolve('electron-builder'));
    const { AppInfo } = builderRequire('app-builder-lib/out/appInfo');
    const { getWindowsInstallationDirName } = builderRequire(
        'app-builder-lib/out/targets/targetUtil'
    );
    const info = {
        config: electronBuilderConfig,
        metadata: {
            ...packageMetadata,
            ...electronBuilderConfig.extraMetadata,
        },
        framework: { defaultAppIdPrefix: 'com.electron.' },
    };
    const windows = new AppInfo(info, null, electronBuilderConfig.win);
    const nsis = electronBuilderConfig.nsis;
    // As NsisTarget reads them (NsisTarget.js:143, :152, :171).
    const oneClick = nsis.oneClick !== false;
    const isPerMachine = nsis.perMachine === true;

    assert.equal(oneClick, false);
    assert.equal(isPerMachine, false);
    assert.equal(
        getWindowsInstallationDirName(windows, !oneClick || isPerMachine),
        'Aurora'
    );
    // The one-click shape this replaces would have aimed at IPTVnator's folder.
    assert.equal(
        getWindowsInstallationDirName(windows, false),
        packageMetadata.name
    );
    assert.equal(packageMetadata.name, 'iptvnator');
});

test('Windows installers are named after the product, Aurora (C31)', () => {
    // `${name}` is the package name, still « iptvnator » (extraMetadata.name):
    // the 17 Nov 2026 build wrote iptvnator-0.25.0-windows-*-setup.exe.
    const builderRequire = createRequire(require.resolve('electron-builder'));
    const { AppInfo } = builderRequire('app-builder-lib/out/appInfo');
    const { expandMacro } = builderRequire(
        'app-builder-lib/out/util/macroExpander'
    );
    const appInfo = new AppInfo(
        {
            config: electronBuilderConfig,
            metadata: {
                ...packageMetadata,
                ...electronBuilderConfig.extraMetadata,
            },
            framework: { defaultAppIdPrefix: 'com.electron.' },
        },
        null,
        electronBuilderConfig.win
    );

    for (const pattern of [
        electronBuilderConfig.win.artifactName,
        electronBuilderConfig.nsis.artifactName,
    ]) {
        assert.equal(
            expandMacro(pattern, 'x64', appInfo, { ext: 'exe' }),
            `Aurora-${packageMetadata.version}-windows-x64-setup.exe`
        );
    }
});

test('Windows targets only architectures better-sqlite3 ships a module for', () => {
    // Hugo's PC has no Visual Studio, so native modules are not rebuilt
    // (window 1's build of 17 Nov 2026, npmRebuild false): the app loads
    // better-sqlite3's prebuilt module, and 13.0.3 ships win32-x64 and
    // win32-arm64 only. An ia32 build could not open its database.
    const sqliteRoot = dirname(require.resolve('better-sqlite3/package.json'));
    const archs = electronBuilderConfig.win.target.flatMap(
        (target) => target.arch
    );

    assert.deepEqual(archs, ['x64']);
    for (const arch of archs) {
        assert.ok(
            fs.existsSync(join(sqliteRoot, 'prebuilds', `win32-${arch}.node`)),
            `better-sqlite3 has no prebuilt module for win32-${arch}`
        );
    }
});

test('AppImage desktop metadata supports AppManager without changing other Linux packages', async () => {
    // Exercise the installed builder: target-specific desktop fields must merge
    // with Linux defaults, and the builder must keep generating the version.
    const builderRequire = createRequire(require.resolve('electron-builder'));
    const { default: AppImageTarget } = builderRequire(
        'app-builder-lib/out/targets/appimage/AppImageTarget'
    );
    const { LinuxTargetHelper } = builderRequire(
        'app-builder-lib/out/targets/LinuxTargetHelper'
    );
    for (const version of [
        packageMetadata.version,
        '0.24.1',
        '0.25.0-beta.1',
    ]) {
        const config = structuredClone(electronBuilderConfig);
        const packager = {
            config,
            platformSpecificBuildOptions: config.linux,
            executableName: config.linux.executableName,
            fileAssociations: config.fileAssociations,
            info: { metadata: { ...packageMetadata, ...config.extraMetadata } },
            appInfo: {
                productName: config.productName,
                description: packageMetadata.description,
                buildVersion: version,
            },
        };
        const helper = new LinuxTargetHelper(packager);
        const target = new AppImageTarget(
            'AppImage',
            packager,
            helper,
            os.tmpdir()
        );
        const desktop = await target.desktopEntry.value;
        const fields = Object.fromEntries(
            desktop
                .split('\n')
                .filter((line) => line.includes('='))
                .map((line) => {
                    const separator = line.indexOf('=');
                    return [
                        line.slice(0, separator),
                        line.slice(separator + 1),
                    ];
                })
        );
        assert.equal(fields['X-AppImage-Name'], 'Aurora');
        assert.equal(fields['X-AppImage-Version'], version);
        assert.equal(
            fields['X-AppImage-Homepage'],
            'https://github.com/4gray/iptvnator'
        );
        assert.equal(
            fields['X-AppImage-UpdateURL'],
            'https://github.com/4gray/iptvnator'
        );
        assert.equal(fields.StartupWMClass, 'iptvnator');
        assert.equal(fields.Exec, 'AppRun --ozone-platform=x11 %U');
        assert.equal(
            fields.MimeType,
            'audio/x-mpegurl;application/vnd.apple.mpegurl;'
        );
        // A runner-wide architecture override would mislabel the ARM builds.
        assert.equal(fields['X-AppImage-Arch'], undefined);
        const otherDesktop = await helper.computeDesktopEntry(
            config.linux,
            'iptvnator %U'
        );
        assert.doesNotMatch(otherDesktop, /^X-AppImage-/m);
        assert.match(otherDesktop, /^StartupWMClass=iptvnator$/m);
        assert.equal(helper.getDesktopFileName(), 'iptvnator');
    }
});

test('playlist file associations are registered with the operating system', () => {
    // Without these the OS never offers IPTVnator as a handler, so every
    // runtime path for an OS-supplied playlist is unreachable by double-click.
    // Aurora's own class names (C302): see the Windows installer test below.
    assert.deepEqual(electronBuilderConfig.fileAssociations, [
        {
            ext: 'm3u',
            name: 'Aurora M3U Playlist',
            description: 'Playlist IPTV',
            mimeType: 'audio/x-mpegurl',
            role: 'Viewer',
        },
        {
            ext: 'm3u8',
            name: 'Aurora M3U8 Playlist',
            description: 'Playlist IPTV',
            mimeType: 'application/vnd.apple.mpegurl',
            role: 'Viewer',
        },
    ]);

    // Electron Builder derives the Linux desktop entry's MimeType from these
    // `mimeType` fields, and assigns it *after* spreading `linux.desktop.entry`
    // — so declaring MimeType there instead would be silently overwritten.
    assert.equal(
        electronBuilderConfig.linux?.desktop?.entry?.MimeType,
        undefined
    );

    // Each association needs its own extension: Electron Builder derives the
    // per-extension NSIS registry entries and the Linux `<glob>` in
    // /usr/share/mime from `ext`, one mimeType per association.
    const extensions = electronBuilderConfig.fileAssociations.map(
        (association) => association.ext
    );
    assert.equal(new Set(extensions).size, extensions.length);
});

test('no auto-update feed is packaged (the release workflow stays as IPTVnator wrote it)', () => {
    // \r?\n keeps this host-agnostic: Windows checkouts with autocrlf see
    // CRLF in the workflow file.
    const releaseFiles = buildAndMakeWorkflow.match(
        /files: \|\r?\n([\s\S]*?)\r?\n\s+env:/
    )?.[1];

    assert.ok(releaseFiles, 'release upload files block must exist');
    // Aurora has no automatic updates (Hugo #434; again on 17 Nov 2026 at
    // 01:28: « il faudrait carrément le désactiver ou le supprimer »). Only an
    // explicit null stops electron-builder from writing `app-update.yml` into
    // the installer and `latest.yml` beside it: left out, it guesses a GitHub
    // feed from `repository`, a CI slug, GH_TOKEN or the git origin
    // (app-builder-lib `getPublishConfigsForUpdateInfo`).
    assert.equal(electronBuilderConfig.publish, null);
    assert.deepEqual(electronBuilderConfig.mac?.target, [
        {
            target: 'dmg',
            arch: ['x64', 'arm64'],
        },
        {
            target: 'zip',
            arch: ['x64', 'arm64'],
        },
    ]);
    assert.match(buildAndMakeWorkflow, /dist\/executables\/\*\*\/latest\.yml/);
    assert.match(
        buildAndMakeWorkflow,
        /dist\/executables\/\*\*\/latest-mac\.yml/
    );
    assert.match(
        buildAndMakeWorkflow,
        /dist\/executables\/\*\*\/latest-linux\*\.yml/
    );
    assert.match(buildAndMakeWorkflow, /dist\/executables\/\*\*\/\*\.blockmap/);
    assert.match(buildAndMakeWorkflow, /Merge macOS updater metadata/);
    assert.match(buildAndMakeWorkflow, /artifacts\/latest-mac\.yml/);
    assert.doesNotMatch(
        releaseFiles,
        /artifacts\/macos-(?:x64|arm64)-artifacts\/latest-mac\.yml/
    );
    assert.match(
        buildAndMakeWorkflow,
        /artifacts\/linux-portable-artifacts\/latest-linux\*\.yml/
    );
    assert.match(
        buildAndMakeWorkflow,
        /artifacts\/windows-artifacts\/latest\.yml/
    );

    const makeCommands = [
        ...buildAndMakeWorkflow.matchAll(/run: (pnpm run make:app[^\n]*)/g),
    ].map((match) => match[1].trim());
    assert.ok(makeCommands.length >= 2, 'workflow must package Electron apps');
    assert.deepEqual(
        [...new Set(makeCommands)],
        ['pnpm run make:app -- --publishPolicy=never']
    );
});

test('the packaged main process imports no automatic updater (Hugo #434)', () => {
    // Nothing shipped loads it (gone since df8a75729), and the dependency
    // left package.json with the updater's dead code
    // (3R-CODE-MORT-MAJ-DEBRANCHEES-F1): the installer carries no updater.
    for (const field of [
        'dependencies',
        'devDependencies',
        'optionalDependencies',
    ]) {
        assert.equal(
            Object.hasOwn(packageMetadata[field] ?? {}, 'electron-updater'),
            false,
            `electron-updater in ${field}`
        );
    }
    const sourceRoot = join(
        currentDir,
        '..',
        '..',
        'apps',
        'electron-backend',
        'src'
    );
    const importer =
        /from ['"]electron-updater['"]|require\(['"]electron-updater['"]\)|import\(['"]electron-updater['"]\)/;
    const importers = fs
        .readdirSync(sourceRoot, { recursive: true })
        .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
        .filter((file) =>
            importer.test(fs.readFileSync(join(sourceRoot, file), 'utf8'))
        );

    assert.deepEqual(importers, []);
});

test('generated Electron package metadata mirrors the root package identity', async () => {
    const { buildElectronBuilderMetadata, buildElectronPackageMetadata } =
        await import('./generate-electron-builder-metadata.mjs');
    const generatedElectronPackage = buildElectronPackageMetadata(
        packageMetadata,
        electronBuilderConfig,
        {
            name: 'electron-backend',
            version: '0.0.1',
            dependencies: {
                'better-sqlite3': '12.5.0',
            },
        }
    );

    assert.deepEqual(
        buildElectronBuilderMetadata(packageMetadata, electronBuilderConfig)
            .extraMetadata,
        {
            name: packageMetadata.name,
            productName: electronBuilderConfig.productName,
            version: packageMetadata.version,
            description: packageMetadata.description,
            author: packageMetadata.author,
            homepage: packageMetadata.homepage,
            license: packageMetadata.license,
            main: electronBuilderConfig.extraMetadata.main,
        }
    );
    assert.deepEqual(generatedElectronPackage, {
        name: packageMetadata.name,
        productName: electronBuilderConfig.productName,
        version: packageMetadata.version,
        description: packageMetadata.description,
        author: packageMetadata.author,
        homepage: packageMetadata.homepage,
        license: packageMetadata.license,
        main: electronBuilderConfig.extraMetadata.main,
        dependencies: {
            'better-sqlite3': '12.5.0',
        },
    });
});

test('nx-electron packaging prepares metadata before make/package', () => {
    assert.equal(makerOptions.extends, generatedMetadataConfigPath);
    assert.deepEqual(
        electronProjectConfig.targets['generate-builder-metadata'].dependsOn,
        ['electron-backend:build']
    );
    assert.deepEqual(
        electronProjectConfig.targets['generate-builder-metadata'].outputs,
        [
            `{workspaceRoot}/${generatedMetadataConfigPath}`,
            '{workspaceRoot}/dist/apps/electron-backend/package.json',
        ]
    );
    assert.ok(
        electronProjectConfig.targets.make.dependsOn.includes(
            'electron-backend:generate-builder-metadata'
        )
    );
    assert.ok(
        electronProjectConfig.targets.package.dependsOn.includes(
            'electron-backend:generate-builder-metadata'
        )
    );
});

test('package layout verifier uses canonical helpers and direct dependencies', () => {
    assert.ok(packageMetadata.devDependencies?.['@electron/asar']);
    assert.match(packageLayoutVerifier, /require\(['"]@electron\/asar['"]\)/);
    assert.doesNotMatch(packageLayoutVerifier, /electronBuilderRequire/);
    assert.match(
        packageLayoutVerifier,
        /buildElectronBuilderMetadata\(\s*packageMetadata,\s*electronBuilderConfig\s*\)\.extraMetadata/s
    );
    assert.doesNotMatch(
        packageLayoutVerifier,
        /const packagedPackageMetadata = \{\s*name:/s
    );
    assert.doesNotMatch(
        packageLayoutVerifier,
        /builderEffectiveConfigPath && fileExists\(builderEffectiveConfigPath\)/
    );
    // C318 c (3b3b2b): the embedded MPV player left Aurora, so the verifier
    // reads no frame-copy profile nor "required" switch, and checks that no
    // package carries the native folder instead of validating its runtime.
    for (const removed of [
        /IPTVNATOR_LINUX_FRAME_COPY_PROFILE/,
        /IPTVNATOR_REQUIRE_EMBEDDED_MPV/,
        /validateLinuxProfileTargets/,
        /validatePackagedEmbeddedMpv/,
        /linux-frame-copy-profile\.cjs/,
        /getEmbeddedMpvAddonArch/,
    ]) {
        assert.doesNotMatch(packageLayoutVerifier, removed);
    }
    assert.match(
        packageLayoutVerifier,
        /verifyNoEmbeddedMpvNativeFolder\(\s*resourceDir,\s*errors\s*\)/
    );
    assert.match(
        packageLayoutVerifier,
        /resolveConfiguredLinuxTargetNames\(\s*electronBuilderConfig\.linux\?\.target,\s*resourceArch\s*\)/
    );
    assert.match(
        electronAfterPackSource,
        /assertNoEmbeddedMpvNativeFolder\(getResourceDir\(params\)\)/
    );
    assert.match(
        packageLayoutVerifier,
        /const\s*{\s*resolveLinuxLauncherLayout\s*}\s*=\s*require\(['"]\.\/linux-launcher-layout\.cjs['"]\)/
    );
    assert.match(
        packageLayoutVerifier,
        /const\s*{\s*validateFlatpakLauncher\s*,?\s*}\s*=\s*require\(['"]\.\/flatpak-launcher-validation\.cjs['"]\)/
    );
    assert.match(
        packageLayoutVerifier,
        /function verifyLinuxLauncher\(\s*resourceDir,\s*targetNames,\s*errors\s*\)/
    );
    assert.match(
        packageLayoutVerifier,
        /resolveLinuxLauncherLayout\(\s*targetNames,\s*linuxExecutableName\s*\)/
    );
    assert.match(
        packageLayoutVerifier,
        /verifyLinuxLauncher\(\s*resourceDir,\s*linuxTargetNames,\s*errors\s*\)/
    );

    const launcherVerifier = packageLayoutVerifier.match(
        /function verifyLinuxLauncher\([\s\S]*?\n}\n\nfunction verifyFlatpakPermissions/
    )?.[0];
    assert.ok(launcherVerifier);
    assert.ok(
        launcherVerifier.indexOf('resolveLinuxLauncherLayout(') <
            launcherVerifier.indexOf('const launcherBinaryPath')
    );
    assert.match(
        launcherVerifier,
        /if \(!launcherLayout\.wrapperRequired\) \{\s*errors\.push\(\s*\.\.\.validateFlatpakLauncher\(\s*appDir,\s*linuxExecutableName\s*\)\s*\);\s*return;\s*\}\s*const launcherBinaryPath[\s\S]*?fs\.readFileSync\(launcherPath,\s*['"]utf8['"]\)/
    );
});

test('Flatpak launcher validation locks descriptor-based ELF inspection', () => {
    assert.match(
        flatpakLauncherValidationSource,
        /const expectedElfMagic = Buffer\.from\(\[\s*0x7f,\s*0x45,\s*0x4c,\s*0x46,?\s*\]\)/
    );
    assert.match(
        flatpakLauncherValidationSource,
        /descriptor = fs\.openSync\(\s*launcherPath,\s*fs\.constants\.O_RDONLY\s*\|\s*fs\.constants\.O_NOFOLLOW\s*\)/
    );
    assert.match(
        flatpakLauncherValidationSource,
        /launcherStat = fs\.fstatSync\(descriptor\)/
    );
    assert.match(
        flatpakLauncherValidationSource,
        /const elfMagic = Buffer\.alloc\(expectedElfMagic\.length\)/
    );
    assert.match(
        flatpakLauncherValidationSource,
        /bytesRead = fs\.readSync\(\s*descriptor,\s*elfMagic,\s*0,\s*elfMagic\.length,\s*0\s*\)/
    );
    assert.match(
        flatpakLauncherValidationSource,
        /bytesRead !== expectedElfMagic\.length/
    );
    assert.match(
        flatpakLauncherValidationSource,
        /finally\s*{\s*try\s*{\s*fs\.closeSync\(descriptor\)/
    );

    const openOffset = flatpakLauncherValidationSource.indexOf(
        'descriptor = fs.openSync('
    );
    const statOffset = flatpakLauncherValidationSource.indexOf(
        'launcherStat = fs.fstatSync(descriptor)'
    );
    const readOffset = flatpakLauncherValidationSource.indexOf(
        'bytesRead = fs.readSync('
    );
    const finallyOffset = flatpakLauncherValidationSource.indexOf(
        '} finally {',
        readOffset
    );
    const closeOffset = flatpakLauncherValidationSource.indexOf(
        'fs.closeSync(descriptor)',
        finallyOffset
    );
    assert.ok(
        openOffset < statOffset &&
            statOffset < readOffset &&
            readOffset < finallyOffset &&
            finallyOffset < closeOffset
    );
});

test('nx-electron executors load against the installed Nx exports', () => {
    const { executors } = require('nx-electron/executors.json');

    for (const [name, { implementation }] of Object.entries(executors)) {
        const executor = require(
            `nx-electron/${implementation.replace(/^\.\//, '')}`
        );
        assert.equal(typeof executor.default, 'function', `${name} must load`);
    }
});

test('nx-electron packaging does not copy duplicate root package metadata', () => {
    const nxElectronExecutorPath =
        require.resolve('nx-electron/src/executors/package/executor.js');
    const nxElectronExecutor = fs.readFileSync(nxElectronExecutorPath, 'utf8');

    assert.doesNotMatch(nxElectronExecutor, /['"]\.\/package\.json['"]/);
    assert.match(
        nxElectronExecutor,
        /filter:\s*\[['"]index\.js['"],\s*['"]package\.json['"]\]/
    );
});

test('embedded MPV runtime binaries are unpacked on every supported desktop platform', () => {
    const asarUnpack = electronBuilderConfig.asarUnpack ?? [];

    for (const requiredPattern of [
        '**/*.node',
        '**/*.dylib',
        '**/*.dll',
        '**/*.so',
        '**/*.so.*',
        '**/embedded-mpv-runtime.json',
    ]) {
        assert.ok(
            asarUnpack.includes(requiredPattern),
            `electron-builder asarUnpack must include ${requiredPattern}`
        );
    }
});

// The audio relay runs ffmpeg.exe, which Windows cannot execute from inside
// app.asar (Hugo, 17 Nov 2026 at 20:33: films without sound).
test('the audio relay ffmpeg binary is unpacked and shipped as a runtime dependency', () => {
    assert.ok(
        (electronBuilderConfig.asarUnpack ?? []).includes(
            '**/ffmpeg-static/**'
        ),
        'electron-builder asarUnpack must include **/ffmpeg-static/**'
    );
    assert.ok(
        packageMetadata.dependencies?.['ffmpeg-static'],
        'ffmpeg-static must be a dependency, not a devDependency'
    );
});

test('embedded MPV native payload is owned exclusively by afterPack outside app.asar', () => {
    assert.ok(
        electronBuilderConfig.files.includes(
            '!electron-backend/native{,/**/*}'
        ),
        'electron-builder files must exclude the entire pre-afterPack native payload from app.asar'
    );
    assert.match(
        packageLayoutVerifier,
        /collectEmbeddedMpvNativeArchiveEntries/
    );
});

test('embedded MPV package validation accepts Windows runtime files and Linux process isolation', () => {
    const tempDir = fs.mkdtempSync(join(os.tmpdir(), 'iptvnator-mpv-package-'));

    try {
        for (const [platform, runtimeFile] of [
            ['windows', 'mpv-2.dll'],
            ['windows', 'libmpv-2.dll'],
            ['windows', 'mpv.dll'],
            ['windows', 'libmpv.dll'],
        ]) {
            // One fixture dir per runtime-file scenario: the frame-copy
            // artifacts written below must not leak into the next
            // iteration's missing-artifact assertions.
            const resourceDir = join(
                tempDir,
                `${platform}-${runtimeFile.replace(/[\\/]/g, '_')}`
            );
            const nativeDir = join(
                resourceDir,
                'app.asar.unpacked',
                'electron-backend',
                'native'
            );
            fs.mkdirSync(join(nativeDir, 'lib'), { recursive: true });
            fs.writeFileSync(join(nativeDir, 'embedded_mpv.node'), '');
            fs.writeFileSync(
                join(nativeDir, 'embedded-mpv-runtime.json'),
                JSON.stringify({ origin: 'vendored-lgpl' })
            );
            fs.writeFileSync(join(nativeDir, runtimeFile), '');

            // Windows packages that ship the addon must also ship the
            // frame-copy engine artifacts built by the same binding.gyp run.
            const missingWindowsFrameCopyErrors = validatePackagedEmbeddedMpv(
                resourceDir,
                { platform, required: true }
            );
            assert.ok(
                missingWindowsFrameCopyErrors.some((error) =>
                    error.includes('iptvnator_mpv_helper.exe')
                )
            );
            assert.ok(
                missingWindowsFrameCopyErrors.some((error) =>
                    error.includes('embedded_mpv_frame_reader.node')
                )
            );

            writeWindowsHelperFixture(
                join(nativeDir, 'iptvnator_mpv_helper.exe'),
                runtimeFile
            );
            fs.writeFileSync(
                join(nativeDir, 'embedded_mpv_frame_reader.node'),
                ''
            );

            assert.deepEqual(
                validatePackagedEmbeddedMpv(resourceDir, {
                    platform,
                    required: true,
                }),
                []
            );
        }

        const darwinResourceDir = join(tempDir, 'darwin');
        const darwinNativeDir = join(
            darwinResourceDir,
            'app.asar.unpacked',
            'electron-backend',
            'native'
        );
        fs.mkdirSync(join(darwinNativeDir, 'lib'), { recursive: true });
        fs.writeFileSync(join(darwinNativeDir, 'embedded_mpv.node'), '');
        fs.writeFileSync(
            join(darwinNativeDir, 'embedded-mpv-runtime.json'),
            JSON.stringify({ origin: 'vendored-lgpl' })
        );
        fs.writeFileSync(join(darwinNativeDir, 'lib', 'libmpv.2.dylib'), '');

        // macOS packages that ship the addon must also ship the frame-copy
        // engine artifacts built by the same binding.gyp run.
        const missingFrameCopyErrors = validatePackagedEmbeddedMpv(
            darwinResourceDir,
            { platform: 'darwin', required: true }
        );
        assert.ok(
            missingFrameCopyErrors.some((error) =>
                error.includes('iptvnator_mpv_helper')
            )
        );
        assert.ok(
            missingFrameCopyErrors.some((error) =>
                error.includes('embedded_mpv_frame_reader.node')
            )
        );

        fs.writeFileSync(join(darwinNativeDir, 'iptvnator_mpv_helper'), '');
        fs.writeFileSync(
            join(darwinNativeDir, 'embedded_mpv_frame_reader.node'),
            ''
        );
        // Host-agnostic assertion: on non-macOS hosts the validator also
        // reports that link validation needs a macOS host, so only the
        // frame-copy artifact requirement is asserted here.
        const remainingErrors = validatePackagedEmbeddedMpv(darwinResourceDir, {
            platform: 'darwin',
            required: true,
        });
        assert.ok(
            !remainingErrors.some((error) =>
                error.includes('frame-copy artifact')
            ),
            `unexpected frame-copy errors: ${remainingErrors.join('; ')}`
        );

        const linuxResourceDir = join(tempDir, 'linux');
        const linuxNativeDir = join(
            linuxResourceDir,
            'app.asar.unpacked',
            'electron-backend',
            'native'
        );
        fs.mkdirSync(linuxNativeDir, { recursive: true });
        fs.writeFileSync(join(linuxNativeDir, 'embedded_mpv.node'), '');
        fs.writeFileSync(
            join(linuxNativeDir, 'embedded-mpv-runtime.json'),
            JSON.stringify({
                schemaVersion: 1,
                origin: 'external-mpv-process',
                platform: 'linux',
                arch: 'x64',
                runtimeMode: 'native-view-only',
                frameCopyAvailable: false,
                artifacts: {
                    addon: 'embedded_mpv.node',
                },
                nativeViewFallback: 'process-isolated mpv --wid',
            })
        );

        assert.deepEqual(
            validatePackagedEmbeddedMpv(linuxResourceDir, {
                platform: 'linux',
                required: false,
            }),
            []
        );
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('Windows frame-copy packages reject an mpv DLL that exists only under native/lib', () => {
    const tempDir = fs.mkdtempSync(join(os.tmpdir(), 'iptvnator-mpv-package-'));

    try {
        for (const runtimeFile of [
            'mpv-2.dll',
            'libmpv-2.dll',
            'mpv.dll',
            'libmpv.dll',
        ]) {
            const resourceDir = join(tempDir, runtimeFile);
            const nativeDir = join(
                resourceDir,
                'app.asar.unpacked',
                'electron-backend',
                'native'
            );
            fs.mkdirSync(join(nativeDir, 'lib'), { recursive: true });
            fs.writeFileSync(join(nativeDir, 'embedded_mpv.node'), '');
            fs.writeFileSync(
                join(nativeDir, 'embedded-mpv-runtime.json'),
                JSON.stringify({ origin: 'vendored-lgpl' })
            );
            writeWindowsHelperFixture(
                join(nativeDir, 'iptvnator_mpv_helper.exe'),
                runtimeFile
            );
            fs.writeFileSync(
                join(nativeDir, 'embedded_mpv_frame_reader.node'),
                ''
            );
            fs.writeFileSync(join(nativeDir, 'lib', runtimeFile), '');

            const errors = validatePackagedEmbeddedMpv(resourceDir, {
                platform: 'windows',
                required: true,
            });

            assert.ok(
                errors.some(
                    (error) =>
                        error.includes(
                            'beside the Windows frame-copy helper'
                        ) && error.includes(nativeDir)
                ),
                `${runtimeFile} under native/lib must not satisfy the helper DLL requirement: ${errors.join('; ')}`
            );
        }
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('Windows frame-copy packages require the DLL imported by the helper', () => {
    const tempDir = fs.mkdtempSync(join(os.tmpdir(), 'iptvnator-mpv-package-'));

    try {
        const nativeDir = join(
            tempDir,
            'app.asar.unpacked',
            'electron-backend',
            'native'
        );
        fs.mkdirSync(nativeDir, { recursive: true });
        fs.writeFileSync(join(nativeDir, 'embedded_mpv.node'), '');
        fs.writeFileSync(
            join(nativeDir, 'embedded-mpv-runtime.json'),
            JSON.stringify({ origin: 'vendored-lgpl' })
        );
        writeWindowsHelperFixture(
            join(nativeDir, 'iptvnator_mpv_helper.exe'),
            'mpv-2.dll'
        );
        fs.writeFileSync(join(nativeDir, 'embedded_mpv_frame_reader.node'), '');
        fs.writeFileSync(join(nativeDir, 'libmpv.dll'), '');

        const errors = validatePackagedEmbeddedMpv(tempDir, {
            platform: 'windows',
            required: true,
        });

        assert.ok(
            errors.some(
                (error) =>
                    error.includes('imports mpv-2.dll') &&
                    error.includes(join(nativeDir, 'mpv-2.dll'))
            ),
            `a different accepted DLL must not satisfy the helper import: ${errors.join('; ')}`
        );
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('Windows frame-copy package validation fails closed for a malformed helper', () => {
    const tempDir = fs.mkdtempSync(join(os.tmpdir(), 'iptvnator-mpv-package-'));

    try {
        const nativeDir = join(
            tempDir,
            'app.asar.unpacked',
            'electron-backend',
            'native'
        );
        fs.mkdirSync(nativeDir, { recursive: true });
        fs.writeFileSync(join(nativeDir, 'embedded_mpv.node'), '');
        fs.writeFileSync(
            join(nativeDir, 'embedded-mpv-runtime.json'),
            JSON.stringify({ origin: 'vendored-lgpl' })
        );
        fs.writeFileSync(join(nativeDir, 'iptvnator_mpv_helper.exe'), 'MZ');
        fs.writeFileSync(join(nativeDir, 'embedded_mpv_frame_reader.node'), '');
        fs.writeFileSync(join(nativeDir, 'mpv-2.dll'), '');

        const errors = validatePackagedEmbeddedMpv(tempDir, {
            platform: 'windows',
            required: true,
        });

        assert.ok(
            errors.some((error) =>
                error.includes(
                    'Unable to inspect Windows frame-copy helper imports'
                )
            ),
            `malformed helper must fail package validation: ${errors.join('; ')}`
        );
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('afterPack and the package verifier no longer load the embedded MPV packaging', () => {
    // C318 c (3b3b2b): the Linux target helpers moved to a neutral module;
    // neither the afterPack hook nor the verifier loads the runtime
    // packaging, the frame-copy profile or the frame-copy file helpers.
    for (const source of [electronAfterPackSource, packageLayoutVerifier]) {
        for (const removedModule of [
            /require\(['"]\.\/embedded-mpv-packaging\.cjs['"]\)/,
            /require\(['"]\.\/linux-frame-copy-profile\.cjs['"]\)/,
            /require\(['"]\.\/embedded-mpv-frame-copy-files\.cjs['"]\)/,
        ]) {
            assert.doesNotMatch(source, removedModule);
        }
    }
    assert.match(
        packageLayoutVerifier,
        /require\(['"]\.\/linux-package-targets\.cjs['"]\)/
    );
    for (const removedStep of [
        /copyEmbeddedMpvNativeOutput/,
        /writeEmbeddedMpvUnavailableMarker/,
        /resolveLinuxFrameCopyPackagingContext/,
        /embedded-mpv-unavailable\.txt/,
        /IPTVNATOR_REQUIRE_EMBEDDED_MPV/,
    ]) {
        assert.doesNotMatch(electronAfterPackSource, removedStep);
    }
});

test('frame-copy packaging file operations enforce modes and remove stale artifacts', () => {
    assert.ok(
        fs.existsSync(frameCopyFilesModulePath),
        'shared frame-copy packaging file helper must exist'
    );
    const {
        preparePackagedFrameCopyArtifacts,
        removeStaleFrameCopyArtifacts,
    } = require(frameCopyFilesModulePath);
    const tempDir = fs.mkdtempSync(join(os.tmpdir(), 'impv-fc-files-'));

    try {
        const helperPath = join(tempDir, 'iptvnator_mpv_helper');
        const windowsHelperPath = join(tempDir, 'iptvnator_mpv_helper.exe');
        const readerPath = join(tempDir, 'embedded_mpv_frame_reader.node');
        fs.writeFileSync(helperPath, '#!/bin/sh\n');
        fs.chmodSync(helperPath, 0o644);
        fs.writeFileSync(windowsHelperPath, 'exe');
        fs.writeFileSync(readerPath, 'reader');

        if (process.platform !== 'win32') {
            preparePackagedFrameCopyArtifacts(tempDir, 'darwin');
            assert.notEqual(
                fs.statSync(helperPath).mode & 0o111,
                0,
                'macOS helper must be executable after packaging'
            );
        }

        preparePackagedFrameCopyArtifacts(tempDir, 'linux');
        assert.equal(
            fs.existsSync(helperPath),
            false,
            'Linux packages must omit the unsupported frame-copy helper'
        );
        assert.equal(
            fs.existsSync(windowsHelperPath),
            false,
            'Linux packages must omit stale Windows frame-copy helpers too'
        );

        fs.writeFileSync(helperPath, '#!/bin/sh\n');
        removeStaleFrameCopyArtifacts(tempDir);
        assert.equal(fs.existsSync(helperPath), false);
        assert.equal(fs.existsSync(windowsHelperPath), false);
        assert.equal(fs.existsSync(readerPath), false);
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('Windows and macOS CI package the app without an embedded MPV runtime', () => {
    // C318 c (3b3b1): the embedded MPV player left the app, so neither the
    // pinned Windows runtime nor the macOS runtime build is staged, cached,
    // or refreshed any more.
    assert.match(buildAndMakeWorkflow, /runner:\s+windows-2022/);
    assert.match(
        buildAndMakeWorkflow,
        /name:\s+Override Windows arch in electron-builder\.json/
    );
    for (const removedStep of [
        /name:\s+Resolve pinned Windows Embedded MPV runtime/,
        /name:\s+Stage Windows embedded MPV runtime archive/,
        /name:\s+Build embedded MPV runtime \(macOS release\)/,
        /name:\s+(?:Resolve|Restore|Save) embedded MPV runtime cache/,
        /name:\s+Clear stale embedded MPV runtime files/,
        /windows-runtime-pin/,
        /embedded_mpv_build_runtime/,
    ]) {
        assert.doesNotMatch(buildAndMakeWorkflow, removedStep);
    }
    for (const removedScript of [
        'embedded-mpv:build-runtime',
        'embedded-mpv:stage-runtime:macos',
        'embedded-mpv:stage-runtime:windows-archive',
        'embedded-mpv:windows-runtime-pin:check',
        'embedded-mpv:windows-runtime-pin:refresh',
    ]) {
        assert.equal(packageMetadata.scripts?.[removedScript], undefined);
    }
    assert.equal(
        fs.existsSync(
            join(
                currentDir,
                '..',
                '..',
                '.github',
                'workflows',
                'refresh-windows-embedded-mpv-runtime.yaml'
            )
        ),
        false
    );
    // C318 c (3b3a): the embedded MPV addon left the app, so no CI build or
    // package requires it any more.
    assert.doesNotMatch(buildAndMakeWorkflow, /IPTVNATOR_REQUIRE_EMBEDDED_MPV/);
    assert.doesNotMatch(
        buildAndMakeWorkflow,
        /name:\s+Verify embedded MPV build output/
    );
});

test('Windows and macOS packages carry no embedded MPV native folder', async () => {
    // C318 c (3b3b1): a stale dist/apps/electron-backend/native left by an
    // older local build must not be copied next to app.asar, nor validated.
    const afterPack = require('./electron-after-pack.cjs');
    const projectDir = fs.mkdtempSync(
        join(os.tmpdir(), 'iptvnator-after-pack-')
    );
    // The Windows package also flips Electron's fuses from afterPack
    // (electron-after-pack.test.mjs runs the real flip); recorded here only.
    const fuseFlips = [];

    try {
        const staleNativeDir = join(
            projectDir,
            'dist',
            'apps',
            'electron-backend',
            'native'
        );
        fs.mkdirSync(staleNativeDir, { recursive: true });
        fs.writeFileSync(
            join(staleNativeDir, 'embedded-mpv-unavailable.txt'),
            'stale\n'
        );

        for (const platform of ['win32', 'darwin']) {
            const appOutDir = join(projectDir, `out-${platform}`);
            const resourceDir =
                platform === 'darwin'
                    ? join(appOutDir, 'App.app', 'Contents', 'Resources')
                    : join(appOutDir, 'resources');
            fs.mkdirSync(resourceDir, { recursive: true });

            await afterPack({
                electronPlatformName: platform,
                appOutDir,
                arch: 1,
                targets: [],
                packager: {
                    projectDir,
                    executableName: 'aurora',
                    generateFuseConfig: async (fuses) => fuses,
                    addElectronFuses: async () => fuseFlips.push(platform),
                },
            });

            assert.equal(
                fs.existsSync(
                    join(
                        resourceDir,
                        'app.asar.unpacked',
                        'electron-backend',
                        'native'
                    )
                ),
                false,
                `${platform} package must not carry the embedded MPV native folder`
            );
        }
        assert.deepEqual(fuseFlips, ['win32']);
    } finally {
        fs.rmSync(projectDir, { recursive: true, force: true });
    }
});

test('afterPack fails a package that carries an embedded MPV native folder', async () => {
    // C318 c (3b3b2b): a native folder inside the package (a packaging rule
    // that came back, a stale build) fails the build instead of shipping.
    const afterPack = require('./electron-after-pack.cjs');
    const projectDir = fs.mkdtempSync(
        join(os.tmpdir(), 'iptvnator-after-pack-native-')
    );

    try {
        for (const platform of ['win32', 'darwin']) {
            const appOutDir = join(projectDir, `out-${platform}`);
            const resourceDir =
                platform === 'darwin'
                    ? join(appOutDir, 'App.app', 'Contents', 'Resources')
                    : join(appOutDir, 'resources');
            const nativeDir = join(
                resourceDir,
                'app.asar.unpacked',
                'electron-backend',
                'native'
            );
            fs.mkdirSync(nativeDir, { recursive: true });
            fs.writeFileSync(
                join(nativeDir, 'embedded-mpv-unavailable.txt'),
                'stale\n'
            );

            await assert.rejects(
                afterPack({
                    electronPlatformName: platform,
                    appOutDir,
                    arch: 1,
                    targets: [],
                    packager: { projectDir, executableName: 'aurora' },
                }),
                (error) => {
                    assert.match(
                        error.message,
                        /packages must not carry .*electron-backend[\\/]native/
                    );
                    return true;
                },
                `${platform} afterPack must refuse the native folder`
            );
        }
    } finally {
        fs.rmSync(projectDir, { recursive: true, force: true });
    }
});

test('embedded MPV package validation rejects missing required Windows runtime', () => {
    const tempDir = fs.mkdtempSync(join(os.tmpdir(), 'iptvnator-mpv-package-'));

    try {
        const nativeDir = join(
            tempDir,
            'app.asar.unpacked',
            'electron-backend',
            'native'
        );
        fs.mkdirSync(join(nativeDir, 'lib'), { recursive: true });
        fs.writeFileSync(join(nativeDir, 'embedded_mpv.node'), '');
        fs.writeFileSync(
            join(nativeDir, 'embedded-mpv-runtime.json'),
            JSON.stringify({ origin: 'vendored-lgpl' })
        );

        const errors = validatePackagedEmbeddedMpv(tempDir, {
            platform: 'windows',
            required: true,
        });

        assert.match(errors.join('\n'), /Missing bundled embedded MPV runtime/);
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('embedded MPV package validation rejects bundled Linux libmpv', () => {
    const tempDir = fs.mkdtempSync(join(os.tmpdir(), 'iptvnator-mpv-package-'));

    try {
        const nativeDir = join(
            tempDir,
            'app.asar.unpacked',
            'electron-backend',
            'native'
        );
        fs.mkdirSync(join(nativeDir, 'lib'), { recursive: true });
        fs.writeFileSync(join(nativeDir, 'embedded_mpv.node'), '');
        fs.writeFileSync(
            join(nativeDir, 'embedded-mpv-runtime.json'),
            JSON.stringify({ origin: 'external-mpv-process' })
        );
        fs.writeFileSync(join(nativeDir, 'lib', 'libmpv.so'), '');

        const errors = validatePackagedEmbeddedMpv(tempDir, {
            platform: 'linux',
            required: true,
        });

        assert.match(errors.join('\n'), /must not bundle libmpv/);
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('embedded MPV package validation rejects frame-copy helpers in Linux packages', () => {
    const tempDir = fs.mkdtempSync(join(os.tmpdir(), 'iptvnator-mpv-package-'));

    try {
        const nativeDir = join(
            tempDir,
            'app.asar.unpacked',
            'electron-backend',
            'native'
        );
        fs.mkdirSync(nativeDir, { recursive: true });
        fs.writeFileSync(join(nativeDir, 'embedded_mpv.node'), '');
        fs.writeFileSync(
            join(nativeDir, 'embedded-mpv-runtime.json'),
            JSON.stringify({ origin: 'external-mpv-process' })
        );
        fs.writeFileSync(join(nativeDir, 'iptvnator_mpv_helper'), '');
        fs.writeFileSync(join(nativeDir, 'iptvnator_mpv_helper.exe'), '');

        const errors = validatePackagedEmbeddedMpv(tempDir, {
            platform: 'linux',
            required: true,
        });

        const message = errors.join('\n');
        assert.match(message, /must not ship frame-copy helpers/);
        assert.match(message, /iptvnator_mpv_helper\n/);
        assert.match(message, /iptvnator_mpv_helper\.exe/);
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});
