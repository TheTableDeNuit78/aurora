/** A trailer its owner keeps to YouTube opens there: the page says « openLink », Android does the rest.
 * Requires a debug APK on a test emulator, with the network.
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-trailer.mjs emulator-5554
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _android } from '@playwright/test';

const serial = process.argv[2];
assert.ok(serial?.startsWith('emulator-') && process.env.ANDROID_HOME, 'Set ANDROID_HOME and pass an emulator serial.');
const adb = (...args) => execFileSync(join(process.env.ANDROID_HOME, 'platform-tools/adb'), ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000, maxBuffer: 64 * 1024 * 1024 });
const activities = () => adb('shell', 'dumpsys', 'activity', 'activities');
const inFront = () => activities().split('\n').find((line) => line.includes('topResumedActivity')) ?? '';
const start = () => adb('shell', 'am', 'start', '-W', '-n', 'aurora.app/fr.aurora.telephone.ui.MainActivity');

async function until(what, read) {
    for (let attempt = 0; attempt < 60; attempt++) {
        if (read()) return;
        await delay(250);
    }
    assert.fail(`${what}. In front: ${inFront().trim()}`);
}

/** What YouTube's real frame says to the page, asked as trailer-refusal.ts asks. */
function askYoutube(page, video) {
    return page.evaluate(async (id) => {
        const frame = document.createElement('iframe');
        frame.allow = 'autoplay; encrypted-media';
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        const origin = encodeURIComponent(location.origin);
        frame.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&enablejsapi=1&origin=${origin}`;
        document.body.append(frame);
        const heard = [];
        const asking = setInterval(() => frame.contentWindow?.postMessage('{"event":"listening"}', '*'), 250);
        await new Promise((done) => {
            setTimeout(done, 20000);
            window.addEventListener('message', (message) => {
                if (message.source !== frame.contentWindow) return;
                clearInterval(asking);
                const { event, info } = JSON.parse(message.data);
                const said = typeof info === 'number' ? `${event} ${info}` : event;
                if (!heard.includes(said)) heard.push(said);
                if (event === 'onError' || said === 'onStateChange 1') done();
            });
        });
        clearInterval(asking);
        frame.remove();
        return heard;
    }, video);
}

const device = (await _android.devices({ omitDriverInstall: true })).find((value) => value.serial() === serial);
assert.ok(device, 'Emulator was not found.');
try {
    start();
    const page = await (await device.webView({ pkg: 'aurora.app' })).page();
    await page.waitForFunction(() => window.AuroraPhone && !document.getElementById('initial-splash'));

    // A measure, it refuses nothing: YouTube may take a test machine for a robot.
    for (const [name, video] of [['free', 'M7lc1UVf-VE'], ['kept to YouTube', 't9af3uvPnGo']]) {
        const heard = await askYoutube(page, video).catch((error) => [error.message]);
        console.log(`SEEN a video ${name}: ${heard.join(', ') || 'no answer'}`);
    }

    const address = page.url();
    await page.evaluate(() => {
        for (const other of ['intent:#Intent;action=android.settings.SETTINGS;end', 'file:///sdcard/', '', null]) {
            window.AuroraPhone.tell('openLink', other);
        }
    });
    await delay(1500);
    assert.match(inFront(), /aurora\.app\//, 'Only a web address leaves the app.');
    console.log('PASS an address that is not of the web goes nowhere');

    await page.evaluate(() => window.AuroraPhone.tell('openLink', 'https://www.youtube.com/watch?v=t9af3uvPnGo'));
    await until('Another app must open the address', () => inFront() && !inFront().includes('aurora.app/'));
    assert.match(activities(), /dat=https:\/\/www\.youtube\.com\//);
    console.log(`PASS the trailer opens outside the app: ${/ (\S+\/\S+) /.exec(inFront())?.[1]}`);

    // An app opened for the first time asks for its own permissions, and Android lays them over
    // whatever is in front: closed with Back, as anyone would, then the app again.
    start();
    let asked = false;
    await until('The app must come back', () => {
        const front = inFront();
        if (!front.includes('GrantPermissionsActivity')) return front.includes('aurora.app/');
        if (!asked) {
            const asking = activities().split(/\* Hist /).find((record) => record.includes('GrantPermissionsActivity')) ?? '';
            const from = /launchedFromPackage=(\S+)/.exec(asking)?.[1];
            console.log(`SEEN Android asks something over the app, for ${from ?? 'an app it does not name'}`);
            assert.notEqual(from, 'aurora.app', 'The app itself has nothing to ask.');
            asked = true;
        }
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
        start();
        return false;
    });
    assert.equal(page.url(), address);
    assert.ok(await page.evaluate(() => !!window.AuroraPhone), 'The page must not have moved.');
    console.log('PASS the page is where it was');
} finally {
    await device.close();
    adb('shell', 'am', 'force-stop', 'aurora.app');
}
