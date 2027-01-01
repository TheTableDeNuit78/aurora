/** Hidden, screen off, a film paused: the app costs nothing (APK-MOBILE.md, 3.24). On a test emulator
 * with the app installed:
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-asleep.mjs emulator-5554
 * ASLEEP_SECONDS=660 (60 when not given) leaves the film paused in the small window: after ten minutes its
 * buttons must be gone, and be back with the screen.
 *
 * What is counted, never timed: Android's own counters for the app (batterystats), and what a site it
 * keeps asking receives. The paused film matters: its buttons keep Android from freezing the app, so a
 * page left running would go on for ten minutes.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _android } from '@playwright/test';

const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-') && process.env.ANDROID_HOME,
    'Set ANDROID_HOME and pass an emulator serial.'
);
const seconds = Number(process.env.ASLEEP_SECONDS ?? 60);
assert.ok(seconds >= 30, 'ASLEEP_SECONDS: 30 at least.');
/** MediaButtons.LONGEST_PAUSE_MS, and a minute for Android to take the service away. */
const BUTTONS_GONE_SECONDS = 660;
const buttonsGo = seconds >= BUTTONS_GONE_SECONDS;
/** The end of that wait, when they go: counted apart from the nine minutes before. */
const CARD_GOES_SECONDS = 120;
/** MainActivity.QUIET_LIMIT_MS, and what the last request takes. */
const QUIET_SECONDS = 22;
/** No request for this long: the page's timer, once a second, has stopped. */
const STOPPED_SECONDS = 5;

const adb = (...args) =>
    execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        ['-s', serial, ...args],
        { encoding: 'utf8', timeout: 60000, maxBuffer: 64 * 1024 * 1024 }
    );
const key = (code) => adb('shell', 'input', 'keyevent', String(code));
/** From Android 17, this computer is on the phone's local network, which only the trial app may ask for
 * (android/app/src/trial). Ours never does: no other test gives it. */
const localNetwork = (verb) =>
    Number(adb('shell', 'getprop', 'ro.build.version.sdk')) >= 37 &&
    adb(
        'shell',
        'pm',
        verb,
        'aurora.app',
        'android.permission.ACCESS_LOCAL_NETWORK'
    );
const HOME = 3;
const SLEEP = 223;
const WAKE = 224;
/** One of the film's buttons, outside the app. */
const press = (button) =>
    adb('shell', 'cmd', 'media_session', 'dispatch', button);

/** A second of silence, a WAV file: Android hands those buttons to whoever was heard last, and a film without
 * a sound never was. */
function silence() {
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + 16000, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(8000, 24);
    header.writeUInt32LE(16000, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(16000, 40);
    return Buffer.concat([header, Buffer.alloc(16000)]).toString('base64');
}

/** Polls until `right(value)`, and says the last value otherwise. */
async function until(read, right, message, tries = 40) {
    let value;
    for (let attempt = 0; attempt < tries; attempt++) {
        value = await read();
        if (right(value)) return value;
        await delay(250);
    }
    assert.fail(`${message} Last read: ${JSON.stringify(value)}`);
}

// ------------------------------------------------------------- the counters
const uid = /uid:(\d+)/.exec(
    adb('shell', 'pm', 'list', 'packages', '-U', 'aurora.app')
)?.[1];
assert.ok(uid, 'The app is not installed.');

/** What Android holds against the app since the counters were last emptied. */
function cost() {
    const lines = adb(
        'shell',
        'dumpsys',
        'batterystats',
        '--checkin',
        'aurora.app'
    )
        .split(/\r?\n/)
        .map((line) => line.split(','))
        .filter((parts) => parts[1] === uid);
    const of = (kind) =>
        lines
            .filter((parts) => parts[3] === kind)
            .map((parts) => parts.slice(4));
    const added = (values) =>
        values.reduce((sum, value) => sum + (Number(value) || 0), 0);
    /** « name, 1200, f, …, 340, p, … »: the time before each letter; f, the screen's own. */
    const held = of('wl').filter((parts) =>
        parts.some(
            (part, at) => /^(f|p|w)$/.test(part) && Number(parts[at - 1]) > 0
        )
    );
    return {
        awake: held.map(([name]) => name),
        alarms: of('wua').map(([name]) => name),
        jobs: [...of('jb'), ...of('sy')].map(([name]) => name),
        // Received and sent, by mobile data then by Wi-Fi. What stays inside the phone is not there.
        bytes: added(of('nt').flatMap((parts) => parts.slice(0, 4))),
        // Milliseconds of processor, the app's and its page's: said, not judged.
        worked: added(of('cpu').flatMap((parts) => parts.slice(0, 2))),
    };
}
const service = () =>
    adb('shell', 'dumpsys', 'activity', 'services', 'aurora.app').includes(
        'MediaButtonsService'
    );
/** Whom Android gives a button to. Its list has the service a moment before the film's buttons are there. */
const buttonsGoTo = () =>
    /Media button session is (.*)/
        .exec(adb('shell', 'dumpsys', 'media_session'))?.[1]
        .trim() ?? 'not said';
const toTheFilm = (name) => name.startsWith('aurora.app');

// ---------------------------------------------------------- its nights (6.4)
/** What each night brought, or why it ended (NightUpdate.end). */
const nights = () =>
    [
        ...adb('logcat', '-d', '-s', 'TvShell:I').matchAll(
            /night update: (.+)/g
        ),
    ].map(([, said]) => said.trim());
/** How deep the phone itself rests (« Doze »): ACTIVE when it does not. */
const rest = (how) => adb('shell', 'dumpsys', 'deviceidle', 'get', how).trim();
/** Its night waits for a phone that charges (Nights). Unplugged, screen off, a phone rests after four minutes,
 * and starts no job then, not even one asked by hand: the night would be silent, and the app not to blame. */
async function charge() {
    console.log(
        `SEEN before its night, the phone rests: light ${rest('light')}, deep ${rest('deep')}`
    );
    adb('shell', 'dumpsys', 'battery', 'set', 'ac', '1');
    await until(
        () => `${rest('light')} ${rest('deep')}`,
        (said) => said === 'ACTIVE ACTIVE',
        'On its charger, the phone must not rest.'
    );
}
/** Android starts it now, though the phone was left alone a moment only (Nights.JOB). */
async function runNight() {
    await charge();
    const before = nights().length;
    const ran = adb(
        'shell',
        'cmd',
        'jobscheduler',
        'run',
        '-f',
        'aurora.app',
        '64'
    );
    const said = await until(
        () => nights()[before],
        Boolean,
        'The night must end, and say how.',
        240
    ).catch((failure) => {
        const state = adb(
            'shell',
            'cmd jobscheduler get-job-state aurora.app 64 || true'
        );
        console.log(
            `SEEN no night: asked, Android said « ${ran.trim()} »; its job: ${state.trim()}; the phone rests: light ${rest('light')}, deep ${rest('deep')}`
        );
        throw failure;
    });
    // All the rest is asked of a phone that nobody charges.
    adb('shell', 'dumpsys', 'battery', 'unplug');
    return said;
}
/** No account here, so no list: the page was asked, and answered. */
const ANSWERED = /^(nothing to ask again|rien à redemander)$/;

// ----------------------------------- a site the page never stops asking
let asked = 0;
let lastAsked = 0;
const site = createServer((req, res) => {
    asked += 1;
    lastAsked = Date.now();
    // Closed at once: a connection kept would be heard closing later, in the count.
    res.writeHead(200, { 'Content-Type': 'image/gif', Connection: 'close' });
    res.end(
        Buffer.from(
            'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
            'base64'
        )
    );
});
site.listen(0, '127.0.0.1');
await once(site, 'listening');

let device;
async function openPage() {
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
    return page;
}

try {
    key(WAKE);
    adb('shell', 'wm', 'dismiss-keyguard');
    adb('shell', 'am', 'force-stop', 'aurora.app');
    localNetwork('grant');
    // Plugged in, Android counts nothing.
    adb('shell', 'dumpsys', 'battery', 'unplug');
    adb('shell', 'dumpsys', 'batterystats', '--reset');

    // ------------------------------------------------- open: the counters see
    const page = await openPage();
    await page.evaluate(
        async ({ clip, heard, port }) => {
            const file = (base64, type) =>
                URL.createObjectURL(
                    new Blob(
                        [
                            Uint8Array.from(atob(base64), (letter) =>
                                letter.charCodeAt(0)
                            ),
                        ],
                        { type }
                    )
                );
            if (heard) {
                const sound = new Audio(file(heard, 'audio/wav'));
                const over = new Promise((done) => (sound.onended = done));
                await sound.play();
                await over;
                // Let go at once: kept, it would hold Android's sound a while longer, in the count.
                sound.removeAttribute('src');
                sound.load();
            }
            const video = document.createElement('video');
            video.id = 'synthetic-video';
            video.muted = true;
            video.loop = true;
            video.style.cssText =
                'position:fixed;top:120px;left:0;width:100%;height:220px;z-index:2147483647;background:#000';
            video.src = file(clip, 'video/webm');
            document.body.append(video);
            const { mediaSession } = navigator;
            mediaSession.setActionHandler('play', () => video.play());
            mediaSession.setActionHandler('pause', () => video.pause());
            mediaSession.metadata = new MediaMetadata({
                title: 'Synthetic film',
            });
            await video.play();
            // What it hears of the screen, and of its night.
            window.syntheticHeard = [];
            document.addEventListener('visibilitychange', () =>
                window.syntheticHeard.push(document.visibilityState)
            );
            window.addEventListener('aurora:app', ({ detail }) => {
                if (detail.order.startsWith('night'))
                    window.syntheticHeard.push(detail.order);
            });
            // A timer nobody stops: it asks a site outside the phone, once a second.
            window.syntheticTurn = 0;
            window.syntheticTimer = setInterval(() => {
                window.syntheticTurn += 1;
                new Image().src = `http://10.0.2.2:${port}/turn-${Math.random()}.gif`;
            }, 1000);
        },
        {
            clip: readFileSync(
                new URL('../devserver/clip.webm', import.meta.url)
            ).toString('base64'),
            heard: buttonsGo ? silence() : null,
            port: site.address().port,
        }
    );
    await until(
        () => asked,
        (count) => count >= 5,
        'The page must ask the site while it is open.'
    );
    await until(service, Boolean, 'The film must have its buttons.');
    const open = await until(
        cost,
        ({ bytes }) => bytes > 0,
        "Android's counters must see the open app."
    );
    console.log(
        `SEEN open: ${open.bytes} bytes; awake for ${open.awake.join(', ') || 'nothing'}`
    );

    // ----------------------------------------------- screen off: it falls asleep
    if (buttonsGo) {
        press('pause');
        await until(
            () =>
                page.evaluate(
                    () => document.getElementById('synthetic-video').paused
                ),
            Boolean,
            'Android’s button must pause the film.'
        );
        key(HOME);
        await until(
            () =>
                page.evaluate(() => {
                    const film = document.getElementById('synthetic-video');
                    return film.paused && film.matches(':popover-open');
                }),
            Boolean,
            'The paused film must be in the small window.'
        );
    }
    await device.close();
    device = undefined;
    const hiddenAt = Date.now();
    key(SLEEP);
    await until(
        () => (Date.now() - Math.max(lastAsked, hiddenAt)) / 1000,
        (quietFor) => quietFor > STOPPED_SECONDS,
        `The page must stop within ${QUIET_SECONDS} s of the screen.`,
        (QUIET_SECONDS + STOPPED_SECONDS) * 4
    );
    console.log(
        `PASS the page stops by itself, ${Math.max(0, (lastAsked - hiddenAt) / 1000).toFixed(1)} s after the screen`
    );
    assert.ok(
        service(),
        'Paused less than ten minutes, the film must still have its buttons.'
    );

    // -------------------------------------------------------- nothing, for a while
    const askedBefore = asked;
    /** Counted from zero; `but`: what Android may wake for by itself. */
    const nothingFor = async (time, but = []) => {
        adb('shell', 'dumpsys', 'batterystats', '--reset');
        await delay(time * 1000);
        const { worked, ...asleep } = cost();
        console.log(
            `SEEN ${time} s asleep: ${worked} ms of processor, ${JSON.stringify(asleep)}`
        );
        assert.equal(asked - askedBefore, 0, 'A timer of the page still runs.');
        asleep.awake = asleep.awake.filter((name) => !but.includes(name));
        assert.deepEqual(
            asleep,
            { awake: [], alarms: [], jobs: [], bytes: 0 },
            `Asleep for ${time} s, the app must cost nothing.`
        );
        console.log(
            `PASS ${time} s hidden, a film paused: nothing awake, no alarm, no job, no byte (${worked} ms of processor)`
        );
    };
    await nothingFor(buttonsGo ? seconds - CARD_GOES_SECONDS : seconds);
    if (buttonsGo) {
        // The card goes then: Android wakes for a moment to change it.
        await nothingFor(CARD_GOES_SECONDS, [
            'NotificationManagerService:post:aurora.app',
        ]);
        assert.ok(
            !service() && !toTheFilm(buttonsGoTo()),
            'After ten minutes, its buttons must be gone.'
        );
        console.log(
            'PASS after ten minutes, nothing keeps the app from being frozen'
        );
    }

    // -------------------------------------- at night, asleep: its own page works
    const nightAt = Date.now();
    assert.match(await runNight(), ANSWERED);
    await until(
        () => (Date.now() - Math.max(lastAsked, nightAt)) / 1000,
        (quietFor) => quietFor > STOPPED_SECONDS,
        'The night over, the page must stop again.',
        (QUIET_SECONDS + STOPPED_SECONDS) * 4
    );
    console.log('PASS asleep, its page works for the night, then stops again');

    // ------------------------------------------------------- back: all goes on
    key(WAKE);
    adb('shell', 'wm', 'dismiss-keyguard');
    if (buttonsGo) {
        // The app is not opened: the small window alone is on the screen.
        await until(service, Boolean, 'Its buttons must be back with it.');
        // Pressed before they are there, a button goes nowhere: nobody sees one to press either.
        const listed = Date.now();
        const first = buttonsGoTo();
        await until(
            buttonsGoTo,
            toTheFilm,
            'Android must give the buttons to the film again.'
        );
        console.log(
            `SEEN the service listed, a button went to « ${first} »; to the film ${Date.now() - listed} ms later`
        );
        press('play');
    }
    const again = await openPage();
    if (buttonsGo) {
        await until(
            () =>
                again.evaluate(
                    () => !document.getElementById('synthetic-video').paused
                ),
            Boolean,
            'The small window’s button must play the film again.'
        );
        console.log(
            'PASS the screen back, the small window plays its film again'
        );
    }
    const turn = () => again.evaluate(() => window.syntheticTurn ?? null);
    const first = await turn();
    assert.notEqual(first, null, 'It must be the same page, not a new one.');
    await until(turn, (value) => value > first, 'Its timers must run again.');
    assert.deepEqual(
        await again.evaluate(() => window.syntheticHeard.slice(0, 3)),
        ['hidden', 'night', 'nightStop'],
        'At night, the page must not take itself for seen.'
    );
    await again.evaluate(() => {
        clearInterval(window.syntheticTimer);
        document.getElementById('synthetic-video').remove();
    });
    console.log('PASS back in front, the same page goes on');

    // ------------------------------------------ at night, in front of the user
    assert.match(
        await runNight(),
        /^(stopped, Aurora was opened|arrêtée, Aurora a été ouverte)$/
    );
    console.log(
        'PASS open in front of the user, the night leaves, and says why'
    );

    // --------------------------------- at night, closed: a page that nobody sees
    await device.close();
    device = undefined;
    key(HOME);
    await until(
        () => {
            adb('shell', 'am', 'kill', 'aurora.app');
            return adb('shell', 'pidof aurora.app || true').trim();
        },
        (pid) => !pid,
        'Hidden, with no film, Android must be able to close the app.',
        120
    );
    assert.match(await runNight(), ANSWERED);
    const morning = await openPage();
    assert.doesNotMatch(
        morning.url(),
        /night/,
        "In the morning, the app must open on the user's screens."
    );
    console.log('PASS closed, a page nobody sees works for the night');
} finally {
    site.close();
    key(WAKE);
    adb('shell', 'dumpsys', 'battery', 'reset');
    await device?.close();
    localNetwork('revoke');
}
