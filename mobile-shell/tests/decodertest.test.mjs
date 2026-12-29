/** The player's trial, read in its sources: `node --test mobile-shell/tests/decodertest.test.mjs`. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { shortLengthFilm } from '../tools/short-length-film.mjs';

const ANDROID = fileURLToPath(new URL('../android/', import.meta.url));
const read = (path) => readFileSync(`${ANDROID}${path}`, 'utf8');
const gradle = read('decodertest/build.gradle');

test('our sound decoder is the one its README names, byte for byte', () => {
    const version = /media3-ffmpeg-lgpl:([\d.-]+)@aar/.exec(gradle)?.[1];
    assert.ok(version, 'the decoder is no longer in build.gradle');
    const file = readFileSync(
        `${ANDROID}decoders/io/github/vertualstars/media3-ffmpeg-lgpl/${version}/media3-ffmpeg-lgpl-${version}.aar`
    );
    const print = createHash('sha256').update(file).digest('hex');
    assert.ok(read('decoders/README.md').includes(print), print);
});

test('it goes with one Media3, the one it was built for', () => {
    const decoder = /media3-ffmpeg-lgpl:([\d.]+)-\d+@aar/.exec(gradle)?.[1];
    const asked = [
        ...gradle.matchAll(
            /'androidx\.media3:([\w-]+)'\) \{ version \{ strictly '([\d.]+)' \} \}/g
        ),
    ];
    assert.ok(asked.length > 0, 'Media3 is not asked strictly');
    assert.equal(
        asked.length,
        gradle.match(/androidx\.media3:/g).length,
        'a part of Media3 is asked without « strictly »'
    );
    for (const [, name, version] of asked) assert.equal(version, decoder, name);
});

test('its group is read in our folder and nowhere else', () => {
    assert.match(
        read('settings.gradle').replace(/\s+/g, ' '),
        /exclusiveContent \{ forRepository \{ maven \{ url = uri\("\$\{rootDir\}\/decoders"\) .*filter \{ includeGroup 'io\.github\.vertualstars' \}/
    );
});

test('no other app can open the screen, and it opens one stream at a time', () => {
    const manifest = read('decodertest/src/main/AndroidManifest.xml');
    assert.match(manifest, /android:exported="false"/);
    assert.match(manifest, /android:launchMode="singleTop"/);
    assert.doesNotMatch(manifest, /<intent-filter|<uses-permission/);
});

test('a long press on the icon opens it, in a task of its own', () => {
    const app = read('app/src/main/AndroidManifest.xml');
    assert.match(
        app,
        /"android\.app\.shortcuts" android:resource="@xml\/shortcuts"/
    );
    const shortcut = read('app/src/main/res/xml/shortcuts.xml');
    const target = (what) =>
        new RegExp(`android:target${what}="([\\w.]+)"`).exec(shortcut)?.[1];
    const id = /applicationId '([\w.]+)'/.exec(read('app/build.gradle'))[1];
    assert.equal(target('Package'), id);
    const manifest = read('decodertest/src/main/AndroidManifest.xml');
    assert.ok(manifest.includes(`android:name="${target('Class')}"`));
    // Otherwise it would close Aurora's page, and the film in its small window.
    assert.match(manifest, /android:taskAffinity=""/);
});

test('the app carries the licences of what it plays with', () => {
    const notices = read('app/src/main/assets/tvshell/THIRD-PARTY-NOTICES.txt');
    const asked = [
        ...gradle.matchAll(/'(androidx\.media3:[\w-]+)'.*strictly '([\d.]+)'/g),
        ...gradle.matchAll(/'(io\.github\.[\w.]+:[\w-]+):([\d.-]+)@aar'/g),
    ];
    assert.equal(asked.length, 3);
    for (const [, library, version] of asked) {
        assert.ok(notices.includes(`${version} (${library})`), library);
    }
    const lgpl = read('app/src/main/assets/tvshell/LGPL-2.1.txt');
    assert.match(lgpl, /GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1/);
    assert.match(lgpl, /END OF TERMS AND CONDITIONS/);
});

test('it says « tu », and every text it asks for exists', () => {
    const texts = read('decodertest/src/main/res/values/strings.xml');
    assert.doesNotMatch(texts, /\b(vous|votre|vos)\b/i);
    const known = new Set(
        [...texts.matchAll(/<string name="(\w+)"/g)].map((match) => match[1])
    );
    const java = 'decodertest/src/main/java/fr/aurora/telephone/decodertest/';
    const classes = [
        'DecoderTestActivity',
        'PhoneDecoders',
        'SkipLines',
        'Trial',
    ];
    const asked = classes.flatMap((name) => [
        ...read(`${java}${name}.java`).matchAll(/R\.string\.(\w+)/g),
    ]);
    const layout = read('decodertest/src/main/res/layout/decodertest.xml');
    asked.push(
        ...layout.matchAll(/@string\/(\w+)/g),
        ...read('decodertest/src/main/AndroidManifest.xml').matchAll(
            /@string\/(\w+)/g
        )
    );
    const used = new Set(asked.map((match) => match[1]));
    assert.deepEqual([...used].sort(), [...known].sort());
});

test('the film of the 3-byte lengths really has them', () => {
    const start = [0, 0, 0, 1];
    const film = shortLengthFilm(
        Uint8Array.from(
            [
                ...[...start, 0x09, 0xf0], // a new picture
                ...[...start, 0x67, 0x4d, 0x40, 0x0d, 0xaa], // SPS
                ...[...start, 0x68, 0xee, 0x3c, 0x80], // PPS
                ...[...start, 0x65, 0x88, 0x84, 0x21], // a key picture
                ...[...start, 0x09, 0xf0],
                ...[0, 0, 1, 0x41, 0x9a], // another
            ].flat()
        ),
        { width: 320, height: 180, fps: 25 }
    );
    // The header (avcC): two last bits at 2, a size of 3.
    const header = film.indexOf(
        Buffer.from([1, 0x4d, 0x40, 0x0d, 0xfe, 0xe1, 0, 5, 0x67])
    );
    assert.ok(header > 0, 'no header with a size of 3');
    // SimpleBlocks: track 1, the time, key or not, then the length on 3 bytes.
    const key = Buffer.from([
        0x81, 0, 0, 0x80, 0, 0, 4, 0x65, 0x88, 0x84, 0x21,
    ]);
    const next = Buffer.from([0x81, 0, 40, 0, 0, 0, 2, 0x41, 0x9a]);
    assert.ok(film.includes(key), 'the key picture');
    assert.ok(film.includes(next), 'the next one, 40 ms later');
});
