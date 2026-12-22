/** Native smoke test: install a debug APK on an emulator first, then:
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-file-input.mjs emulator-5554
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _android } from '@playwright/test';

const serial = process.argv[2];
assert.ok(serial?.startsWith('emulator-'), 'An explicit emulator serial is required; physical devices are excluded.');
assert.ok(process.env.ANDROID_HOME, 'Set ANDROID_HOME to the Android SDK.');
const adb = (...args) => execFileSync(join(process.env.ANDROID_HOME, 'platform-tools/adb'), ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000 });
const resumed = () => adb('shell', 'dumpsys', 'activity', 'activities').split('\n').find((line) => line.includes('topResumedActivity=')) || '';
async function waitFor(check, message) {
    for (let attempt = 0; attempt < 30; attempt++) {
        if (check()) return;
        await delay(200);
    }
    assert.fail(message);
}
const SCREEN = '/data/local/tmp/picker-test.xml';
/** Android draws its picker bit by bit, and its screen cannot be read while one window replaces another: read again until the label is there. */
async function tap(label) {
    let node;
    for (const end = Date.now() + 20000; !node && Date.now() < end; await delay(300)) {
        // An unread screen leaves no file: the one before must not answer for it.
        const xml = adb('shell', `rm -f ${SCREEN}; uiautomator dump --compressed ${SCREEN} >/dev/null 2>&1; cat ${SCREEN} 2>/dev/null; true`);
        node = (xml.match(/<node\b[^>]+>/g) || []).find((node) => node.includes(`text="${label}"`) || node.includes(`content-desc="${label}"`));
    }
    assert.ok(node, `Native picker action missing: ${label}`);
    const [, x1, y1, x2, y2] = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
    adb('shell', 'input', 'tap', String((+x1 + +x2) / 2), String((+y1 + +y2) / 2));
}

const temp = mkdtempSync(join(tmpdir(), 'iptvnator-picker-'));
let device;
try {
    adb('shell', 'am', 'start', '-n', 'aurora.app/fr.aurora.telephone.ui.MainActivity');
    device = (await _android.devices({ omitDriverInstall: true })).find((device) => device.serial() === serial);
    assert.ok(device, 'Emulator was not found by Playwright.');
    const page = await (await device.webView({ pkg: 'aurora.app' })).page();
    await page.waitForLoadState('domcontentloaded');
    async function open(accept) {
        await page.evaluate((accept) => {
            document.getElementById('synthetic-file-input')?.remove();
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = accept;
            input.id = 'synthetic-file-input';
            input.style.cssText = 'position:fixed;top:10px;left:10px;z-index:2147483647';
            window.__syntheticFileResult = null;
            input.onchange = async () => { window.__syntheticFileResult = await input.files[0].text(); };
            document.body.append(input);
        }, accept);
        await page.locator('#synthetic-file-input').click();
        await waitFor(() => /documentsui/.test(resumed()), 'HTML input did not open the native document picker.');
    }
    for (const [extension, accept, content] of [
        ['m3u', '.m3u,.m3u8', '#EXTM3U\n#EXTINF:-1,Synthetic Channel\nhttps://stream.example/live.m3u8\n'],
        ['json', '.json,application/json', '{"synthetic":true}'],
    ]) {
        const name = `iptvnator-synthetic.${extension}`;
        writeFileSync(join(temp, name), content);
        adb('push', join(temp, name), `/sdcard/Download/${name}`);
        await open(accept);
        await tap('Show roots');
        await tap('Downloads');
        await tap(name);
        await waitFor(() => /fr\.aurora\.telephone/.test(resumed()), 'Picker did not return to the app.');
        await page.waitForFunction(() => window.__syntheticFileResult !== null);
        assert.equal(await page.evaluate(() => window.__syntheticFileResult), content);
        console.log(`PASS native ${extension} selection reaches the HTML file reader`);
    }
    await open('.json');
    adb('shell', 'input', 'keyevent', '4');
    await waitFor(() => /fr\.aurora\.telephone/.test(resumed()), 'Cancel did not return to the app.');
    assert.equal(await page.locator('#synthetic-file-input').evaluate((input) => input.files.length), 0);
    await open('.json');
    adb('shell', 'input', 'keyevent', '4');
    console.log('PASS cancellation clears the pending callback and allows another picker');
} finally {
    await device?.close();
    adb('shell', 'rm', '-f', '/sdcard/Download/iptvnator-synthetic.m3u', '/sdcard/Download/iptvnator-synthetic.json', SCREEN);
    rmSync(temp, { recursive: true, force: true });
}
