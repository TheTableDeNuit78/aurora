/** 500 posters seen twice, the app closed in between: how many are downloaded again? Requires a debug
 * APK on a test emulator.
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-poster-cache.mjs emulator-5554
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _android } from '@playwright/test';

const serial = process.argv[2];
assert.ok(serial?.startsWith('emulator-') && process.env.ANDROID_HOME, 'Set ANDROID_HOME and pass an emulator serial.');
const adb = (...args) => execFileSync(join(process.env.ANDROID_HOME, 'platform-tools/adb'), ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000, maxBuffer: 64 * 1024 * 1024 }).trim();

const POSTERS = 500;
const POSTER_BYTES = 100 * 1024;
/** The first WebView that lets an app choose its limit (HttpCache, androidx.webkit 1.17). */
const FIRST_WITH_LIMIT = 151;
const ONE_PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

let asked = [];
let keyGivenAway = false;
const provider = createServer((req, res) => {
    asked.push(req.url);
    if (req.headers.cookie?.includes('aurora-page')) keyGivenAway = true;
    // A real picture, then bytes no disk can pack: what follows a GIF's end is not read.
    res.writeHead(200, { 'Content-Type': 'image/gif', 'Content-Length': POSTER_BYTES, 'Cache-Control': 'public, max-age=31536000' });
    res.end(Buffer.concat([ONE_PIXEL, randomBytes(POSTER_BYTES - ONE_PIXEL.length)]));
});
provider.listen(0, '127.0.0.1');
await once(provider, 'listening');

let device;
let reversed;
async function openApp() {
    adb('shell', 'am', 'start', '-W', '-n', 'aurora.app/fr.aurora.telephone.ui.MainActivity');
    device = (await _android.devices({ omitDriverInstall: true })).find((value) => value.serial() === serial);
    assert.ok(device, 'Emulator was not found.');
    const page = await (await device.webView({ pkg: 'aurora.app' })).page();
    await page.waitForFunction(() => window.AuroraPhone && !document.getElementById('initial-splash'));
    return page;
}
/** Hidden first, as a user leaves it: Android then writes what the page keeps. */
async function closeApp() {
    adb('shell', 'input', 'keyevent', '3');
    await delay(3000);
    await device.close();
    device = undefined;
    adb('shell', 'am', 'force-stop', 'aurora.app');
}
/** Another site than the page's own, as a provider is. Returns how many the provider was asked for. */
async function seePosters(page) {
    asked = [];
    const drawn = await page.evaluate(async ({ site, count }) => {
        const see = (number) => new Promise((resolve) => {
            const poster = new Image();
            poster.onload = () => resolve(1);
            poster.onerror = () => resolve(0);
            poster.src = `${site}/poster-${number}.gif`;
        });
        let drawn = 0;
        for (let from = 0; from < count; from += 10) {
            const row = Array.from({ length: Math.min(10, count - from) }, (_, index) => see(from + index));
            for (const one of await Promise.all(row)) drawn += one;
        }
        return drawn;
    }, { site: `http://localhost:${reversed}`, count: POSTERS });
    assert.equal(drawn, POSTERS, 'Every poster must be drawn.');
    return asked.length;
}

try {
    adb('shell', 'am', 'force-stop', 'aurora.app');
    adb('logcat', '-c');
    reversed = adb('reverse', 'tcp:0', `tcp:${provider.address().port}`);
    // The limit is set by a first opening; the posters are seen with it in place, as on any other day.
    await openApp();
    await closeApp();
    const page = await openApp();
    const version = Number(await page.evaluate(() => /Chrome\/(\d+)/.exec(navigator.userAgent)[1]));
    assert.equal(await seePosters(page), POSTERS, 'The first time, each one comes from the provider.');
    await closeApp();
    const again = await seePosters(await openApp());
    const said = adb('logcat', '-d', '-s', 'TvShell:I').split('\n').filter((line) => line.includes('posters kept:')).pop() ?? '';
    console.log(`WebView ${version}, ${POSTERS} posters of ${POSTER_BYTES / 1024} KB: ${again} downloaded again; ${said.replace(/^.*posters kept: /, '')}`);

    if (version >= FIRST_WITH_LIMIT) {
        assert.ok(Number(/posters kept: (\d+) MB/.exec(said)?.[1]) >= 100, `The limit must be raised: ${said}`);
        assert.ok(again <= POSTERS / 100, `${again} posters were downloaded again.`);
        console.log('PASS the posters already seen are kept');
    } else {
        assert.match(said, /posters kept: this WebView's own limit/);
        console.log(`PASS WebView ${version} cannot be asked for more (${FIRST_WITH_LIMIT} can): the app goes on without it`);
    }
    assert.equal(keyGivenAway, false, "The page's key must not reach a provider.");
} finally {
    provider.close();
    if (reversed) adb('reverse', '--remove', `tcp:${reversed}`);
    await device?.close();
}
