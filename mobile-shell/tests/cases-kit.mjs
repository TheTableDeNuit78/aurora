/** What the « cases » tests share (never committed): a synthetic provider with French and foreign titles, a
 * film of ten minutes, a live channel, the app and its page, the phone's gestures, and the pictures kept. */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
    createReadStream,
    existsSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _android } from '@playwright/test';

export { assert, delay };
export const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-') && process.env.ANDROID_HOME,
    'Set ANDROID_HOME and pass an emulator serial.'
);
const require = createRequire(import.meta.url);
const ffmpeg = require('ffmpeg-static');
const sharp = require('sharp');
export const FR = JSON.parse(
    readFileSync(
        new URL('../../apps/web/src/assets/i18n/fr.json', import.meta.url)
    )
);
const run = (args, options) =>
    execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        ['-s', serial, ...args],
        { timeout: 60000, maxBuffer: 64 * 1024 * 1024, ...options }
    );
export const adb = (...args) => run(args, { encoding: 'utf8' }).trim();
export const shell = (...args) => adb('shell', ...args);
export const key = (code) => shell('input', 'keyevent', String(code));
export const HOME = 3;
export const BACK = 4;
export const RECENTS = 187;
export const SLEEP = 223;
export const WAKE = 224;
export const back = () => key(BACK);
export const API = Number(shell('getprop', 'ro.build.version.sdk'));

// ------------------------------------------------------------------ pictures
/** Two phones run the same cases: each keeps its own half of the pictures, the sheet of one holds about 20. */
export async function shot(name, api, crop) {
    if (!process.env.SHOTS || (api && api !== API)) return;
    const png = run(['exec-out', 'screencap', '-p']);
    const file = join(process.env.SHOTS, `${name}.png`);
    if (!crop) return writeFileSync(file, png);
    const { width, height } = await sharp(png).metadata();
    const [from, to] = crop.map((part) => Math.round(part * height));
    await sharp(png)
        .extract({ left: 0, top: from, width, height: to - from })
        .toFile(file);
}
/** The pictures of the opening are known: the sheet is kept for the cases. */
export function forgetShots() {
    if (!process.env.SHOTS || !process.env.CI) return;
    for (const name of readdirSync(process.env.SHOTS))
        if (name.endsWith('.png')) rmSync(join(process.env.SHOTS, name));
}

// ----------------------------------------------------------------- the cases
const flat = (text, size) => String(text).replace(/\s+/g, ' ').slice(0, size);
/** One case never stops the next ones: what fails is said, and seen. */
export async function check(id, title, body) {
    const from = Date.now();
    const took = () => `${((Date.now() - from) / 1000).toFixed(0)} s`;
    try {
        const said = await body();
        console.log(`PASS case ${id} ${title} (${took()}): ${flat(said ?? '', 520)}`);
    } catch (error) {
        console.log(`SEEN KO case ${id} ${title} (${took()}): ${flat(error?.message ?? error, 700)}`);
        try {
            await shot(`${id} KO`);
        } catch {
            console.log(`SEEN KO case ${id}: no picture`);
        }
    }
}
export async function until(read, right, message, tries = 60) {
    let value;
    for (let attempt = 0; attempt < tries; attempt++) {
        value = await read();
        if (right(value)) return value;
        await delay(250);
    }
    assert.fail(`${message} Last read: ${JSON.stringify(value)?.slice(0, 400)}`);
}

// -------------------------------------------------------------- the provider
const FOLDER = tmpdir();
const FILM = join(FOLDER, 'aurora-cases-film.mp4');
const h264 = (fps) => [
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
    ...['-profile:v', 'main', '-bf', '0', '-g', `${fps}`],
];
const source = (fps) => [
    ...['-f', 'lavfi', '-i', `testsrc2=s=640x360:r=${fps}`],
    ...['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'],
];
/** Its picture writes its own seconds: a film that goes on is seen. */
function makeFilm() {
    if (existsSync(FILM)) return;
    execFileSync(ffmpeg, [
        ...['-hide_banner', '-loglevel', 'error', '-y', ...source(12)],
        ...[...h264(12), '-c:a', 'aac', '-ac', '2', '-t', '600'],
        ...['-movflags', '+faststart', FILM],
    ]);
}
/** One channel, the same for whoever comes: its seconds run on while the phone sleeps. */
const watchers = new Set();
let channel;
function watch(res) {
    channel ??= (() => {
        const made = spawn(ffmpeg, [
            ...['-hide_banner', '-loglevel', 'error', '-re', ...source(25)],
            ...[...h264(25), '-c:a', 'aac', '-ac', '2'],
            ...['-f', 'mpegts', 'pipe:1'],
        ]);
        made.stdout.on('data', (chunk) => {
            for (const one of watchers) one.write(chunk);
        });
        return made;
    })();
    watchers.add(res);
    res.on('close', () => watchers.delete(res));
}

const ACCOUNT = { username: 'synthetic-account', password: 'synthetic-secret' };
export let site = '';
export let asked = [];
export const forgetAsked = () => (asked = []);
const LANGUAGES = [
    { mark: 'FR', kind: 'Action', words: 'Le grand voyage' },
    { mark: 'EN', kind: 'Drama', words: 'The long journey' },
    { mark: 'FR', kind: 'Comédie', words: 'La petite maison' },
    { mark: 'DE', kind: 'Filme', words: 'Die lange Reise' },
];
const category = (id, name) => ({ category_id: id, category_name: name, parent_id: 0 });
const two = (value) => String(value).padStart(2, '0');
const categories = (from) =>
    LANGUAGES.map(({ mark, kind }, at) => category(String(from + at), `${mark} | ${kind}`));
const films = () =>
    Array.from({ length: 120 }, (_, index) => {
        const { mark, words } = LANGUAGES[index % 4];
        return {
            num: index + 1,
            name:
                index === 0
                    ? 'FR - Mission : Impossible - Dead Reckoning Partie 1 (2023)'
                    : `${mark} - ${words} ${two(index + 1)} (${2000 + (index % 25)})`,
            stream_type: 'movie',
            stream_id: 20001 + index,
            stream_icon: `${site}/poster/film-${index + 1}.jpg`,
            rating: '7.5',
            rating_5based: 3.8,
            added: String(1766400000 - index * 3600),
            category_id: String(index % 12 === 5 || index % 12 === 7 ? 201 : 201 + (index % 4)),
            container_extension: 'mp4',
            custom_sid: '',
            direct_source: '',
        };
    });
const series = () =>
    Array.from({ length: 40 }, (_, index) => {
        const { mark, words } = LANGUAGES[index % 4];
        return {
            num: index + 1,
            name: `${mark} - ${words}, la série ${two(index + 1)}`,
            series_id: 30001 + index,
            cover: `${site}/poster/serie-${index + 1}.jpg`,
            plot: 'Une série synthétique.',
            genre: 'Drame',
            releaseDate: '2020-01-01',
            last_modified: String(1766300000 - index * 3600),
            rating: '8',
            rating_5based: 4,
            backdrop_path: [`${site}/poster/fond-serie-${index + 1}.jpg`],
            category_id: String(301 + (index % 4)),
        };
    });
const channels = () =>
    Array.from({ length: 24 }, (_, index) => {
        const { mark } = LANGUAGES[index % 4];
        return {
            num: index + 1,
            name: `${mark} - Chaîne du voyage ${two(index + 1)}`,
            stream_type: 'live',
            stream_id: 10001 + index,
            stream_icon: '',
            epg_channel_id: '',
            added: '1700000000',
            category_id: String(101 + (index % 4)),
            custom_sid: '',
            tv_archive: 0,
            direct_source: '',
            tv_archive_duration: 0,
        };
    });
function answer(action, query) {
    const inCategory = (rows) =>
        query.get('category_id') ? rows.filter((row) => row.category_id === query.get('category_id')) : rows;
    const now = Math.floor(Date.now() / 1000);
    switch (action) {
        case 'account':
        case 'get_account_info':
            return {
                user_info: {
                    ...ACCOUNT,
                    message: '',
                    auth: 1,
                    status: 'Active',
                    exp_date: String(now + 86400 * 365),
                    is_trial: '0',
                    active_cons: '0',
                    created_at: String(now - 86400 * 365),
                    max_connections: '1',
                    allowed_output_formats: ['ts'],
                },
                server_info: {
                    url: '127.0.0.1',
                    port: new URL(site).port,
                    https_port: '',
                    server_protocol: 'http',
                    rtmp_port: '',
                    timezone: 'UTC',
                    timestamp_now: now,
                    time_now: new Date().toISOString().replace('T', ' ').slice(0, 19),
                },
            };
        case 'get_vod_categories':
            return categories(201);
        case 'get_vod_streams':
            return inCategory(films());
        case 'get_vod_info': {
            const film = films().find(({ stream_id }) => String(stream_id) === query.get('vod_id')) ?? films()[0];
            return {
                info: {
                    movie_image: film.stream_icon,
                    backdrop_path: [`${site}/poster/fond-${film.stream_id}.jpg`],
                    plot: 'Le résumé entier, lu chez le fournisseur.',
                    cast: 'Jean Synthétique, Marie Essai, Paul Témoin, Anna Modèle',
                    director: 'Louise Réalise',
                    genre: 'Aventure',
                    duration: '00:10:00',
                    duration_secs: 600,
                    rating: '7.5',
                    youtube_trailer: 'aqz-KE-bpKQ',
                },
                movie_data: film,
            };
        }
        case 'get_live_categories':
            return categories(101);
        case 'get_live_streams':
            return inCategory(channels());
        case 'get_series_categories':
            return categories(301);
        case 'get_series':
            return inCategory(series());
        case 'get_short_epg':
        case 'get_simple_data_table':
            return { epg_listings: [] };
        default:
            return [];
    }
}

/** Each picture its own colour, and drawn small: what is seen is which one, not how fine. */
const drawnPictures = new Map();
async function picture(name) {
    if (!drawnPictures.has(name)) {
        const wide = name.startsWith('fond');
        const hue = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 360, 7);
        const [width, height] = wide ? [1280, 720] : [400, 600];
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="hsl(${hue},55%,38%)"/><circle cx="${width / 2}" cy="${height / 3}" r="${height / 6}" fill="hsl(${(hue + 60) % 360},70%,65%)"/></svg>`;
        drawnPictures.set(name, await sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer());
    }
    return drawnPictures.get(name);
}
const provider = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://provider');
    const open = { 'Access-Control-Allow-Origin': '*' };
    if (pathname === '/player_api.php') {
        const action = searchParams.get('action') || 'account';
        asked.push(action);
        const body = Buffer.from(JSON.stringify(answer(action, searchParams)));
        res.writeHead(200, { ...open, 'Content-Type': 'application/json', 'Content-Length': body.length });
        return res.end(body);
    }
    asked.push(pathname);
    if (pathname.startsWith('/poster/')) {
        const body = await picture(pathname.slice(8).replace('.jpg', ''));
        res.writeHead(200, { ...open, 'Content-Type': 'image/jpeg', 'Content-Length': body.length, 'Cache-Control': 'public, max-age=31536000' });
        return res.end(body);
    }
    if (pathname.startsWith('/movie/')) {
        const { size } = statSync(FILM);
        const part = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
        const from = Number(part?.[1] ?? 0);
        const to = Math.min(Number(part?.[2] || size - 1), size - 1);
        res.writeHead(part ? 206 : 200, {
            ...open,
            'Content-Type': 'video/mp4',
            'Content-Length': to - from + 1,
            'Accept-Ranges': 'bytes',
            ...(part && { 'Content-Range': `bytes ${from}-${to}/${size}` }),
        });
        return createReadStream(FILM, { start: from, end: to }).pipe(res);
    }
    if (pathname.startsWith('/live/')) {
        res.writeHead(200, { ...open, 'Content-Type': 'video/mp2t' });
        return watch(res);
    }
    return res.writeHead(404, open).end();
});

// --------------------------------------------------------- the app, its page
export const phone = { device: undefined, page: undefined };
export const ID = 'synthetic-cases';
let reversed;
const MAIN = 'aurora.app/fr.aurora.telephone.ui.MainActivity';
export const openIt = (...how) =>
    shell('am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', ...how, '-n', MAIN);
/** The page of the app, reached anew: after a closing, the one before went with its process. */
export async function reach() {
    await phone.device?.close().catch(() => undefined);
    let last;
    for (let attempt = 0; attempt < 20; attempt++) {
        try {
            phone.device = (await _android.devices({ omitDriverInstall: true })).find((one) => one.serial() === serial);
            phone.page = await (await phone.device.webView({ pkg: 'aurora.app' }, { timeout: 15000 })).page();
            await phone.page.waitForFunction(
                () => window.AuroraPhone && !document.getElementById('initial-splash') && location.pathname.startsWith('/workspace'),
                null,
                { timeout: 40000 }
            );
            return phone.page;
        } catch (error) {
            last = error;
            await phone.device?.close().catch(() => undefined);
            await delay(1000);
        }
    }
    return assert.fail(`The page was not reached: ${last?.message}`);
}
export async function openApp() {
    openIt();
    return reach();
}
/** Hidden first, as a user leaves it: Android then writes what the page keeps. */
export async function closeApp() {
    key(HOME);
    await delay(2500);
    await phone.device?.close().catch(() => undefined);
    phone.device = undefined;
    shell('am', 'force-stop', 'aurora.app');
}
export const front = () =>
    shell('dumpsys', 'activity', 'activities')
        .split('\n')
        .find((line) => line.includes('topResumedActivity')) ?? '';
export const inFront = () => front().includes('aurora.app');
export const pid = () => shell('pidof aurora.app || true').split(' ')[0];
/** Out of the recent apps, by the user's finger: its task goes. */
export async function swipeAway() {
    const task = / t(\d+)/.exec(front())?.[1];
    assert.ok(task, `No task: ${front()}`);
    await phone.device?.close().catch(() => undefined);
    phone.device = undefined;
    shell('am', 'stack', 'remove', task);
    await until(front, (line) => !line.includes('aurora.app'), 'It must leave the screen.');
    await delay(1500);
}
export const go = (path) =>
    phone.page.evaluate((to) => {
        history.pushState({}, '', to);
        dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    }, path);
export const at = () => phone.page.evaluate(() => location.pathname);
export const inAccount = (part) => `/workspace/xtreams/${ID}/${part}`;
export const byId = (id) => phone.page.locator(`[data-test-id="${id}"], [data-testid="${id}"]`);
export const words = () => phone.page.evaluate(() => document.body.innerText);
export const CARD = 'app-grid-list .grid-list__grid > mat-card';
export async function imported() {
    await phone.page.waitForFunction(
        (card) => {
            const loading = document.querySelector('.aurora-loading, .aurora-loading-placeholder');
            if (loading || !document.querySelector(card)) window.syntheticCalm = undefined;
            else window.syntheticCalm ??= performance.now();
            return performance.now() - window.syntheticCalm >= 1500;
        },
        CARD,
        { polling: 100, timeout: 60000 }
    );
}
const keepAccount = () =>
    phone.page.evaluate(
        (playlist) =>
            new Promise((resolve, reject) => {
                const open = indexedDB.open('iptvnator', 1);
                open.onerror = () => reject(open.error);
                open.onsuccess = () => {
                    const write = open.result.transaction('playlists', 'readwrite');
                    write.objectStore('playlists').put(playlist);
                    write.oncomplete = () => resolve(open.result.close());
                    write.onabort = () => reject(write.error);
                };
            }),
        {
            _id: ID,
            title: 'Compte de test',
            serverUrl: site,
            ...ACCOUNT,
            xtreamContentTypes: ['movie', 'live', 'series'],
            importDate: new Date().toISOString(),
        }
    );
/** What the page keeps of accounts, by their names. */
export const accounts = () =>
    phone.page.evaluate(
        () =>
            new Promise((resolve) => {
                const open = indexedDB.open('iptvnator', 1);
                open.onerror = () => resolve(null);
                open.onsuccess = () => {
                    const all = open.result.transaction('playlists').objectStore('playlists').getAll();
                    all.onsuccess = () => {
                        open.result.close();
                        resolve(all.result.map(({ title }) => title));
                    };
                };
            })
    );
export const reverseOn = () => adb('reverse', `tcp:${reversed}`, `tcp:${provider.address().port}`);
export const reverseOff = () => adb('reverse', '--remove', `tcp:${reversed}`);

/** The account set, its three lists read; `then` with the app open on Home. */
export async function withAccount(then) {
    makeFilm();
    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    key(WAKE);
    shell('wm', 'dismiss-keyguard');
    shell('settings', 'put', 'secure', 'immersive_mode_confirmations', 'confirmed');
    shell('settings', 'put', 'global', 'hide_error_dialogs', '1');
    shell('am', 'force-stop', 'aurora.app');
    reversed = adb('reverse', 'tcp:0', `tcp:${provider.address().port}`);
    site = `http://127.0.0.1:${reversed}`;
    try {
        await openApp();
        await keepAccount();
        await phone.page.goto(new URL(inAccount('vod'), phone.page.url()).href);
        await reach();
        await imported();
        await then();
    } finally {
        for (const left of [
            () => key(WAKE),
            () => phone.device?.close(),
            () => shell('am', 'force-stop', 'aurora.app'),
            () => shell('settings', 'delete', 'global', 'hide_error_dialogs'),
            () => adb('reverse', '--remove-all'),
            () => channel?.kill('SIGKILL'),
            () => provider.close(),
            () => provider.closeAllConnections(),
        ]) {
            try {
                await left();
            } catch (error) {
                console.log(`Not given back: ${error.message}`);
            }
        }
    }
}

// ------------------------------------------------------------ the phone's own
const SCREEN = '/sdcard/aurora-cases.xml';
export const nodes = (all = false) =>
    shell(
        `rm -f ${SCREEN}; uiautomator dump ${all ? '--windows ' : ''}${SCREEN} >/dev/null 2>&1; cat ${SCREEN} 2>/dev/null; true`
    ).match(/<node\b[^>]*>/g) ?? [];
export const tapNode = (node) => {
    const [left, top, right, bottom] = /bounds="\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]"/.exec(node).slice(1).map(Number);
    shell('input', 'tap', String(Math.round((left + right) / 2)), String(Math.round((top + bottom) / 2)));
};
export async function touch(label) {
    const wanted = new RegExp(`(?:text|content-desc)="(?:${label})"`, 'i');
    const found = await until(() => nodes().find((node) => wanted.test(node)) ?? null, Boolean, `« ${label} » must show.`, 40);
    tapNode(found);
}

/** A real finger, at this point of the page: its bottom is the screen's. */
export async function onScreen(x, y) {
    const { wide, high, dots } = await phone.page.evaluate(() => ({ wide: innerWidth, high: innerHeight, dots: devicePixelRatio }));
    const [short, long] = /(\d+)x(\d+)/.exec(shell('wm', 'size').split('\n').pop()).slice(1).map(Number).sort((a, b) => a - b);
    const tall = wide > high ? short : long;
    return [Math.round(x * dots), Math.round(tall - (high - y) * dots)].map(String);
}
export const tapAt = async (x, y) => shell('input', 'tap', ...(await onScreen(x, y)));

// --------------------------------------------------------------- the player
/** A film's page, then « Lire », until its picture moves on. */
export async function playFilm(rank = 0) {
    await go(inAccount('vod'));
    await imported();
    await phone.page.locator(CARD).nth(rank).click({ timeout: 20000 });
    await byId('vod-primary-action').first().click({ timeout: 30000 });
    await moves('The film must play.');
}
export const film = () =>
    phone.page.evaluate(() => {
        const video = document.querySelector('video');
        return video && { at: video.currentTime, paused: video.paused, muted: video.muted, width: innerWidth, height: innerHeight };
    });
export async function moves(message) {
    const from = await until(film, (value) => value && !value.paused && value.at > 0, message, 120);
    await until(film, (value) => value && value.at > from.at + 0.5, message);
}
/** A real finger on the picture shows the controls; `then` acts while they are there. */
export async function withControls(then) {
    let last;
    for (let attempt = 0; attempt < 6; attempt++) {
        const box = await phone.page.locator('video').first().boundingBox();
        await tapAt(box.x + box.width * 0.5, box.y + box.height * 0.2);
        await delay(400);
        try {
            return await then();
        } catch (error) {
            last = error;
        }
    }
    throw last;
}
/** Android's own question at the lock: `ok` or `cancel`; null when it does not ask. */
export async function pinAnswer(choice) {
    const wanted = `:id/screen_pinning_${choice}_button"`;
    for (let attempt = 0; attempt < 16; attempt++) {
        const button = nodes(true).find((node) => node.includes(wanted));
        if (button) {
            tapNode(button);
            await delay(1000);
            return true;
        }
        await delay(250);
    }
    return null;
}
export const held = () => /mLockTaskModeState=(\w+)/.exec(shell('dumpsys', 'activity', 'activities'))?.[1];
/** The sounds Android plays for the app at this moment. */
export const sounds = () => {
    const uid = /uid:(\d+)/.exec(shell('pm', 'list', 'packages', '-U', 'aurora.app'))?.[1];
    return shell('dumpsys', 'audio')
        .split('\n')
        .filter((line) => /AudioPlaybackConfiguration/.test(line) && line.includes(`u/pid:${uid}/`) && /state:started/.test(line)).length;
};
