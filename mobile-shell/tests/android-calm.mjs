/** What the page cannot know of its phone, on a test emulator with the app installed: hot, short of
 * battery or saving it, it is made calmer (CalmMode.java); its network (PhoneNetwork.java), on which a
 * silent provider is no longer asked (HostGuard.java, AndroidHttpFetcher.java); phone.js:
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-calm.mjs emulator-5554
 * Needs no provider, but the Internet. The phone's own battery, heat and network are given back at the end.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
const shell = (...args) =>
    execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        ['-s', serial, 'shell', ...args],
        { encoding: 'utf8', timeout: 20000 }
    );
const HOME = 3;
const open = () =>
    shell(
        'am',
        'start',
        '-W',
        '-n',
        'aurora.app/fr.aurora.telephone.ui.MainActivity'
    );
const battery = (...what) => shell('cmd', 'battery', ...what);
const heat = (...what) => shell('cmd', 'thermalservice', ...what);
const saver = (on) => shell('cmd', 'power', 'set-mode', on ? '1' : '0');
const wifi = (on) => shell('svc', 'wifi', on ? 'enable' : 'disable');
const mobileData = (on) => shell('svc', 'data', on ? 'enable' : 'disable');
const dataSaver = (on) =>
    shell('cmd', 'netpolicy', 'set', 'restrict-background', String(on));
const airplane = (on) =>
    shell('cmd', 'connectivity', 'airplane-mode', on ? 'enable' : 'disable');
/** From Android 17, this computer is on the phone's local network, which only the trial app may ask for
 * (android/app/src/trial). */
const localNetwork = (verb) =>
    Number(shell('getprop', 'ro.build.version.sdk')) >= 37 &&
    shell('pm', verb, 'aurora.app', 'android.permission.ACCESS_LOCAL_NETWORK');
/** Where Android looks to know whether a network leads to the Internet; null: its own place again. */
const lookAt = (url) => {
    for (const name of ['captive_portal_http_url', 'captive_portal_https_url'])
        if (url) shell('settings', 'put', 'global', name, url);
        else shell('settings', 'delete', 'global', name);
};
/** A hotel: every address answers its own page. The emulator sees this computer at 10.0.2.2. */
const hotel = createServer((_, answer) =>
    answer.end('<html><body>Your room number, please.</body></html>')
);
/** Everything as on a phone in good shape, unplugged: what each step starts from. */
const rested = () => {
    battery('unplug');
    battery('set', 'level', '80');
    heat('override-status', '0');
    saver(false);
};

let device;
try {
    rested();
    shell('am', 'force-stop', 'aurora.app');
    localNetwork('grant');
    open();
    device = (await _android.devices({ omitDriverInstall: true })).find(
        (value) => value.serial() === serial
    );
    assert.ok(device, 'Emulator was not found.');
    const page = await (await device.webView({ pkg: 'aurora.app' })).page();
    const ready = () =>
        page.waitForFunction(
            () =>
                window.AuroraPhone &&
                !document.getElementById('initial-splash'),
            null,
            { timeout: 60000 }
        );
    await ready();

    const read = () =>
        page.evaluate(() => {
            const under = document.createElement('div');
            under.style.backdropFilter = 'blur(4px)';
            document.body.append(under);
            const blur = getComputedStyle(under).backdropFilter;
            under.remove();
            return { calm: window.AuroraPhone.calm, blurred: blur !== 'none' };
        });
    /** The page's code, its sheets, and what it draws, all together. */
    const becomes = async (calm, message) => {
        let value;
        for (let attempt = 0; attempt < 40; attempt++) {
            value = await read();
            if (value.calm === calm && value.blurred === !calm) return;
            await delay(250);
        }
        assert.fail(`${message} Last read: ${JSON.stringify(value)}`);
    };
    /** Not only late: still so two seconds on. */
    const stays = async (calm, message) => {
        await delay(2000);
        await becomes(calm, message);
    };

    await stays(false, 'A phone in good shape must change nothing.');
    console.log('PASS a phone in good shape changes nothing');

    battery('set', 'level', '11');
    await stays(false, 'At 11 %, nothing yet.');
    battery('set', 'level', '10');
    await becomes(true, 'At 10 %, the page must be calm.');
    battery('set', 'ac', '1');
    await becomes(false, 'Plugged in, it must be as before.');
    battery('unplug');
    await becomes(true, 'Unplugged at 10 %, it must be calm again.');
    battery('set', 'level', '80');
    await becomes(false, 'Charged, it must be as before.');
    console.log('PASS 10 % of battery calms the page, the charger wakes it');

    saver(true);
    await becomes(true, 'The battery saver must calm the page.');
    // A page read again was told nothing: the app says it again.
    await page.reload();
    await ready();
    await becomes(true, 'A page read again must be calm too.');
    saver(false);
    await becomes(false, 'The saver off, it must be as before.');
    console.log(
        'PASS the battery saver calms the page, one read again included'
    );

    heat('override-status', '1');
    await stays(false, 'Barely warm, nothing yet.');
    heat('override-status', '2');
    await becomes(true, 'A hot phone must calm the page.');
    heat('override-status', '0');
    await becomes(false, 'Cooled down, it must be as before.');
    console.log('PASS a hot phone calms the page until it cools down');

    // Hidden, the app listens to nothing: what changed meanwhile is known on the way back.
    shell('input', 'keyevent', String(HOME));
    await delay(3000);
    heat('override-status', '3');
    await delay(1000);
    open();
    await becomes(
        true,
        'Heated while hidden, it must be calm on the way back.'
    );
    shell('input', 'keyevent', String(HOME));
    await delay(3000);
    heat('override-status', '0');
    await delay(1000);
    open();
    await becomes(false, 'Cooled while hidden, it must be as before.');
    console.log('PASS what changed while the app was hidden is known at once');

    const network = async (wanted, message) => {
        let value;
        for (let attempt = 0; attempt < 120; attempt++) {
            value = await page.evaluate(() => window.AuroraPhone.network);
            if (
                Object.keys(wanted).every((key) => value?.[key] === wanted[key])
            )
                return;
            await delay(250);
        }
        assert.fail(`${message} Last read: ${JSON.stringify(value)}`);
    };
    const home = {
        ...{ state: 'internet', counted: false, saving: false },
        waits: false,
    };
    await network(home, 'The Wi-Fi leads to the Internet and is free.');
    await page.reload();
    await ready();
    await network(home, 'A page read again must know it too.');
    // Something taken on the Wi-Fi, in front of the user: the app counts it further down.
    await new Promise((resolve) => hotel.listen(0, resolve));
    const taken = once(hotel, 'request', {
        signal: AbortSignal.timeout(30000),
    });
    await page.evaluate((address) => {
        new Image().src = address;
    }, `http://10.0.2.2:${hotel.address().port}`);
    await taken.catch(() => assert.fail('The page must reach this computer.'));
    await delay(1000);
    wifi(false);
    const outside = {
        ...{ state: 'internet', counted: true, saving: false },
        waits: false,
    };
    await network(outside, 'The mobile network is counted, nothing waits.');
    const appState = () =>
        page.evaluate(
            () =>
                new Promise((resolve, reject) => {
                    window.addEventListener('aurora:app', ({ detail }) => {
                        if (detail.order === 'appState')
                            resolve(detail.args[0]);
                    });
                    setTimeout(reject, 10000, new Error('No « appState ».'));
                    window.AuroraPhone.tell('askApp');
                })
        );
    // Android counts now and then, not at each byte.
    let app = await appState();
    for (let wait = 0; wait < 30 && !app.wifiBytes; wait++) {
        await delay(1000);
        app = await appState();
    }
    assert.ok(app.wifiBytes > 0, 'What was just taken must be counted.');
    assert.match(
        app.diagnostics,
        /(Wi-Fi lost|Le Wi-Fi est tombé)\s?: \d/,
        'The diagnostics must say when the Wi-Fi left.'
    );
    for (const kind of ['wifi', 'mobile']) {
        const [all, hidden] = [app[`${kind}Bytes`], app[`${kind}HiddenBytes`]];
        console.log(`SEEN ${kind}: ${all} bytes, ${hidden} of them hidden`);
        assert.ok(hidden >= 0 && hidden <= all, `${kind}: ${hidden} of ${all}`);
    }
    assert.ok(
        app.wifiHiddenBytes < app.wifiBytes,
        `Taken on the screen is not hidden: ${app.wifiHiddenBytes} of ${app.wifiBytes}`
    );
    console.log(
        'PASS the app says when the Wi-Fi left, and what it took hidden'
    );
    // « Mettre à jour et télécharger en Wi-Fi seulement », off until he asks (C729).
    const wifiOnly = (on) =>
        page.evaluate(
            (value) => window.AuroraPhone.tell('wifiOnly', value),
            on
        );
    const waiting = { ...outside, waits: true };
    dataSaver(true);
    await network(
        { ...waiting, saving: true },
        'Data is being saved: it waits, whatever was chosen.'
    );
    dataSaver(false);
    await network(outside, 'Data is no longer saved.');
    await wifiOnly(true);
    await network(waiting, 'On the Wi-Fi only: it waits.');
    await wifiOnly(false);
    await network(outside, 'Allowed again, nothing waits.');

    /** What the app's own server says of a provider: a door of the phone nobody opens. */
    const ask = () =>
        page.evaluate(async () => {
            const known = await fetch('/api/provider-targets', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: 'http://127.0.0.1:9' }),
            });
            const { targetId } = await known.json();
            const answer = await fetch(`/api/xtream?targetId=${targetId}`);
            return (await answer.json()).message;
        });
    const silent = /^Bad Gateway \((ECONNREFUSED|EHOSTUNREACH)\)$/;
    assert.match(await ask(), silent);
    assert.match(await ask(), silent);
    assert.match(await ask(), /is not responding; skipped after repeated/);

    airplane(true);
    await network({ state: 'none' }, 'In airplane mode, no network.');
    assert.match(await ask(), silent, 'Another network, it is asked again.');
    console.log(
        'PASS a silent provider is left alone, until the network changes'
    );
    airplane(false);
    await network(outside, 'The mobile network is back.');
    console.log('PASS the page knows its network: free, counted, saved, none');

    lookAt(`http://10.0.2.2:${hotel.address().port}/generate_204`);
    mobileData(false);
    wifi(true);
    await network({ state: 'signIn' }, 'A hotel wants its own page first.');
    lookAt(null);
    wifi(false);
    await network({ state: 'none' }, 'Its Wi-Fi left, no network.');
    wifi(true);
    await network(home, 'Home again.');
    console.log('PASS a hotel’s Wi-Fi is known before its page is signed');
} catch (error) {
    try {
        const seen = (text, wanted, last) =>
            text
                .split('\n')
                .filter((line) => wanted.test(line))
                .slice(-last)
                .map((line) => line.trim().slice(0, 220))
                .join('\n');
        console.log(
            seen(shell('dumpsys', 'battery'), /powered|level|status/, 6)
        );
        console.log(
            seen(shell('dumpsys', 'thermalservice'), /Thermal Status/, 1)
        );
        // Why a page went away: the app says it (« page process gone »), or Android, which closed it.
        console.log(
            seen(
                shell('logcat', '-b', 'main,system,crash', '-d', '-t', '3000'),
                /TvShell|Fatal signal|FATAL EXCEPTION|lowmemorykiller|(Killing|died|crash|Force finishing).*aurora\.app|aurora\.app.*(died|crash|gone)/,
                14
            )
        );
        // Or Android made the screen again, or closed the app: only its events say it.
        console.log(
            seen(
                shell('logcat', '-b', 'events', '-d', '-t', '3000'),
                /configuration_changed|(wm_relaunch|wm_destroy|wm_finish|am_kill|am_proc_died|am_crash).*aurora/,
                6
            )
        );
        // Or Android's own screen fell: why, in a few lines, the runner keeps the last ones only.
        const fallen = shell('logcat', '-b', 'crash', '-d').split('\n');
        const first = fallen.findLastIndex((line) =>
            line.includes('FATAL EXCEPTION')
        );
        console.log(
            first < 0
                ? 'Nothing fell.'
                : fallen
                      .slice(first, first + 7)
                      .map((line) =>
                          line.replace(/^.*?AndroidRuntime: ?/, '').trim()
                      )
                      .join('\n')
        );
    } catch (unread) {
        console.log(`Android says nothing: ${unread.message}`);
    }
    throw error;
} finally {
    for (const back of [
        () => battery('reset'),
        () => heat('reset'),
        () => saver(false),
        () => lookAt(null),
        () => dataSaver(false),
        () => airplane(false),
        () => mobileData(true),
        () => wifi(true),
        () => hotel.close(),
        () => device?.close(),
        () => localNetwork('revoke'),
    ]) {
        try {
            await back();
        } catch (left) {
            console.log(`Not given back: ${left.message}`);
        }
    }
}
