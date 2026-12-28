/** Films played by Android under the page (FilmPlayer.java, PhoneFilm.java; the page's half: phone-video.ts), on a
 * simulated phone: what the page is told, the picture seen through it, a jump, the sounds and the subtitles, a film
 * the phone cannot read, a film cut that nobody asks for again, one left while its provider is silent, the app
 * hidden. Then from its own page in the app: the big player, a call, the full screen, the small player, Android's
 * small window, and the page that draws nothing once its buttons are gone. Last, a channel whose sound no page plays:
 * given to Android, it comes back by itself once cut, or out of a tunnel, and to its present when asked (4.24).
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
const LONG_SECONDS = 150;
const folder = mkdtempSync(join(tmpdir(), 'film-'));
/** Every request the provider received, by its film, and its headers; and its connections still open. */
const asked = [];
const heads = [];
const open = new Set();
/** The channel's connections still open, the most at once, and who asked: for its list, the page, Android, or for the account. */
const channels = new Set();
let most = 0;
const calls = [];
/** The phone is in a tunnel: what is asked is noted, never answered. */
let tunnel = false;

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
    const films = { film: SECONDS, long: LONG_SECONDS };
    for (const [name, seconds] of Object.entries(films))
        await run(ffmpeg, [
            ...[...quiet, ...picture, ...tone(440), ...tone(660), '-i', lines],
            ...['-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s'],
            ...[
                ...h264,
                '-c:a',
                'dca',
                '-strict',
                '-2',
                '-ac',
                '2',
                '-c:s',
                'srt',
            ],
            ...['-metadata:s:a:0', 'language=eng'],
            ...['-metadata:s:a:1', 'language=fre'],
            ...['-metadata:s:s:0', 'language=fre'],
            ...['-t', `${seconds}`, join(folder, `${name}.mkv`)],
        ]);
    await run(ffmpeg, [
        ...[...quiet, ...picture, ...tone(440), ...h264, ...tenBits],
        ...['-c:a', 'ac3', '-t', '5', join(folder, 'tenbits.mkv')],
    ]);
    await run(ffmpeg, [
        ...[...quiet, ...picture, ...tone(440), ...h264, '-c:a', 'ac3'],
        ...['-t', `${LONG_SECONDS}`, '-f', 'mpegts'],
        join(folder, 'channel.ts'),
    ]);
}

/** As a provider does: six seconds at once, then as it plays. Never the same again: a channel's time only goes on. */
function sendChannel(req, res) {
    if (tunnel) {
        calls.push('channel');
        return res.destroy();
    }
    const { pathname } = new URL(req.url, 'http://provider.test');
    const bytes = readFileSync(join(folder, 'channel.ts'));
    const piece = 188 * Math.ceil(bytes.length / 188 / LONG_SECONDS / 2);
    const head = {
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
    };
    if (pathname.endsWith('.m3u8')) {
        calls.push('list');
        res.writeHead(200, {
            ...head,
            'Content-Type': 'application/vnd.apple.mpegurl',
        });
        const lines = [
            ...['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:6'],
            ...['#EXT-X-MEDIA-SEQUENCE:0', '#EXTINF:6.0,', 'piece.ts', ''],
        ];
        return res.end(lines.join('\n'));
    }
    if (pathname.endsWith('/piece.ts')) {
        res.writeHead(200, { ...head, 'Content-Type': 'video/mp2t' });
        return res.end(bytes.subarray(0, piece * 12));
    }
    // As the page's own player asks for one: no « Range », that this provider was never asked.
    const byRange = req.headers.range ? ', by a range' : '';
    calls.push((req.headers['sec-fetch-dest'] ? 'page' : 'android') + byRange);
    channels.add(res);
    most = Math.max(most, channels.size);
    res.writeHead(200, { ...head, 'Content-Type': 'video/mp2t' });
    let at = piece * 12;
    res.write(bytes.subarray(0, at));
    const pace = setInterval(() => {
        res.write(bytes.subarray(at, at + piece));
        at += piece;
    }, 500);
    res.on('close', () => {
        clearInterval(pace);
        channels.delete(res);
    });
}

/** An account of a single film, its sound announced as one no page reads. */
const ACCOUNT = { username: 'synthetic-account', password: 'synthetic-secret' };
const FILM = {
    ...{ num: 1, name: 'Synthetic film', stream_type: 'movie' },
    ...{ stream_id: 20001, stream_icon: '', rating: '7.5', rating_5based: 3.8 },
    ...{ added: '1700000000', category_id: '201', custom_sid: '' },
    ...{ container_extension: 'mkv', direct_source: '' },
};
const CHANNEL = {
    ...{ num: 1, name: 'Synthetic channel', stream_type: 'live' },
    ...{ stream_id: 10001, stream_icon: '', epg_channel_id: '' },
    ...{ added: '1700000000', category_id: '101', custom_sid: '' },
    ...{ tv_archive: 0, direct_source: '', tv_archive_duration: 0 },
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
                    ...{ plot: 'A synthetic film.', duration: '00:02:30' },
                    audio: { codec_name: 'dts', channels: 2 },
                    video: { codec_name: 'h264', width: 320, height: 180 },
                },
                movie_data: FILM,
            };
        case 'get_live_categories':
            return [
                { category_id: '101', category_name: 'TV', parent_id: 0 },
            ];
        case 'get_live_streams':
            return [CHANNEL];
        case 'get_short_epg':
        case 'get_simple_data_table':
            return { epg_listings: [] };
        case null:
        case 'get_account_info':
            return {
                user_info: {
                    ...{ ...ACCOUNT, auth: 1, status: 'Active', message: '' },
                    ...{ exp_date: String(now + 86400 * 365), is_trial: '0' },
                    active_cons: String(channels.size),
                    max_connections: '1',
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
    if (pathname.startsWith('/live/')) return sendChannel(req, res);
    if (pathname === '/player_api.php') {
        const action = searchParams.get('action') ?? 'get_account_info';
        if (action === 'get_account_info') calls.push('account');
        if (tunnel) return res.destroy();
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
        };
    });
async function sees(right, what, seconds = 20) {
    let last;
    for (let tries = 0; tries < seconds * 5; tries++) {
        last = await player();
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
async function bright(file, { x, y, w, h }, parts = 1) {
    const { stdout } = await run(
        ffmpeg,
        [
            ...['-hide_banner', '-loglevel', 'error', '-i', file],
            ...['-vf', `crop=${w}:${h}:${x}:${y},scale=32:8`],
            ...['-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
        ],
        { encoding: 'buffer' }
    );
    const found = Array(parts).fill(0);
    for (let at = 0; at < stdout.length; at += 3) {
        const dot = [...stdout.subarray(at, at + 3)];
        const part = Math.floor((((at / 3) % 32) * parts) / 32);
        if (Math.max(...dot) - Math.min(...dot) > 40) found[part]++;
    }
    return found.map((dots) => Math.round((dots * parts * 100) / 256));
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
            xtreamContentTypes: ['movie', 'live'],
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

/** HOME while it plays: Android's small window has the picture, and nothing of the page over it. */
async function checkSmallWindow() {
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
    await adb('shell', 'am', 'start', '-W', '-n', PAGE);
    await sees(({ small, how }) => !small && how === 'big', 'the app again');
    await goesOn('the film, back in the app');
    return { colours: kinds };
}

const STILL_SECONDS = 10;
/** What the app drew since `forgetDrawn()`; the film's own pictures are not in it, Android has them elsewhere. */
const drawn = async () => {
    const said = await adb('shell', 'dumpsys', 'gfxinfo', APP);
    const count = /Total frames rendered: (\d+)/.exec(said)?.[1];
    assert.ok(count, 'Android does not say how much the app drew');
    return Number(count);
};
const forgetDrawn = () => adb('shell', 'dumpsys', 'gfxinfo', APP, 'reset');

/** 4.49: its buttons gone, the page draws nothing more while the film plays. */
async function checkStill() {
    // Away from its end, and from its only subtitle.
    await page.evaluate(() => {
        document.querySelector('video[data-phone-film-glass]').currentTime = 40;
    });
    await sees(({ at }) => at >= 40 && at < 60, 'the film, at 40 s');
    await goesOn('the film, from there');
    const buttons = page.locator('.player-controls__bar--visible');
    await buttons.waitFor({ state: 'detached', timeout: 15000 });
    // First, that Android sees what the page draws: a finger brings its buttons.
    await wait(1000);
    const { box } = await player();
    const scale = await page.evaluate(() => devicePixelRatio);
    const finger = [
        corner.x + (box.x + box.w / 2) * scale,
        corner.y + (box.y + box.h * 0.15) * scale,
    ].map((place) => String(Math.round(place)));
    await forgetDrawn();
    await adb('shell', 'input', 'tap', ...finger);
    await buttons.waitFor({ state: 'attached', timeout: 5000 });
    await wait(1500);
    const shown = await drawn();
    assert.ok(shown >= 5, `Android must see the buttons drawn: ${shown}`);

    await buttons.waitFor({ state: 'detached', timeout: 15000 });
    await wait(1000);
    const { at } = await player();
    await forgetDrawn();
    await wait(STILL_SECONDS * 1000);
    const hidden = await drawn();
    const { at: later, paused } = await player();
    assert.ok(!paused && later > at + STILL_SECONDS - 2, 'the film stopped');
    assert.equal(hidden, 0, `its buttons gone, the page drew ${hidden} times`);
    return { seconds: STILL_SECONDS, hidden, shown };
}

/** Who opened the channel itself, its list apart. */
const whose = () => calls.filter((who) => who !== 'account' && who !== 'list');

/**
 * The page reads its list first, hears nothing in its first piece, and has Android play its one stream: his account's own case.
 * Cut, what is held plays on, then Android has it again, asked for once, without a word from anybody.
 */
async function checkChannel() {
    await page.goto(new URL(`/workspace/xtreams/${id}/live`, page.url()).href);
    await listen();
    calls.length = most = 0;
    await page
        .locator('#live-channel-tiles mat-card', { hasText: CHANNEL.name })
        .first()
        .click({ timeout: 60000 });
    await sees(({ how }) => how === 'big', 'the channel, by Android', 30);
    await goesOn('the channel');
    const heard = await hears(
        (one) => on(one.sounds).length === 1,
        'its sound'
    );
    assert.ok(calls.includes('list'), 'its list was not asked for first');
    assert.deepEqual(whose(), ['android'], 'who opened it');
    assert.equal(channels.size, 1, 'the page still holds its connection');
    await screenshot('101 une chaîne au son Dolby, par Android.png');

    calls.length = 0;
    for (const res of channels) res.destroy();
    for (let tries = 0; tries < 200 && !whose().length; tries++)
        await wait(200);
    await hears((one) => one.film > heard.film && plays(one), 'back, once cut');
    await goesOn('the channel, back');
    assert.deepEqual(whose(), ['android'], 'opened again, once, by Android');
    assert.equal(channels.size, 1, 'back, it holds one place');
    return { most, sounds: heard.sounds.length };
}

/** Behind after a pause: Android jumps nowhere in it, so it is opened again, once, and its delay is gone. */
async function checkPresent() {
    const before = await hears(plays, 'the channel, before its pause');
    await page.evaluate(() => document.querySelector('video').pause());
    const back = page.locator(
        '[data-test-id="player-controls-back-to-live"]'
    );
    await back.waitFor({ state: 'attached', timeout: 20000 });
    calls.length = most = 0;
    await back.evaluate((one) => one.click());
    const again = (one) => one.film > before.film && plays(one);
    await hears(again, 'back at its present');
    await goesOn('the channel, at its present');
    await back.waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(whose(), ['android'], 'opened, at its present');
    assert.equal(channels.size, 1, 'at its present, it holds one place');
    return { most };
}

const airplane = (order) =>
    adb('shell', 'cmd', 'connectivity', 'airplane-mode', order);
/**
 * The same channel, and no network any more. `adb reverse` still leads to the provider: whatever the app would ask is
 * seen here, and it asks for nothing. At the way out, its place first, then the channel, once.
 */
async function checkTunnel() {
    const before = await hears(plays, 'the channel, before the tunnel');
    await airplane('enable');
    try {
        await page.waitForFunction(() => !navigator.onLine, null, {
            timeout: 20000,
        });
        calls.length = 0;
        tunnel = true;
        for (const res of channels) res.destroy();
        // What it holds plays on first: six seconds of it, about.
        await page
            .locator('[data-test-id="player-reconnecting"]')
            .waitFor({ timeout: 40000 });
        await wait(10000);
        await screenshot('96 une chaîne dans un tunnel.png');
        assert.deepEqual(calls, [], 'in a tunnel, nothing must be asked');
    } finally {
        tunnel = false;
        await airplane('disable');
    }
    const out = (one) => one.film > before.film && plays(one);
    await hears(out, 'back, out of the tunnel', 60);
    await goesOn('the channel, out of the tunnel');
    assert.equal(calls[0], 'account', 'its place is not asked for first');
    assert.deepEqual(whose(), ['android'], 'opened, out of the tunnel');
    assert.equal(channels.size, 1, 'out of the tunnel, it holds one place');
    return { asked: calls };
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
        ['the small player', checkMini],
        ['Android’s small window', checkSmallWindow],
        ['its buttons gone, nothing drawn', checkStill],
        ['a channel whose sound no page plays', checkChannel],
        ['the same channel, back at its present', checkPresent],
        ['the same channel, in a tunnel', checkTunnel],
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
