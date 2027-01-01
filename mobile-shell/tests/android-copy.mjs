/** A page Android emptied gets back what it kept (SettingsCopy.java, phone-copy.ts), and the vault gives back
 * what it was given (Vault.java, phone-vault.ts); nothing leaves by Android's own copies (data_extraction_rules.xml).
 * On a test emulator whose APK opens its page (webDebug):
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
const run = (timeout, ...args) =>
    execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        ['-s', serial, ...args],
        { encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 }
    );
const adb = (...args) => run(20000, ...args);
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

const SECRET = 'synthetic-vault-secret';
const FILES = '/data/data/aurora.app/no_backup';
/** One of the app's files, as anyone who took it would read it. */
const file = (name) => adb('shell', 'cat', `${FILES}/${name}`);
/** What a phone that lost the key finds: a file nothing opens. Written in place, it stays the app's. */
const breakSeal = (name) =>
    adb(
        'shell',
        `(head -c 1 ${FILES}/${name}; head -c 90 /dev/urandom) > /data/local/tmp/broken && cat /data/local/tmp/broken > ${FILES}/${name}`
    );
/** One order to the vault, and its answer. */
const vault = (answer, ...order) =>
    page.evaluate(
        ([answer, order]) =>
            new Promise((resolve, reject) => {
                const heard = ({ detail }) => {
                    if (detail.order !== answer) return;
                    window.removeEventListener('aurora:app', heard);
                    resolve(detail.args[0]);
                };
                window.addEventListener('aurora:app', heard);
                setTimeout(reject, 5000, new Error(`No « ${answer} ».`));
                window.AuroraPhone.tell(...order);
            }),
        [answer, order]
    );

/** Android's own test of its copies, which it keeps on the phone: as for Google or, asked so, as for another phone. */
const TRANSPORT = 'com.android.localtransport/.LocalTransport';
const PARAMETERS = 'backup_local_transport_parameters';
const copies = (action = '') =>
    adb(
        'shell',
        `find /data/data/com.android.localtransport /data/user_de/0/com.android.localtransport /cache/backup -type f -name aurora.app ${action} 2>/dev/null; true`
    )
        .split('\n')
        .filter(Boolean);
/** What Android takes of the app: its answer, and what its copy holds. */
async function taken(toAnotherPhone) {
    const how = `is_device_transfer=${toAnotherPhone}`;
    adb('shell', 'settings', 'put', 'secure', PARAMETERS, how);
    await delay(1000);
    copies('-delete');
    const told = run(60000, 'shell', 'bmgr', 'backupnow', 'aurora.app');
    const [copy] = copies();
    const held = copy ? adb('shell', 'cat', copy) : '';
    const files = (held.match(/apps\/aurora\.app\/[\w./-]+/g) ?? []).filter(
        (name) => !/\/_(manifest|meta)$/.test(name)
    );
    return {
        answer:
            /Package aurora\.app with result: (.*)/.exec(told)?.[1].trim() ??
            told.trim().slice(0, 150),
        copy: Boolean(copy),
        files: files.length,
        first: files[0],
    };
}

try {
    adb('root');
    await delay(1500);
    adb('wait-for-device');
    stop();
    await open('The app must open.');
    await change(true);
    await hideAndShow();
    assert.deepEqual(await kept(), KEPT);
    assert.ok(
        file('page-copy').length > 0 &&
            !file('page-copy').includes('synthetic-copy'),
        `The accounts must not be read in the copy.\n${said()}`
    );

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
    // app not stopped: WebView writes a setting to the disk one second later, and it would be lost.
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

    // Made by an app older than the vault: in clear.
    adb(
        'shell',
        `echo '{"local":{"synthetic-copy":"clear"},"bases":[]}' > ${FILES}/page-copy`
    );
    await empty('indexeddb,local_storage');
    stop();
    await open('With a copy in clear, the app must open.');
    assert.equal((await kept()).setting, 'clear', said());
    console.log('PASS a copy made before the vault still comes back');

    // The phone lost its key: the app opens without the copy, and makes another one.
    await hideAndShow();
    breakSeal('page-copy');
    await empty('indexeddb,local_storage');
    stop();
    await open('With a copy nothing opens, the app must open.');
    assert.deepEqual(await kept(), { setting: null, account: null });
    await change(true);
    await hideAndShow();
    await empty('indexeddb,local_storage');
    stop();
    await open('With another copy, the app must open.');
    assert.deepEqual(await kept(), KEPT, said());
    console.log('PASS a copy whose key is lost makes room for another one');

    assert.equal(
        await vault('vaultKept', 'keepVault', SECRET),
        true,
        `Android's key must work.\n${said()}`
    );
    stop();
    await open('With a full vault, the app must open.');
    assert.equal(
        await vault('vault', 'askVault'),
        SECRET,
        `The vault must open at the next start.\n${said()}`
    );
    assert.ok(
        file('vault').length > SECRET.length && !file('vault').includes(SECRET),
        'The file must not tell the secret.'
    );
    console.log('PASS the vault opens at the next start, its file sealed');

    breakSeal('vault');
    assert.equal(
        await vault('vault', 'askVault'),
        null,
        `A vault that does not open must say it has nothing.\n${said()}`
    );
    assert.equal(await vault('vaultKept', 'keepVault', SECRET), true);
    assert.equal(await vault('vault', 'askVault'), SECRET);
    assert.equal(await vault('vaultKept', 'keepVault', null), false);
    assert.equal(await vault('vault', 'askVault'), null);
    console.log('PASS a vault that no longer opens says so, and serves again');

    // Android copies a phone by itself, to Google or to a new phone. The second does not ask the app
    // (allowBackup): its rules alone hold (data_extraction_rules.xml). Full, the app must give nothing.
    assert.deepEqual(await kept(), KEPT, said());
    adb('shell', 'input', 'keyevent', '3');
    await delay(3000);
    const wasOff = /disabled/.test(adb('shell', 'bmgr', 'enabled'));
    adb('shell', 'bmgr', 'enable', 'true');
    const former = /formerly ([^\s)]+)/.exec(
        adb('shell', 'bmgr', 'transport', TRANSPORT)
    )?.[1];
    try {
        const google = await taken(false);
        const phone = await taken(true);
        const seen = JSON.stringify({ google, phone });
        assert.ok(
            google.answer === 'Backup is not allowed' && !google.copy,
            `Google's copy must be refused: ${seen}`
        );
        // A copy of nothing at all is « rejected » by Android's test, or written with no file in it.
        assert.ok(
            !phone.files && (phone.copy || /rejected/.test(phone.answer)),
            `The copy to another phone must be empty: ${seen}`
        );
        console.log(`PASS nothing leaves by Android's own copies ${seen}`);
    } finally {
        adb('shell', 'settings', 'delete', 'secure', PARAMETERS);
        if (former) adb('shell', 'bmgr', 'transport', former);
        if (wasOff) adb('shell', 'bmgr', 'enable', 'false');
    }
} finally {
    await device?.close();
}
