/** Android's Back, and the player's lock that holds the phone, on a test emulator with the app
 * installed (PhoneBack.java, PhoneLock.java, LockService.java):
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-back.mjs emulator-5554
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir } from 'node:os';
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
/** Where Android keeps the services that are on, and ours. */
const SERVICES = 'enabled_accessibility_services';
const SERVICE = 'aurora.app/fr.aurora.telephone.ui.LockService';
/** The brackets: the shell that runs it must not find itself. */
const STOP_LISTENING = "pkill -f '[u]iautomator' || true";
const CALLER = '5550100';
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
        ).match(/<node [^>]*resource-id="[^"]+"[^>]*>/g) ?? [];
    const CHOICES = {
        cancel: 'com.android.systemui:id/screen_pinning_cancel_button',
        ok: 'com.android.systemui:id/screen_pinning_ok_button',
        later: 'android:id/button2', // ours: « Pas maintenant »
        settings: 'android:id/button1', // ours: « Ouvrir les réglages »
    };
    const button = (choice) => (nodes) =>
        nodes.find((node) => node.includes(`"${CHOICES[choice]}"`));
    const question = (choice) =>
        until(asked, button(choice), `The phone must ask (${choice}).`);
    /** Android's question, by the name of its window alone. */
    const asks = () =>
        adb('shell', 'dumpsys', 'window', 'windows').includes(
            'ScreenPinningConfirmation'
        );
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
    // Ours first, once: the way to the lock that asks nothing.
    await answer('later');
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
    const shown = await until(
        asked,
        (nodes) => button('ok')(nodes) || button('later')(nodes),
        'The phone must ask again.'
    );
    assert.ok(!button('later')(shown), 'Our own window must come once only.');
    assert.ok(asks(), "The name of Android's window must be the right one.");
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

    // --------------------------------------------- the lock, by our own service
    // Android hands it real fingers only, never those of « input »: they come by
    // the emulator's own screen. uiautomator cuts every such service off: it is
    // called here only once ours is off.
    const wholeLock = () =>
        page.evaluate(
            () =>
                new Promise((say) => {
                    const heard = ({ detail }) => {
                        if (detail.order !== 'appState') return;
                        window.removeEventListener('aurora:app', heard);
                        say(detail.args[0].wholeLock);
                    };
                    window.addEventListener('aurora:app', heard);
                    window.AuroraPhone.tell('askApp');
                })
        );
    /** Switched on, Android starts it a moment later. */
    const runs = () =>
        /Bound services:\{Service/.test(
            adb('shell', 'dumpsys', 'accessibility')
        );
    const serve = async (on) => {
        adb(
            'shell',
            `settings ${on ? 'put' : 'delete'} secure ${SERVICES} ${on ? SERVICE : ''}`
        );
        await until(
            wholeLock,
            (value) => value === on,
            `« L'app » must say our service ${on ? 'on' : 'off'}.`
        );
        await until(
            runs,
            (value) => value === on,
            `Android must ${on ? 'start' : 'stop'} our service.`
        );
    };
    /**
     * Orders to the emulator's own console, all on one line kept open. `adb emu` starts a program for
     * each: one that lags stops the finger on its way, and Android opens the recent apps instead.
     */
    const emulator = async (orders) => {
        const key = join(homedir(), '.emulator_console_auth_token');
        const line = connect(Number(serial.split('-')[1]), '127.0.0.1');
        let said = '';
        line.setEncoding('utf8').on('data', (text) => (said += text));
        const answer = async (order) => {
            const from = said.length;
            if (order) line.write(`${order}\n`);
            const end = Date.now() + 10000;
            while (!/^(OK|KO)/m.test(said.slice(from))) {
                assert.ok(Date.now() < end, 'The emulator must answer.');
                await delay(4);
            }
            assert.doesNotMatch(said.slice(from), /^KO/m);
        };
        await answer(); // its first words
        await answer(`auth ${readFileSync(key, 'utf8').trim()}`);
        for (const order of orders) {
            await answer(order);
            await delay(12);
        }
        line.destroy();
    };
    /** Through these dots of the upright screen, whichever way it is held. */
    const mouse = async (...path) => {
        const press = ([x, y], down) =>
            `event mouse ${Math.round(x)} ${Math.round(y)} 0 ${down}`;
        await emulator([
            ...path.map((dot) => press(dot, 1)),
            press(path.at(-1), 0),
        ]);
        await delay(500);
    };
    const drag = (from, to) =>
        mouse(
            ...Array.from({ length: 11 }, (_, step) =>
                from.map(
                    (start, axis) => start + ((to[axis] - start) * step) / 10
                )
            )
        );
    const middle = [wide / 2, high / 2];
    const goBack = () => drag([1, middle[1]], middle);
    /** Twice: the first slip only shows Android's bars again, when they are hidden. */
    const twice = async (from) => {
        await drag(from, middle);
        await drag(from, middle);
        await delay(2000);
    };
    /** Under the recent apps, Aurora still counts as in front: it no longer has the keys. */
    const leaves = async () => {
        await twice([middle[0], high - 5]);
        return !inFront() || !keysGoTo()?.includes('aurora.app');
    };
    const pullsDown = async () => {
        await twice([middle[0], 5]);
        const down = keysGoTo().includes('NotificationShade');
        adb('shell', 'cmd', 'statusbar', 'collapse');
        await delay(1000);
        return down;
    };
    /** Closed again, and given the time to take hold. */
    const relock = async () => {
        await lock(false);
        await lock(true);
        await delay(1500);
    };
    await page.evaluate(() => {
        const cover = document.createElement('div');
        cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647';
        window.syntheticTaps = [];
        // Not « click »: the page above stops them all.
        cover.addEventListener('pointerup', ({ clientX, clientY }) =>
            window.syntheticTaps.push([clientX, clientY])
        );
        document.body.append(cover);
    });

    // Switched on by the user, back before Android has started it, on a phone that takes its
    // time: nothing says « refused », Android asks nothing, and the lock, closed all along,
    // holds with it. For as long as uiautomator listens, Android starts no such service.
    await tell('player', true);
    await lock(true);
    await answer('cancel');
    await tell('lockSettings');
    await answer('settings');
    await until(inFront, (on) => !on, "Android's settings must open.");
    adb('shell', 'nohup uiautomator events </dev/null >/dev/null 2>&1 &');
    await until(
        () => adb('shell', 'dumpsys', 'accessibility'),
        (said) => /Ui ?Automation\[/i.test(said),
        'uiautomator must listen.'
    );
    await delay(2000);
    adb(
        'shell',
        `settings put secure ${SERVICES} ${SERVICE}; input keyevent 4`
    );
    await until(inFront, Boolean, 'Back must leave the settings.');
    await delay(5000);
    assert.ok(!runs(), 'A slow phone: our service must still be on its way.');
    assert.ok(!asks(), 'Our service on its way, Android must ask nothing.');
    adb('shell', STOP_LISTENING);
    await until(runs, Boolean, 'Android must start our service.');
    await delay(1500);
    // Android's question would keep the finger from leaving too: it proves nothing under it.
    assert.ok(!asks(), 'Our service started, Android must ask nothing.');
    assert.ok(!(await leaves()), 'Just switched on, the lock must hold.');
    await lock(false);
    await tell('player', false);
    console.log('PASS our service: switched on, the lock holds at once');

    // Open, the same fingers do all they do on any phone.
    await serve(true);
    await sheet(true);
    const count = await backs();
    await goBack();
    await taken(count + 1, 'Unlocked, the finger from the edge is Back.');
    assert.ok(await pullsDown(), 'Unlocked, the notifications must come.');
    assert.ok(await leaves(), 'Unlocked, the finger must go home.');
    await reopen('The app must come back, our service on.');

    await tell('player', true);
    await relock();
    assert.ok(!asks(), 'Our service on, Android must ask nothing.');
    assert.equal(held(), 'NONE', 'Our service on, nothing is pinned.');
    await twice([1, middle[1]]);
    assert.ok(!(await pullsDown()), 'Locked, no notifications.');
    assert.ok(!(await leaves()), 'Locked, no finger may go home.');
    assert.equal(await backs(), count + 1, 'Locked, the edge is not Back.');
    console.log('PASS our service: nothing asked, and no finger leaves');

    /**
     * Where Android has put the page on the screen, in its dots, read in the tree of the views: the
     * room kept for its bars is not the same under an old engine (PhoneScreen.java, `room`).
     */
    const corner = () => {
        const within = [{ indent: -1, x: 0, y: 0 }];
        const tree = adb(
            ...['shell', 'dumpsys', 'activity'],
            'aurora.app/fr.aurora.telephone.ui.MainActivity'
        );
        for (const line of tree.split('\n')) {
            const view = /^( *)([\w.$]+)\{\S+ \S+ \S+ (-?\d+),(-?\d+)-/.exec(
                line
            );
            if (!view) continue;
            const indent = view[1].length;
            while (within.at(-1).indent >= indent) within.pop();
            const { x, y } = within.at(-1);
            within.push({ indent, x: x + +view[3], y: y + +view[4] });
            if (view[2].endsWith('WebView')) return within.at(-1);
        }
        return assert.fail('The page must be in the tree of the views.');
    };
    /** At this point of the page. */
    const taps = async (x, y, lying) => {
        const dots = await page.evaluate(() => {
            window.syntheticTaps = [];
            return devicePixelRatio;
        });
        const from = corner();
        const across = from.x + x * dots;
        const down = from.y + y * dots;
        await mouse(lying ? [wide - down, across] : [across, down]);
        const [seen] = await until(
            () => page.evaluate(() => window.syntheticTaps),
            (all) => all.length > 0,
            `The page must have the finger (${lying ? 'lying' : 'upright'}).`
        );
        assert.ok(
            Math.abs(seen[0] - x) <= 2 && Math.abs(seen[1] - y) <= 2,
            `The finger must fall right: ${[x, y]}, and not ${seen}.`
        );
    };
    await taps(120, 300, false);
    await lock(false);
    turn(1);
    await until(size, (read) => read.width > read.height, 'It must lie down.');
    await lock(true);
    await delay(1500);
    await taps(500, 120, true);
    await lock(false);
    turn(0);
    await until(size, (read) => read.height > read.width, 'It must stand up.');
    console.log('PASS our service: the page has each finger, at its place');

    // Closed all along, the phone is given back when it is needed.
    await relock();
    adb('emu', 'gsm', 'call', CALLER);
    await delay(4000);
    assert.ok(inFront(), 'A call alone must not leave the film.');
    assert.ok(await leaves(), 'It rings: the phone must be given back.');
    adb('emu', 'gsm', 'cancel', CALLER);
    await delay(2000);
    await reopen('The app must come back after the call.');
    assert.ok(
        !(await leaves()),
        'No longer ringing, the lock must hold again.'
    );
    console.log('PASS our service: a phone that rings is given back');

    const frozen = page.evaluate(() => {
        const end = Date.now() + 14000;
        while (Date.now() < end);
    });
    await delay(500);
    await mouse(middle);
    await delay(6000);
    assert.ok(
        await leaves(),
        `A frozen page must not keep the phone. ${keysGoTo()}`
    );
    await frozen;
    await reopen('The app must come back after the frozen page.');
    assert.ok(!(await leaves()), 'The page back, its lock must hold again.');
    console.log('PASS our service: a page that answers nothing gives it back');

    adb('shell', 'settings', 'delete', 'secure', SERVICES);
    await until(asks, Boolean, 'Switched off, Android must ask instead.');
    await lock(false);
    await answer('cancel');
    console.log('PASS our service switched off, the lock is the one before');

    // The app dead, its service still there: nobody is left to open the lock.
    await serve(true);
    await relock();
    assert.ok(!(await leaves()), 'It must hold before the end of the app.');
    adb('shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1');
    adb('shell', 'am', 'crash', adb('shell', 'pidof', 'aurora.app').trim());
    await until(inFront, (on) => !on, 'The app must be dead.');
    await delay(1000);
    assert.ok(adb('shell', 'pidof', 'aurora.app:lock').trim(), 'Not both.');
    assert.ok(await pullsDown(), 'The app dead, the phone must be given back.');
    console.log('PASS our service: the app dead, the phone is given back');
} finally {
    adb('shell', STOP_LISTENING);
    adb('shell', 'settings', 'delete', 'secure', SERVICES);
    adb('shell', 'settings', 'delete', 'global', 'hide_error_dialogs');
    await device?.close();
    adb('shell', 'am task lock stop || true');
    turn(0);
    adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '1');
    if (before !== '2') navigate('threebutton');
}
