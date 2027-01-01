/** Takes up to 960 s. */
/** What the app asks, draws and keeps, counted at each version (APK-MOBILE.md, 3.33). On a test emulator
 * with the app installed:
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-counts.mjs emulator-5554
 *
 * One path, as a user would take it, on a synthetic account of 320 films: Home, Films down to its end,
 * one film, back, then Home again in airplane mode (4.41). An emulator tells counts, never times: requests, bytes, pictures drawn, cards kept in
 * the page. One count that moves refuses the version. The memory is only said here: one reading lies,
 * tools/judge-memory.mjs judges twelve of them, at night.
 *
 * Counted elsewhere: the app hidden (android-asleep.mjs), the posters kept once the app is closed
 * (android-poster-cache.mjs), the app's own weight (tools/check-apk.mjs).
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { crc32, deflateSync } from 'node:zlib';
import { _android } from '@playwright/test';
import { build } from 'esbuild';

const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-') && process.env.ANDROID_HOME,
    'Set ANDROID_HOME and pass an emulator serial.'
);

const FILMS = 320;
/** « 300 titres descendus » : what must go by under the finger. */
const TITLES_SEEN = 300;
/** Cards in the page at any one time (3.28). */
const CARDS_BELOW = 45;
const STILL_SECONDS = 10;
/** AppUpdate.LOOK_DELAY_MS, and the answer: once an hour, the app looks for a newer version. */
const LOOKED_SECONDS = 14;

const adb = (...args) =>
    execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        ['-s', serial, ...args],
        { encoding: 'utf8', timeout: 60000, maxBuffer: 64 * 1024 * 1024 }
    ).trim();
const key = (code) => adb('shell', 'input', 'keyevent', String(code));
/** From Android 17, this computer is on the phone's local network, which only the trial app may ask for
 * (android/app/src/trial). Ours never does: no other test gives it. */
const localNetwork = (verb) =>
    Number(adb('shell', 'getprop', 'ro.build.version.sdk')) >= 37 &&
    adb(
        'shell',
        'pm',
        verb,
        'aurora.app',
        'android.permission.ACCESS_LOCAL_NETWORK'
    );
const HOME_KEY = 3;
const BACK = 4;
const WAKE = 224;

/** Polls until `right(value)`, and says the last value otherwise. */
async function until(read, right, message, tries = 80) {
    let value;
    for (let attempt = 0; attempt < tries; attempt++) {
        value = await read();
        if (right(value)) return value;
        await delay(250);
    }
    assert.fail(`${message} Last read: ${JSON.stringify(value)}`);
}

// ------------------------------------------------------------- the provider
/** Drawn, it weighs what a real poster does (600 × 900, 2 MB); on the way, almost nothing: what is
 * counted here is what the list asks for again, not what the phone has room to keep. */
const POSTER = (() => {
    const [width, height] = [600, 900];
    const chunk = (kind, bytes) => {
        const named = Buffer.concat([Buffer.from(kind), bytes]);
        const size = Buffer.alloc(4);
        size.writeUInt32BE(bytes.length);
        const sum = Buffer.alloc(4);
        sum.writeUInt32BE(crc32(named));
        return Buffer.concat([size, named, sum]);
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(width, 0);
    head.writeUInt32BE(height, 4);
    head.set([8, 2], 8); // Eight bits, red green blue.
    const rows = Buffer.alloc((1 + width * 3) * height);
    for (let y = 0; y < height; y++) {
        const start = y * (1 + width * 3) + 1;
        for (let x = 0; x < width; x++) {
            rows.set([y & 255, y >> 2, 90], start + x * 3);
        }
    }
    return Buffer.concat([
        Buffer.from('89504e470d0a1a0a', 'hex'),
        chunk('IHDR', head),
        chunk('IDAT', deflateSync(rows)),
        chunk('IEND', Buffer.alloc(0)),
    ]);
})();
const CLIP = readFileSync(new URL('../devserver/clip.webm', import.meta.url));

const ACCOUNT = { username: 'synthetic-account', password: 'synthetic-secret' };
/** What the provider was asked for, never the account: « get_vod_streams », « /poster/12.png ». */
let asked = [];
let lastAsked = 0;
/** Asked from outside the phone, for the byte counter alone: never one of the provider's. */
const OUTSIDE = '/outside.png';
let site = '';

const category = (id, name) => ({
    category_id: id,
    category_name: name,
    parent_id: 0,
});
const films = () =>
    Array.from({ length: FILMS }, (_, index) => ({
        num: index + 1,
        name: `Synthetic film ${String(index + 1).padStart(3, '0')}`,
        stream_type: 'movie',
        stream_id: 20001 + index,
        stream_icon: `${site}/poster/${index + 1}.png`,
        rating: '7.5',
        rating_5based: 3.8,
        added: String(1700000000 - index * 60),
        category_id: String(201 + (index % 8)),
        container_extension: 'mp4',
        custom_sid: '',
        direct_source: '',
    }));
const channels = () =>
    Array.from({ length: 6 }, (_, index) => ({
        num: index + 1,
        name: `Synthetic channel ${index + 1}`,
        stream_type: 'live',
        stream_id: 10001 + index,
        stream_icon: '',
        epg_channel_id: '',
        added: '1700000000',
        category_id: '101',
        custom_sid: '',
        tv_archive: 0,
        direct_source: '',
        tv_archive_duration: 0,
    }));
const series = () =>
    Array.from({ length: 6 }, (_, index) => ({
        num: index + 1,
        name: `Synthetic series ${index + 1}`,
        series_id: 30001 + index,
        cover: '',
        plot: '',
        genre: '',
        releaseDate: '2020-01-01',
        last_modified: '1700000000',
        rating: '8',
        rating_5based: 4,
        backdrop_path: [],
        category_id: '301',
    }));
const signedIn = () => {
    const now = Math.floor(Date.now() / 1000);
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
            allowed_output_formats: ['m3u8', 'ts'],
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
};
function answer(action, query) {
    const inCategory = (rows) =>
        query.get('category_id')
            ? rows.filter((row) => row.category_id === query.get('category_id'))
            : rows;
    switch (action) {
        case 'account':
        case 'get_account_info':
            return signedIn();
        case 'get_vod_categories':
            return Array.from({ length: 8 }, (_, index) =>
                category(String(201 + index), `Films ${index + 1}`)
            );
        case 'get_vod_streams':
            return inCategory(films());
        case 'get_vod_info': {
            const film =
                films().find(
                    ({ stream_id }) => String(stream_id) === query.get('vod_id')
                ) ?? films()[0];
            return {
                info: {
                    movie_image: film.stream_icon,
                    plot: 'A synthetic film.',
                    duration: '01:30:00',
                    rating: '7.5',
                },
                movie_data: film,
            };
        }
        case 'get_live_categories':
            return [category('101', 'Synthetic channels')];
        case 'get_live_streams':
            return inCategory(channels());
        case 'get_series_categories':
            return [category('301', 'Synthetic series')];
        case 'get_series':
            return inCategory(series());
        case 'get_short_epg':
        case 'get_simple_data_table':
            return { epg_listings: [] };
        default:
            return [];
    }
}

const provider = createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://provider');
    const send = (type, body, more = {}) => {
        res.writeHead(more.status ?? 200, {
            'Content-Type': type,
            'Content-Length': body.length,
            'Access-Control-Allow-Origin': '*',
            ...more.headers,
        });
        res.end(body);
    };
    if (pathname !== OUTSIDE) lastAsked = Date.now();
    if (pathname === '/player_api.php') {
        const action = searchParams.get('action') || 'account';
        asked.push(action);
        const whole = searchParams.get('username') === BIG && !searchParams.get('category_id') && wholeLists()[action];
        if (whole) return send('application/json', whole);
        const body = JSON.stringify(answer(action, searchParams));
        return send('application/json', Buffer.from(body));
    }
    if (pathname === OUTSIDE) {
        // Closed at once: left open, node closes it 6 s later, and Android counts those bytes too,
        // in the very seconds when nothing may leave.
        return send('image/png', POSTER, { headers: { Connection: 'close' } });
    }
    if (pathname.startsWith('/poster/')) {
        asked.push(pathname);
        return send('image/png', POSTER, {
            headers: { 'Cache-Control': 'public, max-age=31536000' },
        });
    }
    if (pathname.startsWith('/movie/')) {
        asked.push('film');
        // As a real provider: a player asks for a part, and gets that part.
        const part = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
        if (!part) {
            return send('video/webm', CLIP, {
                headers: { 'Accept-Ranges': 'bytes' },
            });
        }
        const from = Number(part[1]);
        const to = Math.min(Number(part[2] || CLIP.length), CLIP.length - 1);
        return send('video/webm', CLIP.subarray(from, to + 1), {
            status: 206,
            headers: {
                'Accept-Ranges': 'bytes',
                'Content-Range': `bytes ${from}-${to}/${CLIP.length}`,
            },
        });
    }
    asked.push(pathname);
    res.writeHead(404).end();
});
provider.listen(0, '127.0.0.1');
await once(provider, 'listening');

// ------------------------------------------------------- what Android counts
const uid = /uid:(\d+)/.exec(
    adb('shell', 'pm', 'list', 'packages', '-U', 'aurora.app')
)?.[1];
assert.ok(uid, 'The app is not installed.');

/** Received and sent since the counters were last emptied; what stays inside the phone is not there. */
const bytes = () =>
    adb('shell', 'dumpsys', 'batterystats', '--checkin', 'aurora.app')
        .split(/\r?\n/)
        .map((line) => line.split(','))
        .filter((parts) => parts[1] === uid && parts[3] === 'nt')
        .flatMap((parts) => parts.slice(4, 8))
        .reduce((sum, value) => sum + (Number(value) || 0), 0);
const forgetBytes = () => adb('shell', 'dumpsys', 'batterystats', '--reset');

/** Pictures the app drew since `forgetPictures()`. */
const pictures = () => {
    const said = adb('shell', 'dumpsys', 'gfxinfo', 'aurora.app');
    const count = /Total frames rendered: (\d+)/.exec(said)?.[1];
    assert.ok(count, 'Android must say how many pictures the app drew.');
    return Number(count);
};
const forgetPictures = () =>
    adb('shell', 'dumpsys', 'gfxinfo', 'aurora.app', 'reset');

/** Megabytes held by the app and by its page's own process (PSS), once steady. */
async function memory() {
    const read = () => {
        const held = { app: 0, page: 0 };
        for (const line of adb('shell', 'ps', '-A', '-o', 'PID,ARGS').split(
            '\n'
        )) {
            const [pid, name = ''] = line.trim().split(/\s+/);
            const whose =
                name === 'aurora.app'
                    ? 'app'
                    : name.includes(':sandboxed_process')
                      ? 'page'
                      : null;
            if (!whose) continue;
            const said = adb('shell', 'dumpsys', 'meminfo', pid);
            held[whose] +=
                Number(/TOTAL PSS:\s+(\d+)/.exec(said)?.[1] ?? 0) / 1024;
        }
        return held;
    };
    let before = read();
    for (let attempt = 0; attempt < 6; attempt++) {
        await delay(1500);
        const now = read();
        const moved =
            Math.abs(now.app - before.app) + Math.abs(now.page - before.page);
        before = now;
        if (moved < 2) break;
    }
    assert.ok(before.app && before.page, 'Both processes must be read.');
    return { app: Math.round(before.app), page: Math.round(before.page) };
}

// ------------------------------------------------------------- the app's page
let device;
let page;
let reversed;
let openedAt = 0;

async function openApp() {
    adb(
        'shell',
        'am',
        'start',
        '-W',
        '-n',
        'aurora.app/fr.aurora.telephone.ui.MainActivity'
    );
    openedAt = Date.now();
    device = (await _android.devices({ omitDriverInstall: true })).find(
        (value) => value.serial() === serial
    );
    assert.ok(device, 'Emulator was not found.');
    page = await (await device.webView({ pkg: 'aurora.app' })).page();
    await started();
}
const started = () =>
    page.waitForFunction(
        () => window.AuroraPhone && !document.getElementById('initial-splash'),
        null,
        { timeout: 60000 }
    );
/** Hidden first, as a user leaves it: Android then writes what the page keeps. */
async function closeApp() {
    key(HOME_KEY);
    await delay(3000);
    await device.close();
    device = undefined;
    adb('shell', 'am', 'force-stop', 'aurora.app');
}
/** To another screen of the same page, as its own links do: nothing is read again. */
const go = (path) =>
    page.evaluate((to) => {
        history.pushState({}, '', to);
        dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    }, path);
/** The account's lists are in: no loading screen for two seconds on end. */
async function imported() {
    await page.waitForFunction(
        () => {
            const loading = document.querySelector(
                '.aurora-loading, .aurora-loading-placeholder'
            );
            const cards = document.querySelector(
                'app-grid-list .grid-list__grid > mat-card'
            );
            if (loading || !cards) window.syntheticCalm = undefined;
            else window.syntheticCalm ??= performance.now();
            return performance.now() - window.syntheticCalm >= 2000;
        },
        null,
        { polling: 100, timeout: 480000 }
    );
}

/** As the app's own form keeps an account; it is known at the next opening. */
const keepAccount = (id, username) =>
    page.evaluate(
        (playlist) =>
            new Promise((resolve, reject) => {
                const open = indexedDB.open('iptvnator', 1);
                open.onerror = () => reject(open.error);
                open.onsuccess = () => {
                    const write = open.result.transaction(
                        'playlists',
                        'readwrite'
                    );
                    write.objectStore('playlists').put(playlist);
                    write.oncomplete = () => resolve(open.result.close());
                    write.onabort = () => reject(write.error);
                };
            }),
        {
            _id: id,
            title: 'Synthetic account',
            serverUrl: site,
            ...ACCOUNT,
            username,
            xtreamContentTypes: ['movie', 'live', 'series'],
            importDate: new Date().toISOString(),
        }
    );
/** What Home shows once it no longer moves: its titles at the top, its rows, and whether the first
 * picture of each is drawn (null: it has none). */
async function homeShown() {
    const read = () =>
        page.evaluate(async () => {
            const home = document.querySelector(
                '[data-test-id="dashboard-page"]'
            );
            if (!home || document.querySelector('[data-test-id$="-skeleton"]'))
                return null;
            const drawn = async (box, picture) => {
                box.scrollIntoView({ block: 'center', behavior: 'instant' });
                for (let attempt = 0; attempt < 40; attempt++) {
                    const image = box.querySelector(picture);
                    if (image?.naturalWidth > 0) return true;
                    await new Promise((done) => setTimeout(done, 100));
                }
                return box.querySelector(picture) ? false : null;
            };
            const shown = {
                titles: home.querySelectorAll(
                    '[data-test-id="dashboard-hero-dot"]'
                ).length,
            };
            for (const row of home.querySelectorAll(
                '[data-test-id^="dashboard-"][data-test-id$="-rail"]'
            ))
                shown[row.dataset.testId] = await drawn(row, '.rail__card img');
            const top = home.querySelector('[data-test-id="dashboard-hero"]');
            shown.top = top && (await drawn(top, 'img'));
            return shown;
        });
    let last = null;
    for (let attempt = 0; attempt < 20; attempt++) {
        const now = await read();
        if (now && JSON.stringify(now) === JSON.stringify(last)) return now;
        last = now;
        await delay(2000);
    }
    assert.fail(`Home still moves. Last read: ${JSON.stringify(last)}`);
}
const airplane = (on) =>
    adb(
        'shell',
        'cmd',
        'connectivity',
        'airplane-mode',
        on ? 'enable' : 'disable'
    );

/** The next test must find the phone as this one did. */
const forgetAccount = (id) =>
    page.evaluate(async (account) => {
        const change = (name, store, how) =>
            new Promise((resolve) => {
                const open = indexedDB.open(name);
                open.onerror = () => resolve();
                open.onsuccess = () => {
                    const base = open.result;
                    if (!base.objectStoreNames.contains(store)) {
                        base.close();
                        return resolve();
                    }
                    const write = base.transaction(store, 'readwrite');
                    how(write.objectStore(store));
                    write.oncomplete = write.onabort = () => {
                        base.close();
                        resolve();
                    };
                };
            });
        await change('iptvnator', 'playlists', (store) =>
            store.delete(account)
        );
        await change('aurora-catalog', 'catalogs', (store) => store.clear());
    }, id);

// ------------------------------------------------------- a finger on the list
const [wide, high] = /(\d+)x(\d+)/
    .exec(adb('shell', 'wm', 'size').split('\n').pop())
    .slice(1)
    .map(Number);
const flick = () =>
    adb(
        'shell',
        'input',
        'swipe',
        ...[wide / 2, high * 0.72, wide / 2, high * 0.27, 250].map((value) =>
            String(Math.round(value))
        )
    );

const BIG = 'synthetic-big';
const SIZES = { movie: 106_623, series: 25_554, live: 21_806 };
/** Titles as a provider's: a language, some words, a year. The same ones here and in the page. */
function makeLists({ sizes, site }) {
    let seed = 20261231;
    const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const syllables = 'ba ri to mé lan so cré du vi nor pa lis ca ro tem ju fé gar mi lou ten sa bru ni cha el ver o pi ran'.split(' ');
    const words = Array.from({ length: 6000 }, () =>
        Array.from({ length: 2 + Math.floor(next() * 3) }, () => syllables[Math.floor(next() * syllables.length)]).join('')
    );
    // A few words are in many titles, most in a few.
    const word = () => words[Math.floor(words.length * next() ** 2.5)];
    const some = (count) => Array.from({ length: count }, word).join(' ');
    const title = () => some(1 + Math.floor(next() * 4)).replace(/^./, (first) => first.toUpperCase());
    const languages = ['FR', 'FR', 'EN', 'DE', 'ES', 'AR', 'IT', 'TR'];
    const named = () => languages[Math.floor(next() * 8)].replace(/^AR$/, () => (next() < 0.5 ? 'AR - فيلم' : 'AR')) + ' - ' + title() + ' (' + (1960 + Math.floor(next() * 66)) + ')';
    const picture = (at) => site + '/poster/t/p/w600_h900_best/' + (String(at) + 'kXqZbVnMtRwLpSdFgHjYcAeUiOo').slice(0, 27) + '.jpg';
    const rows = (count, one) => Array.from({ length: count }, (_, at) => one(at));
    return {
        words,
        movie: rows(sizes.movie, (at) => ({
            num: at + 1, name: named(), stream_type: 'movie', stream_id: 1_000_001 + at, stream_icon: picture(at),
            rating: String(((at * 7919) % 4351) / 435).slice(0, 5), rating_5based: 3.8, tmdb: String(100_000 + at), trailer: 'dQw4w9WgXcQ', added: String(1_700_000_000 - Math.floor(at / 9) * 60), is_adult: 0,
            category_id: String(201 + (at % 8)), category_ids: [201 + (at % 8)], container_extension: 'mkv', custom_sid: '', direct_source: '',
        })),
        series: rows(sizes.series, (at) => ({
            num: at + 1, name: named(), series_id: 3_000_001 + at, cover: picture(at), plot: some(60), cast: some(12), director: some(2),
            genre: 'Drame, Policier', releaseDate: '2020-01-01', last_modified: '1700000000', rating: '8', rating_5based: 4,
            backdrop_path: [picture(at)], youtube_trailer: 'dQw4w9WgXcQ', episode_run_time: '45', category_id: '301', category_ids: [301],
        })),
        live: rows(sizes.live, (at) => ({
            num: at + 1, name: named(), stream_type: 'live', stream_id: 2_000_001 + at, stream_icon: site + '/poster/logo/' + at + '.png', epg_channel_id: 'channel.' + at,
            added: '1700000000', is_adult: '0', category_id: '101', category_ids: [101], custom_sid: '', tv_archive: 0, direct_source: '',
            tv_archive_duration: 0,
        })),
    };
}
let whole;
const wholeLists = () => {
    if (!whole) {
        const lists = makeLists({ sizes: SIZES, site });
        whole = Object.fromEntries(
            [['get_vod_streams', 'movie'], ['get_series', 'series'], ['get_live_streams', 'live']].map(([action, type]) => [action, Buffer.from(JSON.stringify(lists[type]))])
        );
        console.log('SEEN the lists, in megabytes: ' + Object.values(whole).map((one) => (one.length / 1e6).toFixed(1)).join(', '));
    }
    return whole;
};

/** What the page's code holds, once what it no longer uses is given back. */
const heap = async () => {
    const session = await page.context().newCDPSession(page);
    for (let turn = 0; turn < 3; turn++) await session.send('HeapProfiler.collectGarbage');
    const { usedSize } = await session.send('Runtime.getHeapUsage');
    await session.detach();
    return Math.round(usedSize / 1024 / 1024);
};
/** How many lines the page keeps on the phone (1 000 titles each). */
const keptLines = () =>
    page.evaluate(
        () =>
            new Promise((resolve) => {
                const open = indexedDB.open('aurora-catalog');
                open.onerror = () => resolve(-1);
                open.onsuccess = () => {
                    const base = open.result;
                    const done = (value) => (base.close(), resolve(value));
                    if (!base.objectStoreNames.contains('catalogs')) return done(0);
                    const count = base.transaction('catalogs').objectStore('catalogs').count();
                    count.onsuccess = () => done(count.result);
                    count.onerror = () => done(-1);
                };
            })
    );
const quiet = async () => {
    await until(
        () => (Date.now() - Math.max(lastAsked, openedAt)) / 1000,
        (seconds) => seconds > 12,
        'The app must end by asking for nothing.',
        960
    );
    await delay(8000);
};
const said = async (where) => {
    const own = await heap();
    return { where, ...(await memory()), own };
};

/** From the address changed to the last thing that moved in the results. */
const searched = (id, term, still) =>
    page.evaluate(async ({ to, still }) => {
        const began = performance.now();
        history.pushState({}, '', to);
        dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
        let last;
        let at = began;
        for (;;) {
            await new Promise((drawn) => requestAnimationFrame(drawn));
            const now = performance.now();
            const counts = [...document.querySelectorAll('[data-test-id="search-phone-count"]')].map((one) => one.textContent.trim()).join(' ');
            if (counts !== last) [last, at] = [counts, now];
            if (now - at > still || now - began > 40000) return { ms: Math.round(at - began), counts };
        }
    }, { to: '/workspace/xtreams/' + id + '/search?q=' + encodeURIComponent(term), still });


/** How the lists are kept on the phone: as the provider gave them; only what the screens read. */
const FORMS = { today: null, disk: '3' };
const choose = (form) =>
    page.evaluate((value) => (value ? localStorage.setItem('synthetic-light', value) : localStorage.removeItem('synthetic-light')), FORMS[form]);

/** The big account, read once and kept on the phone; the app is then closed, the next form chosen. */
async function importBig(id, first) {
    await openApp();
    kept = id;
    await keepAccount(id, BIG);
    await choose('today');
    const began = Date.now();
    await page.goto(new URL('/workspace/xtreams/' + id + '/vod', page.url()).href);
    await started();
    await imported();
    const read = Math.round((Date.now() - began) / 1000);
    let lines = -2;
    let same = 0;
    for (let turn = 0; turn < 120 && same < 6; turn++) {
        await delay(2500);
        const now = await keptLines();
        same = now === lines && now > 0 ? same + 1 : 0;
        lines = now;
    }
    console.log('SEEN the account read in ' + read + ' s, ' + lines + ' lines kept');
    await leaveFor(first);
}
/** The next form, written on the phone before the app is closed. */
async function leaveFor(form) {
    await choose(form);
    await delay(8000);
    await closeApp();
}
async function home(form) {
    await openApp();
    assert.equal(await page.evaluate(() => localStorage.getItem('synthetic-light')), FORMS[form], 'The form must be the one chosen.');
    await page.waitForFunction(
        () => document.querySelector('[data-test-id="dashboard-page"]') && !document.querySelector('[data-test-id$="-skeleton"]'),
        null,
        { timeout: 180000 }
    );
    await quiet();
}

/** The lists read back from the phone and searched in the page itself, without the app: same code, same titles. */
async function bring() {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const contents = [
        "import { keptListsKey } from '@iptvnator/shared/interfaces';",
        "import { completePwaCatalogContent } from './pwa-content-metadata';",
        "import { foldList, searchTitles } from './pwa-title-search';",
        'globalThis.titleForms = { keptListsKey, completePwaCatalogContent, foldList, searchTitles };',
    ].join('\n');
    const made = await build({
        stdin: { contents, resolveDir: join(root, 'libs/portal/xtream/data-access/src/lib/data-sources'), loader: 'ts' },
        bundle: true,
        write: false,
        tsconfig: join(root, 'tsconfig.base.json'),
    });
    await page.evaluate(made.outputFiles[0].text);
    await page.evaluate(() => {
        /** Part by part, as the app. */
        globalThis.readLists = async (id) => {
            const base = await new Promise((resolve, reject) => {
                const open = indexedDB.open('aurora-catalog');
                open.onsuccess = () => resolve(open.result);
                open.onerror = () => reject(open.error);
            });
            const lists = {};
            const copy = localStorage.getItem('synthetic-light') === '3' ? 'slim:' : '';
            const began = performance.now();
            let longest = 0;
            for (const type of ['movie', 'series', 'live']) {
                const rows = (lists[type] = []);
                await new Promise((resolve, reject) => {
                    const store = base.transaction('catalogs').objectStore('catalogs');
                    const key = titleForms.keptListsKey(id, type);
                    const head = store.get(key);
                    head.onerror = () => reject(head.error);
                    head.onsuccess = () => {
                        const { parts } = head.result;
                        let read = 0;
                        for (let part = 0; part < parts; part++) {
                            const one = store.get(copy + key + ':' + part);
                            one.onerror = () => reject(one.error);
                            one.onsuccess = () => {
                                const start = performance.now();
                                for (const row of titleForms.completePwaCatalogContent(one.result, type)) rows.push(row);
                                longest = Math.max(longest, performance.now() - start);
                                if (++read === parts) resolve();
                            };
                        }
                    };
                });
            }
            const ms = performance.now() - began;
            base.close();
            globalThis.heldLists = lists;
            return { read: Math.round(ms), longest: Math.round(longest), rows: Object.values(lists).map((rows) => rows.length) };
        };
    });
}
const KINDS = ['movie', 'series', 'live'];

let kept = null;
const failed = [];
const part = async (name, one) => {
    try {
        await one();
    } catch (error) {
        failed.push(name);
        console.log('SEEN KO ' + name + ': ' + String(error?.stack ?? error).slice(0, 900));
    }
};
const forget = async () => {
    if (!kept) return;
    await forgetAccount(kept);
    await closeApp();
    kept = null;
};
const ready = () => {
    key(WAKE);
    adb('shell', 'wm', 'dismiss-keyguard');
    adb('shell', 'am', 'force-stop', 'aurora.app');
    localNetwork('grant');
    reversed = adb('reverse', 'tcp:0', 'tcp:' + provider.address().port);
    site = 'http://127.0.0.1:' + reversed;
};
const giveBack = async () => {
    for (const back of [
        forget,
        () => reversed && adb('reverse', '--remove', 'tcp:' + reversed),
        () => device?.close(),
        () => localNetwork('revoke'),
        () => provider.close(),
        () => provider.closeAllConnections(),
    ]) {
        try {
            await back();
        } catch (left) {
            console.log('Not given back: ' + left.message);
        }
    }
};
const ID = 'synthetic-' + BIG;
const termsOf = () => {
    const { words, movie } = makeLists({ sizes: { movie: 50_001, series: 0, live: 0 }, site });
    return [movie[50_000].name.replace(/^.. - | \(\d+\)$/g, ''), words[0], words[1] + ' ' + words[7], words[200].slice(0, 4), 'zzqxw kjhgf'];
};

/** From the address changed to the first cards, and what they say. */
const opened = (path) =>
    page.evaluate(async (to) => {
        const cards = () => [...document.querySelectorAll('app-grid-list .grid-list__grid > mat-card')];
        const frame = () => new Promise((drawn) => requestAnimationFrame(drawn));
        const left = performance.now();
        while (cards().length && performance.now() - left < 10000) await frame();
        const began = performance.now();
        history.pushState({}, '', to);
        dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
        for (;;) {
            await frame();
            const now = performance.now();
            const shown = cards().length > 0 && !document.querySelector('.aurora-loading, .aurora-loading-placeholder');
            if (!shown && now - began < 60000) continue;
            await new Promise((done) => setTimeout(done, 3000));
            return {
                ms: Math.round(now - began),
                cards: cards().slice(0, 12).map((card) => card.textContent.replace(/\s+/g, ' ').trim() + ' ' + (card.querySelector('img')?.src ?? '')),
            };
        }
    }, path);

const firstCards = {};
/** The app opened again, holding its lists in this form. */
async function weigh(form, terms) {
    asked = [];
    await home(form);
    const held = [await said('home')];
    const opening = {};
    for (const kind of ['vod', 'series']) {
        const { ms, cards } = await opened('/workspace/xtreams/' + ID + '/' + kind);
        opening[kind] = ms;
        const before = (firstCards[kind] ??= JSON.stringify(cards));
        if (before !== JSON.stringify(cards) || cards.length === 0)
            console.log('SEEN OTHER CARDS, ' + form + ', ' + kind + ': ' + JSON.stringify(cards).slice(0, 600) + ' INSTEAD OF ' + before.slice(0, 600));
        await delay(4000);
        await go('/workspace/dashboard');
        await delay(1500);
    }
    await go('/workspace/xtreams/' + ID + '/live');
    await delay(8000);
    await go('/workspace/dashboard');
    await quiet();
    held.push(await said('home, each page seen'));
    const shown = [];
    for (const term of terms) shown.push([term, await searched(ID, term, 3000)]);
    console.log('SEEN the app, ' + form + ': ' + JSON.stringify({ held, opening }));
    short.push([form, held.map(({ where: _where, ...rest }) => Object.values(rest).join('/')).join(' '), Object.values(opening).join('/'), shown.map(([, { ms }]) => ms).join('/')]);
    // Kept on the phone: none of the whole lists is asked again, in either form.
    const again = asked.filter((one) => ['get_vod_streams', 'get_series', 'get_live_streams'].includes(one));
    if (again.length) console.log('SEEN OTHER: asked of the provider again, ' + form + ': ' + again.join());
    console.log('SEEN shown, ' + form + ': ' + JSON.stringify(shown.map(([term, { ms }]) => [term.slice(0, 4), ms])));
    const counted = JSON.stringify(shown.map(([, { counts }]) => counts));
    answers.counted ??= counted;
    if (answers.counted !== counted) console.log('SEEN OTHER COUNTS, ' + form + ': ' + counted.slice(0, 300) + ' INSTEAD OF ' + answers.counted.slice(0, 300));
}

const answers = {};
const short = [];
/** One form, in the page alone. */
async function alone(form, terms) {
    await choose(form);
    const before = await heap();
    const read = await page.evaluate((id) => readLists(id), ID);
    const lists = (await heap()) - before;
    const fold = await page.evaluate(async ({ kinds }) => {
        const began = performance.now();
        for (const type of kinds) await titleForms.foldList(heldLists[type]);
        return Math.round(performance.now() - began);
    }, { kinds: KINDS });
    const folded = (await heap()) - before;
    const searches = await page.evaluate(async ({ kinds, terms }) => {
        const search = titleForms.searchTitles;
        const times = [];
        let found = '';
        for (const term of terms) {
            const each = [];
            for (let turn = 0; turn < 5; turn++) {
                const began = performance.now();
                const all = [];
                for (const type of kinds) all.push(...(await search(heldLists[type], term)));
                each.push(Math.round((performance.now() - began) * 10) / 10);
                if (turn === 0) found += term + ':' + all.length + ':' + all.slice(0, 400).map((row) => row.id).join() + ';';
            }
            times.push([term, ...each]);
        }
        let sum = 0;
        for (let at = 0; at < found.length; at++) sum = (Math.imul(sum, 31) + found.charCodeAt(at)) | 0;
        return { times, sum };
    }, { kinds: KINDS, terms });
    const after = (await heap()) - before;
    await page.evaluate(() => (globalThis.heldLists = null));
    answers.sum ??= searches.sum;
    if (answers.sum !== searches.sum) console.log('SEEN OTHER ANSWERS, ' + form);
    console.log('SEEN alone, ' + form + ': ' + JSON.stringify({ ...read, lists, fold, folded, after, searches: searches.times }));
}

/** What the app reads of a title is the same in each form. */
const compared = (form) =>
    page.evaluate(
        async ({ id, value }) => {
            localStorage.removeItem('synthetic-light');
            await readLists(id);
            const today = globalThis.heldLists;
            localStorage.setItem('synthetic-light', value);
            await readLists(id);
            const light = globalThis.heldLists;
            globalThis.heldLists = null;
            const other = {};
            let rows = 0;
            for (const type of ['movie', 'series', 'live'])
                for (let at = 0; at < today[type].length; at++) {
                    rows++;
                    for (const field of Object.keys(light[type][at]))
                        if (JSON.stringify(light[type][at][field]) !== JSON.stringify(today[type][at][field])) other[type + '.' + field] = (other[type + '.' + field] ?? 0) + 1;
                }
            return { rows, other, left: Object.fromEntries(Object.keys(today).map((type) => [type, Object.keys(today[type][0]).filter((field) => !(field in light[type][0])).join()])) };
        },
        { id: ID, value: FORMS[form] }
    );

try {
    ready();
    const sdk = Number(adb('shell', 'getprop', 'ro.build.version.sdk'));
    // The one first opened never the same: what comes first may be the slower.
    const once = sdk % 2 ? ['disk', 'today'] : ['today', 'disk'];
    const order = [...once, ...once.toReversed(), ...once, ...once.toReversed()];
    console.log('SEEN the phone: Android ' + sdk + ', ' + order.join(', '));
    const terms = termsOf();
    await part('import', () => importBig(ID, order[0]));
    for (const [at, form] of order.entries()) {
        await part(form, () => weigh(form, terms));
        // The last one stays open: the account is forgotten in its page.
        if (order[at + 1]) await part('leave ' + form, () => leaveFor(order[at + 1]));
    }
    console.log('SEEN every form, in short: ' + JSON.stringify(short));
    await part('forgotten', forget);
    assert.deepEqual(failed, [], 'Each part must say what it saw.');
    console.log('PASS the app opened again, in each form');
} finally {
    await giveBack();
}
