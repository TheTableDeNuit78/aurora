/** A trailer YouTube refuses to the page opens there, or the title's other trailers when YouTube does not
 * play it either: the page says « openTrailer », Android does the rest.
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
const inFront = (state = activities()) => state.split('\n').find((line) => line.includes('topResumedActivity')) ?? '';
const start = () => adb('shell', 'am', 'start', '-W', '-n', 'aurora.app/fr.aurora.telephone.ui.MainActivity');

async function until(what, read, attempts = 60, every = 250) {
    for (let attempt = 0; attempt < attempts; attempt++) {
        if (read()) return;
        await delay(every);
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

/** The addresses Android was given until another app is in front. YouTube's first screen, the only one that
 * carries it, gives way to the next within half a second: read at every look, never once it may be gone. */
async function openedElsewhere() {
    const addresses = new Set();
    await until('Another app must open the address', () => {
        const state = activities();
        for (const [, address] of state.matchAll(/dat=(https?:\/\/[^\s}]+)/g)) addresses.add(address);
        const front = inFront(state);
        return front && !front.includes('aurora.app/');
    }, 300, 50);
    return [...addresses];
}

/** What YouTube said to the app of each trailer it was asked, in order; « no answer » past the app's four seconds. */
const youtubeSaid = () =>
    [...adb('logcat', '-d', '-s', 'TvShell').matchAll(/YouTube (?:says of the trailer: (\S*)|does not say if it plays the trailer: )/g)].map(([, said]) => said ?? 'no answer');

/** Back in the app, and still there a second later: YouTube puts its own next screen in front once it is up,
 * and an app opened for the first time asks for its permissions, closed with Back, as anyone would. */
async function comeBack() {
    let asked = false;
    let inARow = 0;
    await until('The app must come back', () => {
        const front = inFront();
        if (front.includes('aurora.app/')) return ++inARow === 4;
        inARow = 0;
        if (front.includes('GrantPermissionsActivity')) {
            if (!asked) {
                const asking = activities().split(/\* Hist /).find((record) => record.includes('GrantPermissionsActivity')) ?? '';
                const from = /launchedFromPackage=(\S+)/.exec(asking)?.[1];
                console.log(`SEEN Android asks something over the app, for ${from ?? 'an app it does not name'}`);
                assert.notEqual(from, 'aurora.app', 'The app itself has nothing to ask.');
                asked = true;
            }
            adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
        }
        start();
        return false;
    });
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
            window.AuroraPhone.tell('openTrailer', other, other);
        }
    });
    await delay(1500);
    assert.match(inFront(), /aurora\.app\//, 'Only a web address leaves the app.');
    console.log('PASS an address that is not of the web goes nowhere');

    // Kept to YouTube, then one YouTube does not have: blocked in a country, it says the same, but not in every country.
    // YouTube may be slow, or take a test machine for a robot: nothing is known then, and the trailer opens.
    const unknown = ['no answer', 'LOGIN_REQUIRED'];
    for (const [name, video, answers] of [
        ['the trailer', 't9af3uvPnGo', ['OK', ...unknown]],
        ['the others of a lost one', 'aaaaaaaaaaa', ['ERROR', 'UNPLAYABLE', ...unknown]],
    ]) {
        const before = youtubeSaid().length;
        await page.evaluate((id) => {
            window.AuroraPhone.tell('openTrailer', `https://www.youtube.com/watch?v=${id}`, 'https://www.youtube.com/results?search_query=Big%20Buck%20Bunny');
        }, video);
        const addresses = await openedElsewhere();
        const said = youtubeSaid().slice(before);
        console.log(`SEEN YouTube says to the app of ${name}: ${said.join(', ') || 'its page does not say'}`);
        assert.equal(said.length, 1, `${name}: the app must ask YouTube once.`);
        assert.ok(answers.includes(said[0]), `${name}: YouTube's page is not read any more: « ${said[0]} ».`);
        const opens = ['ERROR', 'UNPLAYABLE'].includes(said[0]) ? /^https:\/\/www\.youtube\.com\/results/ : /^https:\/\/www\.youtube\.com\/watch/;
        assert.ok(addresses.some((address) => opens.test(address)), `${name}: another address opened: ${addresses.join(', ') || 'none was seen'}`);
        console.log(`PASS ${name} opens outside the app: ${/ (\S+\/\S+) /.exec(inFront())?.[1]}`);
        await comeBack();
    }
    assert.equal(page.url(), address);
    assert.ok(await page.evaluate(() => !!window.AuroraPhone), 'The page must not have moved.');
    console.log('PASS the page is where it was');
} finally {
    await device.close();
    adb('shell', 'am', 'force-stop', 'aurora.app');
}
