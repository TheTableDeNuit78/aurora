/** What the phone app declares, read in its sources: `node --test mobile-shell/tests/phone-manifest.test.mjs`. */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ANDROID = fileURLToPath(new URL('../android/', import.meta.url));
const MAIN = `${ANDROID}app/src/main/`;
/** What the phone calls the app; the code keeps a name of its own. */
const APP_ID = 'aurora.app';
const CODE = 'fr.aurora.telephone';
const read = (path) =>
    readFileSync(path, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const manifest = read(`${MAIN}AndroidManifest.xml`);
const files = (dir) =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) =>
            `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/')
        );

/** Everything Android would copy; a section left out is a copy fully allowed. */
const DOMAINS = [
    'root',
    'file',
    'database',
    'sharedpref',
    'external',
    'device_root',
    'device_file',
    'device_database',
    'device_sharedpref',
];
const excludesAll = (section, name) => {
    assert.doesNotMatch(section, /<include/, `${name} lets something out`);
    for (const domain of DOMAINS) {
        assert.ok(
            section.includes(`<exclude domain="${domain}" path="." />`),
            `${name} lets ${domain} out`
        );
    }
};

test('declares a phone app, not a TV app', () => {
    assert.doesNotMatch(manifest, /leanback|android:banner|faketouch/i);
    assert.doesNotMatch(
        manifest,
        /hardware\.touchscreen"\s+android:required="false"/
    );
    assert.match(manifest, /hardware\.touchscreen"\s+android:required="true"/);
    assert.match(manifest, /android\.intent\.category\.LAUNCHER/);
});

test('asks for the network, its media buttons and his films, and stays able to sleep', () => {
    const rights = [...manifest.matchAll(/<uses-permission\s[^>]*>/g)].map(
        ([tag]) => ({
            name: /android:name="([^"]+)"/.exec(tag)[1],
            removed: tag.includes('tools:node="remove"'),
        })
    );
    const names = (removed) =>
        rights
            .filter((right) => right.removed === removed)
            .map(({ name }) => name.replace('android.permission.', ''))
            .sort();
    assert.deepEqual(names(false), [
        'ACCESS_NETWORK_STATE',
        'FOREGROUND_SERVICE',
        'FOREGROUND_SERVICE_MEDIA_PLAYBACK',
        'INTERNET',
        'POST_NOTIFICATIONS',
        'RECEIVE_BOOT_COMPLETED',
        'RUN_USER_INITIATED_JOBS',
    ]);
    // Media3's player brings it along.
    assert.deepEqual(names(true), ['WAKE_LOCK']);
    // Nor what makes Play Protect block an app from outside the Play Store (check-apk.mjs, BLOCKED).
    const manifests = files(ANDROID).filter((file) =>
        /\/src\/\w+\/AndroidManifest\.xml$/.test(file)
    );
    assert.ok(manifests.length >= 3, manifests.join(', '));
    for (const file of manifests) {
        assert.doesNotMatch(
            read(file),
            /RECEIVE_SMS|READ_SMS|NOTIFICATION_?LISTENER|ACCESSIBILITY/i,
            file
        );
    }
});

/** The one tag of this name: `<service … android:name=".ui.X" … >`. */
const declared = (tag, name) => {
    const found = [
        ...manifest.matchAll(new RegExp(`<${tag}\\s[^>]*>`, 'g')),
    ].filter(([text]) => text.includes(`android:name="${name}"`));
    assert.equal(found.length, 1, `${tag} ${name}`);
    return found[0][0];
};

test('opens to other apps by its icon and « Partager » alone', () => {
    const open = [
        ...manifest.matchAll(/<[\w-]+\s[^>]*android:exported="true"/g),
    ];
    assert.equal(open.length, 1);
    assert.match(declared('activity', '.ui.MainActivity'), /exported="true"/);
    // Shared (6.6): a text or a list, never any file at all.
    const heard = [
        ...manifest.matchAll(/<intent-filter>([\s\S]*?)<\/intent-filter>/g),
    ].map(([, filter]) =>
        [...filter.matchAll(/<(?:action|data) android:\w+="([^"]+)"/g)].map(
            ([, said]) => said
        )
    );
    assert.deepEqual(heard, [
        ['android.intent.action.MAIN'],
        [
            'android.intent.action.SEND',
            'text/plain',
            'audio/mpegurl',
            'audio/x-mpegurl',
            'application/x-mpegurl',
            'application/x-mpegURL',
            'application/vnd.apple.mpegurl',
        ],
    ]);

    const service = declared('service', '.ui.MediaButtonsService');
    assert.match(service, /android:foregroundServiceType="mediaPlayback"/);
    assert.match(
        declared('service', '.FilmTransfer'),
        /android:exported="false"\s+android:permission="android\.permission\.BIND_JOB_SERVICE"/
    );
    // Android refuses a job whose service others could start.
    assert.match(
        declared('service', '.ui.NightUpdate'),
        /android:permission="android\.permission\.BIND_JOB_SERVICE"/
    );
    // A film for one player, by its own address in it: nobody else reads it.
    assert.match(
        declared('provider', '.ui.FilmProvider'),
        /android:exported="false"\s+android:grantUriPermissions="true"/
    );
    const space = declared('activity-alias', '.ui.ManageSpace');
    assert.match(space, /android:targetActivity="\.ui\.MainActivity"/);
    // In full: the build leaves this one as it is, and Android reads « .ui » under APP_ID.
    assert.ok(
        manifest.includes(
            `android:manageSpaceActivity="${CODE}.ui.ManageSpace"`
        )
    );
});

test('stands upright, floats, and no change of the phone makes the page again', () => {
    const main = declared('activity', '.ui.MainActivity');
    assert.match(main, /android:screenOrientation="portrait"/);
    assert.match(main, /android:supportsPictureInPicture="true"/);
    assert.doesNotMatch(main, /adjustPan/);
    const kept = /android:configChanges="([^"]+)"/.exec(main)[1].split('|');
    for (const change of [
        'orientation',
        'screenSize',
        'smallestScreenSize',
        'screenLayout',
        'density',
        'uiMode',
        'fontScale',
        'fontWeightAdjustment',
        'colorMode',
        'layoutDirection',
        'locale',
        'keyboard',
        'keyboardHidden',
        'navigation',
        'touchscreen',
        'mcc',
        'mnc',
        'grammaticalGender',
        'assetsPaths',
    ]) {
        assert.ok(kept.includes(change), change);
    }
});

test('plain http stays allowed, by the setting that lasts', () => {
    assert.doesNotMatch(manifest, /usesCleartextTraffic/);
    assert.match(
        manifest,
        /android:networkSecurityConfig="@xml\/network_security_config"/
    );
    assert.match(
        read(`${MAIN}res/xml/network_security_config.xml`),
        /<base-config cleartextTrafficPermitted="true" \/>/
    );
});

test('Android sends Google no figures about the page', () => {
    assert.match(
        declared('meta-data', 'android.webkit.WebView.MetricsOptOut'),
        /android:value="true"/
    );
});

test('looks for a newer one on GitHub; the public trial key alone, elsewhere', () => {
    assert.match(
        declared('meta-data', 'aurora.update'),
        /android:value="\$\{updateAddress\}"/
    );
    const gradle = read(`${ANDROID}app/build.gradle`);
    const said = (name) =>
        new RegExp(`^def ${name} = (.+)$`, 'm').exec(gradle)?.[1];
    assert.match(
        said('releaseAddress'),
        /^'https:\/\/github\.com\/\w+\/aurora\/releases\/latest\/download\/aurora\.json'$/
    );
    // The computer that runs the simulated phone, through adb: no right to ask for.
    assert.match(said('trialAddress'), /^'http:\/\/127\.0\.0\.1:43390\//);
    assert.equal(
        said('trialKey'),
        "testKey || (keystorePath && file(keystorePath).canonicalFile == file('debug.keystore').canonicalFile)"
    );
    assert.match(
        gradle,
        /release \{\s*manifestPlaceholders = \[updateAddress: trialKey \? trialAddress : releaseAddress\]/
    );
});

test('the trial app alone closes when its screen waits, from its first moment', () => {
    const gradle = read(`${ANDROID}app/build.gradle`);
    assert.match(gradle, /^ {8}buildConfig true$/m);
    assert.deepEqual(
        [...gradle.matchAll(/^ {12}buildConfigField (.+)$/gm)].map(
            ([, field]) => field
        ),
        ["'boolean', 'TRIAL', 'true'", `'boolean', 'TRIAL', "\${trialKey}"`]
    );
    const created =
        /void onCreate\(\) \{([\s\S]*?)\n {4}\}/.exec(
            read(`${MAIN}java/fr/aurora/telephone/ShellApp.java`)
        )?.[1] ?? '';
    // Once a crash is written down, and before anything else is started.
    assert.match(
        created,
        /Crashes\.watch\(this\);\s+if \(BuildConfig\.TRIAL\) ScreenThread\.watch\(\);\s+diesAtStart = /
    );
});

test('one identifier, the same everywhere, and nothing says what the app is', () => {
    const gradle = read(`${ANDROID}app/build.gradle`);
    assert.ok(gradle.includes(`namespace '${CODE}'`));
    assert.ok(gradle.includes(`applicationId '${APP_ID}'`));
    assert.doesNotMatch(APP_ID, /iptv/i);

    const folder = `/java/${CODE.replaceAll('.', '/')}`;
    // What the build writes by itself (BuildConfig) is not ours.
    const sources = files(ANDROID).filter(
        (file) => file.endsWith('.java') && !file.includes('/build/')
    );
    assert.ok(sources.length > 30, `${sources.length} Java files`);
    for (const file of sources) {
        const source = readFileSync(file, 'utf8');
        const declared = /^package ([\w.]+);/m.exec(source)?.[1];
        assert.equal(
            declared?.replaceAll('.', '/'),
            file.slice(file.indexOf('/java/') + 6, file.lastIndexOf('/')),
            file
        );
        assert.ok(file.includes(`${folder}/`), file);
        assert.doesNotMatch(source, /org\.tvshell/, file);
        assert.doesNotMatch(source, /setUserAgentString/, file);
        // The classes and packages of ours it imports exist; one inside another is in the file of that one.
        for (const [, name] of source.matchAll(
            /^import (?:static )?(fr\.aurora\.telephone\.[\w.]+);/gm
        )) {
            if (name.endsWith('.R')) continue;
            const type = /^[a-z\d.]+\.[A-Z]\w*/.exec(name)?.[0] ?? name;
            const path = type.replaceAll('.', '/');
            assert.ok(
                sources.some((other) => other.endsWith(`/${path}.java`)),
                `${file} imports ${name}`
            );
        }
    }
});

test('no account leaves by a backup, and Android asks before erasing', () => {
    assert.match(manifest, /android:allowBackup="false"/);
    assert.match(manifest, /android:hasFragileUserData="true"/);
    assert.match(
        manifest,
        /android:dataExtractionRules="@xml\/data_extraction_rules"/
    );
    assert.match(
        manifest,
        /android:fullBackupContent="@xml\/full_backup_content"/
    );

    const rules = read(`${MAIN}res/xml/data_extraction_rules.xml`);
    for (const name of [
        'cloud-backup',
        'device-transfer',
        'cross-platform-transfer',
    ]) {
        const section = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(
            rules
        );
        assert.ok(section, `${name} is missing: that copy is fully allowed`);
        excludesAll(section[1], name);
    }
    excludesAll(
        read(`${MAIN}res/xml/full_backup_content.xml`),
        'full-backup-content'
    );
});

test('built with the tools of Android 17, made for 16, one chip, without the code nothing calls', () => {
    const gradle = read(`${ANDROID}app/build.gradle`);
    assert.match(gradle, /^\s*compileSdk 37\s*$/m);
    assert.match(gradle, /^\s*targetSdk 36\s*$/m);
    assert.match(gradle, /^\s*minSdk 34\s*$/m);
    assert.match(gradle, /^\s*abiFilters 'arm64-v8a'\s*$/m);
    assert.match(gradle, /^\s*minifyEnabled true\s*$/m);
    assert.match(gradle, /^\s*shrinkResources true\s*$/m);
});

test('the local network: the trial app alone may ask for it', () => {
    assert.doesNotMatch(manifest, /ACCESS_LOCAL_NETWORK/);
    const trial = read(`${ANDROID}app/src/trial/AndroidManifest.xml`);
    assert.deepEqual(
        [...trial.matchAll(/<uses-permission\s+android:name="([^"]+)"/g)].map(
            ([, name]) => name
        ),
        ['android.permission.ACCESS_LOCAL_NETWORK']
    );
    const gradle = read(`${ANDROID}app/build.gradle`);
    assert.deepEqual(
        gradle.match(/^.*src\/trial\/.*$/gm).map((line) => line.trim()),
        [
            "debug { manifest.srcFile 'src/trial/AndroidManifest.xml'; java.srcDir 'src/trial/java' }",
            "if (trialKey) release { manifest.srcFile 'src/trial/AndroidManifest.xml'; java.srcDir 'src/trial/java' }",
        ]
    );
});

test('nothing of the TV is left: its width, its remote, its keys', () => {
    for (const file of ['res/drawable/banner.png', 'assets/tvshell/tv.js']) {
        assert.ok(!existsSync(`${MAIN}${file}`), file);
    }
    const left =
        /layoutWidth|setting_width|setScreenWidth|\btv\.js|__tvShell|FocusFinder|KEYCODE_(DPAD|BACK|MENU)|enableOnBackInvokedCallback/i;
    const sources = [
        ...files(ANDROID).filter(
            (file) =>
                /\/src\/.*\.(java|xml|js|txt)$/.test(file) &&
                !file.includes('/assets/www/')
        ),
        fileURLToPath(new URL('../devserver/server.mjs', import.meta.url)),
    ];
    assert.ok(sources.length > 40, `${sources.length} files`);
    for (const file of sources) {
        assert.doesNotMatch(readFileSync(file, 'utf8'), left, file);
    }
});

test('a silent provider is said in the words the page knows', () => {
    const page = read(
        fileURLToPath(
            new URL(
                '../../libs/shared/interfaces/src/lib/host-connectivity.util.ts',
                import.meta.url
            )
        )
    );
    const [, before, after] = /return `([^`$]+)\$\{endpoint\}([^`$]+)`/.exec(
        page
    );
    const server = read(
        `${ANDROID}backend/src/main/java/${CODE.replaceAll('.', '/')}/backend/WebBackend.java`
    );
    assert.ok(server.includes(`"${before}" + address + "${after}"`), after);
});

test('a page read again: no part still hears the film of the one before', () => {
    const main = read(`${MAIN}java/fr/aurora/telephone/ui/MainActivity.java`);
    const ready = main.match(/void onWebAppReady\(\) \{[\s\S]*?\n {4}\}/)[0];
    const stops = ready.indexOf('onPlaying(false);');
    assert.ok(stops > 0 && stops < ready.indexOf('part.onPageReady()'), ready);
});

test('MainActivity calls every part', () => {
    const sources = files(`${MAIN}java`).map((file) => read(file));
    const parts = sources.flatMap(
        (source) => /class (\w+) extends PhonePart/.exec(source)?.[1] ?? []
    );
    assert.ok(parts.length > 8, parts.join(', '));
    const activity = sources.find((source) =>
        source.includes('class MainActivity ')
    );
    // What a part is given is not one of the parts called.
    const list = /List<PhonePart> parts = ([\s\S]*?);/
        .exec(activity)[1]
        .replace(/\(this[^()]*\)/g, '()');
    for (const part of parts) {
        const field = new RegExp(`(\\w+) = new ${part}\\(this[,)]`).exec(
            activity
        )?.[1];
        assert.match(
            list,
            new RegExp(`new ${part}\\(\\)|\\b${field}\\b`),
            part
        );
    }
});
