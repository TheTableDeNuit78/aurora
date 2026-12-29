/** A page Android emptied gets back what it kept (SettingsCopy.java, phone-copy.ts), on a test emulator
 * with a debug APK:
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-copy.mjs emulator-5554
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
const start = () =>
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
const stop = () => adb('shell', 'am', 'force-stop', 'aurora.app');
const said = () =>
    adb('shell', 'logcat', '-d', '-s', 'TvShell')
        .split('\n')
        .slice(-15)
        .join('\n');

const within = (ms, answer) =>
    Promise.race([
        answer,
        delay(ms, undefined, { ref: false }).then(() => {
            throw new Error(`No answer in ${ms} ms.`);
        }),
    ]);

let device;
let page;

/** Its first screen is there; a page that starts over (all is put back) is waited for too. */
const drawn = () =>
    page.waitForFunction(
        () =>
            document.readyState !== 'loading' &&
            window.AuroraPhone &&
            !document.getElementById('initial-splash'),
        null,
        { timeout: 40000 }
    );

/** The app opened, its first screen drawn. */
async function open(message) {
    start();
    let last;
    for (let attempt = 0; attempt < 30; attempt++) {
        await within(5000, device?.close()).catch(() => undefined);
        try {
            device = (await _android.devices({ omitDriverInstall: true })).find(
                (value) => value.serial() === serial
            );
            const view = await device.webView(
                { pkg: 'aurora.app' },
                { timeout: 10000 }
            );
            page = await within(10000, view.page());
            await drawn();
            return;
        } catch (error) {
            last = error;
            await delay(1000);
        }
    }
    assert.fail(`${message} ${last?.message}\n${said()}`);
}

/** Hidden, the page makes its copy; seen again, it is the same page. */
async function hideAndShow() {
    adb('shell', 'input', 'keyevent', '3');
    await delay(3000);
    start();
    await delay(1000);
}

/** Runs in the page: one account and one setting, put in or taken out. */
const change = (put) =>
    page.evaluate(
        (put) =>
            new Promise((resolve, reject) => {
                if (put) localStorage.setItem('synthetic-copy', 'kept');
                else localStorage.removeItem('synthetic-copy');
                const open = indexedDB.open('iptvnator');
                open.onerror = () => reject(open.error);
                open.onsuccess = () => {
                    const base = open.result;
                    const work = base.transaction('playlists', 'readwrite');
                    const rows = work.objectStore('playlists');
                    const now = new Date().toISOString();
                    // An empty list of channels, as the app writes one.
                    if (put)
                        rows.put({
                            _id: 'synthetic-copy',
                            title: 'Kept',
                            filename: '',
                            count: 0,
                            playlist: { items: [] },
                            importDate: now,
                            lastUsage: now,
                            favorites: [],
                            autoRefresh: false,
                        });
                    else rows.delete('synthetic-copy');
                    work.oncomplete = () => {
                        base.close();
                        resolve();
                    };
                    work.onabort = () => reject(work.error);
                };
            }),
        put
    );
const kept = () =>
    page.evaluate(
        () =>
            new Promise((resolve, reject) => {
                const open = indexedDB.open('iptvnator');
                open.onerror = () => reject(open.error);
                open.onsuccess = () => {
                    const base = open.result;
                    const row = base
                        .transaction('playlists')
                        .objectStore('playlists')
                        .get('synthetic-copy');
                    row.onerror = () => reject(row.error);
                    row.onsuccess = () => {
                        base.close();
                        resolve({
                            setting: localStorage.getItem('synthetic-copy'),
                            account: row.result?.title ?? null,
                        });
                    };
                };
            })
    );
/** As Android does when room runs out: the page's storage goes, the app's own files stay. */
async function empty(storageTypes) {
    const session = await page.context().newCDPSession(page);
    const origin = await page.evaluate(() => location.origin);
    await session.send('Storage.clearDataForOrigin', { origin, storageTypes });
}

const KEPT = { setting: 'kept', account: 'Kept' };

try {
    stop();
    await open('The app must open.');
    await change(true);
    await hideAndShow();
    assert.deepEqual(await kept(), KEPT);

    await empty('indexeddb,local_storage');
    stop();
    await open('Emptied, the app must open.');
    assert.deepEqual(
        await kept(),
        KEPT,
        `Emptied, all must be back.\n${said()}`
    );
    console.log('PASS a page Android emptied gets back what it kept');

    // The databases alone: what the page still has is newer than the copy. The page is read again, the
    // app not stopped: its engine writes a setting to the disk 5 s later at best, and it would be lost.
    await page.evaluate(() => localStorage.setItem('synthetic-copy', 'newer'));
    await empty('indexeddb');
    await page.reload({ waitUntil: 'commit' });
    await drawn();
    assert.deepEqual(
        await kept(),
        { setting: 'newer', account: 'Kept' },
        `Only what was lost must be back.\n${said()}`
    );
    console.log('PASS only what was lost comes back');

    // Taken out by the user: the next copy has it no more.
    await change(false);
    await hideAndShow();
    await empty('indexeddb,local_storage');
    stop();
    await open('Emptied again, the app must open.');
    assert.deepEqual(
        await kept(),
        { setting: null, account: null },
        'What the user took out must not come back.'
    );
    console.log('PASS what the user took out stays out');
} finally {
    await device?.close();
}
