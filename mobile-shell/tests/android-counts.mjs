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
import { setTimeout as delay } from 'node:timers/promises';
import { crc32, deflateSync } from 'node:zlib';
import { _android } from '@playwright/test';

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
        { polling: 100, timeout: 60000 }
    );
}

/** As the app's own form keeps an account; it is known at the next opening. */
const keepAccount = (id) =>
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

const id = `synthetic-${Date.now()}`;
let kept = false;
try {
    key(WAKE);
    adb('shell', 'wm', 'dismiss-keyguard');
    adb('shell', 'am', 'force-stop', 'aurora.app');
    localNetwork('grant');
    // Plugged in, Android counts no byte.
    adb('shell', 'dumpsys', 'battery', 'unplug');
    reversed = adb('reverse', 'tcp:0', `tcp:${provider.address().port}`);
    site = `http://127.0.0.1:${reversed}`;

    // ------------------------------------------- the account, read a first time
    await openApp();
    kept = true;
    await keepAccount(id);
    await page.goto(new URL(`/workspace/xtreams/${id}/vod`, page.url()).href);
    await started();
    await imported();
    console.log(`SEEN the account read: ${asked.length} requests`);
    await closeApp();

    // ----------------------------------------- open, then nothing more is asked
    asked = [];
    await openApp();
    await page.waitForFunction(
        () =>
            document.querySelector('[data-test-id="dashboard-page"]') &&
            !document.querySelector('[data-test-id$="-skeleton"]'),
        null,
        { timeout: 60000 }
    );
    // The byte counter sees a site outside the phone: without it, « 0 byte » would prove nothing.
    forgetBytes();
    await page.evaluate((place) => {
        new Image().src = `http://10.0.2.2:${place}`;
    }, `${provider.address().port}${OUTSIDE}`);
    let counted = await until(
        bytes,
        (count) => count > 0,
        'Android must count the bytes.'
    );
    const more = async () => {
        const last = counted;
        await delay(1000);
        counted = bytes();
        return counted - last;
    };
    await until(more, (count) => count === 0, 'That picture must end.');
    await until(
        () => (Date.now() - Math.max(lastAsked, openedAt)) / 1000,
        (quietFor) =>
            quietFor > 5 && Date.now() - openedAt > LOOKED_SECONDS * 1000,
        'Home must end by asking for nothing.',
        240
    );
    console.log(
        `SEEN Home: ${asked.length} requests, the last ${Math.max(0, (lastAsked - openedAt) / 1000).toFixed(1)} s after the opening`
    );
    const pageAsked = [];
    const listen = (request) => pageAsked.push(new URL(request.url()).origin);
    page.on('request', listen);
    forgetBytes();
    const before = asked.length;
    await delay(STILL_SECONDS * 1000);
    const outside = bytes();
    page.off('request', listen);
    assert.deepEqual(
        asked.slice(before),
        [],
        'Home on the screen, the provider must be left alone.'
    );
    assert.equal(
        outside,
        0,
        `Home on the screen, no byte must leave. Asked by the page: ${JSON.stringify(pageAsked)}`
    );
    console.log(
        `PASS ${STILL_SECONDS} s of Home: no request to the provider, no byte outside`
    );
    const held = { home: await memory() };

    // ------------------------------------------------- 300 titles under the finger
    await go(`/workspace/xtreams/${id}/vod`);
    await imported();
    await page.evaluate(() => {
        const titles = new Set();
        const seen = { titles: 0, cards: 0, top: 0, end: false, on: true };
        window.syntheticList = seen;
        const look = () => {
            if (!seen.on) return;
            const list = document.querySelector('app-grid-list');
            const cards = document.querySelectorAll(
                'app-grid-list .grid-list__grid > mat-card'
            );
            for (const { dataset } of cards)
                titles.add(dataset.catalogFocusKey);
            seen.titles = titles.size;
            seen.cards = Math.max(seen.cards, cards.length);
            seen.top = Math.round(list?.scrollTop ?? 0);
            requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
        // On a busy phone a finger can lose its moves, or make them too late: what is left is a tap or
        // a long press, which would open a film or its menu. They open nothing here: the next finger
        // goes on.
        seen.press = (event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
        };
        for (const kind of ['click', 'contextmenu'])
            window.addEventListener(kind, seen.press, true);
    });
    const list = () =>
        page.evaluate(() => {
            const { titles, cards, top } = window.syntheticList;
            return { titles, cards, top };
        });
    let flicks = 0;
    let down = await list();
    for (const end = Date.now() + 80000; Date.now() < end;) {
        flicks += 1;
        flick();
        await delay(400);
        down = await list();
        if (down.titles >= TITLES_SEEN) break;
    }
    await page.evaluate(() => {
        window.syntheticList.on = false;
        for (const kind of ['click', 'contextmenu'])
            window.removeEventListener(kind, window.syntheticList.press, true);
    });
    const wentBy = `${JSON.stringify(down)} in ${flicks} flicks`;
    assert.ok(down.titles >= TITLES_SEEN, `The list must go by: ${wentBy}`);
    assert.ok(down.cards < CARDS_BELOW, `Too many cards are kept: ${wentBy}`);
    console.log(
        `PASS ${down.titles} titles went by, ${down.cards} cards at most in the page (${flicks} flicks)`
    );

    // ----------------------------------- nobody touches it: nothing is drawn
    // First, that Android sees what the page draws: a mark that moves on purpose.
    forgetPictures();
    await page.evaluate(async () => {
        const mark = document.createElement('div');
        mark.style.cssText =
            'position:fixed;top:0;left:0;width:20px;height:20px;background:red;z-index:2147483647';
        document.body.append(mark);
        await mark.animate(
            [{ transform: 'none' }, { transform: 'translateX(300px)' }],
            { duration: 2000 }
        ).finished;
        mark.remove();
    });
    const moving = pictures();
    assert.ok(moving >= 10, `Android must see the page draw: ${moving}`);
    await delay(3000);
    forgetPictures();
    await delay(STILL_SECONDS * 1000);
    const still = pictures();
    assert.equal(still, 0, `Films, untouched, must draw nothing (${still}).`);
    console.log(
        `PASS ${STILL_SECONDS} s of Films untouched: no picture drawn (${moving} in 2 s when something moves)`
    );
    held.after300 = await memory();

    // ------------------------------------------- back up: no poster asked again
    await page.evaluate(async () => {
        const box = document.querySelector('app-grid-list');
        const twoPictures = () =>
            new Promise((done) =>
                requestAnimationFrame(() => requestAnimationFrame(done))
            );
        for (let top = box.scrollTop; top > 0; top -= 400) {
            box.scrollTo({ top, behavior: 'instant' });
            await twoPictures();
        }
        box.scrollTo({ top: 0, behavior: 'instant' });
        await twoPictures();
    });
    await delay(1000);
    const posters = asked.filter((what) => what.startsWith('/poster/'));
    const twice = posters.filter((what, at) => posters.indexOf(what) !== at);
    assert.ok(posters.length >= 200, `Too few posters: ${posters.length}.`);
    assert.deepEqual(twice, [], 'A poster must be asked for only once.');
    console.log(
        `PASS down then up again: ${posters.length} posters, each asked for once`
    );

    // ------------------------------------------------------ one film, then back
    await page.evaluate(() => {
        window.syntheticPlayed = false;
        document.addEventListener(
            'timeupdate',
            ({ target }) => {
                if (target.currentTime > 0) window.syntheticPlayed = true;
            },
            true
        );
    });
    await page
        .locator('app-grid-list .grid-list__grid > mat-card')
        .first()
        .click({ timeout: 20000 });
    await page
        .locator('[data-testid="vod-primary-action"]')
        .click({ timeout: 30000 });
    await page.waitForFunction(() => window.syntheticPlayed, null, {
        timeout: 30000,
    });
    const where = () => page.evaluate(() => location.pathname);
    for (let steps = 0; steps < 4; steps++) {
        if ((await where()).endsWith('/vod')) break;
        key(BACK);
        await delay(1500);
    }
    assert.match(await where(), /\/vod$/, 'Back must lead to Films.');
    await imported();
    const videos = await page.evaluate(
        () => document.querySelectorAll('video').length
    );
    held.afterFilm = await memory();
    console.log(`SEEN after a film: ${videos} player(s) left in the page`);
    // One line, read by tools/judge-memory.mjs.
    console.log(`SEEN memory ${JSON.stringify(held)}`);

    // ------------------------------------- the same Home, in airplane mode (4.41)
    await go('/workspace/dashboard');
    const connected = await homeShown();
    const said = JSON.stringify(connected);
    assert.ok(connected.titles > 0 && connected.top, `Its titles: ${said}`);
    assert.equal(
        connected['dashboard-xtream-recently-added-rail'],
        true,
        `Its new films, with their pictures: ${said}`
    );
    await closeApp();
    adb('reverse', '--remove', `tcp:${reversed}`);
    reversed = undefined;
    airplane(true);
    await openApp();
    await until(
        () => page.evaluate(() => navigator.onLine),
        (online) => online === false,
        'The page must know there is no network.'
    );
    assert.deepEqual(
        await homeShown(),
        connected,
        'In airplane mode, Home must be the same.'
    );
    console.log(`PASS Home opened in airplane mode is the same: ${said}`);
} finally {
    for (const back of [
        () => airplane(false),
        async () => {
            if (!kept) return;
            await forgetAccount(id);
            // Hidden once more: the app's own copy of the accounts is made again, without this one.
            await closeApp();
        },
        () => adb('shell', 'dumpsys', 'battery', 'reset'),
        () => reversed && adb('reverse', '--remove', `tcp:${reversed}`),
        () => device?.close(),
        () => localNetwork('revoke'),
        () => provider.close(),
        () => provider.closeAllConnections(),
    ]) {
        try {
            await back();
        } catch (left) {
            console.log(`Not given back: ${left.message}`);
        }
    }
}
