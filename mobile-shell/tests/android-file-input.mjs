/** Native smoke test: install a debug APK on an emulator first, then:
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-file-input.mjs emulator-5554
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _android } from '@playwright/test';

const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-'),
    'An explicit emulator serial is required; physical devices are excluded.'
);
assert.ok(process.env.ANDROID_HOME, 'Set ANDROID_HOME to the Android SDK.');
const adb = (...args) =>
    execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        ['-s', serial, ...args],
        { encoding: 'utf8', timeout: 20000 }
    );
const resumed = () =>
    adb('shell', 'dumpsys', 'activity', 'activities')
        .split('\n')
        .find((line) => line.includes('topResumedActivity=')) || '';
async function waitFor(check, message, attempts = 30) {
    for (let attempt = 0; attempt < attempts; attempt++) {
        if (check()) return;
        await delay(200);
    }
    assert.fail(message);
}
const SCREEN = '/data/local/tmp/picker-test.xml';
/** Android draws its picker bit by bit, and its screen cannot be read while one window replaces another: read again until the label is there, and can be touched. */
async function tap(label) {
    let node;
    for (
        const end = Date.now() + 20000;
        !node && Date.now() < end;
        await delay(300)
    ) {
        // An unread screen leaves no file: the one before must not answer for it.
        const xml = adb(
            'shell',
            `rm -f ${SCREEN}; uiautomator dump --compressed ${SCREEN} >/dev/null 2>&1; cat ${SCREEN} 2>/dev/null; true`
        );
        node = (xml.match(/<node\b[^>]+>/g) || []).find(
            (node) =>
                !node.includes(' enabled="false"') &&
                ['text', 'content-desc', 'resource-id'].some((name) =>
                    node.includes(` ${name}="${label}"`)
                )
        );
    }
    assert.ok(node, `Native picker action missing: ${label}`);
    const [, x1, y1, x2, y2] = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(
        node
    );
    adb(
        'shell',
        'input',
        'tap',
        String((+x1 + +x2) / 2),
        String((+y1 + +y2) / 2)
    );
}

const SAVED = '/sdcard/Download/iptvnator-synthetic-saved.json';
const isSaved = () =>
    adb('shell', `ls ${SAVED} 2>/dev/null; true`).trim() !== '';
const inApp = () => /fr\.aurora\.telephone/.test(resumed());
/** The button of Android's « Save » window: its word changes with the version, not its name. */
const SAVE = 'android:id/button1';

/** « Partager » of another app: no class named, Android finds Aurora by what it says it takes. */
const share = (type, ...what) =>
    adb(
        'shell',
        'am',
        'start',
        '-a',
        'android.intent.action.SEND',
        '-t',
        type,
        ...what,
        '-p',
        'aurora.app'
    );
const MESSAGE =
    'Voici ton lien : http://tv.example:8080/get.php?username=synthetic&password=secret&type=m3u_plus';

const temp = mkdtempSync(join(tmpdir(), 'iptvnator-picker-'));
let device;
try {
    // 6.6: shared to a closed Aurora, a provider's message opens it, on « Ajouter une source » filled in.
    adb('shell', 'am', 'force-stop', 'aurora.app');
    share('text/plain', '--es', 'android.intent.extra.TEXT', `'${MESSAGE}'`);
    device = (await _android.devices({ omitDriverInstall: true })).find(
        (device) => device.serial() === serial
    );
    assert.ok(device, 'Emulator was not found by Playwright.');
    const page = await (await device.webView({ pkg: 'aurora.app' })).page();
    await page.waitForLoadState('domcontentloaded');
    const adding = page.locator('app-add-playlist');
    async function closeAdding() {
        adb('shell', 'input', 'keyevent', '4');
        await adding.waitFor({ state: 'detached' });
        assert.ok(inApp(), 'Back closes the dialog, not the app.');
    }
    await adding
        .locator('[data-test-id="auto-detect-candidate"]', {
            hasText: 'synthetic',
        })
        .first()
        .waitFor();
    assert.equal(await adding.locator('textarea').inputValue(), MESSAGE);
    await closeAdding();
    console.log(
        'PASS a message shared to a closed Aurora opens it on the account it holds'
    );

    /** The file the picker just lent to Aurora, shared to it: what an app of files does with its own. */
    async function shareLent(name, content) {
        const lent = adb('shell', 'dumpsys', 'activity', 'permissions');
        const address = /content:\/\/[^\s\]}]+\/document\/[^\s\]}]+/.exec(
            lent
        )?.[0];
        assert.ok(address, `No file lent to Aurora:\n${lent.slice(0, 2000)}`);
        share(
            'audio/x-mpegurl',
            '--eu',
            'android.intent.extra.STREAM',
            `'${address}'`
        );
        const file = adding.locator('.file-selected');
        await file.waitFor();
        assert.equal(
            await file.locator('.file-selected__name').innerText(),
            name
        );
        // Its size: the page has read it, whole.
        assert.match(
            await file.locator('.file-selected__size').innerText(),
            new RegExp(`^${content.length}\\D`)
        );
        await closeAdding();
        console.log(
            'PASS a list shared to an open Aurora is there, whole, and waits for its button'
        );
    }
    async function open(accept) {
        await page.evaluate((accept) => {
            document.getElementById('synthetic-file-input')?.remove();
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = accept;
            input.id = 'synthetic-file-input';
            input.style.cssText =
                'position:fixed;top:10px;left:10px;z-index:2147483647';
            window.__syntheticFileResult = null;
            input.onchange = async () => {
                window.__syntheticFileResult = await input.files[0].text();
            };
            document.body.append(input);
        }, accept);
        await page.locator('#synthetic-file-input').click();
        await waitFor(
            () => /documentsui/.test(resumed()),
            'HTML input did not open the native document picker.'
        );
    }
    for (const [extension, accept, content] of [
        [
            'm3u',
            '.m3u,.m3u8',
            '#EXTM3U\n#EXTINF:-1,Synthetic Channel\nhttps://stream.example/live.m3u8\n',
        ],
        ['json', '.json,application/json', '{"synthetic":true}'],
    ]) {
        const name = `iptvnator-synthetic.${extension}`;
        writeFileSync(join(temp, name), content);
        adb('push', join(temp, name), `/sdcard/Download/${name}`);
        await open(accept);
        await tap('Show roots');
        await tap('Downloads');
        await tap(name);
        await waitFor(
            () => /fr\.aurora\.telephone/.test(resumed()),
            'Picker did not return to the app.'
        );
        await page.waitForFunction(() => window.__syntheticFileResult !== null);
        assert.equal(
            await page.evaluate(() => window.__syntheticFileResult),
            content
        );
        console.log(
            `PASS native ${extension} selection reaches the HTML file reader`
        );
        if (extension === 'm3u') await shareLent(name, content);
    }
    await open('.json');
    adb('shell', 'input', 'keyevent', '4');
    await waitFor(
        () => /fr\.aurora\.telephone/.test(resumed()),
        'Cancel did not return to the app.'
    );
    assert.equal(
        await page
            .locator('#synthetic-file-input')
            .evaluate((input) => input.files.length),
        0
    );
    await open('.json');
    adb('shell', 'input', 'keyevent', '4');
    console.log(
        'PASS cancellation clears the pending callback and allows another picker'
    );

    /** Android's « Save » window, asked for as phone-save-file.ts does. How it ends comes later, in __syntheticSaved. */
    async function save(text, cut) {
        await waitFor(inApp, 'The app must be back before a file is saved.');
        const asked = await page.evaluate(
            async ([pieces, name]) => {
                const answer = (order) =>
                    new Promise((resolve) => {
                        const heard = ({ detail }) => {
                            if (detail.order !== order) return;
                            window.removeEventListener('aurora:app', heard);
                            resolve(detail.args[0]);
                        };
                        window.addEventListener('aurora:app', heard);
                    });
                const ask = (order, ...told) => {
                    const late = new Promise((_, reject) =>
                        setTimeout(reject, 5000, new Error(`No « ${order} ».`))
                    );
                    const heard = answer(order);
                    window.AuroraPhone.tell(...told);
                    return Promise.race([heard, late]);
                };
                window.__syntheticSaved = 'waiting';
                answer('fileSaved').then((how) => {
                    window.__syntheticSaved = how;
                });
                await ask(
                    'fileHeard',
                    'filePart',
                    'left by an earlier try',
                    true
                );
                await ask('fileHeard', 'filePart', pieces[0], true);
                await ask('fileHeard', 'filePart', pieces[1], false);
                return ask('fileAsked', 'saveFile', name);
            },
            [[text.slice(0, cut), text.slice(cut)], SAVED.split('/').pop()]
        );
        assert.equal(asked, true, 'The app must say that the window is there.');
        await waitFor(
            () => /documentsui/.test(resumed()),
            'The page did not open the « Save » window.'
        );
    }
    const ended = async () => {
        await page.waitForFunction(() => window.__syntheticSaved !== 'waiting');
        return page.evaluate(() => window.__syntheticSaved);
    };

    // As long as a real piece, and cut in the middle of a face: the two halves must meet again.
    const text = JSON.stringify({
        synthetic: 'é',
        long: '"'.repeat(400_000),
        face: '😀',
    });
    adb('shell', 'rm', '-f', SAVED);
    await save(text, text.indexOf('😀') + 1);
    await tap('Show roots');
    await tap('Downloads');
    await tap(SAVE);
    assert.equal(await ended(), true, 'The file must be written.');
    assert.equal(
        adb('shell', 'sha256sum', SAVED).split(' ')[0],
        createHash('sha256').update(text).digest('hex'),
        'Not one letter may change.'
    );
    console.log(
        'PASS a file of the page is written where the user says, whole'
    );

    adb('shell', 'rm', '-f', SAVED);
    await save('{}', 1);
    adb('shell', 'input', 'keyevent', '4');
    assert.equal(
        await ended(),
        null,
        'A window closed is neither a success nor a failure.'
    );
    assert.equal(isSaved(), false, 'A window closed must leave no file.');
    console.log('PASS the save window closed by the user leaves no file');

    // Last: this page dies with the app.
    await save('{}', 1);
    await tap('Show roots');
    await tap('Downloads');
    await waitFor(() => {
        adb('shell', 'am', 'kill', 'aurora.app');
        return !adb('shell', 'pidof aurora.app || true').trim();
    }, 'Android must close the app under its window.');
    await tap(SAVE);
    await waitFor(isSaved, 'Android itself makes the file, empty.');
    await waitFor(inApp, 'The app must come back.', 150);
    await waitFor(
        () => !isSaved(),
        'An empty file would pass for a backup.',
        150
    );
    console.log(
        'PASS closed by Android under the save window, the app leaves no empty file'
    );
} finally {
    await device?.close();
    adb(
        'shell',
        'rm',
        '-f',
        '/sdcard/Download/iptvnator-synthetic.m3u',
        '/sdcard/Download/iptvnator-synthetic.json',
        SAVED,
        SCREEN
    );
    rmSync(temp, { recursive: true, force: true });
}
