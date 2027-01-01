/** Where the app opens again, on a test emulator with a debug APK (Reopen.java):
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-reopen.mjs emulator-5554
 * Takes up to 480 s.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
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
const lines = (wanted, ...command) =>
    adb('shell', ...command)
        .split('\n')
        .filter((line) => wanted.test(line))
        .map((line) => line.trim());

/** As the phone's home screen opens it. */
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
/** Without waiting for its screen, which may never come. */
const start = () =>
    adb(
        'shell',
        'am',
        'start',
        '-n',
        'aurora.app/fr.aurora.telephone.ui.MainActivity'
    );
const back = () => adb('shell', 'input', 'keyevent', '4');
const showHomeScreen = () => adb('shell', 'input', 'keyevent', '3');
const front = () =>
    lines(
        /topResumedActivity.*aurora\.app\//,
        'dumpsys',
        'activity',
        'activities'
    )[0];
/** The window Android hands its keys to, Back among them. */
const keysGoTo = () => lines(/mCurrentFocus/, 'dumpsys', 'window')[0];
const running = () => adb('shell', 'pidof aurora.app || true').trim();
/** By its number: under its name, Android takes the last process of the app, the page's own. */
const crash = () => adb('shell', 'am', 'crash', running());

/** What Android itself shows; the page's own words are not in it. */
const SCREEN = '/sdcard/aurora-screen.xml';
const screen = () =>
    adb(
        'shell',
        `rm -f ${SCREEN}; uiautomator dump --compressed ${SCREEN} >/dev/null 2>&1; cat ${SCREEN} 2>/dev/null; true`
    );
const shows = (label) => (xml) => new RegExp(`text="(?:${label})"`).test(xml);
async function touch(label) {
    const xml = await until(screen, shows(label), `« ${label} » must show.`);
    const node = xml.split('<node').find(shows(label));
    const [left, top, right, bottom] = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/
        .exec(node)
        .slice(1)
        .map(Number);
    adb(
        'shell',
        'input',
        'tap',
        String((left + right) / 2),
        String((top + bottom) / 2)
    );
}
/** How many times a page said that its first screen is drawn. */
const ready = () =>
    lines(/web app ready/, 'logcat', '-d', '-s', 'TvShell').length;
const RETRY = 'Try again|Réessayer';
const IMAGES = 'Clear the images|Vider les images';
const SHARE = 'Share the report|Partager le rapport';

/** The short words Android shows over the app, as they come: no dump of the screen has them. */
function listen() {
    let heard = '';
    const events = spawn(join(process.env.ANDROID_HOME, 'platform-tools/adb'), [
        '-s',
        serial,
        'shell',
        'uiautomator',
        'events',
    ]);
    events.stdout.on('data', (text) => (heard += text));
    const stop = () => {
        events.kill();
        // Left on the phone, it would keep every dump of the screen from it.
        adb('shell', "pkill -f 'uiautomator.Launcher event[s]' || true");
    };
    return { heard: () => heard, stop };
}

const saysItStopped = (heard) =>
    /s’est arrêtée toute seule|stopped by itself/.test(heard);

/** The newest end of the app Android remembers. */
const lastEnd = () =>
    lines(/timestamp=/, 'dumpsys', 'activity', 'exit-info', 'aurora.app')[0];
/** What the app last said of its screen, once shared (Secrets.java). */
const blank = (shown) =>
    until(
        () =>
            lines(
                /blank on a shared screen/,
                'logcat',
                '-d',
                '-s',
                'TvShell'
            ).at(-1) ?? '',
        (line) => line.endsWith(String(shown)),
        `Shared, the screen must be blank: ${shown}.`
    );
const DIES = 'aurora_dies_at_start';
/** Counted by its own words: the last end Android tells may be the page's. */
const deaths = () =>
    lines(/closed at its start, as asked/, 'logcat', '-b', 'crash', '-d')
        .length;
/** Opened three times, and closed before any screen each time. */
async function dieAtStart() {
    adb('shell', 'settings', 'put', 'global', DIES, '1');
    for (let time = 0; time < 3; time++) {
        const known = deaths();
        start();
        await until(deaths, (now) => now > known, 'It must close at once.');
        await closed('And be gone.');
        await delay(1000);
    }
}
/** Puts an app over itself: to Android, an update like any other. */
function update(name) {
    const COPY = '/data/local/tmp/update.apk';
    const apk = adb('shell', 'pm', 'path', name)
        .split('\n')[0]
        .replace('package:', '')
        .trim();
    return execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        [
            ...['-s', serial, 'shell'],
            `cp ${apk} ${COPY} && pm install -r ${COPY}; rm -f ${COPY}`,
        ],
        { encoding: 'utf8', timeout: 150000 }
    ).trim();
}

/** For a failure: why Android says the app was closed, and what the app said. */
const why = () =>
    [
        keysGoTo(),
        ...lines(
            /timestamp=|reason=/,
            'dumpsys',
            'activity',
            'exit-info',
            'aurora.app'
        ).slice(0, 8),
        ...lines(/TvShell/, 'logcat', '-d', '-s', 'TvShell').slice(-15),
    ].join('\n');

/** Polls until `right(value)`; otherwise says the last value, and why. */
async function until(read, right, message) {
    let value;
    for (let attempt = 0; attempt < 40; attempt++) {
        value = await read();
        if (right(value)) return value;
        await delay(250);
    }
    assert.fail(`${message} Last read: ${JSON.stringify(value)}\n${why()}`);
}

const within = (ms, answer) =>
    Promise.race([
        answer,
        delay(ms, undefined, { ref: false }).then(() => {
            throw new Error(`No answer in ${ms} ms.`);
        }),
    ]);

let device;
let page;
/** When the page on the screen was made: another one is another page. */
let made = 0;

/** Waits for a page made since the last one, its first screen drawn. */
async function opened(message) {
    let last;
    for (let attempt = 0; attempt < 30; attempt++) {
        // Reached anew each time: the one before went with its process.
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
            const now = await within(
                5000,
                page.evaluate(() => performance.timeOrigin)
            );
            assert.notEqual(now, made, 'Still the page before.');
            await page.waitForFunction(
                () =>
                    window.AuroraPhone &&
                    !document.getElementById('initial-splash'),
                null,
                { timeout: 40000 }
            );
            made = now;
            return;
        } catch (error) {
            last = error;
            await delay(1000);
        }
    }
    assert.fail(`${message} ${last?.message}\n${why()}`);
}

/** The page's address, the mark of its history entry, the film handed over. */
const where = () =>
    page.evaluate(() => ({
        path: location.pathname,
        mark: history.state?.synthetic ?? null,
        plays: history.state?.playOnArrival === true,
        film: window.AuroraReopenFilm ?? null,
        made: performance.timeOrigin,
    }));
const isAt = async (path, mark, message) => {
    const read = await until(
        where,
        (value) => value.path === path && value.mark === mark,
        message
    );
    assert.ok(front(), 'The app must stay in front.');
    // Read again, a page loses what plays in it, and Back is slow.
    assert.equal(read.made, made, 'It must still be the same page.');
    return read;
};
/** One step back, and time for the app to keep it. */
const backTo = async (path, mark, message) => {
    back();
    await isAt(path, mark, message);
    await delay(1500);
};
/** One step further in the page, and time for the app to keep it. */
const go = async (path, mark) => {
    await page.evaluate(
        ([to, synthetic]) => {
            history.pushState({ synthetic }, '', to);
            dispatchEvent(
                new PopStateEvent('popstate', { state: history.state })
            );
        },
        [path, mark]
    );
    await isAt(path, mark, 'The page must go there.');
    await delay(1500);
};
const closed = (message) => until(running, (pid) => !pid, message);
/**
 * Closes the sheet Android laid over the app. Android says that the app is no
 * longer in front a little before the sheet takes the keys: a Back sent in
 * between is the app's own, which leaves for the home screen. And a sheet may
 * fold at the first Back, then close at the second.
 */
async function closeSheet() {
    for (let attempt = 0; attempt < 3 && !front(); attempt++) {
        await until(
            keysGoTo,
            (to) => to?.includes('Window{') && !to.includes('aurora.app/'),
            "Android's own sheet must take the keys."
        );
        back();
        for (let wait = 0; wait < 12 && !front(); wait++) await delay(250);
    }
    await until(front, Boolean, 'The app must be back.');
}

const HOME = '/workspace/dashboard';
const SETTINGS = '/workspace/settings/overview';
const SOURCES = '/workspace/sources';

try {
    // Android's own « Aurora keeps stopping » would come over the app.
    adb('shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1');
    open();
    await opened('The app must open.');
    await isAt(HOME, null, 'Stopped by the user, it opens on its first page.');

    // ----------------------------------------------------- the page's own process
    await go(SETTINGS, 'one');
    await go(SOURCES, 'two');
    await blank(true);
    const film = await page.evaluate(() => {
        const told = JSON.stringify({
            playlistId: 'synthetic',
            position: {
                contentXtreamId: 1,
                contentType: 'vod',
                positionSeconds: 12,
                durationSeconds: 100,
            },
            at: Date.now(),
            url: location.pathname,
            state: history.state,
        });
        window.AuroraPhone.tell('film', told);
        return told;
    });
    await delay(500);
    const words = listen();
    await delay(2000);
    // Its answer never comes: the page is gone.
    const session = await page.context().newCDPSession(page);
    session.send('Page.crash').catch(() => undefined);
    await until(
        words.heard,
        saysItStopped,
        'A page that crashed must not be told as a lack of memory.'
    ).finally(words.stop);
    await opened('A dead page must come back.');
    const again = await isAt(SOURCES, 'two', 'On the same page.');
    assert.equal(again.film, film, 'With its film, word for word.');
    assert.ok(again.plays, 'The page must take it up.');
    await backTo(SETTINGS, 'one', 'Its steps must be there: Back takes one.');
    await backTo(HOME, null, 'And one more: the app must not close.');
    await blank(false);
    console.log('PASS Comptes is blank on a shared screen, and it alone');
    await go(SETTINGS, 'one');
    console.log('PASS a dead page comes back, its steps and its film with it');

    // ------------------------------------------------- closed in front of the user
    crash();
    await closed('The app must be closed.');
    open();
    await opened('The app must open after a crash.');
    const after = await isAt(SETTINGS, 'one', 'Closed in front, same page.');
    assert.equal(after.film, null, 'Its film was left: not handed again.');
    console.log('PASS closed in front of the user, it opens on the same page');

    crash();
    await closed('The app must be closed again.');
    open();
    await opened('The app must open after two crashes.');
    await isAt(HOME, null, 'Twice in a row, it opens on its first page.');
    console.log('PASS closed twice in a row, it opens on its first page');

    crash();
    await closed('The app must be closed a third time.');
    open();
    const told = await until(
        screen,
        shows(IMAGES),
        'Three times in a row, the error screen must show.'
    );
    assert.match(told, /shell-induced crash/, 'It must say which crash.');
    await touch(IMAGES);
    await until(
        () => lines(/images cleared/, 'logcat', '-d', '-s', 'TvShell').length,
        Boolean,
        'The images must go.'
    );
    await touch(SHARE);
    await until(front, (on) => !on, "Android's own sheet must show.");
    await until(
        screen,
        (xml) => /app cachée et sans lecture|app hidden and not/.test(xml),
        'The report must carry what the app took.'
    );
    await closeSheet();
    await touch(RETRY);
    await opened('Asked for, the app must open.');
    await isAt(HOME, null, 'On its first page.');
    console.log('PASS closed three times in a row, it opens nothing by itself');

    // --------------------------------------------------- hidden, closed by Android
    await go(SETTINGS, 'three');
    showHomeScreen();
    await until(front, (on) => !on, 'The home screen must show.');
    await until(
        () => {
            adb('shell', 'am', 'kill', 'aurora.app');
            return running();
        },
        (pid) => !pid,
        'Android must close the hidden app.'
    );
    const before = ready();
    open();
    // Nothing touches this page, not even to read it: its engine counts no step yet.
    await until(ready, (count) => count > before, 'It must be drawn.');
    await delay(1500);
    back();
    await delay(1500);
    await opened('The hidden app must open.');
    await isAt(HOME, null, 'Closed while hidden, its first step is there.');
    console.log('PASS closed while hidden, it opens on the same page');

    // --------------------------------------------- hidden, its page stuck since then
    await go(SOURCES, 'four');
    await page.evaluate(() => {
        setTimeout(() => {
            for (;;);
        }, 200);
    });
    showHomeScreen();
    await until(front, (on) => !on, 'The home screen must show.');
    const stuck = listen();
    await delay(1000);
    open();
    // It is given ten seconds to answer.
    await delay(8000);
    await until(
        stuck.heard,
        saysItStopped,
        'A page the app ended must not be told as a lack of memory.'
    ).finally(stuck.stop);
    await opened('A page that answers nothing must be made again.');
    await isAt(SOURCES, 'four', 'Stuck, then made again: same page.');
    console.log('PASS a page stuck while hidden is made again, where it was');

    // ------------------------------------------------- swiped away by the user
    const task = / t(\d+)/.exec(front())[1];
    adb('shell', 'am', 'stack', 'remove', task);
    await until(front, (on) => !on, 'The app must leave the screen.');
    await delay(1500);
    open();
    await opened('Swiped away, the app must open.');
    const fresh = await isAt(HOME, null, 'Swiped away, it starts over.');
    assert.equal(fresh.film, null, 'And without any film.');
    console.log('PASS swiped away, it opens on its first page');

    // ------------------------------------------------- closed before any screen
    adb('shell', 'am', 'force-stop', 'aurora.app');
    await dieAtStart();
    start();
    const atStart = await until(
        screen,
        shows(IMAGES),
        'Closed three times before any screen, the error screen must show.'
    );
    assert.match(atStart, /closed at its start, as asked/, 'It must say why.');
    adb('shell', 'settings', 'delete', 'global', DIES);
    await touch(RETRY);
    await opened('Asked for, the app must start.');
    await isAt(HOME, null, 'On its first page.');
    console.log('PASS closed three times before any screen, it says so');

    // ------------------------------------------------- repaired by an update
    // Closed twice in front of the user, then three times before any screen.
    crash();
    await closed('The app must be closed.');
    open();
    await opened('Closed twice in a row, the app must open.');
    await go(SETTINGS, 'five');
    crash();
    await closed('The app must be closed again.');
    await dieAtStart();
    adb('shell', 'settings', 'delete', 'global', DIES);
    const repaired = update('aurora.app');
    assert.match(repaired, /Success/, 'The update must go over it.');
    open();
    await opened('Repaired by an update, the app must open at once.');
    await isAt(SETTINGS, 'five', 'Repaired, it opens where it was.');
    console.log('PASS repaired by an update, it opens at once, where it was');

    // ------------------------------------------------- Android's web engine updated
    const [, engine] =
        /Current WebView package \(name, version\): \(([\w.]+)/.exec(
            adb('shell', 'dumpsys', 'webviewupdate')
        );
    const beforeUpdate = lastEnd();
    const put = update(engine);
    await until(
        lastEnd,
        (now) => now !== beforeUpdate,
        `Its engine updated, Android must close the app (${put}).`
    );
    open();
    await opened('With another engine, the app must open.');
    const updated = await page.evaluate(
        () =>
            new Promise((resolve, reject) => {
                window.addEventListener('aurora:app', ({ detail }) => {
                    if (detail.order === 'appState') resolve(detail.args[0]);
                });
                setTimeout(reject, 10000, new Error('No « appState ».'));
                window.AuroraPhone.tell('askApp');
            })
    );
    assert.match(
        updated.diagnostics,
        /(update of the page’s engine|mise à jour du moteur de la page)/,
        `It must name the engine: ${updated.diagnostics}\n${why()}`
    );
    console.log('PASS closed by an update of its engine, the app says so');
} finally {
    adb('shell', 'settings', 'delete', 'global', 'hide_error_dialogs');
    adb('shell', 'settings', 'delete', 'global', DIES);
    await device?.close();
}
