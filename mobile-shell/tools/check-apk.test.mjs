/** `node --test mobile-shell/tools/*.test.mjs`. With the Android tools (ANDROID_HOME), a real small app too. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
    existsSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import sharp from 'sharp';
import {
    check,
    findAapt2,
    readManifest,
    readReferences,
    readZip,
} from './check-apk.mjs';

const TOOL = fileURLToPath(new URL('./check-apk.mjs', import.meta.url));
const ASSETS = new URL('../android/app/src/main/assets/', import.meta.url);
const TV_ART = new URL(
    '../../tv-shell/android/app/src/main/res/',
    import.meta.url
);
const references = readReferences();

/** What `aapt2 dump xmltree` prints for our manifest. */
const MANIFEST = `N: android=http://schemas.android.com/apk/res/android (line=2)
  E: manifest (line=2)
    A: http://schemas.android.com/apk/res/android:versionCode(0x0101021b)=7
    A: http://schemas.android.com/apk/res/android:versionName(0x0101021c)="0.1.0" (Raw: "0.1.0")
    A: package="aurora.app" (Raw: "aurora.app")
      E: uses-permission (line=11)
        A: http://schemas.android.com/apk/res/android:name(0x01010003)="android.permission.INTERNET" (Raw: "android.permission.INTERNET")
      E: uses-permission (line=12)
        A: http://schemas.android.com/apk/res/android:name(0x01010003)="android.permission.ACCESS_NETWORK_STATE" (Raw: "android.permission.ACCESS_NETWORK_STATE")
      E: queries (line=14)
          E: provider (line=15)
            A: http://schemas.android.com/apk/res/android:authorities(0x01010018)="org.videolan.vlc" (Raw: "org.videolan.vlc")
      E: application (line=30)
        A: http://schemas.android.com/apk/res/android:name(0x01010003)="fr.aurora.telephone.ShellApp" (Raw: "fr.aurora.telephone.ShellApp")
        A: http://schemas.android.com/apk/res/android:allowBackup(0x01010280)=false
        A: http://schemas.android.com/apk/res/android:fullBackupContent(0x010104eb)=@0x7f0a0001
        A: http://schemas.android.com/apk/res/android:hasFragileUserData(0x010105c1)=true
        A: http://schemas.android.com/apk/res/android:dataExtractionRules(0x0101063e)=@0x7f0a0000
          E: meta-data (line=40)
            A: http://schemas.android.com/apk/res/android:name(0x01010003)="aurora.update" (Raw: "aurora.update")
            A: http://schemas.android.com/apk/res/android:value(0x01010024)="https://github.com/TheTableDeNuit78/aurora/releases/latest/download/aurora.json" (Raw: "https://github.com/TheTableDeNuit78/aurora/releases/latest/download/aurora.json")
          E: activity (line=43)
            A: http://schemas.android.com/apk/res/android:name(0x01010003)="fr.aurora.telephone.ui.MainActivity" (Raw: "fr.aurora.telephone.ui.MainActivity")
            A: http://schemas.android.com/apk/res/android:exported(0x01010010)=true
              E: intent-filter (line=48)
                  E: action (line=49)
                    A: http://schemas.android.com/apk/res/android:name(0x01010003)="android.intent.action.MAIN" (Raw: "android.intent.action.MAIN")
          E: activity (line=54)
            A: http://schemas.android.com/apk/res/android:name(0x01010003)="fr.aurora.telephone.ui.SettingsActivity" (Raw: "fr.aurora.telephone.ui.SettingsActivity")
            A: http://schemas.android.com/apk/res/android:exported(0x01010010)=false
`;
const permission = (name) =>
    `      E: uses-permission (line=13)\n        A: http://schemas.android.com/apk/res/android:name(0x01010003)="${name}" (Raw: "${name}")\n`;
const component = (tag, name) =>
    `          E: ${tag} (line=60)\n            A: http://schemas.android.com/apk/res/android:name(0x01010003)="${name}" (Raw: "${name}")\n`;
const asking = (name) =>
    MANIFEST.replace('      E: queries', permission(name) + '      E: queries');
/** The same, looking for a newer one where the simulated phone does. */
const trial = (manifest) =>
    manifest.replaceAll(
        /https:\/\/github\.com\/[^"]+/g,
        'http://127.0.0.1:43390/aurora.json'
    );

const picture = await sharp({
    create: { width: 60, height: 60, channels: 4, background: '#101418' },
})
    .composite([
        {
            input: Buffer.from(
                '<svg width="60" height="60"><circle cx="30" cy="30" r="14" fill="#7cf"/></svg>'
            ),
        },
    ])
    .png()
    .toBuffer();

/** An app as it should be, with our own notices. */
const FILES = {
    'AndroidManifest.xml': 'aurora.app',
    'classes.dex': 'window.__IPTVNATOR_CONFIG__ = Object.assign({}',
    'resources.arsc': Buffer.from('Aurora', 'utf16le'),
    'res/a1.png': picture,
    ...Object.fromEntries(
        ['THIRD-PARTY-NOTICES.txt', 'APACHE-2.0.txt'].map((name) => [
            `assets/tvshell/${name}`,
            readFileSync(new URL(`tvshell/${name}`, ASSETS)),
        ])
    ),
    'assets/www/3rdpartylicenses.txt': 'IPTVnator web, MIT',
    'assets/www/main.js':
        'h["X-IPTVnator-Instance-Id"]=i;localStorage.getItem("iptvnator:theme")',
};

/** A zip, one file in two compressed; a library never, and where a page of 16 KB starts. */
function zip(files, { astray = 0 } = {}) {
    const parts = [];
    const list = [];
    let offset = 0;
    for (const [index, [path, content]] of Object.entries(files).entries()) {
        const name = Buffer.from(path);
        const data = Buffer.from(content);
        const library = path.endsWith('.so');
        const compressed = index % 2 && !library;
        const packed = compressed ? deflateRawSync(data) : data;
        const start = offset + 34 + name.length;
        const extra = Buffer.alloc(
            library ? 4 + astray + ((16384 - (start % 16384)) % 16384) : 4
        );
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(extra.length, 28);
        const entry = Buffer.alloc(46);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(compressed ? 8 : 0, 10);
        entry.writeUInt32LE(packed.length, 20);
        entry.writeUInt32LE(data.length, 24);
        entry.writeUInt16LE(name.length, 28);
        entry.writeUInt32LE(offset, 42);
        list.push(entry, name);
        parts.push(local, name, extra, packed);
        offset += 30 + name.length + extra.length + packed.length;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(list.length / 2, 10);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, ...list, end]);
}

const judge = ({ files = {}, manifest = MANIFEST, astray, ...others } = {}) =>
    check({
        ...references,
        ...others,
        manifest,
        apk: zip(
            Object.fromEntries(
                Object.entries({ ...FILES, ...files }).filter(
                    ([, content]) => content !== null
                )
            ),
            { astray }
        ),
    });
const refusedFor = async (change, ...reasons) => {
    const { refusals } = await judge(change);
    assert.equal(refusals.length, reasons.length, refusals.join('\n'));
    reasons.forEach((reason, i) => assert.match(refusals[i], reason));
};

test('takes our app as it is, and says what it read', async () => {
    const { facts, refusals } = await judge();
    assert.deepEqual(refusals, []);
    assert.match(facts[0], /^aurora\.app 0\.1\.0, numéro 7$/);
    assert.match(facts[1], /INTERNET, android\.permission\.ACCESS_NETWORK/);
    assert.match(facts.join('\n'), /logo d’IPTVnator : 1 /);
    assert.match(facts.join('\n'), /plus neuve : https:\/\/github\.com\//);

    // What each part weighs, compressed; here, one file in two is (`zip`).
    const page =
        FILES['assets/www/3rdpartylicenses.txt'].length +
        deflateRawSync(FILES['assets/www/main.js']).length;
    const code = deflateRawSync(FILES['classes.dex']).length;
    const [total] = /\d+(?= octets\))/.exec(facts.join('\n'));
    assert.ok(
        facts.includes(
            `dedans, compressé, en octets : la page ${page}, les morceaux natifs 0, le code ${code}, le reste ${total - page - code}`
        ),
        facts.join('\n')
    );
});

test('refuses an app that looks for a newer one anywhere else', async () => {
    await refusedFor(
        { manifest: MANIFEST.replaceAll('github.com', 'github.example') },
        /ailleurs : https:\/\/github\.example\//
    );
    await refusedFor(
        { manifest: MANIFEST.replaceAll('"aurora.update"', '"other"') },
        /ailleurs : nulle part/
    );
    // The simulated phone's own (tests/android-page-update.mjs).
    await refusedFor({ manifest: trial(MANIFEST) });
});

test('lets the simulated phone’s app alone ask for the local network', async () => {
    const manifest = asking('android.permission.ACCESS_LOCAL_NETWORK');
    await refusedFor({ manifest: trial(manifest) });
    await refusedFor({ manifest }, /ACCESS_LOCAL_NETWORK : pas dans/);
});

test('refuses a right nobody chose, and some whatever the list says', async () => {
    await refusedFor(
        { manifest: asking('android.permission.CAMERA') },
        /CAMERA : pas dans/
    );
    for (const name of [
        'android.permission.REQUEST_INSTALL_PACKAGES',
        'android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION',
        'android.permission.WAKE_LOCK',
        'android.permission.RECEIVE_SMS',
        'android.permission.READ_SMS',
    ]) {
        const rights = structuredClone(references.rights);
        rights.permissions[name] = 'allowed by mistake';
        await refusedFor({ rights, manifest: asking(name) }, new RegExp(name));
    }
    await refusedFor(
        {
            manifest: MANIFEST.replaceAll(
                'permission.INTERNET',
                'permission.NFC'
            ),
        },
        /NFC : pas dans/,
        /pas de permission INTERNET/
    );
});

test('refuses a part nobody chose, not the ones it only looks for', async () => {
    for (const tag of ['service', 'receiver', 'provider']) {
        await refusedFor(
            { manifest: MANIFEST + component(tag, 'com.example.Extra') },
            new RegExp(`${tag} com\\.example\\.Extra`)
        );
    }
    // The app of 29 Dec 2026: Play Protect blocked it on the phone, for the first of these.
    for (const guard of [
        'android.permission.BIND_ACCESSIBILITY_SERVICE',
        'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE',
    ]) {
        const rights = structuredClone(references.rights);
        rights.services['com.example.Lock'] = 'allowed by mistake';
        await refusedFor(
            {
                rights,
                manifest: `${MANIFEST}${component('service', 'com.example.Lock')}            A: http://schemas.android.com/apk/res/android:permission(0x01010006)="${guard}" (Raw: "${guard}")\n`,
            },
            new RegExp(`^com\\.example\\.Lock : ${guard}, Google bloque`)
        );
    }
});

test('refuses a second door, said or implied', async () => {
    await refusedFor(
        {
            manifest: MANIFEST.replace(
                'exported(0x01010010)=false',
                'exported(0x01010010)=true'
            ),
        },
        /^fr\.aurora\.telephone\.ui\.SettingsActivity est ouvert/
    );
    await refusedFor(
        {
            manifest: `${MANIFEST}${component('activity', 'fr.aurora.telephone.Other')}              E: intent-filter (line=61)\n`,
        },
        /^fr\.aurora\.telephone\.Other est ouvert/
    );
});

test('takes the receiver of Google’s tools while Android alone may call it', async () => {
    const name = 'androidx.profileinstaller.ProfileInstallReceiver';
    const guard = references.rights.guards[name];
    const receiver = (permission) =>
        `${MANIFEST}${component('receiver', name)}            A: http://schemas.android.com/apk/res/android:permission(0x01010006)="${permission}" (Raw: "${permission}")
            A: http://schemas.android.com/apk/res/android:exported(0x01010010)=true
`;
    await refusedFor({ manifest: receiver(guard) });
    await refusedFor(
        { manifest: receiver('android.permission.INTERNET') },
        /ProfileInstallReceiver n’est plus réservé par android\.permission\.DUMP/
    );
});

test('refuses what would let the accounts out, or erase them unasked', async () => {
    for (const [from, to, reason] of [
        [/allowBackup(\S+)=false/, 'allowBackup$1=true', /allowBackup/],
        [/.*fullBackupContent.*\n/, '', /fullBackupContent/],
        [/.*dataExtractionRules.*\n/, '', /dataExtractionRules/],
        [/.*hasFragileUserData.*\n/, '', /hasFragileUserData/],
        [
            /( +A: \S+)allowBackup.*\n/,
            '$&$1debuggable(0x0101000f)=true\n',
            /debuggable/,
        ],
        // The app of 23 Dec 2026: its button was grey in Android's settings.
        [
            /( +A: \S+)allowBackup.*\n/,
            '$&$1manageSpaceActivity(0x01010004)=".ui.ManageSpace" (Raw: ".ui.ManageSpace")\n',
            /aurora\.app\.ui\.ManageSpace, que l’app n’a pas/,
        ],
    ]) {
        const manifest = MANIFEST.replace(from, to);
        assert.notEqual(manifest, MANIFEST);
        await refusedFor({ manifest }, reason);
    }
});

test('refuses an identifier that tells each site what the app is', async () => {
    await refusedFor(
        { manifest: MANIFEST.replaceAll('"aurora.app"', '"fr.iptv.app"') },
        /fr\.iptv\.app/
    );
});

test('finds the name in the code, the resources, the page and the paths', async () => {
    for (const [path, content] of [
        ['classes2.dex', 'Welcome to IPTVnator'],
        ['resources.arsc', Buffer.from('iptvnator_mark', 'utf16le')],
        ['res/iptvnator.xml', ''],
        ['assets/www/main.js', '<h1>IPTV Nator</h1>'],
        ['assets/www/IPTVnator.svg', ''],
    ]) {
        await refusedFor(
            { files: { [path]: content } },
            new RegExp(path.replaceAll('.', '\\.'))
        );
    }
});

test('refuses an app without a licence it owes', async () => {
    const path = 'assets/tvshell/THIRD-PARTY-NOTICES.txt';
    const notices = FILES[path].toString('utf8');
    const without = (text) => {
        assert.ok(notices.includes(text), text);
        return { files: { [path]: notices.replaceAll(text, '') } };
    };
    await refusedFor(without('2019-2026 4gray'), /licence d’IPTVnator/);
    await refusedFor(without('(org.nanohttpd:nanohttpd)'), /nanohttpd/);
    await refusedFor(
        { files: { 'assets/tvshell/APACHE-2.0.txt': null } },
        /APACHE-2\.0\.txt manque/
    );
    await refusedFor(
        { files: { 'assets/www/3rdpartylicenses.txt': '' } },
        /3rdpartylicenses\.txt manque/
    );
    for (const line of [
        "    implementation 'com.example:lib:4.5'",
        '    api libs.example',
    ]) {
        await refusedFor(
            { gradle: `${references.gradle}\n${line}\n` },
            /« (4\.5 \(com\.example:lib\)|\? \(libs\.example\)) »/
        );
    }
});

test('refuses a page whose font or icon is missing, not a copy for older engines', async () => {
    const font = 'assets/www/media/a.woff2';
    const icon = 'assets/www/assets/icons/icon-64.png';
    const files = {
        'assets/www/styles.css':
            '@font-face{src:url("./media/a.woff2") format("woff2"),url("./media/a.woff") format("woff")}',
        'assets/www/chunk.js': 'src="./assets/icons/icon-64.png"',
        [font]: 'wOF2',
        [icon]: picture,
    };
    await refusedFor({ files });
    await refusedFor(
        { files: { ...files, [font]: null } },
        /la police assets\/www\/media\/a\.woff2 manque/
    );
    await refusedFor(
        { files: { ...files, [icon]: null } },
        /l’icône assets\/www\/assets\/icons\/icon-64\.png manque/
    );
});

test('refuses a library a phone with pages of 16 KB could not open', async () => {
    // Our sound decoder, as the build puts it in the app.
    const kept = new URL('../android/decoders/', import.meta.url);
    const [aar] = readdirSync(kept, { recursive: true }).filter((path) =>
        path.endsWith('.aar')
    );
    const inside = readZip(
        readFileSync(new URL(aar.replaceAll('\\', '/'), kept))
    );
    const files = Object.fromEntries(
        [...inside]
            .filter(([path]) => path.startsWith('jni/arm64-v8a/'))
            .map(([path, data]) => [path.replace('jni', 'lib'), data])
    );
    const { facts, refusals } = await judge({ files });
    assert.deepEqual(refusals, []);
    assert.match(facts.join('\n'), /pages de 16 Ko : 4$/m);
    const native = Object.values(files).reduce((sum, a) => sum + a.length, 0);
    assert.match(
        facts.join('\n'),
        new RegExp(`, les morceaux natifs ${native}, le code `)
    );

    const path = 'lib/arm64-v8a/libavutil.so';
    const changed = (type, at, value) => {
        const library = Buffer.from(files[path]);
        let header = Number(library.readBigUInt64LE(32));
        while (library.readUInt32LE(header) !== type) header += 56;
        library.writeBigUInt64LE(value, header + at);
        return { files: { [path]: library } };
    };
    await refusedFor(
        changed(1, 48, 4096n),
        /libavutil\.so est fait pour .* 4 Ko/
    );
    await refusedFor(
        changed(0x6474e552, 40, 4096n),
        /libavutil\.so écrit dans une page/
    );
    await refusedFor(
        { files: { [path]: files[path] }, astray: 4096 },
        /libavutil\.so est rangé de travers/
    );
    await refusedFor(
        { files: { 'lib/armeabi-v7a/old.so': '\x7fELF\x01' } },
        /old\.so n’est pas fait pour 64 bits/
    );
});

test('knows IPTVnator’s logo again, resized or recompressed', async () => {
    const { size, pictures } = references.art;
    for (const base64 of Object.values(pictures)) {
        const theirs = sharp(Buffer.from(base64, 'base64'), {
            raw: { width: size, height: size, channels: 3 },
        });
        const copy = await theirs
            .resize(96, 96)
            .webp({ quality: 80 })
            .toBuffer();
        await refusedFor(
            { files: { 'res/zz.webp': copy } },
            /^res\/zz\.webp est/
        );
    }
    await refusedFor(
        { files: { 'res/zz.png': FILES['res/a1.png'].subarray(0, 60) } },
        /ne se lit pas/
    );
});

test(
    'knows its real files again',
    { skip: !existsSync(TV_ART) && 'no tv-shell/ here' },
    async () => {
        const paths = readdirSync(TV_ART, { recursive: true })
            .map((path) => path.replaceAll('\\', '/'))
            .filter((path) => path.endsWith('.png'));
        assert.ok(paths.length > 10, `${paths.length} pictures`);
        for (const path of paths) {
            await refusedFor(
                {
                    files: {
                        'res/zz.png': readFileSync(new URL(path, TV_ART)),
                    },
                },
                /^res\/zz\.png est le logo/
            );
        }
    }
);

test('refuses an app over its ceiling, the one installed alone', async () => {
    const rights = { ...references.rights, maxBytes: 1000 };
    await refusedFor({ rights }, /au-dessus de/);
    const tried = { rights, manifest: trial(MANIFEST) };
    await refusedFor(tried);
    const { facts } = await judge(tried);
    assert.match(facts.join('\n'), /octets\), \d+ fichiers, 0\.0 Mo au plus/);
});

test('never takes an unread app for a right one', () => {
    assert.throws(() => readZip(Buffer.from('not a zip')), /pas une app/);
    const cut = zip(FILES);
    cut.writeUInt32LE(5, cut.indexOf('PK\x01\x02') + 24);
    assert.throws(() => readZip(cut), /ne se lit pas/);
    assert.throws(() => readManifest('error: no such file'), /ne se lit pas/);
});

const aapt2 = findAapt2();
const platforms = join(process.env.ANDROID_HOME ?? '', 'platforms');
test(
    'refuses a real app that asks to install others',
    { skip: !(aapt2 && existsSync(platforms)) && 'no Android tools here' },
    () => {
        const folder = mkdtempSync(join(tmpdir(), 'aurora-check-apk-'));
        try {
            const manifest = join(folder, 'AndroidManifest.xml');
            const apk = join(folder, 'app.apk');
            writeFileSync(
                manifest,
                `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="aurora.app">
                    <uses-permission android:name="android.permission.INTERNET" />
                    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />
                    <application android:allowBackup="false" android:hasFragileUserData="true">
                        <activity android:name="fr.aurora.telephone.ui.MainActivity" android:exported="true" />
                        <service android:name="fr.aurora.telephone.Extra" android:exported="false" />
                    </application>
                </manifest>`
            );
            const sdk = readdirSync(platforms)
                .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
                .map((name) => join(platforms, name, 'android.jar'))
                .findLast((path) => existsSync(path));
            execFileSync(aapt2, [
                'link',
                '-o',
                apk,
                '--manifest',
                manifest,
                '-I',
                sdk,
            ]);
            const run = spawnSync(process.execPath, [TOOL, apk], {
                encoding: 'utf8',
            });
            assert.equal(run.status, 1, run.stdout + run.stderr);
            const refusals = run.stdout
                .split('\n')
                .filter((line) => line.startsWith('REFUS'));
            const said = refusals.join('\n');
            assert.match(said, /REQUEST_INSTALL_PACKAGES/);
            assert.match(said, /service fr\.aurora\.telephone\.Extra/);
            assert.match(said, /dataExtractionRules/);
            // Read for what they are: neither refused.
            assert.doesNotMatch(
                said,
                /allowBackup|FragileUserData|MainActivity/
            );
            assert.doesNotMatch(said, /INTERNET/);
        } finally {
            rmSync(folder, { recursive: true, force: true });
        }
    }
);

test('an app that cannot be read is not a right one', () => {
    const run = spawnSync(
        process.execPath,
        [TOOL, 'nowhere.apk', '--aapt2', 'nowhere'],
        { encoding: 'utf8' }
    );
    assert.equal(run.status, 2, run.stdout + run.stderr);
});
