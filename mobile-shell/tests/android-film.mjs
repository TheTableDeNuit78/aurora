/** Films played by Android under the page (FilmPlayer.java, PhoneFilm.java; the page's half: phone-video.ts), on a
 * simulated phone: what the page is told, the picture seen through it, a jump, the sounds and the subtitles, a film
 * the phone cannot read, a film cut that nobody asks for again, one left while its provider is silent, the app
 * hidden. Then from its own page in the app: the big player, a call, the full screen, its subtitles and its picture
 * format, the small player, Android's small window.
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
/** The one of the app's own pages: long enough for all that is done there. */
const LONG_SECONDS = 240;
/** Where the first film opens. Media3 reads it from there: its subtitles begin after, or it would never meet them. */
const OPENED = 4;
const BEGUN = 6;
const folder = mkdtempSync(join(tmpdir(), 'film-'));
/** Every request the provider received, by its film, and its headers; and its connections still open. */
const asked = [];
const heads = [];
const open = new Set();

/** A line up to the end of a film. */
const LINE = 'Bonjour';
const srt = (...times) => {
    const [from, to] = times.map((seconds) =>
        new Date(seconds * 1000).toISOString().slice(11, 19)
    );
    return `1\n${from},000 --> ${to},000\n${LINE}\n`;
};
/** A subtitle that is a picture, as a Blu-ray writes it (PGS): a white band, where it would put a line. */
const PLANE = { width: 1920, height: 1080 };
const BAND = { x: 480, y: 900, width: 960, height: 120 };
const two = (value) => [value >> 8, value & 255];
function segment(at, kind, bytes) {
    const head = Buffer.alloc(13);
    head.write('PG');
    head.writeUInt32BE(at * 90000, 2);
    head[10] = kind;
    head.writeUInt16BE(bytes.length, 11);
    return Buffer.concat([head, Buffer.from(bytes)]);
}
function band(from, to) {
    const { x, y, width, height } = BAND;
    const place = [...two(x), ...two(y)];
    const size = [...two(width), ...two(height)];
    const plane = [...two(PLANE.width), ...two(PLANE.height), 0x10];
    const row = [0, 0xc0 | (width >> 8), width & 255, 1, 0, 0];
    const dots = Array(height).fill(row).flat();
    const long = dots.length + 4;
    const shown = [...two(0), 0x80, 0, 0, 1, ...two(0), 0, 0, ...place];
    const white = [0, 0, 1, 235, 128, 128, 255];
    const drawn = [...two(0), 0, 0xc0, long >> 16, ...two(long & 65535)];
    return Buffer.concat([
        segment(from, 0x16, [...plane, ...shown]),
        segment(from, 0x17, [1, 0, ...place, ...size]),
        segment(from, 0x14, white),
        segment(from, 0x15, [...drawn, ...size, ...dots]),
        segment(from, 0x80, []),
        segment(to, 0x16, [...plane, ...two(1), 0, 0, 0, 0]),
        segment(to, 0x17, [1, 0, ...place, ...size]),
        segment(to, 0x80, []),
    ]);
}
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

/** Two sounds no Android reads (DTS), English then French; a French subtitle, and an English one that is pictures. */
async function makeFilms() {
    const films = { film: [BEGUN, SECONDS], long: [0, LONG_SECONDS] };
    for (const [name, [begun, seconds]] of Object.entries(films)) {
        const lines = join(folder, `${name}.srt`);
        const pictures = join(folder, `${name}.sup`);
        writeFileSync(lines, srt(begun, seconds));
        writeFileSync(pictures, band(begun, seconds - 1));
        await run(ffmpeg, [
            // Its pictures where they are: ffmpeg would bring the first one back to 0.
            ...[...quiet, '-copyts', ...picture, ...tone(440), ...tone(660)],
            ...['-i', lines, '-i', pictures],
            ...['-map', '0:v', '-map', '1:a', '-map', '2:a'],
            ...['-map', '3:s', '-map', '4:s', ...h264],
            ...['-c:a', 'dca', '-strict', '-2', '-ac', '2'],
            ...['-c:s:0', 'srt', '-c:s:1', 'copy'],
            ...['-metadata:s:a:0', 'language=eng'],
            ...['-metadata:s:a:1', 'language=fre'],
            ...['-metadata:s:s:0', 'language=fre'],
            ...['-metadata:s:s:1', 'language=eng'],
            ...['-t', `${seconds}`, join(folder, `${name}.mkv`)],
        ]);
    }
    await run(ffmpeg, [
        ...[...quiet, ...picture, ...tone(440), ...h264, ...tenBits],
        ...['-c:a', 'ac3', '-t', '5', join(folder, 'tenbits.mkv')],
    ]);
}

/** An account of a single film, its sound announced as one no page reads. */
const ACCOUNT = { username: 'synthetic-account', password: 'synthetic-secret' };
const FILM = {
    ...{ num: 1, name: 'Synthetic film', stream_type: 'movie' },
    ...{ stream_id: 20001, stream_icon: '', rating: '7.5', rating_5based: 3.8 },
    ...{ added: '1700000000', category_id: '201', custom_sid: '' },
    ...{ container_extension: 'mkv', direct_source: '' },
};
function answer(action) {
    const now = Math.floor(Date.now() / 1000);
    switch (action) {
        case 'get_vod_categories':
            return [
                { category_id: '201', category_name: 'Films', parent_id: 0 },
            ];
        case 'get_vod_streams':
            return [FILM];
        case 'get_vod_info':
            return {
                info: {
                    ...{ plot: 'A synthetic film.', duration: '00:04:00' },
                    audio: { codec_name: 'dts', channels: 2 },
                    video: { codec_name: 'h264', width: 320, height: 180 },
                },
                movie_data: FILM,
            };
        case null:
        case 'get_account_info':
            return {
                user_info: {
                    ...{ ...ACCOUNT, auth: 1, status: 'Active', message: '' },
                    ...{ exp_date: String(now + 86400 * 365), is_trial: '0' },
                    ...{ active_cons: '0', max_connections: '1' },
                    created_at: String(now - 86400 * 365),
                    allowed_output_formats: ['m3u8', 'ts'],
                },
                server_info: {
                    ...{ url: '127.0.0.1', port, server_protocol: 'http' },
                    ...{ timezone: 'UTC', timestamp_now: now },
                },
            };
        default:
            return [];
    }
}

/**
 * As a provider does: whole, or from where it is asked. `cut.mkv` is the same film, which stops halfway; `mute.mkv`
 * never answers.
 */
const server = createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://provider');
    if (pathname === '/player_api.php') {
        res.writeHead(200, {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
        }).end(JSON.stringify(answer(searchParams.get('action'))));
        return;
    }
    const name = pathname.startsWith('/movie/')
        ? 'long.mkv'
        : pathname.slice(1);
    if (!/^(film|long|tenbits|cut|mute)\.mkv$/.test(name)) {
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
/** Null: the app's own page numbers its films and its orders. */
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
        const ours =
            last && (!film || (last.film === film && last.order === order));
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

/** The dots of a place of the screen, red, green and blue; made fewer to a `size`, their colours melt. */
async function dotsOf(file, { x, y, w, h }, size) {
    const cut = `crop=${w}:${h}:${x}:${y}`;
    const { stdout } = await run(
        ffmpeg,
        [
            ...['-hide_banner', '-loglevel', 'error', '-i', file],
            ...['-vf', size ? `${cut},scale=${size}` : cut],
            ...['-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
        ],
        { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }
    );
    return Array.from({ length: stdout.length / 3 }, (_, at) => [
        ...stdout.subarray(at * 3, at * 3 + 3),
    ]);
}

/** How many kinds of colours a place of the screen has: a test picture has many, a page's background one. */
async function colours(file, place) {
    const dots = await dotsOf(file, place, '32:18');
    return new Set(dots.map((dot) => dot.map((c) => c >> 6).join())).size;
}

/** How much of a place of the screen is of a colour, in percent. */
async function share(file, place, colour) {
    const dots = await dotsOf(file, place);
    return Math.round((dots.filter(colour).length * 100) / dots.length);
}
const white = (dot) => Math.min(...dot) > 200;
const vivid = (dot) => Math.max(...dot) > 200;

/**
 * Where the page has its video, in its own points. The page starts under Android's bar, SHIFT points lower at most:
 * the middle of the picture and what is well below it are looked at.
 */
const PLACE = { x: 20, y: 160, w: 320, h: 300 };
const SHIFT = 80;

async function checkPlays() {
    await start('film.mkv', { at: OPENED, language: 'fr' });
    await tell('play');
    const seen = await hears(plays, 'the film does not play');
    assert.equal(seen.duration, SECONDS);
    const place = `it did not open at its place: ${seen.at}`;
    assert.ok(seen.at >= OPENED - 0.1, place);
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

/** A subtitle picked: what the page is told to write, and how long it waited for it. */
async function pick({ id }, right, what) {
    const from = await page.evaluate(() => performance.now());
    await tell('caption', { id });
    const seen = await hears(right, what);
    return { ...seen, after: Math.round(seen.heard - from) };
}

/** In pause at 20 s: what the page is told to write of each subtitle, then of its line later than the film says. */
async function checkCaptions([words, pictures]) {
    assert.deepEqual([words.picture, pictures.picture], [false, true]);
    const none = ({ lines, pictures: drawn }) => !lines.length && !drawn.length;
    let seen = await pick(words, ({ lines }) => lines.length, 'its line');
    const waits = [seen.after];
    assert.deepEqual(on(seen.captions), [words.id]);
    assert.deepEqual([seen.lines, seen.pictures], [[LINE], []]);
    seen = await pick(pictures, (one) => one.pictures.length, 'its picture');
    waits.push(seen.after);
    assert.deepEqual(on(seen.captions), [pictures.id]);
    assert.deepEqual(seen.lines, []);
    const [{ url, ...place }, ...others] = seen.pictures;
    const { width: planeWidth, height: planeHeight } = PLANE;
    const { id } = place;
    assert.deepEqual(place, { id, ...BAND, planeWidth, planeHeight });
    assert.deepEqual(others, []);
    assert.match(url, /^data:image\/png;base64,/);
    // In pause, Media3 comes back once a second: left to it, both would come a second later at least.
    assert.ok(Math.min(...waits) < 1000, `picked, they wait: ${waits} ms`);
    await tell('caption', { id: -1 });
    seen = await hears(none, 'no subtitle any more');
    assert.deepEqual(on(seen.captions), []);
    await tell('caption', { id: words.id });
    await hears(({ lines }) => lines.length, 'its line again');
    await tell('delay', { delay: 25 });
    await hears(none, '25 s later, it is not on yet');
    await tell('delay', { delay: 3 });
    await hears(({ lines }) => lines.length, '3 s later, it is on');
    return waits;
}

async function checkOrders() {
    await tell('pause');
    // All of it held: the jump asks for nothing, and its subtitles stay.
    const paused = await hears(
        (one) => !one.wanted && !one.moving && one.heldTo > SECONDS - 1,
        '« Pause »'
    );
    await tell('seek', { to: 20 });
    await hears((one) => one.state === 'ready', 'a jump, in pause');
    await tell('sound', { id: paused.sounds[0].id });
    // Its new sound read: from here on, it is as calm as any film in pause.
    await wait(1000);
    await hears((one) => one.state === 'ready', 'another sound, in pause');
    const waits = await checkCaptions(paused.captions);
    const picked = await hears(
        (one) => one.state === 'ready',
        'another sound, a subtitle'
    );
    assert.deepEqual(on(picked.sounds), [paused.sounds[0].id]);
    assert.ok(Math.abs(picked.at - 20) < 0.5, `it moved: ${picked.at}`);
    await tell('speed', { speed: 2 });
    await tell('play');
    const from = await hears(plays, '« Lecture »');
    // Later than the film says, its line is still to end when the film does: it never holds that end back.
    assert.deepEqual(on(from.captions), [paused.captions[0].id]);
    // A report may be a second old: the speed is the one between two of them.
    const to = await hears(({ at }) => at > from.at + 4, 'twice as fast');
    const speed = ((to.at - from.at) * 1000) / (to.heard - from.heard);
    assert.ok(speed > 1.5, `not twice as fast: ${speed}`);
    const ended = await hears((one) => one.state === 'ended', 'its end');
    assert.ok(!ended.moving && !ended.error, JSON.stringify(ended));
    return { waits, ended: ended.at };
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

const FILMS_PAGE = 'app-grid-list .grid-list__grid > mat-card';
const id = `synthetic-${Date.now()}`;
/** Where the page starts on the screen, below Android's bar. */
let corner = { x: 0, y: 0 };

/** Every report of Android's player, from now on; lost with the page. */
async function listen() {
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
}

/** The player as the page has it: big, mini or alone, its `<video>`, its place. */
const player = () =>
    page.evaluate(() => {
        const video = document.querySelector('video[data-phone-film-glass]');
        const box = video?.getBoundingClientRect();
        return {
            how: document.documentElement.getAttribute('data-phone-film'),
            paused: video?.paused,
            at: video?.currentTime,
            box: box && { x: box.x, y: box.y, w: box.width, h: box.height },
            full: document.fullscreenElement !== null,
            small: window.AuroraPhone.small,
            format: video?.dataset.pictureFormat ?? 'no',
        };
    });
/** The subtitles as the page writes them over the film, and whether its buttons are there too. */
const written = () =>
    page.evaluate(() => {
        const all = (what) => [
            ...document.querySelectorAll(`.phone-film-lines ${what}`),
        ];
        const place = (one) => {
            const { x, y, width: w, height: h } = one.getBoundingClientRect();
            return { x, y, w, h };
        };
        const dock = '[style*="--player-captions-lift"]';
        return {
            said: all('p').map((one) => one.textContent),
            words: all('p > span').map(place),
            pictures: all('img').map(place),
            buttons: document.querySelector(dock) !== null,
        };
    });
const says = (text) => (one) => one.said.join() === text;

async function sees(right, what, seconds = 20, look = player) {
    let last;
    for (let tries = 0; tries < seconds * 5; tries++) {
        last = await look();
        if (right(last)) return last;
        await wait(200);
    }
    assert.fail(`${what}: ${JSON.stringify(last)}`);
}
/** Hidden or not: the buttons go by themselves while it plays. */
const press = (selector) =>
    page
        .locator(selector)
        .first()
        .evaluate((one) => one.click());

/** It plays, by Android, and the page's own clock goes with it. */
async function goesOn(what) {
    await hears(plays, what);
    const { at } = await player();
    await sees((one) => !one.paused && one.at > at + 1, `${what}, its clock`);
}
/** How much of a place of the screen is in bright colours, in percent, for each of its `parts`, side by side. */
async function bright(file, place, parts = 1) {
    const found = Array(parts).fill(0);
    for (const [at, dot] of (await dotsOf(file, place, '32:8')).entries()) {
        const part = Math.floor(((at % 32) * parts) / 32);
        if (Math.max(...dot) - Math.min(...dot) > 40) found[part]++;
    }
    return found.map((dots) => Math.round((dots * parts * 100) / 256));
}

/** A place of the page, on the screen. */
async function onScreen({ x, y, w, h }, from = corner) {
    const scale = await page.evaluate(() => devicePixelRatio);
    const dots = (value) => Math.round(value * scale);
    return {
        ...{ x: from.x + dots(x), y: from.y + dots(y) },
        ...{ w: dots(w), h: dots(h) },
    };
}

/**
 * The film's picture is where the page has it, and nothing hides it. The test picture is in colours from one side to
 * the other: so is its middle, and each of its edges just inside; nothing is just outside.
 */
async function pictureIn(name, from = corner) {
    await wait(1000);
    const { box } = await player();
    const file = await screenshot(name);
    const png = readFileSync(file);
    const screen = { w: png.readUInt32BE(16), h: png.readUInt32BE(20) };
    const scale = await page.evaluate(() => devicePixelRatio);
    // As wide as its box, or as high: black is left on its sides.
    const wide = Math.min(box.w, (box.h * 16) / 9) * scale;
    const high = (wide * 9) / 16;
    const left = from.x + (box.x + box.w / 2) * scale - wide / 2;
    const top = from.y + (box.y + box.h / 2) * scale - high / 2;
    /** A place told in hundredths of the picture's width, from its corner. */
    const look = (x, y, w, h, parts) => {
        const part = wide / 100;
        const place = {
            ...{
                x: Math.round(left + x * part),
                y: Math.round(top + y * part),
            },
            ...{ w: Math.round(w * part), h: Math.round(h * part) },
        };
        const out =
            Math.min(place.x, place.y) < 0 ||
            place.x + place.w > screen.w ||
            place.y + place.h > screen.h;
        return out ? null : bright(file, place, parts);
    };
    const middle = await look(5, 18, 90, 20, 4);
    const hidden = !middle || middle.some((percent) => percent < 40);
    assert.ok(!hidden, `${name}: the picture is hidden, ${middle}`);
    // Its left half has its clock above, a grey square below.
    const edges = {
        left: [await look(1, 18, 2, 20), await look(-4, 18, 3, 20)],
        right: [await look(97, 18, 2, 20), await look(101, 18, 3, 20)],
        top: [await look(55, 1, 40, 2), await look(55, -4, 40, 3)],
        bottom: [await look(55, 53.25, 40, 2), await look(55, 57.25, 40, 3)],
    };
    for (const [edge, [inside, outside]] of Object.entries(edges)) {
        const right = inside?.[0] >= 40 && !(outside?.[0] >= 40);
        const seen = `${inside} inside, ${outside} outside`;
        assert.ok(right, `${name}: out of its place, ${edge}: ${seen}`);
    }
    return middle;
}

/** As the app's own form keeps an account, then its list of films. */
async function openAccount() {
    await page.evaluate(
        (playlist) =>
            new Promise((resolve, reject) => {
                const base = indexedDB.open('iptvnator', 1);
                base.onerror = () => reject(base.error);
                base.onsuccess = () => {
                    const write = base.result.transaction(
                        'playlists',
                        'readwrite'
                    );
                    write.objectStore('playlists').put(playlist);
                    write.oncomplete = () => resolve(base.result.close());
                    write.onabort = () => reject(write.error);
                };
            }),
        {
            ...{ _id: id, title: 'Synthetic account', ...ACCOUNT },
            serverUrl: `http://127.0.0.1:${port}`,
            xtreamContentTypes: ['movie'],
            importDate: new Date().toISOString(),
        }
    );
    await page.goto(new URL(`/workspace/xtreams/${id}/vod`, page.url()).href);
    await listen();
    await page.locator(FILMS_PAGE).first().waitFor({ timeout: 60000 });
    await wait(2000);
    // Android says where things are of a still screen only.
    const file = '/sdcard/aurora-film.xml';
    const look = `rm -f ${file}; uiautomator dump ${file} >/dev/null 2>&1; cat ${file} 2>/dev/null || true`;
    for (let tries = 0; tries < 8; tries++) {
        const found =
            /class="android\.webkit\.WebView"[^>]* bounds="\[(\d+),(\d+)\]/.exec(
                await adb('shell', look)
            );
        if (found) {
            corner = { x: Number(found[1]), y: Number(found[2]) };
            return;
        }
        await wait(1000);
    }
    assert.fail('Android does not say where the page is');
}

/** « Lire » on its page: Android plays it from the start, the page never tries. */
async function checkFiche() {
    film = null;
    await openAccount();
    const before = heads.length;
    await page.locator(FILMS_PAGE).first().click({ timeout: 20000 });
    await press('[data-testid="vod-primary-action"]');
    await sees(({ how }) => how === 'big', 'the big player', 30);
    await goesOn('the film of its page');
    const byThePage = heads
        .slice(before)
        .filter((head) => head['sec-fetch-dest'] === 'video');
    assert.deepEqual(byThePage, [], 'the page tried it first');
    const seen = await pictureIn(
        '96 le film d’Android dans le grand lecteur.png'
    );
    return { corner, seen };
}

/** C643: after a call, it stays in pause until « Lecture ». */
async function checkCall() {
    await adb('emu', 'gsm', 'call', '5550100');
    try {
        await hears((one) => !one.wanted && !one.moving, 'the phone rings');
        await sees(({ paused }) => paused, 'the page does not say the pause');
    } finally {
        await adb('emu', 'gsm', 'cancel', '5550100');
    }
    await wait(3000);
    const { paused } = await player();
    assert.ok(paused, 'it plays again by itself after the call');
    await press('[data-test-id="player-controls-play"]');
    await goesOn('« Lecture » after the call');
    return { paused };
}

const FULL = '.player-controls__button mat-icon[data-mat-icon-name="fullscreen';
async function checkFull() {
    await press(`${FULL}"]`);
    await sees(({ full }) => full, 'the full screen');
    await goesOn('the film in full screen');
    const name = '97 le film d’Android en plein écran.png';
    const seen = await pictureIn(name, { x: 0, y: 0 });
    await press(`${FULL}_exit"]`);
    await sees(({ full, how }) => !full && how === 'big', 'out of it');
    await goesOn('the film, out of the full screen');
    return { seen };
}

/** In ⚙, the `at`th choice of subtitle: 0, none; 1, the line; 2, the picture. */
async function pickSubtitle(at) {
    const choices = '[data-test-id="player-settings-subtitles"]';
    await press('[data-test-id="player-controls-settings-button"]');
    await page
        .locator(`${choices} .player-settings__option`)
        .nth(at)
        .evaluate((one) => one.click());
    await press('[data-test-id="player-settings-close"]');
}

/** The screen once the buttons are gone, and what is written on the film. */
async function bare(name, from = corner) {
    const gone = ({ buttons }) => !buttons;
    await sees(gone, 'the buttons stay', 20, written);
    // The lines come down with them.
    await wait(500);
    const seen = await written();
    const { box } = await player();
    return { ...seen, file: await screenshot(name), box, from };
}

/**
 * How much is in vivid colours just under the clock of the test picture, the
 * phone lying down: wider than the film, it cuts its top to fill, and the
 * clock with it (97 %, on 120 pictures). Stretched, the clock is still there
 * (36 at most); whole, black is beside it too (27).
 */
async function underClock({ file, box, from }) {
    const place = {
        ...{ x: box.x + 0.03 * box.w, y: box.y + 0.185 * box.h },
        ...{ w: 0.26 * box.w, h: 0.04 * box.h },
    };
    return share(file, await onScreen(place, from), vivid);
}

/**
 * The page writes its subtitles over Android's picture: a line, that the buttons push up; those of a loaded file; one
 * that is a picture, where the disc puts it. And, lying down, its button makes the film fill the screen: its edges cut,
 * its shape kept.
 */
async function checkLines() {
    await pickSubtitle(1);
    await sees(says(LINE), 'its line', 20, written);
    const whole = await bare('97a une ligne du film d’Android.png');
    const words = await share(
        whole.file,
        await onScreen(whole.words[0]),
        white
    );
    assert.ok(words >= 5, `its line is not on the screen: ${words}`);

    // Upright, a phone offers no format: it lies down first.
    const format = '[data-test-id="player-controls-picture-format"]';
    assert.equal(await page.locator(format).count(), 0, 'a format, upright');
    await press(`${FULL}"]`);
    await sees(({ full }) => full, 'the full screen, for its format');
    await goesOn('the film, lying down');
    const lying = await bare('97b le film d’Android couché, entier.png', {
        x: 0,
        y: 0,
    });
    const beside = await underClock(lying);
    assert.ok(beside <= 50, `it is not whole, lying down: ${beside}`);
    await press(format);
    await sees((one) => one.format === 'cover', 'it does not fill');
    await sees(({ buttons }) => buttons, 'its buttons', 20, written);
    await wait(500);
    const risen = lying.words[0].y - (await written()).words[0].y;
    assert.ok(risen >= 20, `its line is under the buttons: ${risen}`);
    const full = await bare('97c le film d’Android couché, rempli.png', {
        x: 0,
        y: 0,
    });
    const filled = await underClock(full);
    assert.ok(filled >= 80, `it does not fill: ${filled}, 36 if stretched`);
    assert.deepEqual(full.said, [LINE]);
    await press(format);
    await sees((one) => one.format === 'zoom', 'it is not enlarged');
    await press(format);
    await sees((one) => one.format === 'no', 'it is not whole again');
    await press(`${FULL}_exit"]`);
    await sees(({ full, how }) => !full && how === 'big', 'upright again');
    await goesOn('the film, upright again');

    await page.evaluate(() => {
        const video = document.querySelector('video[data-phone-film-glass]');
        window.fileTrack = video.addTextTrack('subtitles', 'Fichier');
        window.fileTrack.addCue(new VTTCue(0, 999, 'Fichier'));
        window.fileTrack.mode = 'showing';
    });
    await sees(says(`${LINE},Fichier`), 'the line of a file', 20, written);
    await page.evaluate(() => void (window.fileTrack.mode = 'hidden'));
    await sees(says(LINE), 'the line of a file stays', 20, written);

    await pickSubtitle(2);
    const drawn = ({ said, pictures }) => !said.length && pictures.length === 1;
    await sees(drawn, 'its picture', 20, written);
    const disc = await bare('97d un sous-titre en image du film d’Android.png');
    const { box } = disc;
    const dot = Math.min(box.w / PLANE.width, box.h / PLANE.height);
    const expected = {
        x: box.x + box.w / 2 + (BAND.x - PLANE.width / 2) * dot,
        y: box.y + box.h / 2 + (BAND.y - PLANE.height / 2) * dot,
        ...{ w: BAND.width * dot, h: BAND.height * dot },
    };
    for (const [side, value] of Object.entries(expected)) {
        const found = disc.pictures[0][side];
        const told = `its picture, ${side}: ${found}, not ${value}`;
        assert.ok(Math.abs(found - value) < 2, told);
    }
    const place = await onScreen(disc.pictures[0]);
    const lit = await share(disc.file, place, white);
    assert.ok(lit >= 90, `its picture is not on the screen: ${lit}`);

    await pickSubtitle(0);
    const nothing = ({ said, pictures }) => !said.length && !pictures.length;
    await sees(nothing, 'no subtitle any more', 20, written);
    return { words, risen, beside, filled, lit };
}

async function checkMini() {
    await press('[data-testid="inline-player-phone-back"]');
    const { box } = await sees(({ how }) => how === 'mini', 'the small player');
    await goesOn('the film in the small player');
    const seen = await pictureIn(
        '98 le film d’Android dans le petit lecteur.png'
    );
    // Its buttons come with a touch, and go by themselves.
    const expand = '[data-testid="mini-expand"]';
    if (!(await page.locator(expand).count()))
        await page.locator('app-inline-player-mini').click();
    await press(expand);
    await sees(({ how }) => how === 'big', 'the big player again');
    await goesOn('the film, big again');
    return { width: Math.round(box.w), seen };
}

/** HOME while it plays: Android's small window has the picture and its line, and nothing else of the page. */
async function checkSmallWindow() {
    await pickSubtitle(1);
    await sees(says(LINE), 'its line, before', 20, written);
    await adb('shell', 'input', 'keyevent', 'HOME');
    const alone = ({ small, how }) => small && how === 'alone';
    await sees(alone, 'Android’s small window');
    await goesOn('the film in the small window');
    await wait(1000);
    const file = await screenshot(
        '99 le film d’Android dans la petite fenêtre.png'
    );
    const said = await adb('shell', 'dumpsys', 'activity', 'activities');
    const place =
        /mode=pinned[\s\S]*?[bB]ounds=(?:Rect\()?\[?(\d+), ?(\d+)(?: - |\]\[)(\d+), ?(\d+)/.exec(
            said
        );
    assert.ok(place, 'Android does not say where its small window is');
    const [left, top, right, bottom] = place.slice(1).map(Number);
    const inside = { x: left + 20, y: top + 20 };
    const size = { w: right - left - 40, h: bottom - top - 40 };
    const kinds = await colours(file, { ...inside, ...size });
    assert.ok(kinds >= 6, `no picture in the small window: ${kinds} colours`);
    const line = await written();
    assert.deepEqual(line.said, [LINE]);
    const there = await onScreen(line.words[0], { x: left, y: top });
    const holds =
        Math.min(there.x - left, there.y - top) >= 0 &&
        Math.min(right - there.x - there.w, bottom - there.y - there.h) >= 0;
    assert.ok(holds, `its line is out of it: ${JSON.stringify(there)}`);
    const words = await share(file, there, white);
    assert.ok(words >= 5, `its line is not in the small window: ${words}`);
    await adb('shell', 'am', 'start', '-W', '-n', PAGE);
    await sees(({ small, how }) => !small && how === 'big', 'the app again');
    await goesOn('the film, back in the app');
    await sees(says(LINE), 'its line, back in the app', 20, written);
    return { colours: kinds, words };
}

/** The next test finds the phone as this one did. */
const forgetAccount = () =>
    page.evaluate(
        (account) =>
            new Promise((resolve) => {
                const base = indexedDB.open('iptvnator', 1);
                base.onerror = resolve;
                base.onsuccess = () => {
                    const write = base.result.transaction(
                        'playlists',
                        'readwrite'
                    );
                    write.objectStore('playlists').delete(account);
                    write.oncomplete = write.onabort = () =>
                        resolve(base.result.close());
                };
            }),
        id
    );

let failed = 0;
let phone;
try {
    await makeFilms();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    port = await adb('reverse', 'tcp:0', `tcp:${server.address().port}`);
    // Android's own message over the first full screen would hide the film.
    await adb(
        ...['shell', 'settings', 'put', 'secure'],
        ...['immersive_mode_confirmations', 'confirmed']
    );
    await adb('shell', 'am', 'start', '-W', '-n', PAGE);
    const phones = await _android.devices({ omitDriverInstall: true });
    phone = phones.find((one) => one.serial() === serial);
    page = await (await phone.webView({ pkg: APP })).page();
    await listen();
    const checks = [
        ['a film Android alone can read', checkPlays],
        ['its picture, through the page', checkPicture],
        ['the page’s orders', checkOrders],
        ['a picture nobody reads', checkUnread],
        ['a film cut by its provider', checkCut],
        ['a film left before its provider answers', checkLeft],
        ['the app hidden, and back', checkHidden],
        ['from its page in the app, the big player', checkFiche],
        ['a call', checkCall],
        ['the full screen', checkFull],
        ['its subtitles and its picture format', checkLines],
        ['the small player', checkMini],
        ['Android’s small window', checkSmallWindow],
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
    await forgetAccount().catch(() => {});
    // Hidden once more: the app's own copy of the accounts is made again, without this one.
    await adb('shell', 'input', 'keyevent', 'HOME').catch(() => {});
    await wait(3000);
    await phone?.close();
    await adb('shell', 'am', 'force-stop', APP).catch(() => {});
    if (port) await adb('reverse', '--remove', `tcp:${port}`).catch(() => {});
    server.closeAllConnections();
    server.close();
    rmSync(folder, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
