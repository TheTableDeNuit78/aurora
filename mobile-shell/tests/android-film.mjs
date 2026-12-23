/** Films played by Android under the page (FilmPlayer.java, PhoneFilm.java; the page's half: phone-video.ts), on a
 * simulated phone: what the page is told, the picture seen through it, a jump, the sounds and the subtitles, a film
 * the phone cannot read, a film cut that nobody asks for again, one left while its provider is silent, the app
 * hidden.
 * Requires the installed app and ffmpeg-static.
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-film.mjs emulator-5554
 * SHOTS=/a/folder keeps an image of the screen.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import {
    createReadStream,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';

import { _android } from '@playwright/test';

const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-') && process.env.ANDROID_HOME,
    'Set ANDROID_HOME and pass an emulator serial.'
);
const APP = 'aurora.app';
const PAGE = `${APP}/fr.aurora.telephone.ui.MainActivity`;
const run = promisify(execFile);
const ffmpeg = createRequire(import.meta.url)('ffmpeg-static');
const adbPath = join(process.env.ANDROID_HOME, 'platform-tools/adb');
const adb = async (...args) =>
    (
        await run(adbPath, ['-s', serial, ...args], { timeout: 20000 })
    ).stdout.trim();

const SECONDS = 30;
const folder = mkdtempSync(join(tmpdir(), 'film-'));
/** Every request the provider received, by its film, and its headers; and its connections still open. */
const asked = [];
const heads = [];
const open = new Set();

const LINES = '1\n00:00:00,000 --> 00:00:30,000\nBonjour\n';
const quiet = ['-hide_banner', '-loglevel', 'error', '-y'];
const picture = ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25'];
const tone = (hertz) => [
    ...['-f', 'lavfi', '-i', `sine=frequency=${hertz}:sample_rate=48000`],
];
const h264 = [
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
    ...['-profile:v', 'main', '-bf', '0', '-g', '25'],
];
const tenBits = ['-pix_fmt', 'yuv420p10le', '-profile:v', 'high10'];

/** Two sounds no Android reads (DTS), English then French, and a French subtitle. */
async function makeFilms() {
    const lines = join(folder, 'lines.srt');
    writeFileSync(lines, LINES);
    await run(ffmpeg, [
        ...[...quiet, ...picture, ...tone(440), ...tone(660), '-i', lines],
        ...['-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s'],
        ...[...h264, '-c:a', 'dca', '-strict', '-2', '-ac', '2', '-c:s', 'srt'],
        ...['-metadata:s:a:0', 'language=eng'],
        ...['-metadata:s:a:1', 'language=fre'],
        ...['-metadata:s:s:0', 'language=fre'],
        ...['-t', `${SECONDS}`, join(folder, 'film.mkv')],
    ]);
    await run(ffmpeg, [
        ...[...quiet, ...picture, ...tone(440), ...h264, ...tenBits],
        ...['-c:a', 'ac3', '-t', '5', join(folder, 'tenbits.mkv')],
    ]);
}

/**
 * As a provider does: whole, or from where it is asked. `cut.mkv` is the same film, which stops halfway; `mute.mkv`
 * never answers.
 */
const server = createServer((req, res) => {
    const name = req.url.slice(1);
    if (!/^(film|tenbits|cut|mute)\.mkv$/.test(name)) {
        res.writeHead(404).end();
        return;
    }
    asked.push(name);
    heads.push(req.headers);
    open.add(res);
    res.on('close', () => open.delete(res));
    if (name === 'mute.mkv') return;
    const file = join(folder, name === 'cut.mkv' ? 'film.mkv' : name);
    const { size } = statSync(file);
    const from = Number(
        /^bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0
    );
    res.writeHead(req.headers.range ? 206 : 200, {
        'Content-Type': 'video/x-matroska',
        'Content-Length': size - from,
        'Accept-Ranges': 'bytes',
        ...(req.headers.range && {
            'Content-Range': `bytes ${from}-${size - 1}/${size}`,
        }),
    });
    const half = Math.round(size / 2);
    if (name === 'cut.mkv' && from < half)
        res.write(readFileSync(file).subarray(from, half));
    else createReadStream(file, { start: from }).pipe(res);
});

let page;
let port;
let film = 0;
let order = 0;

/** An order of the page, numbered as phone-video.ts does. */
async function tell(name, details = {}) {
    if (name === 'open') {
        film++;
        order = 0;
    }
    order++;
    await page.evaluate(
        ([what, said]) => window.AuroraPhone.tell('engine', what, said),
        [name, { ...details, film, order }]
    );
}
const start = (name, details = {}) =>
    tell('open', {
        ...{ url: `http://127.0.0.1:${port}/${name}`, at: 0, speed: 1 },
        ...{ volume: 1, language: '', ...details },
    });

/** The first report on our last order that is `right`; it throws when none is. */
async function hears(right, what, seconds = 25) {
    let last;
    for (let tries = 0; tries < seconds * 5; tries++) {
        last = await page.evaluate(() => window.filmReports.at(-1));
        const ours = last?.film === film && last.order === order;
        if (ours && right(last)) return last;
        await wait(200);
    }
    assert.fail(`${what}: ${JSON.stringify(last)}`);
}
const plays = (seen) => seen.state === 'ready' && seen.moving;
const on = (tracks) => tracks.filter((one) => one.on).map((one) => one.id);

async function screenshot(name) {
    const { stdout } = await run(
        adbPath,
        ['-s', serial, 'exec-out', 'screencap', '-p'],
        { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }
    );
    const file = join(process.env.SHOTS ?? folder, name);
    writeFileSync(file, stdout);
    return file;
}

/** How many kinds of colours a place of the screen has: a test picture has many, a page's background one. */
async function colours(file, { x, y, w, h }) {
    const { stdout } = await run(
        ffmpeg,
        [
            ...['-hide_banner', '-loglevel', 'error', '-i', file],
            ...['-vf', `crop=${w}:${h}:${x}:${y},scale=32:18`],
            ...['-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
        ],
        { encoding: 'buffer' }
    );
    const kinds = new Set();
    for (let at = 0; at < stdout.length; at += 3)
        kinds.add([...stdout.subarray(at, at + 3)].map((c) => c >> 6).join());
    return kinds.size;
}

/**
 * Where the page has its video, in its own points. The page starts under Android's bar, SHIFT points lower at most:
 * the middle of the picture and what is well below it are looked at.
 */
const PLACE = { x: 20, y: 160, w: 320, h: 300 };
const SHIFT = 80;

async function checkPlays() {
    await start('film.mkv', { at: 4, language: 'fr' });
    await tell('play');
    const seen = await hears(plays, 'the film does not play');
    assert.equal(seen.duration, SECONDS);
    assert.ok(seen.at >= 3.9, `it did not open at its place: ${seen.at}`);
    assert.ok(seen.seekable && seen.heldTo > seen.at, JSON.stringify(seen));
    assert.deepEqual([seen.width, seen.height], [320, 180]);
    // Asked for in French from the start, never loaded twice for it.
    const languages = seen.sounds.map((one) => one.language);
    assert.deepEqual(languages, ['en', 'fr']);
    assert.deepEqual(on(seen.sounds), [seen.sounds[1].id]);
    assert.deepEqual(on(seen.captions), []);
    assert.equal(seen.captions[0].language, 'fr');
    assert.equal(seen.captions[0].picture, false);
    const later = await hears(({ at }) => at > seen.at + 1, 'it stands still');
    // The provider sees the page, and sends nothing compressed: a film would not say its length.
    const agent = await page.evaluate(() => navigator.userAgent);
    for (const head of heads) {
        const said = [head['user-agent'], head['accept-encoding']];
        assert.deepEqual(said, [agent, 'identity']);
    }
    return { at: later.at, sounds: languages, requests: heads.length };
}

async function checkPicture() {
    await page.evaluate((place) => {
        const style = document.createElement('style');
        style.id = 'film-test';
        // As strong as the app's own `body.dark-theme`, and after it.
        style.textContent =
            'html:root,html:root body{background:none!important}' +
            'body>*{visibility:hidden!important}';
        document.head.append(style);
        const { x, y, w, h } = place;
        const video = { width: w, height: h, x, y, w, h, playing: true };
        window.AuroraPhone.tell('video', video);
    }, PLACE);
    await wait(1500);
    const file = await screenshot('95 un film d’Android sous la page.png');
    const scale = await page.evaluate(() => devicePixelRatio);
    const dots = (value) => Math.round(value * scale);
    const inside = {
        ...{ x: dots(PLACE.x + 20), y: dots(PLACE.y + SHIFT) },
        ...{ w: dots(PLACE.w - 40), h: dots(PLACE.h - 2 * SHIFT) },
    };
    const below = { ...inside, y: dots(PLACE.y + PLACE.h + SHIFT) };
    const seen = [await colours(file, inside), await colours(file, below)];
    assert.ok(seen[0] >= 6, `no picture through the page: ${seen}`);
    assert.ok(seen[1] <= 2, `the picture is out of its place: ${seen}`);
    return { colours: seen };
}

async function checkOrders() {
    await tell('pause');
    const paused = await hears(
        (one) => !one.wanted && !one.moving,
        '« Pause »'
    );
    await tell('seek', { to: 20 });
    await hears((one) => one.state === 'ready', 'a jump, in pause');
    await tell('sound', { id: paused.sounds[0].id });
    await tell('caption', { id: paused.captions[0].id });
    const picked = await hears(
        (one) => one.state === 'ready',
        'another sound, a subtitle'
    );
    assert.deepEqual(on(picked.sounds), [paused.sounds[0].id]);
    assert.deepEqual(on(picked.captions), [paused.captions[0].id]);
    assert.ok(Math.abs(picked.at - 20) < 0.5, `it moved: ${picked.at}`);
    await tell('caption', { id: -1 });
    await tell('speed', { speed: 2 });
    await tell('play');
    const from = await hears(plays, '« Lecture »');
    assert.deepEqual(on(from.captions), []);
    // A report may be a second old: the speed is the one between two of them.
    const to = await hears(({ at }) => at > from.at + 4, 'twice as fast');
    const speed = ((to.at - from.at) * 1000) / (to.heard - from.heard);
    assert.ok(speed > 1.5, `not twice as fast: ${speed}`);
    const ended = await hears((one) => one.state === 'ended', 'its end');
    assert.ok(!ended.moving && !ended.error, JSON.stringify(ended));
    return { ended: ended.at };
}

/** Fight Club's kind of picture (3.49): the page's own player may read it, so the page is told at once. */
async function checkUnread() {
    await start('tenbits.mkv');
    await tell('play');
    const seen = await hears((one) => one.state === 'failed', 'ten bits');
    assert.deepEqual(seen.error, { code: 4, message: 'picture video/avc' });
    await wait(500);
    assert.equal(open.size, 0, 'its connection is kept');
    return seen.error;
}

/** The provider cuts a film: what is held plays on, then the page is told; nobody asks for it again by itself. */
async function checkCut() {
    await start('cut.mkv');
    await tell('play');
    await hears(plays, 'the film to cut');
    const before = asked.length;
    for (const res of open) res.destroy();
    const seen = await hears((one) => one.state === 'failed', 'the cut', 40);
    assert.equal(seen.error.code, 2, JSON.stringify(seen.error));
    assert.doesNotMatch(JSON.stringify(seen.error), /127\.0\.0\.1|cut\.mkv/);
    assert.ok(seen.at > 5, `what it held did not play: ${seen.at}`);
    await wait(3000);
    assert.deepEqual(asked.slice(before), [], 'asked for again by itself');
    return seen.error;
}

/** Left for another before its provider said a word: its connection goes at once, the account may allow only one. */
async function checkLeft() {
    await start('mute.mkv');
    for (let tries = 0; tries < 50 && asked.at(-1) !== 'mute.mkv'; tries++)
        await wait(100);
    assert.equal(asked.at(-1), 'mute.mkv', 'the provider is not asked');
    const silent = [...open].at(-1);
    const since = performance.now();
    await start('film.mkv');
    await tell('play');
    while (open.has(silent) && performance.now() - since < 3000) await wait(50);
    assert.ok(!open.has(silent), 'its connection is still open 3 s after');
    const gone = Math.round(performance.now() - since);
    await hears(plays, 'the film after it');
    return { gone };
}

/** Hidden, it gives its connection back; seen again, it is in pause where it was. */
async function checkHidden() {
    // With a picture that plays in the page, HOME would open the small window: the app would still be seen.
    await page.evaluate(() => window.AuroraPhone.tell('video', null));
    // The one that stops halfway: read whole at once, the other would have no connection left to give back.
    await start('cut.mkv', { at: 6 });
    await tell('play');
    await hears(plays, 'the film to hide');
    assert.ok(open.size, 'no connection to give back');
    await adb('shell', 'input', 'keyevent', 'HOME');
    for (let tries = 0; tries < 30 && open.size; tries++) await wait(100);
    assert.equal(open.size, 0, 'its connection is still open 3 s after');
    await adb('shell', 'am', 'start', '-W', '-n', PAGE);
    const back = await hears(
        (one) => one.state === 'ready' && !one.wanted,
        'its picture, back'
    );
    assert.ok(back.at >= 6 && back.at < 14, `its place is lost: ${back.at}`);
    assert.ok(open.size, 'back, it reads nothing');
    await page.evaluate(() => window.AuroraPhone.tell('engine', 'reset'));
    await wait(1000);
    assert.equal(open.size, 0, 'a page read again keeps the film before it');
    return { at: back.at };
}

let failed = 0;
let phone;
try {
    await makeFilms();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    port = await adb('reverse', 'tcp:0', `tcp:${server.address().port}`);
    await adb('shell', 'am', 'start', '-W', '-n', PAGE);
    const phones = await _android.devices({ omitDriverInstall: true });
    phone = phones.find((one) => one.serial() === serial);
    page = await (await phone.webView({ pkg: APP })).page();
    await page.waitForFunction(
        () => window.AuroraPhone && !document.getElementById('initial-splash'),
        null,
        { timeout: 60000 }
    );
    await page.evaluate(() => {
        window.filmReports = [];
        window.addEventListener('aurora:app', ({ detail }) => {
            if (detail.order !== 'engine') return;
            const heard = performance.now();
            window.filmReports.push({ ...detail.args[0], heard });
        });
    });
    const checks = [
        ['a film Android alone can read', checkPlays],
        ['its picture, through the page', checkPicture],
        ['the page’s orders', checkOrders],
        ['a picture nobody reads', checkUnread],
        ['a film cut by its provider', checkCut],
        ['a film left before its provider answers', checkLeft],
        ['the app hidden, and back', checkHidden],
    ];
    for (const [name, one] of checks) {
        try {
            console.log(`PASS ${name} ${JSON.stringify(await one())}`);
        } catch (error) {
            failed++;
            const crash = await adb(
                ...['logcat', '-d', '-t', '40', '-s', 'AndroidRuntime:E']
            ).catch(() => '');
            console.log(`FAIL ${name}: ${error.message}\n${crash}`);
        }
    }
} finally {
    await phone?.close();
    await adb('shell', 'am', 'force-stop', APP).catch(() => {});
    if (port) await adb('reverse', '--remove', `tcp:${port}`).catch(() => {});
    server.closeAllConnections();
    server.close();
    rmSync(folder, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
