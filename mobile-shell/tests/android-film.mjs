/** Films played by Android under the page (FilmPlayer.java, PhoneFilm.java; the page's half: phone-video.ts), on a
 * simulated phone: what the page is told, the picture seen through it, a jump, the sounds and the subtitles, a film
 * the phone cannot read, a film cut that nobody asks for again, one dropped as it opens that Android asks for again, one
 * left while its provider is silent, a sound nobody reads, one that goes from mono to stereo, a film in pieces, a provider
 * that wants its own headers (4.22), a film locked by a key (4.23),
 * the phone that leaves its Wi-Fi, the app hidden, then for long. Then from its own page in the app: the big player, a call, the full screen, its subtitles and its picture
 * format, the small player, still then dragged (4.26), Android's small window, and the page that draws nothing once its
 * buttons are gone. Last, a channel whose sound no page plays: given to Android, it comes back by itself once cut, or out
 * of a tunnel (4.24), and the programme on air is watched again from its start (6.5), on a phone once linked to a PC,
 * which is asked for nothing (4.51). Then a programme kept on the phone, played without internet (6.5). Takes up to 750 s.
 * In between, the light of its picture on a phone saving its battery.
 * Requires the installed app, a phone that gives root (a google_apis image) and ffmpeg-static.
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-film.mjs emulator-5554
 * SHOTS=/a/folder keeps an image of the screen.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import {
    copyFileSync,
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
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { deflateSync } from 'node:zlib';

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
/** From Android 17, this computer is on the phone's local network, which only the trial app may ask for
 * (android/app/src/trial): the film taken out of the Wi-Fi comes from there. Ours never does. */
const localNetwork = async (verb) =>
    Number(await adb('shell', 'getprop', 'ro.build.version.sdk')) >= 37 &&
    adb(
        ...['shell', 'pm', verb, APP],
        'android.permission.ACCESS_LOCAL_NETWORK'
    );
/** A phone sold with Android 17 forbids an app made for it the memory of its own decoder: see android-decodertest.mjs. */
async function lowerSecurity() {
    const maker = Number(await adb('shell', 'getprop', 'ro.vendor.api_level'));
    if (maker < 202604) return false;
    await adb('shell', 'setenforce', '0');
    console.log(`SEEN security ${await adb('shell', 'getenforce')}, ${maker}`);
    return true;
}

const SECONDS = 30;
/** The one of the app's own pages: long enough for all that is done there. */
const LONG_SECONDS = 240;
/** Where the first film opens. Media3 reads it from there: its subtitles begin after, or it would never meet them. */
const OPENED = 4;
const BEGUN = 6;
const folder = mkdtempSync(join(tmpdir(), 'film-'));
/** Four seconds in pieces behind a DASH list, as they are and locked (ClearKey), and their key: the page's own trial has them. */
const DASH = fileURLToPath(
    new URL('../../apps/web-e2e/src/fixtures/dash/', import.meta.url)
);
const KEYS = {
    '00112233445566778899aabbccddeeff': 'ffeeddccbbaa99887766554433221100',
};
/** Every request the provider received, by its film, and its headers; and its connections still open. */
const asked = [];
const heads = [];
const open = new Set();
/** The addresses a film was sent on to, each good once, as at many providers; and whether it hangs up on who asks. */
const tickets = new Set();
let hangsUp = false;
/** Where a film was asked for in its middle, and how many of those it still hangs up on: its start and its end come. */
const places = [];
let drops = 0;
/** The channel's connections still open, the most at once, and who asked: for its list, the page, Android, or for the account. */
const channels = new Set();
let most = 0;
const calls = [];
/** The phone is in a tunnel: what is asked is noted, never answered. */
let tunnel = false;
/** Whether the provider says how long a programme watched again is. Most say nothing: it comes as it plays. */
let saysLength = false;
/** The PC this phone was linked to: its base still has its name, and nothing more is asked of it. */
const PC = 'synthetic-pc';
const BASE = `iptvnator-server:${PC}`;
const LINK = 'iptvnator:source-server';
const askedOfPc = [];

/** A line up to the end of a film, one in its last second only, and in between, one a second. */
const LINE = 'Bonjour';
const LAST = 'Fin';
const MANY = [22, 23, 24, 25, 26, 27];
const srt = (...lines) =>
    lines
        .map(([text, ...times], i) => {
            const [from, to] = times.map((seconds) =>
                new Date(seconds * 1000).toISOString().slice(11, 19)
            );
            return `${i + 1}\n${from},000 --> ${to},000\n${text}\n`;
        })
        .join('\n');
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
/** Black above and below in the film's own picture, in lines of its 180: what « enlarged » cuts. */
const BARS = 24;
const barred = [
    ...['-f', 'lavfi', '-i'],
    `testsrc2=s=320x${180 - 2 * BARS}:r=25,pad=320:180:0:${BARS}`,
];
const tone = (hertz) => [
    ...['-f', 'lavfi', '-i', `sine=frequency=${hertz}:sample_rate=48000`],
];
const h264 = [
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
    ...['-profile:v', 'main', '-bf', '0', '-g', '25'],
];
const tenBits = ['-pix_fmt', 'yuv420p10le', '-profile:v', 'high10'];

/**
 * The same film, its subtitles squeezed by zlib, as mkvmerge does of a disc's: ffmpeg reads them, and never writes them.
 * The pictures say how; the words leave it out, which means zlib too (Media3 unsqueezes a picture by itself, said or
 * not). Its places have moved: what told them goes.
 */
const element = (id, ...content) => {
    const bytes = Buffer.concat(content);
    const size = Buffer.alloc(8);
    size.writeUIntBE(bytes.length, 2, 6);
    size[0] = 1;
    return Buffer.concat([Buffer.from(id, 'hex'), size, bytes]);
};
const encoding = (...how) =>
    element('6d80', element('6240', element('5034', ...how)));
const [WORDS, PICTURES] = [4, 5];
const SQUEEZED = {
    [WORDS]: encoding(),
    [PICTURES]: encoding(element('4254', Buffer.from([0]))),
};
/** Matroska's own names: what is looked into (its segment, tracks, clusters, groups), then its places and checksums. */
const INSIDE = ['18538067', '1654ae6b', '1f43b675', 'a0'];
const PLACES = ['114d9b74', '1c53bb6b', 'ec', 'bf'];
function squeeze(bytes) {
    const out = [];
    for (let at = 0; at < bytes.length;) {
        const from = at + Math.clz32(bytes[at]) - 23;
        const start = from + Math.clz32(bytes[from]) - 23;
        let size = bytes[from] & (0xff >> (start - from));
        for (const byte of bytes.subarray(from + 1, start))
            size = size * 256 + byte;
        const id = bytes.toString('hex', at, from);
        const content = bytes.subarray(start, start + size);
        const track = content[content.indexOf('d781', 0, 'hex') + 2];
        at = start + size;
        if (PLACES.includes(id)) continue;
        if (INSIDE.includes(id)) out.push(element(id, squeeze(content)));
        else if (id === 'ae' && SQUEEZED[track])
            out.push(element(id, content, SQUEEZED[track]));
        else if (['a1', 'a3'].includes(id) && SQUEEZED[content[0] & 0x7f])
            // Its track, its time and its flags stay as they are.
            out.push(
                element(
                    id,
                    content.subarray(0, 4),
                    deflateSync(content.subarray(4))
                )
            );
        else out.push(element(id, content));
    }
    return Buffer.concat(out);
}

/** Two sounds no Android reads (DTS), English then French; a French subtitle, and an English one that is pictures. */
async function makeFilms() {
    const films = { film: [BEGUN, SECONDS], long: [0, LONG_SECONDS] };
    for (const [name, [begun, seconds]] of Object.entries(films)) {
        const lines = join(folder, `${name}.srt`);
        const pictures = join(folder, `${name}.sup`);
        const said = [[LINE, begun, seconds]];
        if (name === 'film') {
            for (const at of MANY) said.push([`${at} s`, at, at + 1]);
            said.push([LAST, seconds - 1, seconds]);
        }
        writeFileSync(lines, srt(...said));
        writeFileSync(pictures, band(begun, seconds - 1));
        await run(ffmpeg, [
            // Its pictures where they are: ffmpeg would bring the first one back to 0.
            ...[...quiet, '-copyts', ...(name === 'film' ? barred : picture)],
            ...[...tone(440), ...tone(660)],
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
    writeFileSync(
        join(folder, 'squeezed.mkv'),
        squeeze(readFileSync(join(folder, 'film.mkv')))
    );
    await run(ffmpeg, [
        ...[...quiet, ...picture, ...tone(440), ...h264, ...tenBits],
        ...['-c:a', 'ac3', '-t', '5', join(folder, 'tenbits.mkv')],
    ]);
    await run(ffmpeg, [
        ...[...quiet, ...picture, ...tone(440), '-c:v', 'mpeg4'],
        ...['-c:a', 'mp2', '-t', '10', join(folder, 'old.mkv')],
    ]);
    await run(ffmpeg, [
        ...[...quiet, ...picture, ...tone(440), ...h264, '-c:a', 'aac'],
        ...['-t', '12', '-f', 'hls', '-hls_time', '4'],
        ...['-hls_playlist_type', 'vod', '-hls_segment_filename'],
        ...[join(folder, 'pieces%d.ts'), join(folder, 'pieces.m3u8')],
    ]);
    await run(ffmpeg, [
        ...[...quiet, ...picture, ...tone(440), ...h264, '-c:a', 'ac3'],
        ...['-t', `${LONG_SECONDS}`, '-f', 'mpegts'],
        join(folder, 'channel.ts'),
    ]);
    for (const name of ['clear', 'clearkey'])
        for (const part of ['.mpd', '-video.mp4', '-audio.mp4'])
            copyFileSync(join(DASH, name + part), join(folder, name + part));
    // Many lists only say which key opens it, without the box in which a key is asked for.
    const box =
        /<ContentProtection schemeIdUri="urn:uuid:[^]*?<\/ContentProtection>\s*/g;
    const list = readFileSync(join(DASH, 'clearkey.mpd'), 'utf8');
    assert.equal(list.match(box)?.length, 2, 'the boxes of clearkey.mpd');
    writeFileSync(join(folder, 'bare.mpd'), list.replace(box, ''));
}

/** Mono, stereo, then mono again, each for as long: an advert between two programmes. Its pieces follow each other as one. */
const VOICES = { aac: 'aac', mp3: 'libmp3lame' };
const EACH = 5;
async function makeVoices() {
    for (const [name, codec] of Object.entries(VOICES)) {
        const parts = [];
        for (const [i, voices] of [1, 2, 1].entries()) {
            const part = join(folder, `${name}-${i}.ts`);
            await run(ffmpeg, [
                ...[...quiet, ...picture, ...tone(440), ...h264],
                ...['-c:a', codec, '-ac', `${voices}`, '-t', `${EACH}`],
                ...['-output_ts_offset', `${i * EACH}`, '-f', 'mpegts', part],
            ]);
            parts.push(readFileSync(part));
        }
        const whole = Buffer.concat(parts);
        // Each packet of 188 bytes is counted, by its kind: the count goes on from a piece to the next.
        const counts = new Map();
        for (let at = 0; at < whole.length; at += 188) {
            const kind = whole.readUInt16BE(at + 1) & 0x1fff;
            const carries = (whole[at + 3] >> 4) & 1;
            const count = (counts.get(kind) ?? -1) + carries;
            counts.set(kind, count);
            whole[at + 3] = (whole[at + 3] & 0xf0) | (count & 15);
        }
        writeFileSync(join(folder, `${name}.ts`), whole);
    }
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
    const who = req.headers['sec-fetch-dest'] ? 'page' : 'android';
    const again = pathname.startsWith('/timeshift/');
    // A programme's ranges are told apart, below.
    calls.push(again ? `${who}, again` : who + byRange);
    channels.add(res);
    most = Math.max(most, channels.size);
    if (again && saysLength) {
        res.on('close', () => channels.delete(res));
        const from = Number(
            /^bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0
        );
        const last = bytes.length - 1;
        res.writeHead(req.headers.range ? 206 : 200, {
            ...{ ...head, 'Content-Type': 'video/mp2t' },
            ...{ 'Content-Length': bytes.length - from },
            ...{ 'Accept-Ranges': 'bytes' },
            ...(req.headers.range && {
                'Content-Range': `bytes ${from}-${last}/${bytes.length}`,
            }),
        });
        return res.end(bytes.subarray(from));
    }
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
    ...{ tv_archive: 1, direct_source: '', tv_archive_duration: 3 },
};
/** What is on it, for an hour, since half an hour. */
const PROGRAMME = 'Synthetic programme';
/** The hour before it: over, and its provider keeps it. */
const EARLIER = 'Earlier programme';
const PROGRAMME_SECONDS = 3600;
const onAirSince = Math.floor(Date.now() / 1000) - PROGRAMME_SECONDS / 2;
function onAir(title = PROGRAMME, since = onAirSince) {
    const base64 = (text) => Buffer.from(text).toString('base64');
    const [start, end] = [0, PROGRAMME_SECONDS].map((at) => since + at);
    const clock = (seconds) =>
        new Date(seconds * 1000).toISOString().slice(0, 19).replace('T', ' ');
    return {
        ...{ id: String(start), epg_id: '1', title: base64(title), lang: 'en' },
        ...{ start: clock(start), end: clock(end), description: '' },
        ...{ channel_id: '', start_timestamp: String(start) },
        stop_timestamp: String(end),
    };
}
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
        case 'get_live_categories':
            return [{ category_id: '101', category_name: 'TV', parent_id: 0 }];
        case 'get_live_streams':
            return [CHANNEL];
        case 'get_short_epg':
            return { epg_listings: [onAir()] };
        case 'get_simple_data_table':
            return {
                epg_listings: [
                    onAir(EARLIER, onAirSince - PROGRAMME_SECONDS),
                    onAir(),
                ],
            };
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
 * never answers; `whole.mkv` is the same film, sent from its start whatever is asked.
 */
const SERVED =
    /^((film|long|tenbits|old|squeezed|whole|cut|mute)\.mkv|(aac|mp3)\.ts|pieces\d*\.(ts|m3u8)|(clear|clearkey|bare)\.mpd|clear(key)?-(video|audio)\.mp4)$/;
const KINDS = {
    ...{ mkv: 'video/x-matroska', ts: 'video/mp2t' },
    ...{ mpd: 'application/dash+xml', mp4: 'video/mp4' },
    m3u8: 'application/vnd.apple.mpegurl',
};
/** What « guarded/ » wants with each request (4.22), as a channel's list says it: no page can send it. */
const WANTED = {
    'User-Agent': 'AuroraBox/1.0',
    Referer: 'http://tv.test/watch',
    Origin: 'http://tv.test',
};
/** What was asked under it, and which of the three came with each. */
const guarded = [];
/**
 * One of them missing, it is refused. `list` and `locked` (4.23) are lists of a film in pieces, which their address does
 * not say; `door` sends on to another server, where a browser says « null » for its « Origin ». The file to send; null:
 * answered already.
 */
function guard(req, res, name) {
    const came = Object.keys(WANTED).filter(
        (one) => req.headers[one.toLowerCase()] === WANTED[one]
    );
    guarded.push([name, came.join()]);
    const [, moved] = /^moved\/(.+)$/.exec(name) ?? [];
    const enough = moved ? ['User-Agent', 'Referer'] : Object.keys(WANTED);
    if (!enough.every((one) => came.includes(one))) {
        res.writeHead(403).end();
        return null;
    }
    if (name === 'door') {
        const Location = `http://localhost:${port}/guarded/moved/film.mkv`;
        res.writeHead(302, { Location }).end();
        return null;
    }
    const lists = { list: 'pieces.m3u8', locked: 'clearkey.mpd' };
    return lists[name] ?? moved ?? name;
}
const server = createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://provider');
    if (pathname.startsWith('/pc/')) {
        askedOfPc.push(pathname);
        res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }).end();
        return;
    }
    if (/^\/(live|timeshift)\//.test(pathname)) return sendChannel(req, res);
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
    let name = pathname.startsWith('/movie/') ? 'long.mkv' : pathname.slice(1);
    if (name.startsWith('guarded/')) {
        name = guard(req, res, name.slice('guarded/'.length));
        if (name === null) return;
    }
    if (name === 'ticket/cut.mkv') {
        if (hangsUp) {
            // Before its ticket: on a connection already used, Android asks again by itself, and would find it spent.
            heads.push(req.headers);
            req.socket.destroy();
            return;
        }
        const good = `${performance.now()}`;
        tickets.add(good);
        res.writeHead(302, { Location: `/cut.mkv?ticket=${good}` }).end();
        return;
    }
    const ticket = searchParams.get('ticket');
    if (!SERVED.test(name) || (ticket && !tickets.delete(ticket))) {
        res.writeHead(404).end();
        return;
    }
    asked.push(name);
    heads.push(req.headers);
    open.add(res);
    res.on('close', () => open.delete(res));
    if (name === 'mute.mkv') return;
    const same = ['cut.mkv', 'whole.mkv'].includes(name);
    const file = join(folder, same ? 'film.mkv' : name);
    const range = name === 'whole.mkv' ? undefined : req.headers.range;
    const { size } = statSync(file);
    const [, begins, ends] = /^bytes=(\d+)-(\d*)/.exec(range ?? '') ?? [];
    const from = Number(begins ?? 0);
    // Behind a DASH list, a piece is a part of a file, asked for up to its end.
    const to = Math.min(Number(ends || size), size - 1);
    // On a connection already used, Android asks again by itself: they could not be counted.
    if (drops) res.shouldKeepAlive = false;
    if (from > size * 0.2 && from < size * 0.9) {
        places.push(from);
        if (drops) {
            drops--;
            req.socket.destroy();
            return;
        }
    }
    res.writeHead(range ? 206 : 200, {
        'Content-Type': KINDS[name.split('.').pop()],
        'Content-Length': to + 1 - from,
        ...(range && {
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${from}-${to}/${size}`,
        }),
    });
    const half = Math.round(size / 2);
    if (name === 'cut.mkv' && from < half)
        res.write(readFileSync(file).subarray(from, half));
    else createReadStream(file, { start: from, end: to }).pipe(res);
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
/** For the page to say whose fault a stutter is. */
const weigh = (name) => statSync(join(folder, name)).size;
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
    assert.equal(seen.bytes, weigh('film.mkv'), 'what it weighs');
    // Its sound is read, its picture is the video chip's: nothing to say of them.
    assert.deepEqual([seen.unheard, seen.onProcessor], [null, false]);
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

/** The photo in which the page finds the bars of a film it does not show itself: of the film alone, all of it. */
async function checkPhoto() {
    const seen = await page.evaluate(async () => {
        const from = performance.now();
        const still = await window.AuroraPhone.photograph();
        const after = Math.round(performance.now() - from);
        if (!still) return { after };
        const { data, width, height } = still;
        const lit = Array.from({ length: height }, (_, y) => {
            const line = data.subarray(y * width * 4, (y + 1) * width * 4);
            return line.filter((light) => light > 24).length > line.length / 4;
        });
        const bars = [lit.indexOf(true), lit.reverse().indexOf(true)];
        return { after, bars: bars.map((lines) => lines / height) };
    });
    const right = (bar) => Math.abs(bar - BARS / 180) < 0.01;
    assert.ok(seen.bars?.every(right), `its bars: ${JSON.stringify(seen)}`);
    return seen;
}

const setting = (...what) => adb('shell', 'settings', ...what);
/** Android refuses it plugged in, and learns a moment late that it is not. */
async function saver(on) {
    for (let tries = 0; tries < 25; tries++) {
        await adb('shell', 'cmd', 'power', 'set-mode', on ? '1' : '0');
        const mode = await setting('get', 'global', 'low_power');
        if ((mode === '1') === on) return;
        await wait(200);
    }
    assert.fail(`Android keeps its battery saver ${on ? 'off' : 'on'}`);
}
const SCREEN = ['system', 'screen_off_timeout'];
let screenOff;
/** Saving its battery, off its charger: that alone kept its screen on. */
async function unplug() {
    screenOff = await setting('get', ...SCREEN);
    await setting('put', ...SCREEN, '1800000');
    await adb('shell', 'cmd', 'battery', 'unplug');
    await saver(true);
}
async function plugBack() {
    await adb('shell', 'cmd', 'battery', 'reset');
    if (/^\d+$/.test(screenOff)) await setting('put', ...SCREEN, screenOff);
    await saver(false);
}

/** The light the film asks Android for: 1, no more than the page's; 0, as much as Android likes. */
async function light() {
    const { stdout } = await run(
        adbPath,
        ['-s', serial, 'shell', 'dumpsys', 'SurfaceFlinger'],
        { maxBuffer: 64 * 1024 * 1024, timeout: 20000 }
    );
    const layers = stdout.split(/^\s*Layer \[/m);
    const film = layers.find((one) =>
        /^[^\n]*SurfaceView\[aurora\.app\/[^\n]*\(BLAST\)/.test(one)
    );
    const named = stdout
        .split('\n')
        .filter((line) => /SurfaceView|aurora\.app/.test(line))
        .map((line) => line.trim().slice(0, 110));
    assert.ok(
        film,
        `Android draws no picture of the film: ${layers.length - 1} layers, ${named.slice(0, 8).join(' | ')}`
    );
    return Number(/ desiredHdrSdrRatio=([\d.]+)/.exec(film)?.[1] ?? 0);
}

/**
 * A phone saving its battery keeps the light of an HDR film as low as the page's (CalmMode.java): a film opened so,
 * then the saver off, on, and off again. Android 17 says what it was asked for, HDR or not; 16 never does.
 */
async function checkLight() {
    const sdk = Number(await adb('shell', 'getprop', 'ro.build.version.sdk'));
    const says = sdk >= 37;
    const seen = [];
    await tell('pause');
    try {
        for (const calm of [true, false, true, false]) {
            await saver(calm);
            const wanted = says && calm ? 1 : 0;
            let now = await light();
            for (let tries = 0; now !== wanted && tries < 20; tries++) {
                await wait(300);
                now = await light();
            }
            seen.push(now);
        }
    } finally {
        await plugBack();
    }
    const right = says ? [1, 0, 1, 0] : [0, 0, 0, 0];
    assert.deepEqual(seen, right, `on Android ${sdk}, its light: ${seen}`);
    await tell('play');
    await hears(plays, 'it does not play on');
    return { android: sdk, light: says ? seen : 'unsaid' };
}

/** A subtitle picked: what the page is told to write, and how long it waited for it. */
async function pick({ id }, right, what) {
    const from = await page.evaluate(() => performance.now());
    await tell('caption', { id });
    const seen = await hears(right, what);
    return { ...seen, after: Math.round(seen.heard - from) };
}

/** In pause at 20 s: what the page is told to write of each subtitle, then of its lines sooner and later than the film says. */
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
    await tell('caption', { id: -1 });
    seen = await hears(none, 'no subtitle any more');
    assert.deepEqual(on(seen.captions), []);
    await tell('caption', { id: words.id });
    await hears(
        ({ lines, heldTo }) => lines.length && heldTo > SECONDS - 1,
        'its line again'
    );
    // In pause, Media3 comes back once a second: read one by one, the six lines up to that one would take five.
    const from = await page.evaluate(() => performance.now());
    await tell('delay', { delay: -7.5 });
    seen = await hears(({ lines }) => lines.includes('27 s'), '7.5 s sooner');
    waits.push(Math.round(seen.heard - from));
    assert.ok(Math.max(...waits) < 2500, `in pause, they wait: ${waits} ms`);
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
    // Later than the film says, its last line is never due, so never read: it does not hold the film's end back.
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

/** Subtitles squeezed by zlib: Media3 refuses the film where they say so, and reads them as they are where they do not. */
async function checkSqueezed() {
    await start('squeezed.mkv');
    await tell('play');
    const { captions } = await hears(plays, 'a film with squeezed subtitles');
    const [words, pictures] = captions;
    let seen = await pick(words, ({ lines }) => lines.length, 'its line');
    assert.deepEqual(seen.lines, [LINE]);
    seen = await pick(pictures, (one) => one.pictures.length, 'its picture');
    const { x, y, width, height } = seen.pictures[0];
    assert.deepEqual({ x, y, width, height }, BAND);
    return { at: seen.at };
}

/** A provider that only sends a film whole: it plays from its start, asked for once, and nothing jumps in it. */
async function checkWhole() {
    const before = asked.length;
    await start('whole.mkv', { at: 20 });
    await tell('play');
    const seen = await hears(plays, 'a film that only comes whole');
    assert.equal(seen.seekable, false, 'the page would let it jump');
    assert.ok(seen.at < 5, `it is not where it says: ${seen.at}`);
    assert.equal(seen.duration, SECONDS);
    assert.equal(seen.bytes, weigh('film.mkv'), 'what it weighs, whole');
    await wait(2000);
    assert.deepEqual(asked.slice(before), ['whole.mkv'], 'read twice');
    return { at: seen.at };
}

/** The video chip breaks in the middle of a film (HEVC on some Exynos): the processor goes on from there. */
async function checkChip() {
    await start('film.mkv', { at: 8 });
    await tell('play');
    const seen = await hears(plays, 'the film whose chip breaks');
    assert.equal(seen.onProcessor, false, 'no video chip to break here');
    const all = await adb('shell', 'ps', '-A', '-o', 'PID,ARGS');
    const chip = /^\s*(\d+) (\S*media\.c2\S*goldfish\S*)/m.exec(all);
    const near = all.split('\n').filter((line) => /media/.test(line));
    assert.ok(chip, `its chip is not found among:\n${near.join('\n')}`);
    await adb('shell', 'kill', '-9', chip[1]);
    const goesOnThere = (one) => plays(one) && one.onProcessor;
    const after = await hears(goesOnThere, 'the film, on the processor');
    const ahead = after.at - seen.at;
    assert.ok(ahead >= 0 && ahead < 15, `its place is lost: ${after.at}`);
    return { from: seen.at, to: after.at, chip: chip[2] };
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

/**
 * Its provider drops the second he had reached, as the film opens there (Titanium): it has just sent the rest of it, so
 * that place is asked for again, five times in ten seconds. Then the page is told, with the network's own word.
 */
async function checkDropped() {
    const opens = async (times) => {
        server.closeIdleConnections();
        places.length = 0;
        drops = times;
        await start('film.mkv', { at: 15 });
        await tell('play');
    };
    try {
        await opens(2);
        const seen = await hears(plays, 'a film dropped twice as it opens');
        assert.ok(seen.at >= 14.9, `its place is lost: ${seen.at}`);
        const twice = [...places];
        await opens(Infinity);
        const lost = (one) => one.state === 'failed';
        const { error } = await hears(lost, 'a film dropped each time', 40);
        assert.equal(error.code, 2, JSON.stringify(error));
        assert.match(error.message, /^ERROR_CODE_IO_[A-Z_]+: ERR_[A-Z0-9_]+$/);
        const always = [...places];
        assert.deepEqual([twice.length, always.length], [3, 6]);
        assert.equal(new Set([...twice, ...always]).size, 1, 'another place');
        await wait(500);
        assert.equal(open.size, 0, 'its connection is kept');
        return { at: seen.at, asked: [twice.length, always.length], error };
    } finally {
        drops = 0;
    }
}

/** Left for another before its provider said a word: its connection goes at once, the account may allow only one. */
async function checkLeft() {
    await start('mute.mkv');
    for (let tries = 0; tries < 50 && asked.at(-1) !== 'mute.mkv'; tries++)
        await wait(100);
    assert.equal(asked.at(-1), 'mute.mkv', 'the provider is not asked');
    // The page leaves it after 12 s for another copy, never a slow one: it is told whether anything comes.
    await wait(1500);
    const mute = await hears((one) => one.state === 'opening', 'it opens');
    assert.equal(mute.came, 0, 'nothing came, and the page is told otherwise');
    const silent = [...open].at(-1);
    const since = performance.now();
    await start('film.mkv');
    await tell('play');
    while (open.has(silent) && performance.now() - since < 3000) await wait(50);
    assert.ok(!open.has(silent), 'its connection is still open 3 s after');
    const gone = Math.round(performance.now() - since);
    const { came } = await hears(plays, 'the film after it');
    assert.ok(came > 1000, `what comes is not told: ${came}`);
    return { gone };
}

/** A sound neither Android nor our own decoder reads, a picture the processor decodes: the page is told of both. */
async function checkUnheard() {
    await start('old.mkv');
    await tell('play');
    const seen = await hears(plays, 'an old film, without its sound');
    const told = [seen.unheard, seen.onProcessor, seen.sounds];
    assert.deepEqual(told, ['MP2', true, []]);
    return { unheard: seen.unheard };
}

/**
 * What the phone plays right now, in decibels, as Android notes it every 50 ms; -99: silence, which closes its line, or
 * nothing for two seconds.
 */
async function loudness() {
    const { stdout } = await run(
        adbPath,
        [
            ...['-s', serial, 'shell'],
            "date '+%m-%d %H:%M:%S'; dumpsys media.audio_flinger",
        ],
        { timeout: 20000, maxBuffer: 64 * 1024 * 1024 }
    );
    const lines = stdout.split(/\r?\n/);
    const when = (clock) => Date.parse(`2000-${clock.replace(' ', 'T')}Z`);
    const now = when(lines[0].trim());
    const heard = [-99];
    for (const [i, line] of lines.entries()) {
        if (!line.includes('Signal power history (resolution: 50.0 ms)'))
            continue;
        const row = /^\s*(\d\d-\d\d \d\d:\d\d:\d\d\.\d+):(.*)$/;
        let last;
        for (let at = i + 1; row.test(lines[at] ?? ''); at++)
            last = row.exec(lines[at]);
        if (!last || /\] sum\([^[]*$/.test(last[2])) continue;
        const levels = last[2].match(/-?\d+\.\d/g) ?? [];
        if (now - when(last[1]) - levels.length * 50 < 2000)
            heard.push(Number(levels.at(-1)));
    }
    return Math.max(...heard);
}

/** The sound goes from mono to stereo, and back: it is heard all along, and nothing is asked for again. */
async function checkVoices() {
    const seen = {};
    for (const name of Object.keys(VOICES)) {
        await start(`${name}.ts`);
        await tell('play');
        const levels = [];
        let requests;
        for (const from of [0, EACH, 2 * EACH]) {
            const inside = ({ at }) => at > from + 1.5 && at < from + EACH;
            await hears(
                (one) => plays(one) && inside(one),
                `${name}, ${from} s`
            );
            requests ??= asked.length;
            levels.push(await loudness());
        }
        const told = `${name}, mono, stereo, mono: ${levels}`;
        assert.ok(levels[0] > -80, `${told}: the phone itself is mute`);
        for (const level of levels)
            assert.ok(level > levels[0] - 10, `${told}: its sound is lost`);
        assert.equal(asked.length, requests, `${name}: asked for again`);
        seen[name] = levels;
    }
    return seen;
}

/** In pieces (HLS), a film that says nothing of its subtitles: the one Media3 makes up is not listed. */
async function checkPieces() {
    await start('pieces.m3u8');
    await tell('play');
    const seen = await hears(plays, 'a film in pieces');
    assert.deepEqual([seen.sounds.length, seen.captions], [1, []]);
    assert.equal(seen.bytes, 0, 'a piece passes for the whole');
    return { duration: seen.duration };
}

/**
 * A provider that wants to know who asks, and from where (4.22): said with each request, of a film, of each piece of a
 * list, and past another server. Said for one film alone: the next one, without them, is refused, and says so.
 */
async function checkGuarded() {
    const seen = {};
    for (const name of ['film.mkv', 'list', 'door']) {
        guarded.length = 0;
        const list = name === 'list' && { list: true };
        await start(`guarded/${name}`, { headers: WANTED, ...list });
        await tell('play');
        await hears(plays, `« ${name} », with its headers`);
        seen[name] = guarded.map((one) => one.join(': '));
    }
    const asked = seen.list.map((one) => one.split(':')[0]);
    assert.deepEqual(asked.slice(0, 2), ['list', 'pieces0.ts']);
    assert.match(seen.door.at(-1), /^moved\/film\.mkv: User-Agent,Referer/);
    await start('guarded/film.mkv');
    await tell('play');
    const { error } = await hears(
        ({ state }) => state === 'failed',
        'without them'
    );
    assert.equal(error.code, 2);
    assert.match(error.message, / 403$/);
    return seen;
}

/**
 * Locked by a key its channel's list gives (ClearKey, 4.23): what the phone shows of it is the very picture of the same film
 * as it was before. The same when its list only says which key opens it, or when its provider wants its own headers and its
 * address does not say what it is. Without its key, it is said at once.
 */
async function checkLocked() {
    // Seen or not, its picture has a place in the page: a photo of nothing is no photo.
    await page.evaluate(({ x, y, w, h }) => {
        const video = { width: w, height: h, x, y, w, h, playing: true };
        window.AuroraPhone.tell('video', video);
    }, PLACE);
    const still = async (name, more = {}) => {
        await start(name, { at: 1, dash: true, ...more });
        await hears((one) => one.state === 'ready', `« ${name} »`);
        await wait(500);
        return page.evaluate(async () => {
            const photo = await window.AuroraPhone.photograph();
            const dots = Array.from(photo?.data ?? []);
            return dots.filter((_, at) => at % 64 === 0);
        });
    };
    const before = await still('clear.mpd');
    const kinds = new Set(before).size;
    assert.ok(kinds > 20, `no picture of the film as it was: ${kinds}`);
    const seen = { kinds };
    const headers = WANTED;
    for (const [name, more] of [
        ['clearkey.mpd'],
        ['bare.mpd'],
        ['guarded/locked', { headers }],
    ]) {
        const dots = await still(name, { keys: KEYS, ...more });
        const apart = before.map((dot, at) => Math.abs(dot - dots[at]));
        const mean = apart.reduce((sum, one) => sum + one) / apart.length;
        assert.ok(mean < 3, `« ${name} » shows something else: ${mean}`);
        await tell('play');
        await hears(plays, `« ${name} », with its key`);
        seen[name] = mean;
    }
    await start('clearkey.mpd', { dash: true });
    const { error } = await hears(
        ({ state }) => state === 'failed',
        'without its key'
    );
    assert.deepEqual(error, {
        code: 4,
        message: 'picture video/x-vnd.on2.vp9',
    });
    return seen;
}

/**
 * The phone leaves its Wi-Fi: its place is still its own, so the film asks for its rest by itself, each time by its own
 * address. He jumps before it comes, and is refused twice more: it goes on from there, not from where it was read before.
 */
async function checkNetwork() {
    // `adb reverse` goes through no network of the phone: this address does.
    const url = `http://10.0.2.2:${server.address().port}/ticket/cut.mkv`;
    await start('cut.mkv', { url });
    await tell('play');
    await hears(plays, 'the film to take outside');
    const before = heads.length;
    const ranges = () => heads.slice(before).map(({ range }) => range);
    const afterJump = () => {
        const first = ranges().findIndex((range) => range !== ranges()[0]);
        return first < 0 ? [] : ranges().slice(first);
    };
    const asks = async (requests, count, what) => {
        for (let tries = 0; tries < 200 && requests().length < count; tries++)
            await wait(100);
        assert.ok(requests().length >= count, `${what}: ${ranges()}`);
    };
    hangsUp = true;
    // Without its Wi-Fi, the phone cannot tell its provider that it has left these: they would stay open for ever.
    const lost = [...open];
    await adb('shell', 'svc', 'wifi', 'disable');
    try {
        await asks(ranges, 1, 'its rest is not asked for');
        await tell('seek', { to: 25 });
        await asks(afterJump, 2, 'its new place is not asked for again');
        hangsUp = false;
        const all = ({ at, heldTo }) => at >= 25 && heldTo > SECONDS - 1;
        const seen = await hears(all, 'its rest does not come', 40);
        assert.ok(seen.wanted && !seen.error, JSON.stringify(seen));
        for (const range of ranges())
            assert.match(`${range}`, /^bytes=[1-9]/, 'read from its start');
        const places = new Set(afterJump());
        assert.equal(places.size, 1, `not from its new place: ${ranges()}`);
        return { ranges: ranges() };
    } finally {
        hangsUp = false;
        for (const res of lost) res.destroy();
        await adb('shell', 'svc', 'wifi', 'enable');
    }
}

/** HOME: three seconds later at most, the provider has its connection back. */
async function hide() {
    await adb('shell', 'input', 'keyevent', 'HOME');
    for (let tries = 0; tries < 30 && open.size; tries++) await wait(100);
    const kept = [...open].map(({ req }) => `${req.url} ${req.headers.range}`);
    const told = `its connection is still open 3 s after: ${kept.join(', ')}`;
    assert.equal(kept.length, 0, told);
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
    await hide();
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

/** Hidden for longer than its place is kept: somebody else may have it. Nothing is asked for before « Lecture ». */
async function checkAway() {
    await start('cut.mkv', { at: 6, kept: 2 });
    await tell('play');
    await hears(plays, 'the film to leave');
    await hide();
    await wait(3000);
    const before = asked.length;
    await adb('shell', 'am', 'start', '-W', '-n', PAGE);
    const back = await hears(({ resting }) => resting, 'it does not rest');
    assert.ok(!back.wanted && !back.moving, JSON.stringify(back));
    await wait(2000);
    assert.deepEqual(asked.slice(before), [], 'asked for by itself');
    await tell('play');
    const seen = await hears(plays, '« Lecture », back after long');
    assert.ok(!seen.resting && asked.length > before, JSON.stringify(seen));
    assert.ok(seen.at >= 6 && seen.at < 14, `its place is lost: ${seen.at}`);
    await page.evaluate(() => window.AuroraPhone.tell('engine', 'reset'));
    return { at: seen.at };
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
        window.said = [];
        document.addEventListener('iptvnator:playback-issue', (event) =>
            window.said.push([event.detail.code, event.target.innerText])
        );
        window.addEventListener('aurora:app', ({ detail }) => {
            if (detail.order !== 'engine') return;
            const heard = performance.now();
            const [said] = detail.args;
            window.filmReports.push({ ...said, came: said.heard, heard });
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
/** The page told no failure, not even for a moment: Android's window, which offers another player, stays over the film. */
async function saidNothing(what) {
    const said = await page.evaluate(() => window.said);
    assert.equal(said.length, 0, `${what}: ${JSON.stringify({ said, calls })}`);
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

/** Linked to a PC, as before the app left it; then as the app's own form keeps an account, and its list of films. */
async function openAccount() {
    await page.evaluate(
        ([key, link]) => localStorage.setItem(key, link),
        [
            LINK,
            JSON.stringify({
                apiUrl: `http://127.0.0.1:${port}/pc`,
                instanceId: PC,
            }),
        ]
    );
    await page.reload();
    await listen();
    await page.evaluate(
        ([name, playlist]) =>
            new Promise((resolve, reject) => {
                const base = indexedDB.open(name, 1);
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
        [
            BASE,
            {
                ...{ _id: id, title: 'Synthetic account', ...ACCOUNT },
                serverUrl: `http://127.0.0.1:${port}`,
                xtreamContentTypes: ['movie', 'live'],
                importDate: new Date().toISOString(),
            },
        ]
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
 * The page writes its subtitles over Android's picture: a line; those of a loaded file; one that is a picture, where the
 * disc puts it. And, lying down, its button makes the film fill the screen: its edges cut, its shape kept. That the
 * buttons push the lines up is held by jest (html-video-phone.spec.ts): a slow phone hid them before the look (C620).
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
    await goesOn('the film, filled');
    const full = await bare('97c le film d’Android couché, rempli.png', {
        x: 0,
        y: 0,
    });
    const filled = await underClock(full);
    assert.ok(filled >= 80, `it does not fill: ${filled}, 36 if stretched`);
    assert.deepEqual(full.said, [LINE]);
    // Its photo shows no bars: nothing to enlarge, one press and it is whole. Without a photo, it would stay enlarged.
    const photo = await page.evaluate(async () => {
        const from = performance.now();
        const still = await window.AuroraPhone.photograph();
        return still ? Math.round(performance.now() - from) : null;
    });
    await press(format);
    const wholeAgain = `it is not whole again, its photo after ${photo} ms`;
    await sees((one) => one.format === 'no', wholeAgain);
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
    return { words, beside, filled, lit, photo };
}

/** Its buttons come with a touch and go by themselves: gone before the finger, another touch brings them back. */
async function enlarge() {
    const expand = page.locator('[data-testid="mini-expand"]');
    const soon = { timeout: 2000 };
    // Between its buttons: back by themselves meanwhile, « Pause » is in its middle.
    const { box } = await player();
    const bare = { ...soon, position: { x: box.w / 2, y: box.h / 4 } };
    let gone;
    for (let time = 0; time < 5; time++) {
        try {
            if (!(await expand.count()))
                await page.locator('app-inline-player-mini').click(bare);
            return await expand.evaluate((one) => one.click(), null, soon);
        } catch (error) {
            gone = error;
        }
    }
    throw gone;
}

/** The small player while `look` looks at it; big again after, for the next test. */
async function inMini(look) {
    await press('[data-testid="inline-player-phone-back"]');
    const { box } = await sees(({ how }) => how === 'mini', 'the small player');
    await goesOn('the film in the small player');
    try {
        return await look(box);
    } finally {
        await enlarge();
        await sees(({ how }) => how === 'big', 'the big player again');
        await goesOn('the film, big again');
    }
}

/** The page not seen, what is behind it: how bright the picture is, and what is on its left and above it. */
async function bareAround({ x, y, w, h }, name) {
    const see = (value) =>
        page.evaluate((opacity) => {
            document.querySelector('app-root').style.opacity = opacity;
        }, value);
    await see('0');
    try {
        await wait(1500);
        const file = await screenshot(`98 ter ${name}, sans la page.png`);
        const look = async (place) =>
            (await bright(file, await onScreen(place)))[0];
        return {
            picture: await look({ x, y, w, h }),
            left: await look({ x: x - w / 2, y, w: w / 3, h }),
            above: await look({ x, y: y - h * 0.75, w, h: h / 2 }),
        };
    } finally {
        await see('');
    }
}

/** Held a little aside, by a place of the small player told in shares of it, then let go there; its edges are behind it. */
async function heldBy(across, down, aside, name) {
    const { box } = await player();
    const at = { x: box.x + box.w * across, y: box.y + box.h * down };
    const finger = async (does, by) => {
        const { x, y } = await onScreen({ ...at, x: at.x + by, w: 0, h: 0 });
        await adb('shell', 'input', 'motionevent', does, String(x), String(y));
    };
    await finger('DOWN', 0);
    try {
        await finger('MOVE', aside);
        const bare = await bareAround(box, name);
        const told = JSON.stringify(bare);
        assert.ok(bare.picture > 20, `${name}, the film is gone: ${told}`);
        assert.ok(bare.left > 20, `${name}, nothing beside it: ${told}`);
        return bare.left;
    } finally {
        await finger('UP', aside);
    }
}

/** A film wider than the small player: a finger takes it by the black above it too, or by its corner, where its grip is. */
async function heldWide() {
    const back = await page.evaluateHandle(() => {
        const video = document.querySelector('video[data-phone-film-glass]');
        const own = Object.getOwnPropertyDescriptor(video, 'videoHeight');
        const put = (height) => {
            Object.defineProperty(video, 'videoHeight', height);
            window.dispatchEvent(new Event('aurora:place'));
        };
        put({ ...own, get: () => own.get() * 0.75 });
        return () => put(own);
    });
    try {
        await wait(1000);
        return [
            await heldBy(0.5, 0.05, -20, 'tenu par sa barre noire'),
            await heldBy(0.95, 0.95, 20, 'tenu par son coin'),
        ];
    } finally {
        await back.evaluate((undo) => undo());
    }
}

const checkMini = async () => {
    // Where the app puts it the first time, at the right. Dragged by this test before the phone died, it came back at the
    // left: nothing of the screen is beside it there, and the film was read in its place.
    await page.evaluate(() => localStorage.removeItem('aurora:mini-lecteur'));
    return inMini(async (box) => {
        const name = '98 le film d’Android dans le petit lecteur.png';
        const seen = await pictureIn(name);
        // At rest, nothing but the picture: the keyboard comes and goes, and a part of the screen is bare.
        const bare = await bareAround(box, 'au repos');
        const told = JSON.stringify(bare);
        assert.ok(bare.picture > 20, `the film is gone: ${told}`);
        assert.equal(bare.left + bare.above, 0, `around it: ${told}`);
        const held = await heldWide();
        return { width: Math.round(box.w), seen, bare, held };
    });
};

const DRAGGED = '/sdcard/aurora-dragged.mp4';
/** Dots of black: filmed, the edge of a picture melts over one or two. */
const HAIR = 2;
/** Lines of the screen looked at, one dot high each. */
const LINES = 8;
/** A simulated phone films one or two pictures a second: enough of them on the way. */
const FILMED_SECONDS = 60;
/** Longer than the player waits, let go, before it is at rest (FilmPlayer.SETTLE_MS). */
const AT_REST_MS = 3000;

/**
 * To the side of the screen farthest from it, fast: some ten dots between two pictures. Never to its mirror place: a
 * slide cut on its way brings it nearer to the middle each time, and there a slide goes nowhere.
 */
async function dragMini() {
    const { box } = await player();
    const across = await page.evaluate(() => innerWidth);
    const middle = box.x + box.w / 2;
    // Between its buttons, were they there.
    const from = await onScreen({ ...box, x: middle, y: box.y + box.h / 4 });
    const half = box.w / 2;
    const end = middle < across / 2 ? across - half : half;
    const to = await onScreen({ ...box, x: end });
    const path = [from.x, from.y, to.x, from.y, 700].map(String);
    await adb('shell', 'input', 'swipe', ...path);
    await wait(300);
}

/** For each picture of a filmed screen, its dots from left to right: « p », the page, « b », black, « f », the film. */
async function rowsOf(movie, line) {
    const said = await adb('shell', 'wm', 'size');
    const [wide, high] = /(\d+)x(\d+)/.exec(said).slice(1).map(Number);
    const cut = `scale=${wide}:${high},crop=${wide}:${LINES}:0:${line}`;
    const { stdout } = await run(
        ffmpeg,
        [
            ...['-hide_banner', '-loglevel', 'error', '-i', movie],
            ...['-vf', cut, '-vsync', '0'],
            ...['-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
        ],
        { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 }
    );
    const row = wide * 3;
    const kind = (picture, x) => {
        const [r, g, b] = [0, 1, 2].map((colour) => {
            let sum = 0;
            for (let y = 0; y < LINES; y++)
                sum += stdout[picture + y * row + x * 3 + colour];
            return sum / LINES;
        });
        if (Math.min(r, b) > 50 && g < 0.4 * Math.min(r, b)) return 'p';
        return Math.max(r, g, b) < 50 ? 'b' : 'f';
    };
    return Array.from({ length: stdout.length / (row * LINES) }, (_, at) =>
        Array.from({ length: wide }, (_, x) => kind(at * row * LINES, x)).join(
            ''
        )
    );
}

/**
 * 4.26: under a finger, the picture goes with the hole it is seen through. The screen is filmed, the page all in pink
 * but its player; the film is red at its left, light blue at its right. Late or early, black is between the two.
 */
const checkDragged = () =>
    inMini(async ({ x, y, w, h }) => {
        const movie = join(folder, 'dragged.mp4');
        await page.evaluate(() => {
            const paint = document.createElement('div');
            paint.id = 'paint';
            paint.style.cssText =
                'position:fixed;inset:0;z-index:2147483647;background:#f0f';
            document.querySelector('app-root').append(paint);
        });
        const filming = [
            ...['-s', serial, 'shell', 'screenrecord', '--bit-rate', '40M'],
            ...['--time-limit', String(FILMED_SECONDS), DRAGGED],
        ];
        // To and fro all along: it starts to film when it can. Every other time from rest, as a finger comes.
        const dragging = async () => {
            const end = Date.now() + (FILMED_SECONDS - 2) * 1000;
            for (let turn = 0; Date.now() < end; turn++) {
                if (turn % 2) await wait(AT_REST_MS);
                await dragMini();
            }
        };
        try {
            await Promise.all([
                run(adbPath, filming, {
                    timeout: (FILMED_SECONDS + 20) * 1000,
                }),
                dragging(),
            ]);
        } finally {
            await page.evaluate(() =>
                document.getElementById('paint').remove()
            );
        }
        await adb('pull', DRAGGED, movie);
        await adb('shell', 'rm', DRAGGED);
        const middle = await onScreen({ x, y: y + h / 2, w, h });
        const filmed = await rowsOf(movie, middle.y - (middle.y % 2));
        // A slow phone draws the pink once it films: the dark page before it is not black beside the picture. Pink at
        // an edge of the screen is the page's own: the film has a band of it too.
        const first = filmed.findIndex((row) => /^p|p$/.test(row));
        assert.ok(first >= 0, 'its page was never in pink');
        const rows = filmed.slice(first);
        const black = rows.map((row) =>
            Math.max(
                /^p*(b*)/.exec(row)[1].length,
                /(b*)p*$/.exec(row)[1].length
            )
        );
        const worst = Math.max(...black);
        await run(ffmpeg, [
            ...[...quiet, '-i', movie, '-vsync', '0', '-frames:v', '1', '-vf'],
            `select=eq(n\\,${first + black.indexOf(worst)})`,
            join(
                process.env.SHOTS ?? folder,
                '98 bis le petit lecteur glissé.png'
            ),
        ]);
        const places = rows.map((row) => /^p*/.exec(row)[0].length);
        const seen = {
            pictures: rows.length,
            places: new Set(places).size,
            across: Math.max(...places) - Math.min(...places),
            late: black.filter((dots) => dots > HAIR).length,
            worst,
        };
        const told = JSON.stringify(seen);
        assert.ok(seen.places >= 10, `it was not dragged: ${told}`);
        assert.ok(worst <= HAIR, `black beside the picture: ${told}`);
        return seen;
    });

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
    // Away from its end. Its line is on: one that stays draws nothing either.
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
    // What moves on the page draws every second at least. A picture or two alone may come: one phone in six drew one.
    assert.ok(hidden <= 2, `its buttons gone, the page drew ${hidden} times`);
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
    const usual = weigh('channel.ts') / LONG_SECONDS;
    const needed = heard.bytes / heard.heldTo / usual;
    assert.ok(needed > 0.5 && needed < 2, `what it asks: ${needed}`);
    await screenshot('101 une chaîne au son Dolby, par Android.png');
    await saidNothing('the channel');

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
    const back = page.locator('[data-test-id="player-controls-back-to-live"]');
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

/**
 * « Revoir depuis le début »: the page opens the programme, hears nothing in it, and has Android play it from its start;
 * watched so once more, Android has it at once. Without a length from its provider, its bar has the programme's, and it
 * jumps nowhere; with one, it jumps. Then the channel is back.
 */
async function checkAgain() {
    const seen = {};
    for (const how of ['no length', 'a length']) {
        saysLength = how === 'a length';
        const before = await hears(plays, `the channel, then ${how}`);
        calls.length = most = 0;
        await press('[data-test-id="player-controls-start-over"]');
        const heard = await hears(
            (one) =>
                one.film > before.film &&
                plays(one) &&
                on(one.sounds).length === 1,
            `its programme, from its start, ${how}`,
            40
        );
        assert.ok(heard.at < 15, `${how}: not from its start: ${heard.at}`);
        await goesOn(`its programme, ${how}`);
        const bar = await page.evaluate(() => {
            const { duration, seekable } = document.querySelector('video');
            return { duration, jumps: seekable.end(0) };
        });
        const opened = whose();
        const told = JSON.stringify({ bar, opened });
        const byPage = opened.filter((who) => who === 'page, again');
        assert.equal(opened[0] === 'page, again', !saysLength, told);
        assert.equal(byPage.length > 0, !saysLength, told);
        assert.equal(opened.at(-1), 'android, again', `${how}: ${told}`);
        assert.ok(!opened.includes('android'), `${how}: ${told}`);
        if (saysLength) {
            const off = Math.abs(bar.duration - LONG_SECONDS);
            assert.ok(off < 3 && bar.jumps === bar.duration, told);
            await page.evaluate(() => {
                document.querySelector('video').currentTime = 120;
            });
            await sees(({ at }) => at >= 120 && at < 150, 'a jump in it');
            await goesOn('its programme, further');
        } else {
            assert.equal(bar.duration, PROGRAMME_SECONDS, told);
            assert.equal(bar.jumps, 0, told);
            assert.equal(channels.size, 1, 'it holds one place');
            await screenshot('102 une émission revue, par Android.png');
        }
        await saidNothing(`its programme, ${how}`);
        seen[how] = { ...bar, most, opened: whose() };

        calls.length = 0;
        await press('[data-test-id="player-controls-start-over-live"]');
        await hears(
            (one) => one.film > heard.film && plays(one),
            `the channel, back, ${how}`,
            40
        );
        await goesOn('the channel, back from its programme');
        assert.equal(whose().at(-1), 'android', 'the channel, by Android');
        assert.equal(channels.size, 1, 'back, it holds one place');
        await saidNothing(`the channel, back, ${how}`);
    }
    assert.deepEqual(askedOfPc, [], 'the PC this phone left was asked');
    return seen;
}

/** The films the phone keeps, as the page asks for them (phone.js). */
const keeps = (order, what) =>
    page.evaluate(
        ([name, said]) => window.AuroraPhone.downloads[name](said),
        [order, what]
    );
/** From the player: the sheet of the programme on air, then of the one before (6.5). */
async function openEarlier() {
    await press('[data-testid="live-player-phone-now"]');
    await page
        .locator('[data-testid="programme-before"]')
        .waitFor({ timeout: 20000 });
    await press('[data-testid="programme-before"]');
    await page
        .locator('.epg-dialog__title', { hasText: EARLIER })
        .waitFor({ timeout: 5000 });
}

/** A past programme (6.5), found from the player of its channel, a phone having no view of the guide: watched, then the channel is back. */
async function checkEarlier() {
    saysLength = true;
    const before = await hears(plays, 'the channel, before a past programme');
    await openEarlier();
    await wait(1000);
    await screenshot('105 la fiche de l’émission d’avant.png');
    calls.length = 0;
    await press('.epg-dialog__btn--primary');
    const heard = await hears(
        (one) =>
            one.film > before.film && plays(one) && on(one.sounds).length === 1,
        'the past programme, from its start',
        40
    );
    assert.ok(heard.at < 15, `not from its start: ${heard.at}`);
    await goesOn('the past programme');
    assert.equal(whose().at(-1), 'android, again', JSON.stringify(calls));
    await press('[data-test-id="player-controls-start-over-live"]');
    const again = (one) => one.film > heard.film && plays(one);
    await hears(again, 'the channel, back from it', 40);
    await goesOn('the channel, back from a past programme');
    assert.equal(channels.size, 1, 'back, it holds one place');
    await saidNothing('a past programme');
    return { sounds: heard.sounds.length };
}

/**
 * The same one, downloaded from its sheet: it waits as long as the channel plays, the account has one place. Then played
 * from its own page, without internet: by Android at once, with its Dolby sound, and it jumps, which the page's own
 * player does nowhere in one stream. Its provider is asked for nothing.
 */
async function checkKept() {
    saysLength = true;
    // Cut short before its end, it left its programme on the phone: an older one, found in place of this one.
    for (const { id: kept, contentType } of await keeps('downloadsGetList'))
        if (contentType === 'catchup') await keeps('downloadsRemove', kept);
    await hears(plays, 'the channel, before its download');
    await openEarlier();
    calls.length = 0;
    await press('[data-testid="download-catchup"]');
    const row = async () =>
        (await keeps('downloadsGetList')).find(
            (one) => one.contentType === 'catchup'
        );
    const started = await sees(Boolean, 'it, among the downloads', 20, row);
    try {
        assert.equal(started.title, EARLIER);
        assert.equal(started.catchup.stopTimestamp, onAirSince);
        await wait(3000);
        assert.deepEqual(whose(), [], 'asked for while the channel plays');
        assert.equal((await row()).status, 'queued');
        // Another page: the channel is over, and its place is free.
        await page.goto(new URL('/workspace/downloads', page.url()).href);
        await listen();
        await sees(
            (one) => one?.status === 'completed',
            'the programme, kept',
            60,
            row
        );
        await page.goto(
            new URL(`/workspace/downloads/${started.id}`, page.url()).href
        );
        await listen();
        await page
            .locator('[data-test-id="offline-aired"]')
            .waitFor({ timeout: 30000 });
        await screenshot('103 une émission gardée, sa fiche.png');
        await airplane('enable');
        await page.waitForFunction(() => !navigator.onLine, null, {
            timeout: 20000,
        });
        calls.length = 0;
        await press('[data-testid="offline-play"]');
        const heard = await hears(
            (one) => plays(one) && on(one.sounds).length === 1,
            'the programme kept, and its sound',
            40
        );
        assert.ok(heard.at < 15, `not from its start: ${heard.at}`);
        await goesOn('the programme kept');
        const jumps = await page.evaluate(() => {
            const video = document.querySelector('video');
            const reach = video.seekable.end(0);
            video.currentTime = 120;
            return reach;
        });
        assert.ok(Math.abs(jumps - LONG_SECONDS) < 3, `it jumps to ${jumps}`);
        await sees(({ at }) => at >= 120 && at < 150, 'a jump in it');
        await goesOn('the programme kept, further');
        await saidNothing('the programme kept');
        assert.deepEqual(whose(), [], 'its provider was asked for it');
        await screenshot('104 une émission gardée, sans internet.png');
        return { jumps, sounds: heard.sounds.length };
    } finally {
        await airplane('disable');
        await keeps('downloadsRemove', started.id);
    }
}

/** The next test finds the phone as this one did. */
const forgetAccount = () =>
    page.evaluate(
        ([name, link, account]) =>
            new Promise((resolve) => {
                localStorage.removeItem(link);
                const base = indexedDB.open(name, 1);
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
        [BASE, LINK, id]
    );

let failed = 0;
let phone;
let lowered = false;
try {
    await makeFilms();
    await makeVoices();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    // Root restarts adb on the phone, which forgets every `reverse`.
    await adb('root');
    await wait(1500);
    await adb('wait-for-device');
    lowered = await lowerSecurity();
    await localNetwork('grant');
    port = await adb('reverse', 'tcp:0', `tcp:${server.address().port}`);
    // Android's own message over the first full screen would hide the film.
    await adb(
        ...['shell', 'settings', 'put', 'secure'],
        ...['immersive_mode_confirmations', 'confirmed']
    );
    // The first film opens on a phone saving its battery (checkLight), which Android never does plugged in.
    await unplug();
    await adb('shell', 'am', 'start', '-W', '-n', PAGE);
    const phones = await _android.devices({ omitDriverInstall: true });
    phone = phones.find((one) => one.serial() === serial);
    page = await (await phone.webView({ pkg: APP })).page();
    await listen();
    const checks = [
        ['a film Android alone can read', checkPlays],
        ['its picture, through the page', checkPicture],
        ['its photo, for its black bars', checkPhoto],
        ['its light, the phone saving its battery', checkLight],
        ['the page’s orders', checkOrders],
        ['a picture nobody reads', checkUnread],
        ['subtitles squeezed by zlib', checkSqueezed],
        ['a provider that only sends a film whole', checkWhole],
        ['a film cut by its provider', checkCut],
        ['a film its provider drops as it opens', checkDropped],
        ['a film left before its provider answers', checkLeft],
        ['a sound nobody reads, a picture on the processor', checkUnheard],
        ['a sound from mono to stereo, and back', checkVoices],
        ['a film in pieces, its subtitle made up', checkPieces],
        ['a provider that wants its own headers', checkGuarded],
        ['a film locked by a key', checkLocked],
        ['the phone leaves its Wi-Fi', checkNetwork],
        ['the video chip breaks', checkChip],
        ['the app hidden, and back', checkHidden],
        ['the app hidden for long, and back', checkAway],
        ['from its page in the app, the big player', checkFiche],
        ['a call', checkCall],
        ['the full screen', checkFull],
        ['its subtitles and its picture format', checkLines],
        ['the small player', checkMini],
        ['the small player, dragged', checkDragged],
        ['Android’s small window', checkSmallWindow],
        ['its buttons gone, nothing drawn', checkStill],
        ['a channel whose sound no page plays', checkChannel],
        ['the same channel, back at its present', checkPresent],
        ['the same channel, in a tunnel', checkTunnel],
        ['its programme, watched again from its start', checkAgain],
        ['a past programme, found from its channel', checkEarlier],
        ['a programme kept on the phone, without internet', checkKept],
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
            // It may have stopped with the app hidden, where no film starts: the next ones would fall for nothing.
            await adb('shell', 'am', 'start', '-W', '-n', PAGE).catch(() => {});
        }
    }
} finally {
    await plugBack().catch(() => {});
    await forgetAccount().catch(() => {});
    // Hidden once more: the app's own copy of the accounts is made again, without this one.
    await adb('shell', 'input', 'keyevent', 'HOME').catch(() => {});
    await wait(3000);
    await phone?.close();
    await adb('shell', 'am', 'force-stop', APP).catch(() => {});
    await localNetwork('revoke').catch(() => {});
    if (lowered) await adb('shell', 'setenforce', '1').catch(() => {});
    if (port) await adb('reverse', '--remove', `tcp:${port}`).catch(() => {});
    server.closeAllConnections();
    server.close();
    rmSync(folder, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
