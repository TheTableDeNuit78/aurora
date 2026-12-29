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
const electronAfterPackSource = fs.readFileSync(
    join(currentDir, 'electron-after-pack.cjs'),
    'utf8'
);
// electron-builder's own collector over an installed package, with « files »
// merged as the make merges them: the entry nx-electron adds last (its package
// executor) over the ones of electron-builder.json.
const collectPackageFiles = async (name, root, files) => {
    const builderRequire = createRequire(require.resolve('electron-builder'));
    const { doMergeConfigs } = builderRequire(
        'app-builder-lib/out/util/config/config'
    );
    const { FileMatcher, getNodeModuleFileMatcher } = builderRequire(
        'app-builder-lib/out/fileMatcher'
    );
    const { NodeModuleCopyHelper } = builderRequire(
        'app-builder-lib/out/util/NodeModuleCopyHelper'
    );
    const config = doMergeConfigs([
        { files: structuredClone(files) },
        { files: ['!(**/*.+(js|css).map)'] },
    ]);
    const packager = {
        appInfo: { type: 'commonjs' },
        config,
        debugLogger: { isEnabled: false },
        getWorkspaceRoot: async () => currentDir,
    };
    const same = (text) => text;
    const { patterns } = getNodeModuleFileMatcher(
        currentDir,
        currentDir,
        same,
        electronBuilderConfig.win,
        packager
    );
    const matcher = new FileMatcher(root, currentDir, same, patterns);
    const kept = await new NodeModuleCopyHelper(
        matcher,
        packager
    ).collectNodeModules({ dir: root, name }, [], join('node_modules', name));
    return kept.map((file) => file.slice(root.length + 1).replace(/\\/g, '/'));
};

test('the package identity does not expose the internal Electron backend project name', () => {
    assert.equal(electronBuilderConfig.productName, 'Aurora');
    assert.equal(electronBuilderConfig.extraMetadata?.name, 'iptvnator');
    assert.equal(electronBuilderConfig.extraMetadata?.productName, 'Aurora');
    assert.equal(electronBuilderConfig.extraMetadata?.desktopName, 'iptvnator');
});

test('Aurora is packaged for Windows only (C571)', () => {
    // Hugo, 18 Dec 2026 at 13:48: the Linux and macOS packages IPTVnator
    // published left with its release tooling.
    for (const key of [
        'mac',
        'dmg',
        'linux',
        'deb',
        'rpm',
        'appImage',
        'flatpak',
        'snap',
    ]) {
        assert.equal(electronBuilderConfig[key], undefined, key);
    }
    const helpers = fs
        .readdirSync(currentDir)
        .filter((file) => /linux|snap|flatpak|macos|darwin/i.test(file));
    assert.deepEqual(helpers, []);
    for (const folder of ['linux', 'macos']) {
        assert.equal(
            fs.existsSync(
                join(currentDir, '..', '..', 'apps', 'electron-backend', folder)
            ),
            false,
            folder
        );
    }
    for (const source of [electronAfterPackSource, packageLayoutVerifier]) {
        assert.doesNotMatch(source, /linux|flatpak|snap|darwin|macos/i);
    }
});

test('Windows package identity is Aurora and updates the old Aurora app in place', () => {
    // Aurora replaces the old Aurora app (Hugo, 17 Nov 2026, C31 B). The NSIS
    // installer finds a previous installation by the GUID it derives from the
    // app id (NsisTarget: UUID.v5(appInfo.id, ...)), so Windows takes the old
    // app's id; with IPTVnator's it would replace an installed IPTVnator
    // instead.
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

    assert.equal(
        packagedExecutableName(electronBuilderConfig),
        `${windowsName}.exe`
    );
    assert.equal(packagedExecutableName(electronBuilderConfig), 'Aurora.exe');
    assert.equal(
        packagedExecutableName({
            productName: 'Aurora',
            win: { executableName: 'aurora-player' },
        }),
        'aurora-player.exe'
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
        launcher.match(/packagedExecutableName\(builderConfig\)/g)?.length,
        1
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

test('the package carries one SQLite engine, the one it loads, and not its C sources', async () => {
    // electron-builder's own collector over the installed better-sqlite3: the
    // seven engines of other systems and the sources were 25.3 MB of the app.
    const sqliteRoot = dirname(require.resolve('better-sqlite3/package.json'));
    const collect = (files) =>
        collectPackageFiles('better-sqlite3', sqliteRoot, files);

    const kept = await collect(electronBuilderConfig.files);
    assert.deepEqual(
        kept.filter((file) => /^(prebuilds|deps|src)\//.test(file)),
        ['prebuilds/win32-x64.node']
    );
    for (const file of [
        'package.json',
        'lib/index.js',
        'lib/binding.js',
        'lib/database.js',
    ]) {
        assert.ok(kept.includes(file), file);
    }
    // Without the filter they would all come: the installed module has them.
    const all = await collect(['!**/*.map']);
    assert.ok(all.includes('prebuilds/linux-x64.node'));
    assert.ok(all.includes('deps/sqlite3/sqlite3.c'));
});

// What Aurora's Node side asks for by name (webpack's externals of the main
// process, its preload and its workers), and `ms`, declared for `debug`
// (issue #1103). Every other dependency of package.json is compiled into the
// screens or into a worker.
const LOADED_BY_NODE = [
    '@noble/hashes',
    'axios',
    'better-sqlite3',
    'drizzle-orm',
    'electron-conf',
    'ffmpeg-static',
    'iptv-playlist-parser',
    'koffi',
    'ms',
    'proxy-from-env',
];

/** The folder of a package, found as Node finds it from another one. */
function installedRoot(name, fromDir) {
    for (let dir = fromDir; ; dir = dirname(dir)) {
        const root = join(dir, 'node_modules', name);
        if (fs.existsSync(join(root, 'package.json'))) {
            return fs.realpathSync(root);
        }
        if (dirname(dir) === dir) {
            return null;
        }
    }
}

test('the package leaves out what only the screens use, and keeps all Node loads', async () => {
    // Measured in win-unpacked, 22 Dec 2026: 72 packages of 126 that nothing
    // loads, 77.6 MB and 10,493 files (Shaka, hls.js, Angular, date-fns…),
    // already compiled into web/ and hosted-pwa/.
    const workspace = join(currentDir, '..', '..');
    const direct = Object.keys(packageMetadata.dependencies);
    for (const name of LOADED_BY_NODE) {
        assert.ok(direct.includes(name), `${name} must stay a dependency`);
    }
    const shipped = async (name, root) =>
        (await collectPackageFiles(name, root, electronBuilderConfig.files))
            .length > 0;

    // A new dependency has to say its side: in LOADED_BY_NODE, or left out by
    // « files » in electron-builder.json.
    const wrong = [];
    for (const name of direct) {
        const root = installedRoot(name, workspace);
        assert.ok(root, `${name} is not installed`);
        if ((await shipped(name, root)) !== LOADED_BY_NODE.includes(name)) {
            wrong.push(name);
        }
    }
    assert.deepEqual(wrong, []);

    // No filter takes a package one of them needs, however deep.
    const seen = new Set();
    const queue = LOADED_BY_NODE.map((name) => [name, workspace]);
    while (queue.length > 0) {
        const [name, fromDir] = queue.pop();
        const root = installedRoot(name, fromDir);
        if (!root || seen.has(root)) {
            continue;
        }
        seen.add(root);
        assert.ok(await shipped(name, root), `${name} (from ${fromDir})`);
        const manifest = JSON.parse(
            fs.readFileSync(join(root, 'package.json'), 'utf8')
        );
        for (const dependency of Object.keys(manifest.dependencies ?? {})) {
            queue.push([dependency, root]);
        }
    }
    assert.ok(seen.size > LOADED_BY_NODE.length);
});

test("the package carries Aurora's languages of Electron, and only them", () => {
    // Electron comes with 55 of them (47 MB); Aurora speaks two.
    const spoken = fs
        .readdirSync(join(currentDir, '..', '..', 'apps/web/src/assets/i18n'))
        .map((file) => file.replace(/\.json$/, ''))
        .sort();
    const kept = electronBuilderConfig.electronLanguages;
    assert.deepEqual(kept.map((name) => name.split('-')[0]).sort(), spoken);
    // A name Electron does not have would leave the app without it.
    const locales = join(dirname(require('electron')), 'locales');
    for (const name of kept) {
        assert.ok(fs.existsSync(join(locales, `${name}.pak`)), name);
    }
});

test('the workers ship without their source maps, where Aurora looks for them', () => {
    const builderRequire = createRequire(require.resolve('electron-builder'));
    const { getFileMatchers } = builderRequire(
        'app-builder-lib/out/fileMatcher'
    );
    const resources = join(currentDir, 'resources');
    const workspace = join(currentDir, '..', '..');
    const matchers = getFileMatchers(
        electronBuilderConfig,
        'extraResources',
        resources,
        {
            macroExpander: (text) => text,
            customBuildOptions: electronBuilderConfig.win,
            globalOutDir: join(workspace, 'dist', 'executables'),
            defaultSrc: workspace,
        }
    );
    const workers = join('dist', 'apps', 'electron-backend', 'workers');
    const matcher = matchers.find(
        ({ from }) => from === join(workspace, workers)
    );
    assert.ok(matcher);
    assert.equal(matcher.to, join(resources, workers));
    const ships = (file) =>
        matcher.createFilter()(join(matcher.from, file), {
            isDirectory: () => false,
        });
    assert.equal(ships('database.worker.js'), true);
    assert.equal(ships('database.worker.js.map'), false);
});

test("the exe takes the phone's screens from the desktop's build", async () => {
    // The second Angular build was 48 s of the 117 s of an exe (21 Dec 2026).
    const targets = electronProjectConfig.targets;
    for (const target of [targets.make, targets.package]) {
        assert.ok(target.dependsOn.includes('web:hosted-from-build'));
        assert.ok(!target.dependsOn.includes('web:build-hosted'));
    }
    // The copy is right as long as both compile the same thing: only the base
    // may differ, and the two options `pwa` writes at the builder's defaults.
    const web = JSON.parse(
        fs.readFileSync(
            join(currentDir, '..', '..', 'apps', 'web', 'project.json'),
            'utf8'
        )
    ).targets;
    assert.deepEqual(web['hosted-from-build'].dependsOn, ['build']);
    assert.equal(web.build.defaultConfiguration, 'production');
    const { baseHref: desktopBase, ...desktop } =
        web.build.configurations.production;
    const {
        baseHref: phoneBase,
        extractLicenses,
        sourceMap,
        ...phone
    } = web.build.configurations.pwa;
    assert.deepEqual(phone, desktop);
    assert.deepEqual(
        [desktopBase, phoneBase, extractLicenses, sourceMap],
        ['./', '/', true, false]
    );

    const { buildHostedPwaFromWeb } = await import('./hosted-pwa-from-web.mjs');
    const dir = fs.mkdtempSync(join(os.tmpdir(), 'aurora-hosted-pwa-'));
    const webDir = join(dir, 'web');
    const hostedDir = join(dir, 'hosted-pwa');
    const page = (base) => `<head><base href="${base}"/></head>`;
    const write = (file, text) => {
        fs.mkdirSync(dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
    };
    try {
        write(join(webDir, 'index.html'), page('./'));
        write(join(webDir, 'main-AbCd_1-2.js'), 'main');
        write(join(webDir, 'assets', 'i18n', 'fr.json'), '{}');
        write(join(webDir, '3rdpartylicenses.txt'), 'licenses');
        write(join(hostedDir, 'browser', 'main-OLD.js'), 'yesterday');
        buildHostedPwaFromWeb(webDir, hostedDir);
        const read = (...file) =>
            fs.readFileSync(join(hostedDir, ...file), 'utf8');
        assert.deepEqual(fs.readdirSync(hostedDir).sort(), [
            '3rdpartylicenses.txt',
            'browser',
        ]);
        assert.deepEqual(fs.readdirSync(join(hostedDir, 'browser')).sort(), [
            'assets',
            'index.html',
            'main-AbCd_1-2.js',
        ]);
        assert.equal(read('browser', 'index.html'), page('/'));
        assert.equal(read('browser', 'main-AbCd_1-2.js'), 'main');
        assert.equal(read('browser', 'assets', 'i18n', 'fr.json'), '{}');
        // The desktop's own page keeps its base.
        assert.equal(
            fs.readFileSync(join(webDir, 'index.html'), 'utf8'),
            page('./')
        );

        // Another build in that folder: refused, and nothing is touched.
        write(join(webDir, 'index.html'), page('/'));
        assert.throws(
            () => buildHostedPwaFromWeb(webDir, hostedDir),
            /is not the desktop build/
        );
        write(join(webDir, 'index.html'), page('./'));
        fs.renameSync(
            join(webDir, 'main-AbCd_1-2.js'),
            join(webDir, 'main.js')
        );
        assert.throws(
            () => buildHostedPwaFromWeb(webDir, hostedDir),
            /not a production build/
        );
        assert.equal(read('browser', 'index.html'), page('/'));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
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

    // Each association needs its own extension: Electron Builder derives the
    // per-extension NSIS registry entries from `ext`.
    const extensions = electronBuilderConfig.fileAssociations.map(
        (association) => association.ext
    );
    assert.equal(new Set(extensions).size, extensions.length);
});

test('no auto-update feed is packaged', () => {
    // Aurora has no automatic updates (Hugo #434; again on 17 Nov 2026 at
    // 01:28: « il faudrait carrément le désactiver ou le supprimer »). Only an
    // explicit null stops electron-builder from writing `app-update.yml` into
    // the installer and `latest.yml` beside it: left out, it guesses a GitHub
    // feed from `repository`, a CI slug, GH_TOKEN or the git origin
    // (app-builder-lib `getPublishConfigsForUpdateInfo`).
    assert.equal(electronBuilderConfig.publish, null);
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
        electronAfterPackSource,
        /assertNoEmbeddedMpvNativeFolder\(getResourceDir\(params\)\)/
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

test('native modules are unpacked from app.asar', () => {
    const asarUnpack = electronBuilderConfig.asarUnpack ?? [];

    for (const requiredPattern of ['**/*.node', '**/*.dll']) {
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

// The app can be downloaded by anyone (C732, 28 Dec 2026): IPTVnator's licence
// asks for its notice in every copy, and FFmpeg's (GPL 3, 6 d) for clear
// directions to its source code.
test('the package carries the notices it owes, and they name the ffmpeg it ships', async () => {
    const workspace = join(currentDir, '..', '..');
    const builderRequire = createRequire(require.resolve('electron-builder'));
    const { copyFiles, getFileMatchers } = builderRequire(
        'app-builder-lib/out/fileMatcher'
    );
    const app = fs.mkdtempSync(join(os.tmpdir(), 'aurora-notices-'));
    try {
        await copyFiles(
            getFileMatchers(electronBuilderConfig, 'extraFiles', app, {
                macroExpander: (text) => text,
                customBuildOptions: electronBuilderConfig.win,
                globalOutDir: join(workspace, 'dist', 'executables'),
                defaultSrc: workspace,
            })
        );
        const shipped = (name) => fs.readFileSync(join(app, name), 'utf8');
        assert.deepEqual(fs.readdirSync(app).sort(), [
            'LICENSE.md',
            'THIRD-PARTY-NOTICES.txt',
        ]);
        assert.match(shipped('LICENSE.md'), /Copyright \(c\) 2019-2026 4gray/);
        const notices = shipped('THIRD-PARTY-NOTICES.txt');
        const ffmpeg = dirname(require.resolve('ffmpeg-static/package.json'));
        const { RELEASE } = require(join(ffmpeg, 'win32-x64.js'));
        const lines = notices.split(/\r?\n/);
        const build = 'https://github.com/GyanD/codexffmpeg/releases/tag';
        for (const line of [
            `2. FFmpeg ${RELEASE.version} - GNU General Public License, version 3`,
            `The build itself: ${build}/${RELEASE.version}`,
        ])
            assert.ok(lines.includes(line), line);
        // Its maker's own words, laid beside it by its install.
        const readme = join(ffmpeg, 'ffmpeg.exe.README');
        if (fs.existsSync(readme)) {
            const [, source] = /^Source Code: (\S+)/m.exec(
                fs.readFileSync(readme, 'utf8')
            );
            assert.ok(notices.includes(source), source);
        }
    } finally {
        fs.rmSync(app, { recursive: true, force: true });
    }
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

test('afterPack and the package verifier no longer load the embedded MPV packaging', () => {
    // C318 c (3b3b2b): neither the afterPack hook nor the verifier loads the
    // runtime packaging, the frame-copy profile or the frame-copy helpers.
    for (const source of [electronAfterPackSource, packageLayoutVerifier]) {
        for (const removedModule of [
            /require\(['"]\.\/embedded-mpv-packaging\.cjs['"]\)/,
            /require\(['"]\.\/linux-frame-copy-profile\.cjs['"]\)/,
            /require\(['"]\.\/embedded-mpv-frame-copy-files\.cjs['"]\)/,
        ]) {
            assert.doesNotMatch(source, removedModule);
        }
    }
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

test('a package carries no embedded MPV native folder', async () => {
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

        for (const platform of ['win32']) {
            const appOutDir = join(projectDir, `out-${platform}`);
            const resourceDir = join(appOutDir, 'resources');
            // The one SQLite engine every package carries: afterPack
            // refuses a package without it.
            const engines = join(
                resourceDir,
                'app.asar.unpacked',
                'node_modules',
                'better-sqlite3',
                'prebuilds'
            );
            fs.mkdirSync(engines, { recursive: true });
            fs.writeFileSync(join(engines, 'win32-x64.node'), 'engine');
            // And the ffmpeg of the sound relay.
            const ffmpeg = join(
                resourceDir,
                'app.asar.unpacked',
                'node_modules',
                'ffmpeg-static'
            );
            fs.mkdirSync(ffmpeg, { recursive: true });
            fs.writeFileSync(join(ffmpeg, 'ffmpeg.exe'), 'ffmpeg');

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
        for (const platform of ['win32']) {
            const appOutDir = join(projectDir, `out-${platform}`);
            const resourceDir = join(appOutDir, 'resources');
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
