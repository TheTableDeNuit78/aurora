/** What the phone app declares, read in its sources: `node --test mobile-shell/tests/phone-manifest.test.mjs`. */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ANDROID = fileURLToPath(new URL('../android/', import.meta.url));
const MAIN = `${ANDROID}app/src/main/`;
const APP_ID = 'fr.aurora.telephone';
const read = (path) =>
    readFileSync(path, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const manifest = read(`${MAIN}AndroidManifest.xml`);
const files = (dir) =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/'));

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
    assert.match(manifest, /android\.intent\.category\.LAUNCHER/);
});

test('asks for the network alone', () => {
    const asked = [
        ...manifest.matchAll(/<uses-permission\s+android:name="([^"]+)"/g),
    ];
    assert.deepEqual(
        asked.map((match) => match[1]).sort(),
        [
            'android.permission.ACCESS_NETWORK_STATE',
            'android.permission.INTERNET',
        ]
    );
});

test('one identifier, the same everywhere, and nothing says what the app is', () => {
    const gradle = read(`${ANDROID}app/build.gradle`);
    assert.ok(gradle.includes(`namespace '${APP_ID}'`));
    assert.ok(gradle.includes(`applicationId '${APP_ID}'`));
    assert.doesNotMatch(APP_ID, /iptv/i);

    const folder = `/java/${APP_ID.replaceAll('.', '/')}`;
    const sources = files(ANDROID).filter((file) => file.endsWith('.java'));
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
        // The classes and packages of ours it imports exist.
        for (const [, member, name] of source.matchAll(
            /^import (static )?(fr\.aurora\.telephone\.[\w.]+);/gm
        )) {
            if (name.endsWith('.R')) continue;
            const type = member ? name.slice(0, name.lastIndexOf('.')) : name;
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

test('made for Android 16, one chip, without the code nothing calls', () => {
    const gradle = read(`${ANDROID}app/build.gradle`);
    assert.match(gradle, /^\s*compileSdk 36\s*$/m);
    assert.match(gradle, /^\s*targetSdk 36\s*$/m);
    assert.match(gradle, /^\s*minSdk 34\s*$/m);
    assert.match(gradle, /^\s*abiFilters 'arm64-v8a'\s*$/m);
    assert.match(gradle, /^\s*minifyEnabled true\s*$/m);
    assert.match(gradle, /^\s*shrinkResources true\s*$/m);
});

test('Back reaches the page as long as it comes as a key', () => {
    // An app made for Android 16 gets no Back key without this attribute.
    const activity = files(MAIN).find((file) =>
        file.endsWith('/MainActivity.java')
    );
    assert.equal(
        /android:enableOnBackInvokedCallback="false"/.test(manifest),
        /KEYCODE_BACK/.test(readFileSync(activity, 'utf8'))
    );
});

test('the TV banner is gone', () => {
    assert.ok(!existsSync(`${MAIN}res/drawable/banner.png`));
});
