/** Android's Back, and the player's lock that holds the phone, on a test emulator with the app
 * installed (PhoneBack.java, PhoneLock.java):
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
        { encoding: 'utf8', timeout: 20000, maxBuffer: 64 * 1024 * 1024 }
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
/** NONE, or PINNED: Android holds the app on the screen. */
const held = () =>
    /mLockTaskModeState=(\w+)/.exec(
        adb('shell', 'dumpsys', 'activity', 'activities')
    )?.[1];
const turn = (quarter) =>
    adb('shell', 'settings', 'put', 'system', 'user_rotation', String(quarter));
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
    adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0');
    turn(0);
    await delay(3000);

    open();
    device = (await _android.devices({ omitDriverInstall: true })).find(
        (value) => value.serial() === serial
    );
    assert.ok(device, 'Emulator was not found.');
    const page = await (await device.webView({ pkg: 'aurora.app' })).page();
    // On its first screen too: a slow phone still shows « / » once the splash
    // is gone, and its own way there would wipe the step made below.
    await page.waitForFunction(
        () =>
            window.AuroraPhone &&
            !document.getElementById('initial-splash') &&
            location.pathname.startsWith('/workspace/'),
        null,
        { timeout: 60000 }
    );
    await page.evaluate(() => {
        // A finger that lost its moves is a tap, or a long one: it must open nothing over what
        // follows, neither a keyboard nor a menu.
        for (const kind of ['mousedown', 'click', 'contextmenu'])
            window.addEventListener(
                kind,
                (event) => {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                },
                true
            );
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
    /**
     * One finger across the screen, and what Android kept of it, among the last ten events it
     * remembers: its moves, and the longest silence between two. A busy phone can lose them all
     * (what is left is a tap), or hand them out late.
     */
    const finger = (...path) => {
        adb(
            'shell',
            'input',
            'swipe',
            ...path.map((at) => String(Math.round(at)))
        );
        const events = (
            adb('shell', 'dumpsys', 'input').split('RecentQueue:')[1] ?? ''
        )
            .split('\n')
            .slice(1, 11)
            .filter((line) => line.includes('MotionEvent('))
            .map((line) => ({
                action: /action=(\w+)/.exec(line)?.[1],
                time: Number(/eventTime=(\d+)/.exec(line)?.[1]) / 1e6,
            }));
        const down = events.findLastIndex(({ action }) => action === 'DOWN');
        const own = events.slice(Math.max(0, down));
        assert.equal(
            own.at(-1)?.action,
            'UP',
            'Android must say what the finger did.'
        );
        return {
            moves: own.filter(({ action }) => action === 'MOVE').length,
            silence: Math.max(
                ...own.slice(1).map(({ time }, at) => time - own[at].time)
            ),
        };
    };
    /** From the left edge to the middle, at this height of the page: a tap is no such finger. */
    const swipe = (y) => {
        const at = high - (height - y) * dots;
        for (let lost = 0; finger(1, at, wide / 2, at, 250).moves === 0; lost++)
            assert.ok(lost < 4, 'Android lost the moves of five fingers.');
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

    // ------------------------------------------------------- the player's lock
    const tell = (order, on) =>
        page.evaluate(
            ([to, value]) => window.AuroraPhone.tell(to, value),
            [order, on]
        );
    const lock = (on) => tell('lock', on);
    const home = () => adb('shell', 'input', 'keyevent', '3');
    /**
     * The finger that goes home: from the very bottom to the middle. After 40 ms without a move,
     * Android takes it for a still one (VelocityTracker.cpp) and leaves the app there, locked or not:
     * that finger proves nothing, it is made again. A whole one is never made twice.
     */
    const slip = async () => {
        for (let lost = 0; ; lost++) {
            const { moves, silence } = finger(
                wide / 2,
                high - 5,
                wide / 2,
                high / 2,
                300
            );
            await delay(2000);
            if ((moves >= 5 && silence < 40) || !inFront()) return;
            assert.ok(
                lost < 4,
                `Android handed out no whole finger in five: ${moves} moves, ${Math.round(silence)} ms of silence.`
            );
        }
    };
    const size = () =>
        page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    const SCREEN = '/sdcard/aurora-lock.xml';
    /** Android asks in a window that never takes the keys: read among them all. */
    const asked = () =>
        adb(
            'shell',
            `rm -f ${SCREEN}; uiautomator dump --windows ${SCREEN} >/dev/null 2>&1; cat ${SCREEN} 2>/dev/null; true`
        ).match(/<node [^>]*com\.android\.systemui:id[^>]*>/g) ?? [];
    const button = (choice) => (nodes) =>
        nodes.find((node) =>
            node.includes(`:id/screen_pinning_${choice}_button"`)
        );
    const question = (choice) =>
        until(asked, button(choice), `Android must ask (${choice}).`);
    const answer = async (choice) => {
        const [left, top, right, bottom] =
            /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/
                .exec(button(choice)(await question(choice)))
                .slice(1)
                .map(Number);
        adb(
            'shell',
            'input',
            'tap',
            String((left + right) / 2),
            String((top + bottom) / 2)
        );
        await until(asked, (nodes) => !button(choice)(nodes), 'Answered.');
    };
    const reopen = async (message) => {
        open();
        await until(inFront, Boolean, message);
        await delay(1000);
    };

    // « No »: Android's bars gone, the screen no longer turning, all by the app.
    await delay(1000);
    await tell('player', true);
    await delay(1000);
    const still = await size();
    await lock(true);
    await answer('cancel');
    assert.equal(held(), 'NONE', 'Told « no », Android must not pin the app.');
    assert.deepEqual(
        await size(),
        still,
        'Closing the lock must move nothing.'
    );
    turn(1);
    await delay(2000);
    assert.deepEqual(await size(), still, 'Locked, the screen must not turn.');
    await slip();
    assert.ok(inFront(), 'A finger that slips must not leave a locked film.');
    await lock(false);
    await until(
        size,
        ({ width, height }) => width > height,
        'Unlocked, the player must turn with the phone again.'
    );
    turn(0);
    await until(
        size,
        ({ height }) => height === still.height,
        'It must stand up again.'
    );
    await delay(1000);
    await slip();
    try {
        await until(
            inFront,
            (on) => !on,
            'Unlocked, the same finger must go home.'
        );
    } catch (error) {
        // Still red, but it says why: Android's bars still away, or a finger lost.
        const bars = adb(
            'shell',
            'dumpsys window | grep -E "type=(navigationBars|statusBars) |mCurrentFocus" | sort -u | cut -c1-160 | head -6'
        );
        await slip();
        assert.fail(
            `${error.message} A second one ${inFront() ? 'stays too' : 'does'}. ${bars}`
        );
    }
    await reopen('The app must come back after « no ».');
    console.log('PASS locked, « no » to Android: a slip leaves nothing');

    // « OK »: Home and the recent apps too.
    await lock(true);
    await answer('ok');
    await until(
        held,
        (mode) => mode === 'PINNED',
        'Android must hold the app.'
    );
    home();
    await delay(2000);
    assert.ok(inFront(), 'Locked, Home must do nothing.');
    adb('shell', 'input', 'keyevent', '187');
    await delay(2000);
    assert.ok(inFront(), 'Locked, the recent apps must not show.');
    await lock(false);
    await until(held, (mode) => mode === 'NONE', 'Our round must let it go.');
    home();
    await until(inFront, (on) => !on, 'Unlocked, Home must work again.');
    await reopen('The app must come back after « OK ».');
    console.log(
        'PASS locked, « OK » to Android: Home and the recent apps held'
    );

    // The film can end under the question: « OK » said then holds nothing.
    await lock(true);
    await question('ok');
    await lock(false);
    await answer('ok');
    await delay(3000);
    assert.equal(held(), 'NONE', 'Answered too late, nothing must stay held.');
    console.log('PASS « OK » said once the lock is open holds nothing');

    // Pinned by the user, from the recent apps: theirs to undo.
    const task = / t(\d+)/.exec(
        adb('shell', 'dumpsys', 'activity', 'activities')
            .split('\n')
            .find((line) => line.includes('topResumedActivity'))
    )[1];
    adb('shell', 'am', 'task', 'lock', task);
    await until(held, (mode) => mode === 'PINNED', 'The user must pin it.');
    await lock(true);
    await delay(1000);
    await lock(false);
    await delay(2000);
    assert.equal(held(), 'PINNED', "The user's own pin must stay.");
    adb('shell', 'am', 'task', 'lock', 'stop');
    await tell('player', false);
    console.log('PASS an app the user pinned stays pinned after the lock');
} finally {
    await device?.close();
    adb('shell', 'am task lock stop || true');
    turn(0);
    adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '1');
    if (before !== '2') navigate('threebutton');
}
