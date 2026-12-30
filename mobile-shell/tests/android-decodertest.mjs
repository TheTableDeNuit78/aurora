/** The player's trial on a simulated phone: each sound the phone lacks, the 3-byte lengths, a live channel,
 * a picture it lacks, a film with a hole in its file, a provider silent for a while, the screen left then found again, a decoder that holds
 * still, the phone turned, a channel cut, a decoder slow to close, the shortcut of the icon, a link copied from the page, and that page still
 * there afterwards.
 * Requires the installed app, a phone that gives root (a google_apis image: the screen is not exported) and ffmpeg-static.
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-decodertest.mjs emulator-5554
 * SHOTS=/a/folder keeps an image of the screen.
 */
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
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
import { Transform } from 'node:stream';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';

import { _android } from '@playwright/test';

import { shortLengthFilm } from '../tools/short-length-film.mjs';

const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-') && process.env.ANDROID_HOME,
    'Set ANDROID_HOME and pass an emulator serial.'
);
const APP = 'aurora.app';
const SCREEN_NAME = 'fr.aurora.telephone.decodertest.DecoderTestActivity';
const SCREEN = `${APP}/${SCREEN_NAME}`;
const PAGE = `${APP}/fr.aurora.telephone.ui.MainActivity`;
const run = promisify(execFile);
const ffmpeg = createRequire(import.meta.url)('ffmpeg-static');
const adbPath = join(process.env.ANDROID_HOME, 'platform-tools/adb');
const adb = async (...args) =>
    (
        await run(adbPath, ['-s', serial, ...args], { timeout: 20000 })
    ).stdout.trim();

const SECONDS = 8;
const FPS = 25;
const SIZE = { width: 320, height: 180 };
/** As a film of the cinema: lying, its picture is wider than the phone held upright. */
const WIDE = { width: 480, height: 200 };
/** Longer than all that is done to it once the phone lies, a jump of 30 s with it. */
const LONG = 90;
/** Less than the 8 s Media3 waits for an answer before it asks again; more than what it has to play by then. */
const HUSH_MS = 7000;
/** A provider that says nothing for a while, 2 s of film sent. */
const HUSHED = {
    ...{ name: 'hushed.mkv', codec: ['ac3'], by: ['PHONE', 'OURS'] },
    ...{ seconds: 30, hushAt: 0.07 },
};
/** Longer than what checkStill does to it. */
const STILL = {
    ...{ name: 'dts.mkv', codec: ['dca', '-strict', '-2'], by: ['OURS'] },
    seconds: 20,
};
const drawn = ({ width, height }) => [
    ...['-f', 'lavfi', '-i', `testsrc2=s=${width}x${height}:r=${FPS}`],
];
const picture = drawn(SIZE);
const sound = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'];
const h264 = [
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
    ...['-profile:v', 'main', '-bf', '0', '-g', `${FPS}`],
];
/** Given after the others, they win. No chip of a phone reads it, nor does Android's own decoder. */
const tenBits = ['-pix_fmt', 'yuv420p10le', '-profile:v', 'high10'];
const quiet = ['-hide_banner', '-loglevel', 'error', '-y'];

/** `by`: who may read the sound. No Android of the simulated phone reads DTS or TrueHD, nor does the A55. */
const CASES = [
    { name: 'ac3.mkv', codec: ['ac3'], by: ['PHONE', 'OURS'] },
    {
        ...{ name: 'eac3.mkv', codec: ['eac3'], by: ['PHONE', 'OURS'] },
        ...{ size: WIDE, seconds: LONG },
    },
    STILL,
    { name: 'truehd.mkv', codec: ['truehd', '-strict', '-2'], by: ['OURS'] },
    { name: 'tenbits.mkv', codec: ['ac3'], unread: 'video/avc' },
    {
        ...{ name: 'hole.mkv', codec: ['ac3'], by: ['PHONE', 'OURS'] },
        ...{ seconds: 30, hole: { from: 0.2, to: 0.5 } },
    },
    HUSHED,
    { name: 'nal3.mkv', silent: true },
    { name: 'live.ts', live: true, by: ['PHONE'] },
    { name: 'live-unmarked.ts', live: true, unmarked: true, by: ['PHONE'] },
    { name: 'live-joined.ts', live: true, joined: true, by: ['PHONE'] },
];

const folder = mkdtempSync(join(tmpdir(), 'decodertest-'));
/** The live channel's connections still open. */
const open = new Set();
/** The provider answers nothing but 404 any more. */
let cut = false;
/** The phone's screen, in dots. */
let screen;

async function makeFilms() {
    const length = ['-t', `${SECONDS}`];
    for (const one of CASES.filter(({ codec }) => codec)) {
        const { name, codec, size, seconds = SECONDS, unread, hole } = one;
        await run(ffmpeg, [
            ...[...quiet, ...drawn(size ?? SIZE), ...sound, ...h264],
            ...(unread ? tenBits : []),
            ...['-c:a', ...codec, '-ac', '2', '-ar', '48000'],
            ...(hole ? ['-cluster_time_limit', '1000'] : []),
            ...['-t', `${seconds}`, join(folder, name)],
        ]);
        if (hole) dig(join(folder, name), hole);
    }
    const raw = join(folder, 'nal3.h264');
    await run(ffmpeg, [
        ...[...quiet, ...picture, ...h264],
        ...['-bsf:v', 'h264_metadata=aud=insert', '-f', 'h264', ...length, raw],
    ]);
    const film = join(folder, 'nal3.mkv');
    writeFileSync(
        film,
        shortLengthFilm(readFileSync(raw), { ...SIZE, fps: FPS })
    );
    // Read back by someone else: a film badly made would accuse the app.
    const { stderr } = await run(ffmpeg, [
        ...['-hide_banner', '-i', film, '-f', 'null', '-'],
    ]);
    const read = Number([...stderr.matchAll(/frame=\s*(\d+)/g)].at(-1)?.[1]);
    assert.equal(
        read,
        SECONDS * FPS,
        `ffmpeg reads nal3.mkv badly:\n${stderr}`
    );
    assert.doesNotMatch(stderr, /error|invalid|corrupt/i);
}

/** Some of the provider's films miss a piece of their file, zeros in its place (974216.mkv, from 8 MiB on). */
function dig(file, { from, to }) {
    const film = readFileSync(file);
    const [start, end] = [from, to].map((part) =>
        Math.round(part * film.length)
    );
    writeFileSync(file, film.fill(0, start, end));
}

/** ffmpeg marks each picture; some channels do not: each mark becomes a unit that nobody reads. */
function withoutMarks() {
    const mark = Buffer.from([0, 0, 0, 1, 9]);
    const nobodys = 24;
    let kept = Buffer.alloc(0);
    return new Transform({
        transform(chunk, _encoding, done) {
            const all = Buffer.concat([kept, chunk]);
            let at = all.indexOf(mark);
            for (; at >= 0; at = all.indexOf(mark, at + 1))
                all[at + mark.length - 1] = nobodys;
            // A mark may lie across two pieces.
            const whole = Math.max(0, all.length - mark.length + 1);
            kept = all.subarray(whole);
            done(null, all.subarray(0, whole));
        },
    });
}

/** Joined on its way: the one picture made to start from (an IDR) has gone by, and some channels never send another. */
const onItsWay = [
    ...['-bf', '2', '-x264-params', 'open-gop=1'],
    ...['-bsf:v', 'filter_units=remove_types=5'],
];

function serveChannel(res, { unmarked, joined }) {
    const channel = spawn(ffmpeg, [
        ...['-hide_banner', '-loglevel', 'error'],
        ...['-re', ...picture, '-re', ...sound, ...h264],
        ...(joined ? onItsWay : []),
        ...['-c:a', 'aac', '-f', 'mpegts', 'pipe:1'],
    ]);
    open.add(res);
    res.writeHead(200, { 'Content-Type': 'video/mp2t' });
    (unmarked ? channel.stdout.pipe(withoutMarks()) : channel.stdout).pipe(res);
    res.on('close', () => {
        open.delete(res);
        channel.kill('SIGKILL');
    });
}

/** As a provider does: whole, or from where it is asked. */
function serveFilm(req, res, { name, hushAt = 0 }) {
    const file = join(folder, name);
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
    const hush = Math.round(hushAt * size);
    if (from >= hush) return createReadStream(file, { start: from }).pipe(res);
    const before = { start: from, end: hush - 1 };
    createReadStream(file, before).pipe(res, { end: false });
    const after = setTimeout(
        () => createReadStream(file, { start: hush }).pipe(res),
        HUSH_MS
    );
    return res.on('close', () => clearTimeout(after));
}

const server = createServer((req, res) => {
    const name = req.url.slice(1);
    const known = CASES.find((one) => one.name === name);
    if (!known || cut) res.writeHead(404).end();
    else if (known.live) serveChannel(res, known);
    else serveFilm(req, res, known);
});

/** The last thing the screen said of itself (Trial.log), once a second. */
async function said() {
    const lines = await adb(
        ...['logcat', '-d', '-v', 'raw', '-s', 'DecoderTest:I']
    );
    const last = lines
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .at(-1);
    return last ? JSON.parse(last) : null;
}

const plays = (seen, { silent, by }) =>
    seen.shown >= 20 &&
    (silent || (seen.heard >= 20 && by.includes(seen.soundBy)));

async function check(one, port) {
    await adb('shell', 'am', 'force-stop', APP);
    await adb('logcat', '-c');
    const url = `http://127.0.0.1:${port}/${one.name}`;
    const started = await adb(
        ...['shell', 'am', 'start', '-W', '-n', SCREEN],
        ...['-d', url, '--es', 'title', one.name]
    );
    assert.match(started, /Status: ok/, started);
    return played(one);
}

/** What the screen says once the title plays; it throws when it does not. */
async function played(one) {
    let seen = null;
    for (let tries = 0; tries < 25; tries++) {
        await wait(1000);
        seen = await said();
        if (!seen) continue;
        // The screen says which picture is not read, whatever the chip makes of it (Fight Club, 3.49).
        if (one.unread && seen.unreadPicture === one.unread) return seen;
        const wrong = seen.error ?? seen.unreadPicture ?? seen.unreadSound;
        assert.ok(!wrong, `${wrong} ${JSON.stringify(seen)}`);
        if (plays(seen, one)) break;
    }
    assert.ok(seen && plays(seen, one), `not played: ${JSON.stringify(seen)}`);
    return seen;
}

/** What the screen says of itself once it is `right`; it throws when it never is. */
async function says(right, what) {
    let seen;
    for (let tries = 0; tries < 25; tries++) {
        await wait(1000);
        seen = await said();
        assert.ok(!seen?.error, JSON.stringify(seen));
        if (seen && right(seen)) return seen;
    }
    assert.fail(`${what}: ${JSON.stringify(seen)}`);
}

/** The film goes on after the hole, its picture too, and the hole is told: where, and how far it leads. */
async function checkHole({ seconds, hole }) {
    const reached = (position) =>
        says((seen) => seen.position >= position, 'never past the hole');
    const end = 1000 * hole.to * seconds;
    const before = await reached(end + 1000);
    const after = await reached(end + 5000);
    const drawn = after.shown - before.shown;
    assert.ok(drawn >= FPS, `${drawn} pictures after the hole`);
    const start = 1000 * hole.from * seconds;
    const told = after.skips.find(
        ({ kind, at, until }) =>
            ['LEAP', 'EMPTY'].includes(kind) &&
            Math.abs(at - start) <= 2500 &&
            until - at >= 5000
    );
    assert.ok(told, `the hole is not told: ${JSON.stringify(after.skips)}`);
    return after;
}

const network = ({ skips }) => skips.find(({ kind }) => kind === 'NETWORK');

/**
 * The network's wait is told where it was. The screen left then found again, the same line is there and the return is
 * no move (Dragon Ball Z, #406); the app closed, the screen opened without a film still tells it.
 */
async function checkHushed({ name }) {
    const waited = (seen) => network(seen) && seen.playing;
    const before = await says(waited, 'the network is not told');
    const { at, lasts } = network(before);
    assert.ok(at >= 500 && at <= 5000, `it waited at ${at} ms`);
    assert.ok(lasts >= 1000 && lasts <= HUSH_MS, `it waited ${lasts} ms`);
    await shoot('95 essai du lecteur, ce qui a sauté.png');

    await adb('shell', 'input', 'keyevent', 'SLEEP');
    await wait(1500);
    await adb('shell', 'input', 'keyevent', 'WAKEUP');
    await adb('shell', 'wm', 'dismiss-keyguard');
    const after = await says(
        ({ left, shown, playing }) =>
            left >= 1 && playing && shown > before.shown,
        'the return did not go on with the same trial'
    );
    assert.deepEqual(network(after), network(before));
    assert.equal(after.jumps, 0, 'a return is no move');
    assert.ok(after.skips.some(({ kind }) => kind === 'RETURN'));

    await adb('shell', 'input', 'keyevent', 'HOME');
    await wait(1500);
    await adb('shell', 'am', 'force-stop', APP);
    await adb('shell', 'am', 'start', '-W', '-n', SCREEN);
    const told = await onScreen('text="Avant');
    assert.ok(told.includes(name), told);
    assert.match(told, /réseau : \d,\d.s d’attente/, told);
    await shoot('96 essai du lecteur, les films d’avant.png');
    return after;
}

/** The phone's decoders. */
async function decoders() {
    const all = await adb('shell', 'ps', '-A', '-o', 'PID,NAME');
    const found = all
        .split('\n')
        .filter((line) => /swcodec|media\.c2|media\.codec/.test(line))
        .map((line) => line.trim().split(/\s+/)[0]);
    assert.ok(found.length, `no decoder of the phone in: ${all}`);
    return found;
}

/** The chip holds still for a while: its picture stayed, and the line says so, not the network. */
async function checkStill(seen) {
    const chip = await decoders();
    await adb('shell', 'kill', '-STOP', ...chip);
    try {
        await wait(1500);
    } finally {
        await adb('shell', 'kill', '-CONT', ...chip);
    }
    const stayed = ({ kind, lasts }) => kind === 'PICTURE' && lasts >= 1000;
    const after = await says(
        ({ skips }) => skips.some(stayed),
        'the picture that stayed is not told'
    );
    assert.ok(!network(after), JSON.stringify(after.skips));
    assert.ok(after.shown > seen.shown, 'no picture any more');
    return after;
}

/** Back closes the channel at once: the account may allow one stream at a time. */
async function checkBack() {
    assert.equal(open.size, 1, `${open.size} connections to one channel`);
    await adb('shell', 'input', 'keyevent', 'BACK');
    for (let tries = 0; tries < 20 && open.size; tries++) await wait(100);
    assert.equal(open.size, 0, 'the channel is still open 2 s after Back');
}

const setting = (name, value) =>
    adb('shell', 'settings', 'put', 'system', name, `${value}`);

/** Where each part of the screen is in the one around it, in dots, and whether it shows: Android's own list. */
async function parts() {
    const seen = await adb('shell', 'dumpsys', 'activity', SCREEN);
    const lines = seen.split('\n');
    const part = (name) => {
        const line = lines.find((one) => one.includes(`decodertest_${name}`));
        const found =
            /\{[0-9a-f]+ ([VIG]).*? (-?\d+),(-?\d+)-(-?\d+),(-?\d+)/.exec(line);
        assert.ok(found, `no ${name} read in: ${line ?? seen.slice(0, 2000)}`);
        const [left, top, right, bottom] = found.slice(2).map(Number);
        const box = { left, top, width: right - left, height: bottom - top };
        return { shown: found[1] === 'V', ...box };
    };
    return {
        picture: part('picture'),
        frame: part('frame'),
        buttons: part('buttons'),
        text: part('text'),
    };
}

/** What the screen shows once it is `right`; it throws when it never is. */
async function until(right, what, tries = 25) {
    let seen;
    for (let n = 0; n < tries; n++) {
        await wait(250);
        seen = await parts();
        if (await right(seen)) return seen;
    }
    assert.fail(`${what}: ${JSON.stringify(seen)}`);
}

/** Lying: the picture alone, on the whole screen but for the camera's hole. */
const alone = ({ frame, buttons, text }) =>
    frame.height === screen.short &&
    frame.width > 0.85 * screen.long &&
    !buttons.shown &&
    !text.shown;
const upright = ({ frame, buttons, text }) =>
    frame.width === screen.short &&
    frame.height < 0.4 * screen.long &&
    buttons.shown &&
    text.shown;

/** The whole picture, at its shape, as large as its frame lets it, in the middle. */
function whole({ picture: seen, frame }, { width, height }) {
    const shape = width / height;
    const wide = Math.min(frame.width, frame.height * shape);
    return (
        Math.abs(seen.width - wide) <= 1 &&
        Math.abs(seen.height - wide / shape) <= 1 &&
        Math.abs(2 * seen.left + seen.width - frame.width) <= 2
    );
}

/** `turn` lays the phone (1) or stands it up (0); it is upright again afterwards. */
async function turning(work) {
    const turn = (quarter) => setting('user_rotation', quarter);
    try {
        await setting('accelerometer_rotation', 0);
        return await work(turn);
    } finally {
        await turn(0);
        await setting('accelerometer_rotation', 1);
    }
}

const touch = (x, y) => adb('shell', 'input', 'tap', `${x}`, `${y}`);

/** Lying, then upright again; lying, a touch shows the buttons over the picture, which does not move. */
const checkTurned = ({ size }) =>
    turning(async (turn) => {
        const standing = (seen) => upright(seen) && whole(seen, size);
        const lying = (seen) => alone(seen) && whole(seen, size);
        const middle = [screen.long / 2, screen.short / 2];
        await turn(0);
        const before = await until(standing, 'upright');
        await turn(1);
        const large = await until(lying, 'lying');
        await shoot('93 essai du lecteur, couché.png');

        await touch(...middle);
        const touched = await until(({ buttons }) => buttons.shown, 'touched');
        assert.deepEqual(touched.picture, large.picture);
        await shoot('94 essai du lecteur, couché, touché.png');
        // « Pause », the first of the three: the button, not the picture under it.
        const row = screen.short - 0.4 * touched.buttons.height;
        await touch(screen.long / 6, row);
        const paused = async ({ buttons }) =>
            buttons.shown && (await said())?.playing === false;
        await until(paused, '« Pause », lying');
        // « + 30 s », the last: the pictures lost after a jump are told apart (3.55).
        const { position } = await said();
        await touch((5 * screen.long) / 6, row);
        const jumped = async () => {
            const now = await said();
            return now?.jumps === 1 && now.position >= position + 30_000;
        };
        await until(jumped, '« + 30 s », lying');
        await touch(...middle);
        await until(lying, 'touched again');

        await turn(0);
        const after = await until(standing, 'upright again');
        const widths = [before, large, after].map((one) => one.picture.width);
        assert.ok(widths[1] > widths[0], `too narrow when lying: ${widths}`);
        console.log(`SEEN the picture upright, lying, upright: ${widths}`);
    });

/** A channel cut while the phone lies: its last picture gives way to the words that say why. */
const checkCut = (port) =>
    turning(async (turn) => {
        await check(
            CASES.find((one) => one.name === 'live.ts'),
            port
        );
        // Asked before the channel shows, Android's own bar can put the phone back upright.
        await until(upright, 'a channel, upright');
        await turn(1);
        await until(alone, 'a channel, lying');
        cut = true;
        try {
            for (const res of open) res.destroy();
            // It asks the provider again for 15 s before it gives up.
            await until(
                async ({ text }) => text.shown && (await said())?.error,
                'the channel cut',
                80
            );
            const { cause } = await said();
            assert.match(
                cause,
                /^HttpDataSource\$InvalidResponseCodeException, .+404$/
            );
        } finally {
            cut = false;
        }
    });

/** When Android wrote the last line that says `what`, in seconds. */
async function written(buffer, tag, what) {
    const lines = await adb(
        ...['logcat', '-d', '-b', buffer, '-v', 'epoch', '-s', tag]
    );
    const last = lines
        .split('\n')
        .filter((line) => line.includes(what))
        .at(-1);
    assert.ok(last, `« ${what} » never written: ${lines.slice(-1000)}`);
    return Number(/^\s*(\d+\.\d+)/.exec(last)?.[1]);
}

/**
 * Back while the phone's decoders hold still: Media3 waits 500 ms for them, then says so while it closes. The
 * screen answered, its player gone, and the whole app stopped a second later (3.46).
 */
async function checkSlowDecoder(port) {
    const running = () => adb('shell', 'pidof', APP).catch(() => 'nothing');
    await check(
        CASES.find(({ size }) => size),
        port
    );
    const before = await running();
    const chip = await decoders();
    await adb('shell', 'kill', '-STOP', ...chip);
    try {
        await adb('shell', 'input', 'keyevent', 'BACK');
        await wait(3000);
    } finally {
        await adb('shell', 'kill', '-CONT', ...chip);
    }
    assert.equal(await running(), before, 'the app stopped after Back');
    const closing = await written('main', 'ExoPlayerImpl', 'Release ');
    const left = await written('events', 'wm_on_paused_called', SCREEN_NAME);
    const seconds = left - closing;
    assert.ok(seconds >= 0.5, `the decoder closed at once: ${seconds} s`);
    return { seconds };
}

/** Android read our shortcut: a long press on the icon shows it. */
async function checkShortcut() {
    const known = await adb(
        ...['shell', 'cmd', 'shortcut', 'get-shortcuts', '--user', '0', APP]
    );
    assert.match(known, /id=player_trial\b/, known);
}

/** The part of the screen that has it. uiautomator reads a still screen only, and writes nothing otherwise: asked again. */
async function onScreen(what) {
    const file = '/sdcard/decodertest.xml';
    let seen = '';
    let node;
    for (let tries = 0; tries < 10 && !node; tries++) {
        if (tries) await wait(500);
        seen = await adb(
            'shell',
            `rm -f ${file}; uiautomator dump --compressed ${file} 2>&1; cat ${file} 2>&1`
        ).catch((error) => error.message);
        node = (seen.match(/<node\b[^>]+>/g) ?? []).find((one) =>
            one.includes(what)
        );
    }
    assert.ok(node, `« ${what} » is not on the screen: ${seen}`);
    return node;
}

async function tap(label) {
    const node = await onScreen(`text="${label}"`);
    const bounds = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
    const [, left, top, right, bottom] = bounds.map(Number);
    await adb(
        ...['shell', 'input', 'tap'],
        ...[`${(left + right) / 2}`, `${(top + bottom) / 2}`]
    );
}

/** Aurora's page, reached anew each time: the app may have made another one. */
async function inPage(work, given) {
    const phones = await _android.devices({ omitDriverInstall: true });
    const phone = phones.find((one) => one.serial() === serial);
    try {
        const page = await (await phone.webView({ pkg: APP })).page();
        await page.waitForLoadState('domcontentloaded');
        return await page.evaluate(work, given);
    } finally {
        await phone.close();
    }
}

/** What the app and its page take, in KB, and why Android ended any of them. */
async function state() {
    const read = (command) => adb('shell', command).catch(() => '');
    return [
        await read(
            "ps -A -o RSS,NAME | grep -E 'aurora.app|sandboxed' || true"
        ),
        await read(
            `dumpsys activity exit-info ${APP} | grep -E 'timestamp=|reason=' | head -n 8 || true`
        ),
        await read('logcat -d -s TvShell | tail -n 8'),
    ].join('\n');
}

/**
 * By hand: a link copied in Aurora's page, the screen opened by the icon's shortcut, without a film, then Back
 * and Aurora again. Its page is the same one: made again, it would read the provider's lists again (3.39).
 */
async function checkCopied(port) {
    const [film] = CASES;
    // As the home screen opens the app, and as Android opens a shortcut: home, then a task of its own, emptied.
    const icon = [
        ...['-a', 'android.intent.action.MAIN', '-f', '0x10200000'],
        ...['-c', 'android.intent.category.LAUNCHER', '-n', PAGE],
    ];
    const shortcut = [
        ...['-a', 'android.intent.action.VIEW', '-f', '0x1000C000'],
        ...['-n', SCREEN],
    ];
    await adb('shell', 'am', 'force-stop', APP);
    await adb('logcat', '-c');
    await adb('shell', 'am', 'start', '-W', ...icon);
    const before = await inPage((link) => {
        const field = document.createElement('textarea');
        field.value = link;
        document.body.append(field);
        field.select();
        const copied = document.execCommand('copy');
        field.remove();
        return { copied, made: performance.timeOrigin };
    }, `http://127.0.0.1:${port}/${film.name}`);
    assert.ok(before.copied, 'the page could not copy the link');

    await adb('shell', 'input', 'keyevent', 'HOME');
    await wait(1500);
    await adb('shell', 'am', 'start', '-W', ...shortcut);
    await wait(1500);
    await shoot('91 essai du lecteur, sans film.png');
    await tap('Lire le lien copié');
    const seen = await played(film);
    console.log(`SEEN while it plays\n${await state()}`);

    await adb('shell', 'input', 'keyevent', 'BACK');
    await wait(1500);
    await adb('shell', 'am', 'start', '-W', ...icon);
    const made = await inPage(() => performance.timeOrigin);
    if (made !== before.made)
        assert.fail(`Aurora made its page again:\n${await state()}`);
    return seen;
}

async function shoot(name) {
    if (!process.env.SHOTS) return;
    const { stdout } = await run(
        adbPath,
        ['-s', serial, 'exec-out', 'screencap', '-p'],
        { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }
    );
    writeFileSync(join(process.env.SHOTS, name), stdout);
}

/** A phone sold with Android 17 (its maker's part is from April 2026). */
const BORN_WITH_17 = 202604;
/**
 * To an app made for Android 17, a phone sold with it gives a new shared memory, and the simulated one forbids that
 * memory to its own decoder (« avc: denied … tclass=memfd_file », its `mediacodec`): no film plays. The A55 was sold
 * with Android 14 and keeps the older memory, which Google leaves open there (system/sepolicy, private/compat). So that
 * simulated phone alone has its security off, while these films play.
 */
async function lowerSecurity() {
    const maker = Number(await adb('shell', 'getprop', 'ro.vendor.api_level'));
    if (maker < BORN_WITH_17) return false;
    await adb('shell', 'setenforce', '0');
    console.log(`SEEN security ${await adb('shell', 'getenforce')}, ${maker}`);
    return true;
}

let failed = 0;
let port;
let lowered = false;
try {
    await makeFilms();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    // Root restarts adb on the phone, which forgets every `reverse`.
    await adb('root');
    await wait(1500);
    await adb('wait-for-device');
    lowered = await lowerSecurity();
    port = await adb('reverse', 'tcp:0', `tcp:${server.address().port}`);
    // Otherwise Android explains the whole screen, over the picture, the first time.
    await adb(
        ...['shell', 'settings', 'put', 'secure'],
        ...['immersive_mode_confirmations', 'confirmed']
    );
    const [short, long] = /(\d+)x(\d+)/
        .exec(await adb('shell', 'wm', 'size'))
        .slice(1)
        .map(Number)
        .sort((a, b) => a - b);
    screen = { short, long };
    const checks = CASES.map((one) => [
        one.name,
        async () => {
            const seen = await check(one, port);
            if (one === STILL) {
                await shoot('90 essai du lecteur.png');
                return checkStill(seen);
            }
            if (one === HUSHED) return checkHushed(one);
            if (one.size) await checkTurned(one);
            if (one.live) await checkBack();
            if (one.hole) return checkHole(one);
            return seen;
        },
    ]);
    checks.push(['a channel cut, the phone lying', () => checkCut(port)]);
    checks.push(['a decoder slow to close', () => checkSlowDecoder(port)]);
    checks.push(['the shortcut of the icon', checkShortcut]);
    checks.push(['a link copied in the page', () => checkCopied(port)]);
    for (const [name, one] of checks) {
        try {
            const seen = await one();
            console.log(`PASS ${name} ${JSON.stringify(seen ?? '')}`);
        } catch (error) {
            failed++;
            const crash = await adb(
                ...['logcat', '-d', '-t', '40', '-s', 'AndroidRuntime:E']
            ).catch(() => '');
            console.log(`FAIL ${name}: ${error.message}\n${crash}`);
        }
    }
} finally {
    if (lowered) await adb('shell', 'setenforce', '1').catch(() => undefined);
    await adb('shell', 'am', 'force-stop', APP).catch(() => undefined);
    if (port)
        await adb('reverse', '--remove', `tcp:${port}`).catch(() => undefined);
    server.closeAllConnections();
    server.close();
    rmSync(folder, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
