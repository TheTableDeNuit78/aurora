/** A newer page replaces itself, a newer app is offered (APK-MOBILE.md, 3.4). Requires the app signed with the
 * public trial key, a phone that gives root (a google_apis image), JDK 17, and port 43390 free on this computer:
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-page-update.mjs emulator-5554
 */
import { _android } from '@playwright/test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { readZip } from '../tools/check-apk.mjs';

const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-') && process.env.ANDROID_HOME,
    'Set ANDROID_HOME and pass an emulator serial.'
);
const APP = 'aurora.app';
const MAIN = `${APP}/fr.aurora.telephone.ui.MainActivity`;
/** Where the trial app looks (build.gradle), and the same place seen from here. */
const PORT = 43390;
const ADDRESS = `http://127.0.0.1:${PORT}/`;
const KEPT = `/data/data/${APP}/files/page`;
const PREFS = `/data/data/${APP}/shared_prefs/tvshell.xml`;
const SCREEN = '/data/local/tmp/page-update.xml';

const run = (file, args, options) =>
    execFileSync(file, args, {
        encoding: 'utf8',
        timeout: 60000,
        maxBuffer: 64 * 1024 * 1024,
        ...options,
    }).trim();
const adb = (...args) =>
    run(join(process.env.ANDROID_HOME, 'platform-tools/adb'), [
        '-s',
        serial,
        ...args,
    ]);
const java = (tool, args, options) =>
    run(
        process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', tool) : tool,
        args,
        options
    );
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const log = () => adb('logcat', '-d', '-s', 'TvShell');

async function until(what, check, seconds = 40) {
    let seen;
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        seen = await check();
        if (seen) return seen;
        await wait(400);
    }
    return assert.fail(`${what}\n${log().split('\n').slice(-25).join('\n')}`);
}

// ------------------------------------------------------------- our own GitHub
const folder = mkdtempSync(join(tmpdir(), 'aurora-page-update-'));
/** What it serves now, and what it was asked for since the app last started. */
let served;
let asked = [];
const github = createServer((request, response) => {
    asked.push(request.url);
    const file = join(folder, served ?? '-', request.url.slice(1));
    if (!existsSync(file)) return response.writeHead(404).end();
    return response.writeHead(200).end(readFileSync(file));
});

const TRIAL_KEY = {
    TVSHELL_KEYSTORE_PATH: here('../android/app/debug.keystore'),
    TVSHELL_KEYSTORE_PASSWORD: 'android',
    TVSHELL_KEY_ALIAS: 'androiddebugkey',
    TVSHELL_KEY_PASSWORD: 'android',
};
function anotherKey() {
    const path = join(folder, 'another.p12');
    java('keytool', [
        ...['-genkeypair', '-keystore', path, '-storetype', 'PKCS12'],
        ...['-storepass', 'android', '-alias', 'androiddebugkey'],
        ...['-keyalg', 'RSA', '-keysize', '2048', '-dname', 'CN=another'],
    ]);
    return { ...TRIAL_KEY, TVSHELL_KEYSTORE_PATH: path };
}

/** The page of the installed app, its first file changed, packed as a release is. */
function release(name, { page, version, needs, index, key = TRIAL_KEY }) {
    const source = join(folder, `${name}-page`);
    for (const [path, content] of page) {
        const file = join(source, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
    }
    writeFileSync(join(source, 'index.html'), index);
    java(
        'java',
        [
            ...['-Dfile.encoding=UTF-8', here('../tools/PackUpdate.java')],
            ...[source, `${version}`, `${needs}`, ADDRESS, join(folder, name)],
        ],
        { env: { ...process.env, ...key } }
    );
}

// ------------------------------------------------------------------ the phone
function start(serving) {
    adb('shell', 'am', 'force-stop', APP);
    adb('logcat', '-c');
    served = serving;
    asked = [];
    adb('shell', 'am', 'start', '-W', '-n', MAIN);
}

/** Which page is open, once its first screen is drawn: its mark, « app » for the app's own. */
const open = () =>
    withPage((page) =>
        page.evaluate(
            () =>
                window.AuroraPhone &&
                !document.getElementById('initial-splash') &&
                (document.querySelector('meta[name="aurora-page"]')?.content ??
                    'app')
        )
    );

async function withPage(then) {
    const phones = await _android.devices({ omitDriverInstall: true });
    const phone = phones.find((one) => one.serial() === serial);
    assert.ok(phone, 'Emulator was not found.');
    try {
        const view = await phone.webView({ pkg: APP }, { timeout: 15000 });
        return await then(await view.page());
    } catch {
        return undefined; // between two pages: asked again
    } finally {
        await phone.close();
    }
}

function screen() {
    return adb(
        'shell',
        `rm -f ${SCREEN}; uiautomator dump --compressed ${SCREEN} >/dev/null 2>&1; cat ${SCREEN} 2>/dev/null; true`
    );
}
/** A dialog of Android's may write its buttons in capitals. */
const shown = (label) =>
    (screen().match(/<node\b[^>]+>/g) ?? []).find((node) =>
        new RegExp(`text="(?:${label})"`, 'i').test(node)
    );
const OFFER = 'A newer Aurora is here|Une version plus neuve d’Aurora est là';

try {
    adb('root');
    await wait(1500);
    adb('wait-for-device');
    // After « root », which forgets it.
    adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
    adb('shell', 'am', 'force-stop', APP);
    adb('shell', 'rm', '-rf', KEPT);
    // Never offered yet. Written in place: the file stays the app's.
    adb(
        'shell',
        `kept=$(grep -v nextAppOffer ${PREFS}) && echo "$kept" > ${PREFS}; true`
    );

    const installed = join(folder, 'installed.apk');
    adb(
        'pull',
        adb('shell', 'pm', 'path', APP).split('\n')[0].replace('package:', ''),
        installed
    );
    const page = [...readZip(readFileSync(installed))]
        .filter(([path]) => path.startsWith('assets/www/'))
        .map(([path, content]) => [path.slice('assets/www/'.length), content]);
    const index = page.find(([path]) => path === 'index.html')[1].toString();
    const marked = (mark) =>
        index.replace(
            '<head>',
            `<head><meta name="aurora-page" content="${mark}">`
        );
    assert.notEqual(marked('x'), index);
    const own = Number(
        /versionCode=(\d+)/.exec(adb('shell', 'dumpsys', 'package', APP))[1]
    );
    const of = (more, index) => ({
        page,
        version: own + more,
        needs: own,
        index,
    });
    release('another-key', {
        ...of(10, marked('another')),
        key: anotherKey(),
    });
    release('newer', of(10, marked('newer')));
    // Its first screen never comes: phone.js waits for this very element to go.
    release(
        'broken',
        of(
            20,
            '<!doctype html><html><head><meta name="aurora-page" content="broken"></head><body><div id="initial-splash"></div></body></html>'
        )
    );
    release('newer-app', {
        ...of(30, marked('newer-app')),
        needs: own + 30,
    });
    await new Promise((done, fail) => {
        github.once('error', fail).listen(PORT, '127.0.0.1', done);
    });

    start('another-key');
    await until('Another key was not refused', () =>
        log().includes('signed by another key')
    );
    assert.deepEqual(asked, ['/aurora.json']);
    assert.equal(await until('No page', open), 'app');
    console.log('PASS a page signed by another key is not even downloaded');

    start('newer');
    await until('The newer page was not taken', () =>
        log().includes(`page ${own + 10} is here`)
    );
    assert.deepEqual(asked, ['/aurora.json', `/page-${own + 10}.zip`]);
    assert.equal(await until('No page', open), 'app');
    console.log(
        'PASS a newer page comes, and nothing moves under the one open'
    );

    start('broken');
    assert.equal(await until('No page', open), 'newer');
    await until('The newer page did not stay', () =>
        log().includes(`page ${own + 10} started: it stays`)
    );
    console.log('PASS it opens the next time the app does');
    await until('The broken page was not taken', () =>
        log().includes(`page ${own + 20} is here`)
    );

    for (const time of ['first', 'second']) {
        start();
        await until(`The ${time} trial did not end`, () =>
            log().includes(`page ${own + 20} did not start`)
        );
        assert.equal(await until('No page', open), 'newer');
        assert.ok(!shown('Retry|Réessayer'), 'It was said on the screen.');
        console.log(`PASS a page that does not start gives way (${time} time)`);
    }
    start('broken');
    assert.equal(await until('No page', open), 'newer');
    await until('It did not look', () => asked.includes('/aurora.json'));
    await wait(2000);
    assert.deepEqual(asked, ['/aurora.json'], 'It was downloaded again.');
    assert.ok(!log().includes('did not start'), log());
    console.log('PASS then it is given up for good');

    start('newer-app');
    await until('The newer app was not offered', () => shown(OFFER));
    assert.deepEqual(asked, ['/aurora.json'], 'Its page needs that newer app.');
    if (process.env.SHOTS) {
        writeFileSync(
            join(process.env.SHOTS, '92 une version plus neuve.png'),
            execFileSync(
                join(process.env.ANDROID_HOME, 'platform-tools/adb'),
                ['-s', serial, 'exec-out', 'screencap', '-p'],
                { maxBuffer: 64 * 1024 * 1024 }
            )
        );
    }
    const button = await until('No button', () =>
        shown('Download|Télécharger')
    );
    const [, left, top, right, bottom] =
        /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(button).map(Number);
    adb(
        ...['shell', 'input', 'tap'],
        ...[`${(left + right) / 2}`, `${(top + bottom) / 2}`]
    );
    await until('The browser was not asked', () =>
        /START u0 \{act=android\.intent\.action\.VIEW dat=http:\/\/127\.0\.0\.1/.test(
            adb('logcat', '-d', '-s', 'ActivityTaskManager')
        )
    );
    console.log('PASS a newer app is offered, and the browser downloads it');

    start('newer-app');
    await until('It did not look', () => asked.includes('/aurora.json'));
    await wait(3000);
    assert.ok(!shown(OFFER), 'Offered twice the same day.');
    assert.equal(await until('No page', open), 'newer');
    console.log('PASS it is offered once a day');

    await until('« L’app » does not offer the version before', () =>
        withPage((page) =>
            page.evaluate(() => {
                const settings = '/workspace/settings/phone-app';
                if (location.pathname !== settings) {
                    history.pushState(null, '', settings);
                    dispatchEvent(new PopStateEvent('popstate'));
                }
                const button = document.querySelector(
                    '[data-test-id="phone-page-before"]'
                );
                button?.click();
                return !!button;
            })
        )
    );
    await until('It did not go back', () =>
        log().includes(`back to page ${own}, the user asked`)
    );
    await until(
        'The app’s own page did not open',
        async () => (await open()) === 'app'
    );
    start('newer');
    assert.equal(await until('No page', open), 'app');
    await until('It did not look', () => asked.includes('/aurora.json'));
    await wait(2000);
    assert.deepEqual(asked, ['/aurora.json'], 'The one left came back.');
    console.log('PASS the user goes back to the version before, for good');
} finally {
    github.closeAllConnections();
    github.close();
    adb('reverse', '--remove-all');
    adb('shell', 'am', 'force-stop', APP);
    // The next test finds the app's own page.
    adb('shell', 'rm', '-rf', KEPT);
    rmSync(folder, { recursive: true, force: true });
}
