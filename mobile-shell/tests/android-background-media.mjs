/** Requires a debug APK and the mock provider: run-dev.sh, then
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-background-media.mjs emulator-5554
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _android } from '@playwright/test';

const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-'),
    'An explicit emulator serial is required.'
);
assert.ok(process.env.ANDROID_HOME, 'Set ANDROID_HOME to the Android SDK.');
const adb = (...args) =>
    execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        ['-s', serial, ...args],
        { encoding: 'utf8', timeout: 20000 }
    );

// ------------------------------------------ a call while a channel plays (4.24)
const CALLER = '5550100';
const ACCOUNT = { username: 'synthetic-account', password: 'synthetic-secret' };
const CHANNEL = 'Synthetic channel';
/** Six seconds of a channel, sent again and again at their own pace, as a provider's `.ts`. */
const LIVE = readFileSync(
    new URL(
        '../../apps/xtream-mock-server/src/fixtures/live.mpegts',
        import.meta.url
    )
);
const PIECE_MS = 500;
const PIECE = 188 * Math.ceil(LIVE.length / 188 / (6000 / PIECE_MS));

/** Who holds the account's only place, what was sent, what the app asked and in what order. */
const holders = new Set();
let sent = 0;
let asked = [];

function answer(action, port) {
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
                    active_cons: String(holders.size),
                    created_at: String(now - 86400 * 365),
                    max_connections: '1',
                    allowed_output_formats: ['ts'],
                },
                server_info: {
                    url: '127.0.0.1',
                    port,
                    https_port: '',
                    server_protocol: 'http',
                    rtmp_port: '',
                    timezone: 'UTC',
                    timestamp_now: now,
                    time_now: new Date()
                        .toISOString()
                        .replace('T', ' ')
                        .slice(0, 19),
                },
            };
        case 'get_live_categories':
            return [
                {
                    category_id: '101',
                    category_name: 'Synthetic channels',
                    parent_id: 0,
                },
            ];
        case 'get_live_streams':
            return [
                {
                    num: 1,
                    name: CHANNEL,
                    stream_type: 'live',
                    stream_id: 10001,
                    stream_icon: '',
                    epg_channel_id: '',
                    added: '1700000000',
                    category_id: '101',
                    custom_sid: '',
                    tv_archive: 0,
                    direct_source: '',
                    tv_archive_duration: 0,
                },
            ];
        case 'get_short_epg':
        case 'get_simple_data_table':
            return { epg_listings: [] };
        default:
            return [];
    }
}

function sendChannel(res) {
    let at = 0;
    const send = (bytes) => {
        sent += bytes.length;
        res.write(bytes);
    };
    holders.add(res);
    res.writeHead(200, {
        'Content-Type': 'video/mp2t',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
    });
    send(LIVE);
    const pace = setInterval(() => {
        send(LIVE.subarray(at, at + PIECE));
        at = at + PIECE < LIVE.length ? at + PIECE : 0;
    }, PIECE_MS);
    res.once('close', () => {
        clearInterval(pace);
        holders.delete(res);
    });
}

const provider = createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://provider');
    if (pathname.startsWith('/live/')) {
        asked.push('channel');
        return sendChannel(res);
    }
    if (pathname !== '/player_api.php') return res.writeHead(404).end();
    const action = searchParams.get('action') || 'account';
    asked.push(action === 'get_account_info' ? 'account' : action);
    const port = req.headers.host?.split(':')[1] ?? '';
    res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
    });
    res.end(JSON.stringify(answer(action, port)));
});

/** Polls until `right(value)`, and says the last value otherwise. */
async function until(read, right, message, seconds = 20) {
    let value;
    for (
        const end = Date.now() + seconds * 1000;
        Date.now() < end;
        await delay(250)
    ) {
        value = await read();
        if (right(value)) return value;
    }
    assert.fail(`${message} Last read: ${JSON.stringify(value)}`);
}

/**
 * The phone rings for 40 seconds while a channel plays: paused at once, its place kept 30 seconds, then given back
 * with not a byte more; « Play » asks for the place, then the channel is back. The call is never answered: Android
 * takes the sound as soon as it rings, and the 30 seconds are counted from there.
 */
async function checkCall(page) {
    const start = page.url();
    const id = `synthetic-call-${Date.now()}`;
    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    const port = adb(
        'reverse',
        'tcp:0',
        `tcp:${provider.address().port}`
    ).trim();
    const channel = async () => ({
        ...(await page.evaluate(() => {
            const video = document.querySelector('app-html-video-player video');
            return {
                paused: video?.paused,
                at: video?.currentTime,
                page: document.visibilityState,
            };
        })),
        held: holders.size,
    });
    const stopped = ({ paused }) => paused === true;
    async function plays(message) {
        const { at } = await until(
            channel,
            (now) => now.paused === false && now.at > 0,
            message,
            40
        );
        await until(
            channel,
            (now) => now.paused === false && now.at > at + 1,
            message
        );
    }
    const bases = () =>
        page.evaluate(async () =>
            (await indexedDB.databases()).map(({ name }) => name)
        );
    /** Writes in a base the app has made: an account as its own form keeps it, or what is to be forgotten. */
    const change = (base, store, how, value) =>
        page.evaluate(
            ([name, table, verb, given]) =>
                new Promise((resolve, reject) => {
                    const open = indexedDB.open(name);
                    open.onerror = () => reject(open.error);
                    open.onsuccess = () => {
                        const write = open.result.transaction(
                            table,
                            'readwrite'
                        );
                        write.objectStore(table)[verb](...given);
                        write.oncomplete = () => resolve(open.result.close());
                        write.onabort = () => reject(write.error);
                    };
                }),
            [base, store, how, value]
        );
    try {
        await until(
            bases,
            (names) => names.includes('iptvnator'),
            'The app must have made its base.',
            60
        );
        await change('iptvnator', 'playlists', 'put', [
            {
                ...{ _id: id, title: 'Synthetic account', ...ACCOUNT },
                serverUrl: `http://127.0.0.1:${port}`,
                xtreamContentTypes: ['live'],
                importDate: new Date().toISOString(),
            },
        ]);
        await page.goto(new URL(`/workspace/xtreams/${id}/live`, start).href);
        await page
            .locator('#live-channel-tiles mat-card', { hasText: CHANNEL })
            .first()
            .click({ timeout: 60000 });
        await plays('The channel must play.');
        assert.equal(holders.size, 1, 'Playing, it holds one place.');

        adb('emu', 'gsm', 'call', CALLER);
        try {
            await until(
                channel,
                stopped,
                'The phone rings: the channel must pause.'
            );
            const since = Date.now();
            await delay(20000);
            const during = await channel();
            assert.ok(
                stopped(during) && during.held === 1,
                `Twenty seconds later, it is as it was. Read: ${JSON.stringify(during)}`
            );
            await until(
                channel,
                ({ held }) => held === 0,
                'After 30 seconds, its place must be given back.'
            );
            const kept = Date.now() - since;
            assert.ok(kept > 27000, `Given back too soon: ${kept} ms.`);
            const before = sent;
            await delay(4000);
            assert.deepEqual(
                [holders.size, sent - before],
                [0, 0],
                'Given back, not a byte more.'
            );
            console.log(
                `SEEN the place given back ${(kept / 1000).toFixed(1)} s after the pause`
            );
            await delay(Math.max(0, since + 40000 - Date.now()));
        } finally {
            adb('emu', 'gsm', 'cancel', CALLER);
        }
        asked = [];
        await delay(3000);
        const after = await channel();
        assert.ok(
            stopped(after) && after.held === 0 && !asked.includes('channel'),
            `The call over, it waits for « Play ». Read: ${JSON.stringify(after)}`
        );
        console.log(
            'PASS a call of 40 s pauses the channel, then gives its place back; nothing starts again by itself'
        );

        asked = [];
        await page
            .locator('[data-test-id="player-controls-play"]')
            .first()
            .evaluate((button) => button.click());
        await plays('« Play » must bring the channel back.');
        const order = asked.filter(
            (what) => what === 'account' || what === 'channel'
        );
        assert.equal(
            order.filter((what) => what === 'channel').length,
            1,
            `Opened once, never twice: ${order}`
        );
        assert.equal(
            order[0],
            'account',
            `The place must be asked for first: ${order}`
        );
        assert.equal(holders.size, 1, 'Back, it holds one place.');
        console.log(
            'PASS « Play » asks for the place, then the channel is back at its present'
        );
    } finally {
        // The rest of this test, and the next ones, must find the phone as it was.
        await change('iptvnator', 'playlists', 'delete', [id]).catch(
            () => undefined
        );
        if ((await bases().catch(() => [])).includes('aurora-catalog'))
            await change('aurora-catalog', 'catalogs', 'clear', []).catch(
                () => undefined
            );
        await page.goto(start).catch(() => undefined);
        adb('reverse', '--remove', `tcp:${port}`);
        provider.close();
        provider.closeAllConnections();
    }
}

let device;
adb('reverse', 'tcp:43331', 'tcp:43331');
try {
    adb(
        'shell',
        'am',
        'start',
        '-n',
        'aurora.app/fr.aurora.telephone.ui.MainActivity'
    );
    device = (await _android.devices({ omitDriverInstall: true })).find(
        (value) => value.serial() === serial
    );
    assert.ok(device, 'Emulator was not found.');
    const page = await (await device.webView({ pkg: 'aurora.app' })).page();
    await page.waitForLoadState('domcontentloaded');
    await checkCall(page);
    const trailerUrl =
        'https://www.youtube-nocookie.com/embed/synthetic-trailer';
    await page.route(trailerUrl, (route) =>
        route.fulfill({
            contentType: 'text/html',
            body: '<video muted loop></video>',
        })
    );
    const trailer = page.locator('app-trailer-dialog');
    const trailerClip = readFileSync(
        new URL('../devserver/clip.webm', import.meta.url)
    ).toString('base64');
    async function playTrailer() {
        await page.evaluate((url) => {
            const dialog = document.createElement('app-trailer-dialog');
            dialog.innerHTML =
                '<iframe allow="autoplay"></iframe><button data-test-id="trailer-dialog-close">Close</button>';
            dialog.querySelector('button').onclick = () => dialog.remove();
            dialog.querySelector('iframe').src = url;
            document.body.append(dialog);
        }, trailerUrl);
        const video = trailer.frameLocator('iframe').locator('video');
        await video.evaluate(async (media, clip) => {
            media.src = `data:video/webm;base64,${clip}`;
            await media.play();
        }, trailerClip);
        assert.equal(await video.evaluate((media) => media.paused), false);
    }
    await page.evaluate(() => {
        document.body.innerHTML =
            '<video id="synthetic-video" loop muted></video><audio id="synthetic-audio" loop></audio>';
        document.querySelector('video').src =
            'http://127.0.0.1:43331/movie/synthetic-account/synthetic-secret/clip.webm';
        const pcm = new ArrayBuffer(44 + 160000);
        const header = new DataView(pcm);
        const text = (offset, value) =>
            Array.from(value).forEach((char, index) =>
                header.setUint8(offset + index, char.charCodeAt(0))
            );
        text(0, 'RIFF');
        header.setUint32(4, pcm.byteLength - 8, true);
        text(8, 'WAVE');
        text(12, 'fmt ');
        header.setUint32(16, 16, true);
        header.setUint16(20, 1, true);
        header.setUint16(22, 1, true);
        header.setUint32(24, 8000, true);
        header.setUint32(28, 16000, true);
        header.setUint16(32, 2, true);
        header.setUint16(34, 16, true);
        text(36, 'data');
        header.setUint32(40, 160000, true);
        document.querySelector('audio').src = URL.createObjectURL(
            new Blob([pcm], { type: 'audio/wav' })
        );
        window.TvShell.postMessage('["onReady"]');
        // What the page still has to write when it is left: it stays awake until then.
        window.addEventListener('aurora:leave', (event) => {
            event.detail.waitUntil(
                new Promise((resolve) => {
                    window.syntheticWritten = resolve;
                })
            );
        });
        window.syntheticTicks = 0;
        setInterval(() => {
            window.syntheticTicks++;
        }, 100);
    });
    const ticks = () => page.evaluate(() => window.syntheticTicks);
    const states = () =>
        page.evaluate(() =>
            Array.from(document.querySelectorAll('video,audio')).map(
                (media) => media.paused
            )
        );
    const start = () =>
        page.evaluate(() =>
            Promise.all(
                Array.from(document.querySelectorAll('video,audio')).map(
                    (media) => media.play()
                )
            )
        );
    async function waitPaused() {
        for (let attempt = 0; attempt < 30; attempt++) {
            const state = await states();
            if (state.length === 2 && state.every(Boolean)) return;
            await delay(100);
        }
        assert.fail('Background HTML media was not paused.');
    }
    await start();
    assert.deepEqual(await states(), [false, false]);
    await playTrailer();
    adb('shell', 'input', 'keyevent', '3');
    await waitPaused();
    await trailer.waitFor({ state: 'detached', timeout: 3000 });
    console.log(
        'PASS Home pauses native video and audio and closes the playing trailer'
    );
    // Simulate a late async player retry while the activity is hidden.
    await page.evaluate(() =>
        document.querySelectorAll('video,audio').forEach((media) => {
            media.play().catch(() => undefined);
        })
    );
    await waitPaused();
    console.log('PASS late background playback is stopped');
    // Hidden, everything written: the page's code stops for good, one minute and not a tick.
    await page.evaluate(() => window.syntheticWritten());
    await delay(2000);
    const asleep = await ticks();
    await delay(60000);
    assert.equal(await ticks(), asleep, 'A hidden page must not run.');
    console.log('PASS the hidden page sleeps once it has written everything');
    adb(
        'shell',
        'am',
        'start',
        '-n',
        'aurora.app/fr.aurora.telephone.ui.MainActivity'
    );
    await delay(300);
    assert.deepEqual(await states(), [true, true]);
    assert.equal(await trailer.count(), 0);
    await delay(1000);
    assert.ok(
        (await ticks()) > asleep,
        'The page must run again when it is back.'
    );
    console.log('PASS the page wakes up when the app is back');
    await start();
    assert.deepEqual(await states(), [false, false]);
    console.log(
        'PASS foreground permits explicit playback without autoplay on return'
    );
} finally {
    await device?.close();
    adb('reverse', '--remove', 'tcp:43331');
}
