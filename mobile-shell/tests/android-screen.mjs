/** The screen, on a test emulator with the app installed (PhoneScreen.java):
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-screen.mjs emulator-5554
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _android } from '@playwright/test';
import sharp from 'sharp';

const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-') && process.env.ANDROID_HOME,
    'Set ANDROID_HOME and pass an emulator serial.'
);
const run = (args, options) =>
    execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        ['-s', serial, ...args],
        { timeout: 20000, maxBuffer: 64 * 1024 * 1024, ...options }
    );
const adb = (...args) => run(args, { encoding: 'utf8' });
const set = (table, name, value) =>
    adb('shell', 'settings', 'put', table, name, String(value));
/** How the phone is held: what its own sensor feels. */
const hold = (way) =>
    adb(
        'emu',
        'sensor',
        'set',
        'acceleration',
        way === 'lying' ? '9.81:0:0' : '0:9.81:0'
    );
/**
 * Which way Android would turn an app that lets it. To say again each time the screen has stood up:
 * Android's own bar then puts this lock back upright (its RotationButtonController).
 */
const turn = (quarter) => set('system', 'user_rotation', quarter);
const HOLE = 'com.android.internal.display.cutout.emulation.hole';

/** For a failure: what the sensor was told, what Android felt, which way it stands. */
const held = () => {
    const lines = (wanted, after, ...command) => {
        const all = adb('shell', 'dumpsys', ...command).split('\n');
        return all.filter((_, at) =>
            all
                .slice(Math.max(0, at - after), at + 1)
                .some((line) => wanted.test(line))
        );
    };
    return [
        adb('emu', 'sensor', 'get', 'acceleration').trim(),
        ...lines(/Accelerometer.*: last/, 10, 'sensorservice'),
        ...lines(
            /^\s*(mUserRotationMode|mLastOrientation|mRotation)=/,
            0,
            'window',
            'displays'
        ),
    ].join('\n');
};

/** Polls until `right(value)`, and says the last value otherwise. */
async function until(read, right, message) {
    let value;
    for (let attempt = 0; attempt < 40; attempt++) {
        value = await read();
        if (right(value)) return value;
        await delay(250);
    }
    assert.fail(`${message} Last read: ${JSON.stringify(value)}`);
}

let device;
try {
    set('system', 'accelerometer_rotation', 0);
    turn(0);
    hold('upright');
    set('secure', 'show_ime_with_hard_keyboard', 1);
    set('secure', 'immersive_mode_confirmations', 'confirmed');
    // Before the app opens: Android makes every open screen again for it.
    adb('shell', `cmd overlay enable --user 0 ${HOLE} || true`);
    set('system', 'font_scale', 1.15);
    await delay(3000);

    adb(
        'shell',
        'am',
        'start',
        '-W',
        '-n',
        'aurora.app/fr.aurora.telephone.ui.MainActivity'
    );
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
        window.syntheticMark = true;
    });

    // ------------------------------------------------- the letters (TextSize.java)
    /** A box 200 points wide, and its line of 100 points: the second alone may grow. */
    const letters = () =>
        page.evaluate(() => {
            const probe = document.createElement('div');
            probe.style.cssText =
                'position:fixed;visibility:hidden;width:200px;font-size:100px;line-height:1';
            probe.textContent = 'a';
            document.body.append(probe);
            const { width, height } = probe.getBoundingClientRect();
            probe.remove();
            return `${Math.round(width)} × ${Math.round(height)}`;
        });
    assert.equal(await letters(), '200 × 115', 'Opened with larger letters.');
    for (const [phone, line] of [
        [2, 130],
        [0.85, 85],
        [1, 100],
    ]) {
        set('system', 'font_scale', phone);
        await until(
            letters,
            (read) => read === `200 × ${line}`,
            `The phone's letters at ${phone}.`
        );
    }
    assert.ok(
        await page.evaluate(() => window.syntheticMark),
        'The page was loaded again.'
    );
    console.log("PASS the text follows the phone's letters, up to 130 %");

    const [wide, high] = /(\d+)x(\d+)/
        .exec(adb('shell', 'wm', 'size'))
        .slice(1)
        .map(Number);
    const engine = await page.evaluate(() =>
        Number(/Chrome\/(\d+)/.exec(navigator.userAgent)[1])
    );
    // PhoneScreen.HEARING_ENGINE: an older engine says nothing to the page.
    const hears = engine >= 144;
    const size = () =>
        page.evaluate(() => ({
            width: innerWidth,
            height: innerHeight,
            dots: devicePixelRatio,
        }));
    const lies = ({ width, height }) => width > height;
    const stands = (read) => !lies(read);
    const edges = () =>
        page.evaluate(() => {
            const probe = document.createElement('div');
            probe.style.cssText =
                'position:fixed;visibility:hidden;' +
                ['top', 'right', 'bottom', 'left']
                    .map(
                        (side) =>
                            `padding-${side}:env(safe-area-inset-${side},0px)`
                    )
                    .join(';');
            document.body.append(probe);
            const style = getComputedStyle(probe);
            const read = {
                top: parseFloat(style.paddingTop),
                right: parseFloat(style.paddingRight),
                bottom: parseFloat(style.paddingBottom),
                left: parseFloat(style.paddingLeft),
            };
            probe.remove();
            return read;
        });
    const player = (big) =>
        page.evaluate((on) => window.AuroraPhone.tell('player', on), big);
    const samePage = async () =>
        assert.equal(
            await page.evaluate(() => window.syntheticMark),
            true,
            'The page was loaded again.'
        );
    const upright = await size();
    /** Bright dots in the 24 points at the top, where Android writes the time. */
    const lit = async () => {
        const strip = await sharp(run(['exec-out', 'screencap', '-p']))
            .extract({
                left: 0,
                top: 0,
                width: wide,
                height: Math.floor(24 * upright.dots),
            })
            .greyscale()
            .raw()
            .toBuffer();
        return strip.filter((dot) => dot > 128).length;
    };

    // ------------------------------------------------- the time, and the page
    await until(lit, (dots) => dots > 20, 'The time must be in sight.');
    // Kept by the app above the page, or told to the page, whose images then
    // run behind the time (6.7): one of the two, never both, never neither.
    const room = high - upright.height * upright.dots;
    const around = await edges();
    const told = around.top * upright.dots;
    assert.ok(
        Math.min(room, told) < 2 &&
            room + told >= 24 * upright.dots - 2 &&
            room + told < high / 8,
        `The time's room: ${room} above the page, ${told} told to it, of ${high}.`
    );
    assert.equal(told > 0, hears, `Behind the time, engine ${engine}.`);
    assert.deepEqual(
        [around.right, around.left],
        [0, 0],
        'What the app keeps clear must not be kept twice.'
    );
    assert.equal(
        around.bottom > 0,
        hears,
        `The bar at the bottom, engine ${engine}: ${JSON.stringify(around)}`
    );
    console.log(
        `PASS the time in sight, the page behind it, its room kept once (engine ${engine})`
    );

    await player(true);
    await until(lit, (dots) => dots === 0, 'The big player hides the time.');
    assert.deepEqual(await size(), upright, 'The picture must not move.');
    assert.deepEqual(await edges(), around, 'The bar at the bottom must stay.');
    await player(false);
    await until(lit, (dots) => dots > 20, 'The time must come back.');
    console.log('PASS the big player hides the time alone, and nothing moves');

    // ---------------------------------------------------------------- turning
    turn(1);
    await delay(2000);
    assert.ok(stands(await size()), 'The page must stay upright.');
    await player(true);
    await until(size, lies, 'The big player must turn with the phone.');
    const beside = await until(
        edges,
        ({ left, right }) => left + right > 0 === hears,
        `The camera's hole, engine ${engine}, is told to the player.`
    );
    const lying = await size();
    assert.equal(
        Math.abs(lying.width * lying.dots - high) < 2 * lying.dots,
        hears,
        `The picture's width: ${JSON.stringify({ lying, beside, high })}`
    );
    await samePage();
    turn(0);
    await until(size, stands, 'The big player must stand up again.');
    console.log('PASS only the big player turns, clear of the camera');

    // ----------------------------------------------------- a full-screen video
    const clip = readFileSync(
        new URL('../devserver/clip.webm', import.meta.url)
    ).toString('base64');
    await page.evaluate(async (base64) => {
        const bytes = Uint8Array.from(atob(base64), (letter) =>
            letter.charCodeAt(0)
        );
        const video = document.createElement('video');
        video.id = 'synthetic-video';
        video.muted = true;
        video.loop = true;
        video.src = URL.createObjectURL(
            new Blob([bytes], { type: 'video/webm' })
        );
        window.syntheticCuts = [];
        for (const type of ['pause', 'emptied', 'error']) {
            video.addEventListener(type, () => window.syntheticCuts.push(type));
        }
        document.body.append(video);
        await video.play();
    }, clip);
    const fullscreen = (on) =>
        page.evaluate(async (enter) => {
            if (enter) {
                await document
                    .getElementById('synthetic-video')
                    .requestFullscreen();
            } else await document.exitFullscreen();
        }, on);
    const notCut = async () => {
        await samePage();
        assert.deepEqual(
            await page.evaluate(() => [
                window.syntheticCuts,
                document.getElementById('synthetic-video').paused,
            ]),
            [[], false],
            'The video was cut.'
        );
    };
    await fullscreen(true);
    await until(size, lies, 'A full-screen video must lie down by itself.');
    if (hears) {
        await until(
            edges,
            ({ bottom }) => bottom === 0,
            "Android's bar must leave a full-screen video."
        );
    }
    await fullscreen(false);
    await until(size, stands, 'Out of it, the screen must stand up.');
    await notCut();
    console.log('PASS a full-screen video lies down, stands up, is never cut');

    // Held upright all along: one listener would hear it the first time only.
    turn(1);
    await until(size, lies, 'The big player must turn with the phone.');
    await fullscreen(true);
    await delay(1500);
    await fullscreen(false);
    await delay(3000);
    turn(1);
    await until(size, lies, 'Never laid down, the phone leads at once.');

    hold('lying');
    await fullscreen(true);
    await delay(1500);
    await fullscreen(false);
    await until(size, stands, 'It must stand up, the phone still lying down.');
    await delay(1500);
    turn(1);
    await delay(1500);
    assert.ok(stands(await size()), 'It must stay up until the phone is.');
    hold('upright');
    await until(size, lies, 'Held upright once, the phone leads again.');
    await notCut();
    turn(0);
    await player(false);
    await until(size, stands, 'The page must stand up.');
    console.log('PASS out of a full-screen video, upright until the phone is');

    // ----------------------------------------------------------- the keyboard
    await page.evaluate(() => {
        document.getElementById('synthetic-video').remove();
        const field = document.createElement('input');
        field.id = 'synthetic-field';
        field.style.cssText =
            'position:fixed;left:0;bottom:24px;width:100%;height:120px;z-index:2147483647';
        document.body.append(field);
    });
    const field = () =>
        page.evaluate(() => {
            const sight = window.visualViewport;
            const { bottom } = document
                .getElementById('synthetic-field')
                .getBoundingClientRect();
            return {
                seen: Math.round(sight.height),
                hidden: Math.round(bottom - sight.offsetTop - sight.height),
                held: document.activeElement?.id === 'synthetic-field',
            };
        });
    // Standing, the page may still grow back to its whole height.
    const before = await until(
        field,
        ({ seen }) => Math.abs(seen - upright.height) <= 1,
        `The page must have its whole height again, ${upright.height}.`
    );
    // An older engine: part of that room is under the page, less than half the field's height.
    const top = hears ? room : room * 0.6;
    // Google's keyboard may open its lesson, « Try out your stylus », in place of itself (Android 16).
    set('secure', 'stylus_handwriting_enabled', 0);
    adb(
        'shell',
        'input',
        'tap',
        String(Math.round(wide / 2)),
        String(Math.round(top + (upright.height - 84) * upright.dots))
    );
    await until(
        field,
        ({ seen, hidden }) => seen < before.seen - 100 && hidden <= 1,
        'The keyboard must not cover the field.'
    );
    await delay(2000);
    assert.ok(
        (await field()).seen < before.seen - 100,
        'The keyboard must not close by itself.'
    );
    adb('shell', 'input', 'keyevent', '4');
    await until(
        field,
        ({ seen }) => seen === before.seen,
        'The room of the keyboard must be given back.'
    );
    await samePage();
    console.log(
        'PASS the keyboard never covers the field, and gives its room back'
    );
} catch (error) {
    try {
        console.log(held());
    } catch (unread) {
        console.log(`The sensor cannot be read: ${unread.message}`);
    }
    throw error;
} finally {
    await device?.close();
    turn(0);
    hold('upright');
    set('system', 'accelerometer_rotation', 1);
    set('system', 'font_scale', 1);
    adb('shell', `cmd overlay disable --user 0 ${HOLE} || true`);
}
