/** The player's trial on a simulated phone: each sound the phone lacks, the 3-byte lengths, a live channel,
 * the phone turned, the shortcut of the icon, a link copied from the page.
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
const SCREEN = `${APP}/fr.aurora.telephone.decodertest.DecoderTestActivity`;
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
const drawn = ({ width, height }) => [
    ...['-f', 'lavfi', '-i', `testsrc2=s=${width}x${height}:r=${FPS}`],
];
const picture = drawn(SIZE);
const sound = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'];
const h264 = [
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
    ...['-profile:v', 'main', '-bf', '0', '-g', `${FPS}`],
];
const quiet = ['-hide_banner', '-loglevel', 'error', '-y'];

/** `by`: who may read the sound. No Android of the simulated phone reads DTS or TrueHD, nor does the A55. */
const CASES = [
    { name: 'ac3.mkv', codec: ['ac3'], by: ['PHONE', 'OURS'] },
    { name: 'eac3.mkv', codec: ['eac3'], by: ['PHONE', 'OURS'], size: WIDE },
    { name: 'dts.mkv', codec: ['dca', '-strict', '-2'], by: ['OURS'] },
    { name: 'truehd.mkv', codec: ['truehd', '-strict', '-2'], by: ['OURS'] },
    { name: 'nal3.mkv', silent: true },
    { name: 'live.ts', live: true, by: ['PHONE'] },
    { name: 'live-unmarked.ts', live: true, unmarked: true, by: ['PHONE'] },
];

const folder = mkdtempSync(join(tmpdir(), 'decodertest-'));
/** The live channel's connections still open. */
const open = new Set();

async function makeFilms() {
    const length = ['-t', `${SECONDS}`];
    for (const { name, codec, size } of CASES.filter((one) => one.codec)) {
        await run(ffmpeg, [
            ...[...quiet, ...drawn(size ?? SIZE), ...sound, ...h264],
            ...['-c:a', ...codec, '-ac', '2', '-ar', '48000'],
            ...[...length, join(folder, name)],
        ]);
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

function serveChannel(res, { unmarked }) {
    const channel = spawn(ffmpeg, [
        ...['-hide_banner', '-loglevel', 'error'],
        ...['-re', ...picture, '-re', ...sound, ...h264],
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
function serveFilm(req, res, name) {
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
    createReadStream(file, { start: from }).pipe(res);
}

const server = createServer((req, res) => {
    const name = req.url.slice(1);
    const known = CASES.find((one) => one.name === name);
    if (!known) res.writeHead(404).end();
    else if (known.live) serveChannel(res, known);
    else serveFilm(req, res, name);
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
        const wrong = seen.error ?? seen.unreadPicture ?? seen.unreadSound;
        assert.ok(!wrong, `${wrong} ${JSON.stringify(seen)}`);
        if (plays(seen, one)) break;
    }
    assert.ok(seen && plays(seen, one), `not played: ${JSON.stringify(seen)}`);
    return seen;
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

/** Where the picture is in its frame, in dots: Android's own list of what the screen holds. */
async function pictureBox() {
    const seen = await adb('shell', 'dumpsys', 'activity', SCREEN);
    const lines = seen.split('\n');
    const at = lines.findIndex((line) => line.includes('decodertest_picture'));
    assert.ok(
        at > 0,
        `the picture is not on the screen: ${seen.slice(0, 2000)}`
    );
    const box = (line) => {
        const found = / (-?\d+),(-?\d+)-(-?\d+),(-?\d+)/.exec(line);
        assert.ok(found, `no place read in: ${line}`);
        const [left, top, right, bottom] = found.slice(1).map(Number);
        return { left, width: right - left, height: bottom - top };
    };
    return { ...box(lines[at]), frame: box(lines[at - 1]) };
}

/** Lying, then upright again: the whole picture each time, at its shape, as large as its frame lets it. */
async function checkTurned({ size }) {
    const shape = size.width / size.height;
    const widths = [];
    try {
        await setting('accelerometer_rotation', 0);
        for (const quarter of [0, 1, 0]) {
            await setting('user_rotation', quarter);
            let seen;
            let whole = false;
            for (let tries = 0; tries < 20 && !whole; tries++) {
                await wait(250);
                seen = await pictureBox();
                const { frame } = seen;
                const lying = frame.width > 2.5 * frame.height;
                const width = Math.min(frame.width, frame.height * shape);
                whole =
                    lying === (quarter === 1) &&
                    Math.abs(seen.width - width) <= 1 &&
                    Math.abs(seen.height - width / shape) <= 1 &&
                    Math.abs(2 * seen.left + seen.width - frame.width) <= 2;
            }
            assert.ok(whole, `quarter ${quarter}: ${JSON.stringify(seen)}`);
            widths.push(seen.width);
        }
    } finally {
        await setting('user_rotation', 0);
        await setting('accelerometer_rotation', 1);
    }
    assert.ok(widths[1] > widths[0], `never too wide upright: ${widths}`);
    console.log(`SEEN the picture upright, lying, upright: ${widths}`);
}

/** Android read our shortcut: a long press on the icon shows it. */
async function checkShortcut() {
    const known = await adb(
        ...['shell', 'cmd', 'shortcut', 'get-shortcuts', '--user', '0', APP]
    );
    assert.match(known, /id=player_trial\b/, known);
}

/** uiautomator reads a still screen only, and writes nothing otherwise: asked again. */
async function tap(label) {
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
            one.includes(`text="${label}"`)
        );
    }
    assert.ok(node, `« ${label} » is not on the screen: ${seen}`);
    const bounds = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
    const [, left, top, right, bottom] = bounds.map(Number);
    await adb(
        ...['shell', 'input', 'tap'],
        ...[`${(left + right) / 2}`, `${(top + bottom) / 2}`]
    );
}

/** By hand: a link copied in Aurora's page, then the screen opened without a film. */
async function checkCopied(port) {
    const [film] = CASES;
    await adb('shell', 'am', 'force-stop', APP);
    await adb('logcat', '-c');
    await adb('shell', 'am', 'start', '-W', '-n', PAGE);
    const phones = await _android.devices({ omitDriverInstall: true });
    const phone = phones.find((one) => one.serial() === serial);
    try {
        const page = await (await phone.webView({ pkg: APP })).page();
        await page.waitForLoadState('domcontentloaded');
        const copied = await page.evaluate((link) => {
            const field = document.createElement('textarea');
            field.value = link;
            document.body.append(field);
            field.select();
            const done = document.execCommand('copy');
            field.remove();
            return done;
        }, `http://127.0.0.1:${port}/${film.name}`);
        assert.ok(copied, 'the page could not copy the link');
    } finally {
        await phone.close();
    }
    await adb('shell', 'am', 'start', '-W', '-n', SCREEN);
    await wait(1500);
    await shoot('91 essai du lecteur, sans film.png');
    await tap('Lire le lien copié');
    return played(film);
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

let failed = 0;
let port;
try {
    await makeFilms();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    // Root restarts adb on the phone, which forgets every `reverse`.
    await adb('root');
    await wait(1500);
    await adb('wait-for-device');
    port = await adb('reverse', 'tcp:0', `tcp:${server.address().port}`);
    const checks = CASES.map((one) => [
        one.name,
        async () => {
            const seen = await check(one, port);
            if (one.name === 'dts.mkv') await shoot('90 essai du lecteur.png');
            if (one.size) await checkTurned(one);
            if (one.live) await checkBack();
            return seen;
        },
    ]);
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
    await adb('shell', 'am', 'force-stop', APP).catch(() => {});
    if (port) await adb('reverse', '--remove', `tcp:${port}`).catch(() => {});
    server.closeAllConnections();
    server.close();
    rmSync(folder, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
