/** The films he keeps on the phone (Films.java, FilmTransfer.java, APK-MOBILE.md, 6.3), on a test emulator with
 * the app installed:
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-films.mjs emulator-5554
 * What only Android can show: ten films come one at a time, the app hidden, killed, off the Wi-Fi, and paused
 * from its card, there as soon as he agrees to cards; none comes while another app has his film; a programme watched
 * again (6.5) is found at the second of its addresses; both are read without internet, and have their picture;
 * « Faire de la place » opens Android's own page. The rest is in FilmDownloadsTest.java. Needs 2 GB free on the
 * phone, which the app leaves alone.
 * Takes up to 420 s.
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
        { encoding: 'utf8', timeout: 20000, maxBuffer: 64 * 1024 * 1024 }
    );
const HOME = '3';
const wifi = (on) => shell('svc', 'wifi', on ? 'enable' : 'disable');
const statusBar = (what) => shell('cmd', 'statusbar', what);
const right = (verb, name) =>
    shell('pm', verb, 'aurora.app', `android.permission.${name}`);
const cards = (verb) => right(verb, 'POST_NOTIFICATIONS');
// From Android 17, this computer is on the phone's local network: the trial app alone may ask for it.
const localNetwork = (verb) => {
    if (Number(shell('getprop', 'ro.build.version.sdk')) >= 37)
        right(verb, 'ACCESS_LOCAL_NETWORK');
};
const internet = (on) => {
    wifi(on);
    shell('svc', 'data', on ? 'enable' : 'disable');
};

async function until(read, right, message, seconds = 30) {
    let value;
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        value = await read();
        if (right(value)) return value;
        await delay(250);
    }
    assert.fail(`${message} Last read: ${JSON.stringify(value)}`);
}

// ------------------------------------------------------------- the provider
const FILMS = 10;
const REFUSED = 3;
const SIZE = 3_000_000;
/** Where it holds each film, until the test lets it finish: 40 %. */
const HELD = 1_200_000;
/** One point. */
const POSTER = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64'
);
/** What each request asked: a film, and from where. */
const asked = [];
/** The answers under way, by film: one whose network went away never closes, but its film asks again. */
const coming = new Map();
let most = 0;
const free = new Set();
const waiting = new Map();
const finish = (film) => {
    free.add(film);
    for (const go of waiting.get(film) ?? []) go();
};
/** The programme, and the form of its address this provider does not know. */
const REPLAY = FILMS + 1;
const elsewhere = [];
const provider = createServer((req, res) => {
    if (req.url === '/poster.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' }).end(POSTER);
        return;
    }
    if (req.url.startsWith('/timeshift/')) {
        elsewhere.push(req.url);
        res.writeHead(404, { Connection: 'close' }).end();
        return;
    }
    const film = Number(/(\d+)(?:\.mkv|&extension=ts)$/.exec(req.url)?.[1]);
    const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1] ?? 0);
    asked.push({ film, from });
    if (film === REFUSED) {
        res.writeHead(403, { Connection: 'close' }).end();
        return;
    }
    coming.set(film, res);
    // Not at once: the one before takes a moment to close.
    setTimeout(() => (most = Math.max(most, coming.size)), 300);
    res.on('close', () => {
        if (coming.get(film) === res) coming.delete(film);
    });
    res.writeHead(from ? 206 : 200, {
        'Content-Type': 'video/x-matroska',
        'Content-Length': SIZE - from,
        'Accept-Ranges': 'bytes',
        Connection: 'close',
        ...(from && { 'Content-Range': `bytes ${from}-${SIZE - 1}/${SIZE}` }),
    });
    const held = Math.max(from, HELD);
    res.write(Buffer.alloc(held - from, film));
    const rest = () => res.end(Buffer.alloc(SIZE - held, film));
    if (free.has(film)) rest();
    else waiting.set(film, [...(waiting.get(film) ?? []), rest]);
});
provider.listen(0);
await once(provider, 'listening');
const asks = (film) => asked.filter((one) => one.film === film);

// ----------------------------------------------------------------- the phone
/** Every word on Android's own screen, and where it is; none while it moves. */
const written = () => {
    const file = '/sdcard/aurora-films.xml';
    const screen = shell(
        `rm -f ${file}; uiautomator dump ${file} >/dev/null 2>&1; cat ${file} 2>/dev/null || true`
    );
    return (screen.match(/<node\b[^>]+>/g) ?? []).map((node) => {
        const [left, top, right, bottom] = (
            /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node) ?? []
        )
            .slice(1)
            .map(Number);
        return {
            text: / text="([^"]*)"/.exec(node)?.[1] ?? '',
            opens: / resource-id="android:id\/expand_button/.test(node),
            at: [(left + right) >> 1, (top + bottom) >> 1].map(String),
        };
    });
};
const card = () =>
    shell('cmd', 'notification', 'list').includes('|aurora.app|2|');
const phoneClock = () => shell('date', "'+%m-%d %H:%M:%S.000'").trim();
/** How many times Android was given a card of the app since then. */
const cardGiven = (since) =>
    shell('logcat', '-b', 'events', '-d', '-T', `'${since}'`)
        .split('\n')
        .filter((line) => /notification_enqueue.*aurora\.app/.test(line))
        .length;
/** What the app asked of Android, by number: 0 wakes it, -1 rescues it (Films.java), the others are its transfers. */
const transfers = () =>
    shell('dumpsys', 'jobscheduler', 'aurora.app')
        .split('\n')
        .map(
            (line) =>
                /^\s*JOB #[^/\s]+\/(-?\d+)\b.*FilmTransfer/.exec(line)?.[1]
        )
        .filter(Boolean)
        .map(Number);
const jobs = () => transfers().length;
/** Killed, and its transfers forgotten by Android, the one it may have started again at once included. */
const kill = () => {
    // By its number: under its name, Android takes the last process of the app, the page's own.
    shell('am', 'crash', shell('pidof', '-s', 'aurora.app').trim());
    for (const number of transfers().filter((one) => one > 0))
        shell('cmd', 'jobscheduler', 'cancel', 'aurora.app', String(number));
};

/** Presses a button of the card, opened first when Android shows it folded: at the height of its film, for the
 * others on the screen (a missed call, a keyboard) open too. */
async function press(label) {
    let words = [];
    try {
        for (let time = 0; time < 12; time++) {
            statusBar('expand-notifications');
            await delay(700);
            const nodes = written();
            words = nodes.map(({ text }) => text).filter(Boolean);
            const button = nodes.find(({ text }) => label.test(text));
            if (button) {
                shell('input', 'tap', ...button.at);
                // Shut at once, the shade takes the touch back before the button has it.
                await delay(1000);
                return words;
            }
            const film = nodes.find(({ text }) => /^Film \d+$/.test(text));
            const far = ({ at }) => Math.abs(at[1] - film.at[1]);
            const [folded] = nodes
                .filter(({ opens }) => opens && film)
                .sort((one, other) => far(one) - far(other));
            if (folded) shell('input', 'tap', ...folded.at);
        }
    } finally {
        statusBar('collapse');
    }
    assert.fail(`${label} is not on the card. On the screen: ${words}`);
}

/** Another app comes before Aurora. */
const otherApp = (message) =>
    until(
        () =>
            /topResumedActivity=ActivityRecord\{\S+ \S+ ([^\s}]+)/.exec(
                shell('dumpsys', 'activity', 'activities')
            )?.[1] ?? '',
        (name) => name && !name.startsWith('aurora.app/'),
        message
    );

let device;
let page;
async function openApp() {
    await device?.close();
    shell(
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
    page = await (await device.webView({ pkg: 'aurora.app' })).page();
    await page.waitForFunction(
        () => window.AuroraPhone && !document.getElementById('initial-splash'),
        null,
        { timeout: 60000 }
    );
}
const order = (what) =>
    page.evaluate(
        async (body) =>
            (await fetch('/api/films', { method: 'POST', body })).json(),
        JSON.stringify(what)
    );
const list = async () => (await order({ do: 'list' })).films;
/** How each of them is, in one short line: the page of a run cuts the long ones. */
const states = async () =>
    (await list())
        .map(({ title, status }) => `${title.slice(5)} ${status}`)
        .join(', ');
const ids = [];
const film = async (number) =>
    (await list()).find(({ id }) => id === ids[number]);
const becomes = (number, status, seconds) =>
    until(
        () => film(number),
        (now) => now?.status === status,
        `Film ${number} must be « ${status} ».`,
        seconds
    );
const halfway = (number, seconds) =>
    until(
        () => film(number),
        (now) => now?.status === 'downloading' && now.bytesDownloaded >= HELD,
        `Film ${number} must come.`,
        seconds
    );
const wifiOnly = (on) =>
    page.evaluate((value) => window.AuroraPhone.tell('wifiOnly', value), on);
/** He watches with these accounts, which have no place left (playback-download-pause.service.ts). */
const watches = (accounts) =>
    page.evaluate(
        (those) => window.AuroraPhone.downloads.downloadsWatches(those),
        accounts
    );

const began = Date.now();
const said = (what) =>
    console.log(`PASS ${what} (${Math.round((Date.now() - began) / 1000)} s)`);
try {
    console.log(`SEEN ${shell('df', '/data').trim().split('\n').pop()}`);
    // Android's own « Aurora keeps stopping » would come over the card.
    shell('settings', 'put', 'global', 'hide_error_dialogs', '1');
    shell('am', 'force-stop', 'aurora.app');
    cards('revoke');
    localNetwork('grant');
    wifi(true);
    await openApp();
    assert.deepEqual(await list(), [], 'No film is asked yet.');
    assert.equal(jobs(), 0, 'Without a film, nothing is asked of Android.');
    assert.equal(
        (await order({ do: 'dance' })).status,
        400,
        'What is no order is refused.'
    );

    for (let number = 1; number <= FILMS; number++) {
        // As the page asks for it (downloads.service.ts).
        const answer = await page.evaluate(
            (film) => window.AuroraPhone.downloads.downloadsStart(film),
            {
                playlistId: 'synthetic',
                contentType: 'vod',
                xtreamId: number,
                title: `Film ${number}`,
                url: `http://10.0.2.2:${provider.address().port}/movie/${number}.mkv`,
                posterUrl: `http://10.0.2.2:${provider.address().port}/poster.png`,
            }
        );
        assert.ok(answer.success, JSON.stringify(answer));
        ids[number] = answer.id;
    }
    await halfway(1);
    // Without his word, it comes all the same, and Android throws its card away.
    await delay(3000);
    assert.ok(!card(), 'No card before he agrees to them.');
    cards('grant');
    await until(
        card,
        Boolean,
        'He agreed: the film that comes must have its card.'
    );
    assert.equal((await list()).length, FILMS);
    console.log(
        `SEEN after a restart too: ${/PERSISTED/.test(shell('dumpsys', 'jobscheduler', 'aurora.app'))}`
    );
    said('ten films are asked for, the first one comes, and has its card');

    // ---------------------------------------------------------------- hidden
    shell('input', 'keyevent', HOME);
    await delay(1500);
    finish(1);
    await until(
        () => asks(2).length,
        (count) => count > 0,
        'The app hidden, the next one must come.'
    );
    said('the app hidden, the first is here and the second comes');

    // ---------------------------------------------------------------- killed
    // By the mobile data, where Android is the slowest to start anything.
    await delay(2000);
    wifi(false);
    await until(
        () => asks(2).length,
        (count) => count > 1,
        'The Wi-Fi lost, the film must go on by the mobile data.'
    );
    await delay(2000);
    kill();
    await delay(1000);
    const before = asks(2).length;
    const again = await until(
        () => asks(2)[before],
        Boolean,
        'The app killed, and its transfers forgotten, the film must come.',
        100
    );
    assert.ok(transfers().includes(-1), 'The rescue alone can bring it.');
    wifi(true);
    assert.ok(
        again.from >= HELD / 2 && again.from <= HELD,
        `It must go on from 40 %, not from ${again.from}.`
    );
    said(`the app killed at ${HELD}, the film goes on from ${again.from}`);

    await openApp();
    assert.equal((await film(1)).status, 'completed');
    assert.equal((await film(1)).bytesDownloaded, SIZE);
    finish(2);
    const refused = await becomes(REFUSED, 'failed');
    assert.equal(refused.errorMessage, 'DOWNLOAD_REFUSED (403)');
    await halfway(4);
    said('the third is refused, and says it; the fourth comes');

    // -------------------------------------------------------- the Wi-Fi alone
    await wifiOnly(true);
    // Android starts them again for the networks he agrees to.
    await until(
        () => asks(4).length,
        (count) => count > 1,
        'On the Wi-Fi, it must go on.',
        60
    );
    await halfway(4);
    // Hidden, Android alone starts them again: seen, the app asks for those that are missing.
    shell('input', 'keyevent', HOME);
    await delay(1500);
    wifi(false);
    const quiet = asked.length;
    await delay(15000);
    assert.equal(asked.length, quiet, 'Nothing by the mobile data.');
    wifi(true);
    const back = await until(
        () => asked[quiet],
        Boolean,
        'The Wi-Fi back, it must go on.',
        90
    );
    assert.equal(back.film, 4);
    assert.ok(back.from > 0, 'From where it was.');
    await openApp();
    await wifiOnly(false);
    await halfway(4, 60);
    said('« Wi-Fi only »: nothing by the mobile data, then from where it was');

    // ------------------------------------------------- his film in another app
    await watches(['synthetic']);
    await becomes(4, 'queued');
    const lent = asked.length;
    // As the page does (other-player.service.ts), for a film that is nowhere.
    await page.evaluate(() =>
        window.AuroraPhone.tell(
            'openExternal',
            'http://10.0.2.2:9/film.mkv',
            'Film',
            0,
            '{}'
        )
    );
    const player = await otherApp('Another app must open his film.');
    shell('input', 'keyevent', HOME);
    await delay(15000);
    assert.equal(
        asked.length,
        lent,
        'His film has the place, in that app too.'
    );
    await openApp();
    await watches([]);
    await halfway(4, 60);
    said(`no film comes while another app has his: ${player}`);

    // -------------------------------------------------------------- its card
    const pressed = phoneClock();
    const words = await press(/^Pause$/i);
    assert.ok(
        words.some((word) => word.includes('Film 4')),
        `The card must name the film: ${words}`
    );
    await becomes(4, 'paused');
    await halfway(5);
    said('« Pause » on the card: that film alone, the next one comes');
    // The page tries the refused one again, a minute later, after all the others (download-retries.ts).
    await becomes(REFUSED, 'queued', 100);
    // Given again, a card has its buttons made anew, and the finger on one of them is lost.
    await delay(4000);
    assert.ok(cardGiven(pressed) > 0, 'The next film is on the card.');
    const still = phoneClock();
    await delay(5000);
    assert.equal(
        cardGiven(still),
        0,
        'The film held, its card says nothing new: Android must not be given it again.'
    );
    await press(/^(Pause them all|Tout mettre en pause)$/i);
    await until(
        states,
        (all) =>
            !/queued|downloading/.test(all) &&
            all.match(/paused/g)?.length === FILMS - 2,
        'All of them must be paused, the one refused too.'
    );
    await until(card, (there) => !there, 'Their card must go.');
    await until(jobs, (count) => count === 0, 'Nothing asked of Android.');
    said('« Pause them all »: no card is left, nor anything asked of Android');

    // ------------------------------------------------------------------- the end
    for (let number = REFUSED; number <= FILMS; number++) {
        finish(number);
        assert.ok((await order({ do: 'resume', id: ids[number] })).success);
    }
    const end = await until(
        list,
        (all) => all.every(({ status }) => /completed|failed/.test(status)),
        'They must all come.',
        90
    );
    for (const [at, one] of end.entries()) {
        const whole = at + 1 !== REFUSED;
        assert.equal(one.status, whole ? 'completed' : 'failed', one.title);
        if (!whole) continue;
        assert.equal(one.bytesDownloaded, SIZE, one.title);
        assert.equal(one.fileAvailability, 'available', one.title);
    }
    assert.equal(most, 1, 'Never two at once: an account has a single place.');
    const { url } = await order({ do: 'open', id: ids[1] });
    const read = await page.evaluate(async (address) => {
        const ask = async (where) => {
            const answer = await fetch(where, {
                credentials: 'omit',
                headers: { Range: 'bytes=1199998-1200001' },
            });
            return [
                answer.status,
                [...new Uint8Array(await answer.arrayBuffer())],
            ];
        };
        return [
            await ask(address),
            await ask(address.replace(/[0-9a-f]{32}/, '0'.repeat(32))),
        ];
    }, url);
    assert.deepEqual(
        read,
        [
            [206, [1, 1, 1, 1]],
            [404, []],
        ],
        'A film kept is read by its key alone, without the cookie of the page.'
    );
    said('a film kept is read from the phone, by its key alone');
    await until(card, (there) => !there, 'Their card must go with the last.');
    await until(jobs, (count) => count === 0, 'Nothing asked of Android.');
    said('nine films are whole on the phone, and there never were two at once');

    // -------------------------------------------------------------- some room
    await page.evaluate(() => window.AuroraPhone.tell('makeRoom', 5e9));
    const shown = await otherApp('Android must show where to make room.');
    await openApp();
    said(`« Faire de la place » opens Android's own page: ${shown}`);

    // ------------------------------------------------ a programme watched again
    finish(REPLAY);
    const site = `http://10.0.2.2:${provider.address().port}`;
    const programme = await page.evaluate(
        (what) => window.AuroraPhone.downloads.downloadsStart(what),
        {
            playlistId: 'synthetic',
            contentType: 'catchup',
            xtreamId: 1,
            title: `Film ${REPLAY}`,
            catchup: {
                channelName: 'Channel',
                startTimestamp: 1_798_700_400,
                stopTimestamp: 1_798_704_000,
            },
            url: `${site}/timeshift/u/p/60/2026-12-30:20-00/1.ts`,
            otherUrls: [
                `${site}/streaming/timeshift.php?duration=60&stream=${REPLAY}&extension=ts`,
            ],
            posterUrl: `${site}/poster.png`,
        }
    );
    assert.ok(programme.success, JSON.stringify(programme));
    ids[REPLAY] = programme.id;
    const evening = await becomes(REPLAY, 'completed');
    assert.equal(elsewhere.length, 1, 'Its first address, once.');
    assert.match(evening.filePath, /\.ts$/, 'As on the PC.');
    assert.equal(evening.catchup.channelName, 'Channel');
    await until(
        () => film(REPLAY),
        ({ posterUrl, keptImages }) => keptImages?.[posterUrl],
        'Its picture must come after it.'
    );
    said('a programme watched again: refused at one address, here by the next');

    // ------------------------------------------------------- without internet
    internet(false);
    for (const number of [1, REPLAY]) {
        const [size, whole, poster] = await page.evaluate(
            async ([path, its]) => {
                const { downloads } = window.AuroraPhone;
                const { url } = await downloads.downloadsOpenFileHere(path);
                const film = await (await fetch(url)).arrayBuffer();
                const bytes = new Uint8Array(film);
                const { posterUrl, keptImages } = (
                    await downloads.downloadsGetList()
                ).find(({ filePath }) => filePath === path);
                const picture = new Image();
                picture.src = keptImages?.[posterUrl];
                const seen = picture.decode().then(
                    () => picture.naturalWidth,
                    (error) => String(error)
                );
                return [
                    bytes.length,
                    bytes.every((byte) => byte === its),
                    await seen,
                ];
            },
            [(await film(number)).filePath, number]
        );
        assert.equal(size, SIZE, 'What is kept is read without internet.');
        assert.ok(whole, 'It is the one he asked for.');
        assert.equal(poster, 1, 'Its picture is seen without internet.');
    }
    said(
        'without internet, a film and a programme are read whole, with their picture'
    );
} catch (error) {
    // The page of a run shows the last lines only: what tells the most comes last.
    try {
        console.log(
            shell('logcat', '-d', '-t', '4000')
                .split('\n')
                .filter((line) =>
                    /TvShell|FilmTransfer|E AndroidRuntime|JobScheduler/.test(
                        line
                    )
                )
                .slice(-40)
                .join('\n')
        );
        const transfers = shell('dumpsys', 'jobscheduler', 'aurora.app')
            .split(/^\s*JOB #/m)
            .filter((job) => /^\S+ .*FilmTransfer/.test(job))
            .map((job) =>
                [
                    /^[^\s:]+/,
                    /failures: \d+/i,
                    /Run time: [^\n]+/,
                    /Unsatisfied constraints:[^\n]*/,
                    /Ready: [^\n]+/,
                ]
                    .map((wanted) => wanted.exec(job)?.[0] ?? '-')
                    .join(' | ')
            );
        console.log(
            `SEEN ${transfers.length} transfers\n${transfers.slice(0, 3).join('\n')}`
        );
    } catch (unread) {
        console.log(`SEEN nothing of Android: ${unread.message}`);
    }
    try {
        // Hidden or closed, its page would never answer.
        internet(true);
        await openApp();
        console.log(`SEEN films: ${await states()}`);
    } catch {
        console.log('SEEN no page');
    }
    console.log(
        `SEEN asked: ${asked.map(({ film, from }) => `${film} from ${from}`).join(', ')}`
    );
    throw error;
} finally {
    internet(true);
    try {
        await wifiOnly(false);
        for (const { id } of await list()) await order({ do: 'remove', id });
    } catch {
        // No page to ask any more: the next start of this file begins with a new app.
    }
    await device?.close();
    provider.close();
    provider.closeAllConnections();
    shell('settings', 'delete', 'global', 'hide_error_dialogs');
    cards('revoke');
    localNetwork('revoke');
}
