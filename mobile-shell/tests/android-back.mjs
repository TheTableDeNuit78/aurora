/** Android's Back, on a test emulator with the app installed (PhoneBack.java):
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-back.mjs emulator-5554
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _android } from '@playwright/test';

const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-') && process.env.ANDROID_HOME,
    'Set ANDROID_HOME and pass an emulator serial.'
);
const adb = (...args) =>
    execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        ['-s', serial, ...args],
        { encoding: 'utf8', timeout: 20000 }
    );
/** Not by the phone's home screen: Android alone would then close it on Back. */
const open = () =>
    adb(
        'shell',
        'am',
        'start',
        '-W',
        '-a',
        'android.intent.action.MAIN',
        '-c',
        'android.intent.category.LAUNCHER',
        '-n',
        'aurora.app/fr.aurora.telephone.ui.MainActivity'
    );
const inFront = () =>
    adb('shell', 'dumpsys', 'activity', 'activities')
        .split('\n')
        .some(
            (line) =>
                line.includes('topResumedActivity') &&
                line.includes('aurora.app')
        );
const navigation = () =>
    adb('shell', 'settings', 'get', 'secure', 'navigation_mode').trim();
const navigate = (way) =>
    adb(
        'shell',
        'cmd',
        'overlay',
        'enable-exclusive',
        '--category',
        `com.android.internal.systemui.navbar.${way}`
    );

/** The window Android hands its keys to, Back among them. */
const keysGoTo = () =>
    adb('shell', 'dumpsys', 'window')
        .split('\n')
        .find((line) => line.includes('mCurrentFocus'))
        ?.trim();

/** Polls until `right(value)`; otherwise says the last value, and who had the keys. */
async function until(read, right, message) {
    let value;
    for (let attempt = 0; attempt < 40; attempt++) {
        value = await read();
        if (right(value)) return value;
        await delay(250);
    }
    assert.fail(
        `${message} Last read: ${JSON.stringify(value)}. ${keysGoTo()}`
    );
}

const before = navigation();
let device;
try {
    // Once per phone, Android explains the full screen in a window of its own,
    // which takes the keys and does nothing of Back: said to be read already.
    adb(
        'shell',
        'settings',
        'put',
        'secure',
        'immersive_mode_confirmations',
        'confirmed'
    );
    // Before the app opens: Android makes every open screen again for it.
    navigate('gestural');
    await until(navigation, (mode) => mode === '2', 'No gestures.');
    await delay(3000);

    open();
    device = (await _android.devices({ omitDriverInstall: true })).find(
        (value) => value.serial() === serial
    );
    assert.ok(device, 'Emulator was not found.');
    const page = await (await device.webView({ pkg: 'aurora.app' })).page();
    await page.waitForFunction(
        () => window.AuroraPhone && !document.getElementById('initial-splash'),
        null,
        { timeout: 60000 }
    );
    await page.evaluate(() => {
        window.syntheticBacks = 0;
        window.addEventListener('aurora:app', (event) => {
            if (event.detail.order !== 'takeBack' || !window.syntheticSheet)
                return;
            event.preventDefault();
            window.syntheticBacks++;
        });
    });
    const back = () => adb('shell', 'input', 'keyevent', '4');
    /** Something opens over the page, or closes (`takePhoneBack`). */
    const sheet = async (on) => {
        await page.evaluate((opened) => {
            window.syntheticSheet = opened;
            window.AuroraPhone.tell('takesBack', opened);
        }, on);
        await delay(500);
    };
    const backs = () => page.evaluate(() => window.syntheticBacks);
    const taken = (count, message) =>
        until(backs, (value) => value === count, message);

    // -------------------------------------------------- what is open comes first
    await page.evaluate(() => history.pushState({ synthetic: true }, ''));
    const stepped = () =>
        page.evaluate(() => history.state?.synthetic === true);
    await sheet(true);
    back();
    await taken(1, 'What is open must take Back.');
    back();
    await taken(2, 'It must take it for as long as it is open.');
    assert.ok(await stepped(), 'The page must not move under it.');
    assert.ok(inFront(), 'The app must stay.');
    console.log('PASS what is open takes Back, and the page stays under it');

    // --------------------------------------------------- the edges of the screen
    const [wide, high] = /(\d+)x(\d+)/
        .exec(adb('shell', 'wm', 'size'))
        .slice(1)
        .map(Number);
    const { height, dots } = await page.evaluate(() => ({
        height: innerHeight,
        dots: devicePixelRatio,
    }));
    /** From the left edge to the middle, at this height of the page. */
    const swipe = (y) => {
        const at = String(Math.round(high - (height - y) * dots));
        const half = String(Math.round(wide / 2));
        adb('shell', 'input', 'swipe', '1', at, half, at, '250');
    };
    const keep = async (...heights) => {
        await page.evaluate(
            (edges) => window.AuroraPhone.tell('keepEdges', ...edges),
            heights
        );
        await delay(1000);
    };
    swipe(300);
    await taken(3, 'A finger from the edge must be Back.');
    await keep(220, 380);
    swipe(300);
    await delay(1500);
    assert.equal(await backs(), 3, 'On the seek bar, it must not be Back.');
    swipe(600);
    await taken(4, 'Beside the seek bar, it must still be Back.');
    await keep();
    swipe(300);
    await taken(5, 'Its controls gone, both edges are Back again.');
    console.log('PASS the seek bar keeps both its ends, Back all the rest');

    // --------------------------------------- the full screen, one step, then home
    await sheet(false);
    const whole = () =>
        page.evaluate(() => document.fullscreenElement !== null);
    await page.evaluate(() => document.body.requestFullscreen());
    await until(whole, Boolean, 'The page must fill the screen.');
    await delay(1000);
    back();
    await until(whole, (on) => !on, 'Back must leave the full screen.');
    assert.ok(await stepped(), 'It must do nothing more.');
    console.log('PASS Back leaves the full screen, and only that');

    await delay(1000);
    back();
    await until(stepped, (on) => !on, 'Back must go one step back.');
    assert.equal(await backs(), 5, 'Nothing was open any more.');
    assert.ok(inFront(), 'The app must stay.');
    console.log('PASS Back goes one step back');

    await delay(1000);
    back();
    await until(inFront, (on) => !on, 'Back must show the home screen.');
    open();
    await until(inFront, Boolean, 'The app must come back.');
    assert.equal(await backs(), 5, 'The page must still be open.');
    console.log('PASS with nothing left, the home screen, the app still open');
} finally {
    await device?.close();
    if (before !== '2') navigate('threebutton');
}
