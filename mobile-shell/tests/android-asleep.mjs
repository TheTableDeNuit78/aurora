/** Hidden, screen off, a film paused: the app costs nothing (APK-MOBILE.md, 3.24). On a test emulator
 * with the app installed:
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-asleep.mjs emulator-5554
 * ASLEEP_SECONDS=660 (60 when not given) also sees the paused film's buttons go, after ten minutes.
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

// ---------------------------------------------------------- its nights (6.4)
/** What each night brought, or why it ended (NightUpdate.end). */
const nights = () =>
    [
        ...adb('logcat', '-d', '-s', 'TvShell:I').matchAll(
            /night update: (.+)/g
        ),
    ].map(([, said]) => said.trim());
/** Android starts it now, though the phone neither charges nor sleeps (Nights.JOB). */
async function runNight() {
    const before = nights().length;
    adb('shell', 'cmd', 'jobscheduler', 'run', '-f', 'aurora.app', '64');
    return until(
        () => nights()[before],
        Boolean,
        'The night must end, and say how.',
        240
    );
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
        async ({ clip, port }) => {
            const bytes = Uint8Array.from(atob(clip), (letter) =>
                letter.charCodeAt(0)
            );
            const video = document.createElement('video');
            video.id = 'synthetic-video';
            video.muted = true;
            video.loop = true;
            video.style.cssText =
                'position:fixed;top:120px;left:0;width:100%;height:220px;z-index:2147483647;background:#000';
            video.src = URL.createObjectURL(
                new Blob([bytes], { type: 'video/webm' })
            );
            document.body.append(video);
            const { mediaSession } = navigator;
            mediaSession.setActionHandler('play', () => video.play());
            mediaSession.setActionHandler('pause', () => video.pause());
            mediaSession.metadata = new MediaMetadata({
                title: 'Synthetic film',
            });
            await video.play();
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
    adb('shell', 'dumpsys', 'batterystats', '--reset');
    const askedBefore = asked;
    await delay(seconds * 1000);
    const { worked, ...asleep } = cost();
    console.log(
        `SEEN ${seconds} s asleep: ${worked} ms of processor, ${JSON.stringify(asleep)}`
    );
    assert.equal(asked - askedBefore, 0, 'A timer of the page still runs.');
    assert.deepEqual(
        asleep,
        { awake: [], alarms: [], jobs: [], bytes: 0 },
        'Asleep, the app must cost nothing.'
    );
    console.log(
        `PASS ${seconds} s hidden, a film paused: nothing awake, no alarm, no job, no byte (${worked} ms of processor)`
    );
    if (seconds >= BUTTONS_GONE_SECONDS) {
        assert.ok(!service(), 'After ten minutes, its buttons must be gone.');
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
    const again = await openPage();
    const turn = () => again.evaluate(() => window.syntheticTurn ?? null);
    const first = await turn();
    assert.notEqual(first, null, 'It must be the same page, not a new one.');
    await until(turn, (value) => value > first, 'Its timers must run again.');
    await again.evaluate(() => {
        clearInterval(window.syntheticTimer);
        document.getElementById('synthetic-video').remove();
    });
    console.log('PASS back in front, the same page goes on');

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
