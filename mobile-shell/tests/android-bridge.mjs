/** Requires a debug APK on a test emulator.
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-bridge.mjs emulator-5554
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
const activities = () =>
    adb('shell', 'dumpsys', 'activity', 'activities').split('\n');
const activity = () =>
    activities().find((line) => line.includes('topResumedActivity')) || '';
/** Android's sheet to share: in the list as soon as it is asked for, long before it is on the screen. */
const sheetAsked = () =>
    activities().some(
        (line) => line.includes(' Hist ') && line.includes('Chooser')
    );
/** The window Android hands its keys to: a screen is in front a moment before it is that one. */
async function keysGoTo(name) {
    let said = '';
    for (let attempt = 0; attempt < 50; attempt++) {
        said = adb('shell', 'dumpsys window | grep mCurrentFocus || true');
        if (said.includes(name)) return;
        await delay(100);
    }
    assert.fail(`The keys must go to ${name}. Last read: ${said.trim()}`);
}
const device = (await _android.devices({ omitDriverInstall: true })).find(
    (value) => value.serial() === serial
);
assert.ok(device, 'Emulator was not found.');
try {
    adb(
        'shell',
        'am',
        'start',
        '-n',
        'aurora.app/fr.aurora.telephone.ui.MainActivity'
    );
    const page = await (await device.webView({ pkg: 'aurora.app' })).page();
    await page.waitForFunction(
        () => window.AuroraPhone && !document.getElementById('initial-splash')
    );
    await page.evaluate(() => {
        const opaque = document.createElement('iframe');
        opaque.id = 'synthetic-cross-origin';
        opaque.setAttribute('sandbox', 'allow-scripts');
        opaque.srcdoc = '<p>Synthetic external frame</p>';
        const local = document.createElement('iframe');
        local.id = 'synthetic-same-origin';
        local.srcdoc = '<p>Synthetic local frame</p>';
        document.body.append(opaque, local);
    });
    const crossOrigin = await (
        await page.locator('#synthetic-cross-origin').elementHandle()
    ).contentFrame();
    await crossOrigin.waitForURL('about:srcdoc');
    assert.equal(
        await crossOrigin.evaluate(() => typeof window.TvShell),
        'undefined',
        'Cross-origin frames must not receive the bridge.'
    );
    const sameOrigin = await (
        await page.locator('#synthetic-same-origin').elementHandle()
    ).contentFrame();
    await sameOrigin.waitForURL('about:srcdoc');
    assert.equal(
        await sameOrigin.evaluate(() => window.origin),
        await page.evaluate(() => window.origin)
    );
    await sameOrigin.evaluate(() =>
        window.TvShell.postMessage('["shareReport"]')
    );
    await delay(1000);
    assert.equal(
        sheetAsked(),
        false,
        'Same-origin child messages must be ignored.'
    );
    assert.match(
        activity(),
        /\.ui\.MainActivity/,
        'Same-origin child messages must be ignored.'
    );
    await page.evaluate(() => {
        window.TvShell.postMessage(String.raw`["\uZZZZ"]`);
        window.TvShell.postMessage('["shareReport"]');
    });
    for (
        let attempt = 0;
        attempt < 50 && !activity().includes('Chooser');
        attempt++
    )
        await delay(100);
    assert.match(
        activity(),
        /Chooser/,
        'The trusted main frame must reach the app.'
    );
    // Too early, Back would go to the app under the sheet, and leave it.
    await keysGoTo('Chooser');
    adb('shell', 'input', 'keyevent', '4');
    console.log('PASS bridge is restricted to the trusted main frame');

    // 6.8: held back by the phone, the app says so, and leads to the setting that frees it.
    await keysGoTo('.ui.MainActivity');
    const heldBack = () =>
        page.evaluate(
            () =>
                new Promise((answer) => {
                    const heard = ({ detail }) => {
                        if (detail.order !== 'appState') return;
                        window.removeEventListener('aurora:app', heard);
                        answer(detail.args[0].heldBack);
                    };
                    window.addEventListener('aurora:app', heard);
                    window.TvShell.postMessage('["askApp"]');
                })
        );
    const background = (mode) =>
        adb(
            'shell',
            'cmd',
            'appops',
            'set',
            'aurora.app',
            'RUN_ANY_IN_BACKGROUND',
            mode
        );
    assert.equal(
        await heldBack(),
        false,
        'Nothing holds the app back on a new phone.'
    );
    background('ignore');
    try {
        assert.equal(
            await heldBack(),
            true,
            'Held back by the phone, the app must say it.'
        );
        await page.evaluate(() =>
            window.TvShell.postMessage('["openBattery"]')
        );
        for (
            let attempt = 0;
            attempt < 50 && !activity().includes('com.android.settings');
            attempt++
        )
            await delay(100);
        assert.match(
            activity(),
            /com\.android\.settings/,
            "The line leads to the phone's own settings."
        );
    } finally {
        background('allow');
    }
    await keysGoTo('com.android.settings');
    adb('shell', 'input', 'keyevent', '4');
    console.log(
        'PASS held back by the phone, the app says it and leads to the setting'
    );
} finally {
    await device.close();
}
