/** The app's own server answers its page, nobody else, keeps its database (4.12), and reads it a film whose sound needs help (3.50).
 * Requires a debug APK on a test emulator and ffmpeg-static.
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-page-key.mjs emulator-5554
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _android } from '@playwright/test';
import { build } from 'esbuild';

const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-') && process.env.ANDROID_HOME,
    'Set ANDROID_HOME and pass an emulator serial.'
);
const adb = (...args) =>
    execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        ['-s', serial, ...args],
        { encoding: 'utf8', timeout: 20000, maxBuffer: 64 * 1024 * 1024 }
    ).trim();

const TARGET = '{"url":"http://provider.example/"}';
// The search of the phone needs it, and Android's own SQLite has it not: the one the app brings answers.
const QUESTION =
    '{"w":"synthetic","t":false,"s":"SELECT sqlite_compileoption_used(?)","p":["ENABLE_FTS5"]}';
// Its native code tells a fault through a class it knows by name, which the build of the app could have renamed.
const FAULT = '{"w":"synthetic","t":false,"s":"SELECT * FROM nowhere","p":[]}';
const ROUTES = [
    ['GET', '/'],
    ['GET', '/index.html'],
    ['GET', '/assets/app-config.js'],
    ['GET', '/tvshell/phone.js'],
    ['GET', '/film?u=http%3A%2F%2Fprovider.example%2Ffilm.mkv'],
    ['GET', '/film/tracks?u=http%3A%2F%2Fprovider.example%2Ffilm.mkv'],
    ['GET', '/film/languages?u=http%3A%2F%2Fprovider.example%2Ffilm.mkv'],
    ['GET', '/film/leave?u=http%3A%2F%2Fprovider.example%2Ffilm.mkv'],
    ['GET', '/film/subtitles?u=http%3A%2F%2Fprovider.example%2Ffilm.mkv'],
    ['GET', '/film/subtitle/1.png'],
    ['GET', '/api/health'],
    ['GET', '/api/config.js'],
    ['GET', '/api/xtream?targetId=synthetic'],
    ['POST', '/api/provider-targets', TARGET],
    ['POST', '/api/base', QUESTION],
    ['OPTIONS', '/api/provider-targets'],
];
const WRONG_COOKIES = [
    undefined,
    'theme=dark',
    'aurora-page=',
    `aurora-page=${'0'.repeat(64)}`,
];

const FILM_SECONDS = 4;
/** Its first sound is all noise, its second all silence: the bytes decoded say which one plays. */
const SOUNDS = [
    { index: 0, language: 'eng', title: 'English' },
    { index: 1, language: 'fre', title: 'Français' },
];
/** As mkvmerge makes one: a block may hold several pieces of its Vorbis sounds, whose length is not said, and empty space follows its tracks. */
function vorbisFilm() {
    const film = execFileSync(
        createRequire(import.meta.url)('ffmpeg-static'),
        [
            ...[
                '-hide_banner',
                '-loglevel',
                'error',
                '-f',
                'lavfi',
                '-i',
                'testsrc2=s=320x180:r=25',
                '-f',
                'lavfi',
                '-i',
                'anoisesrc=r=48000',
                '-f',
                'lavfi',
                '-i',
                'anullsrc=r=48000:cl=mono',
                '-f',
                'srt',
                '-i',
                'pipe:0',
            ],
            ...['-map', '0', '-map', '1', '-map', '2', '-map', '3'],
            ...['-metadata:s:s:0', 'language=fre', '-c:s', 'srt'],
            ...SOUNDS.flatMap(({ index, language, title }) => [
                `-metadata:s:a:${index}`,
                `language=${language}`,
                `-metadata:s:a:${index}`,
                `title=${title}`,
            ]),
            ...[
                '-c:v',
                'libvpx',
                '-deadline',
                'realtime',
                '-c:a',
                'libvorbis',
                '-t',
                `${FILM_SECONDS}`,
                '-live',
                '1',
                '-f',
                'matroska',
                'pipe:1',
            ],
        ],
        {
            timeout: 60000,
            maxBuffer: 64 * 1024 * 1024,
            input: '1\n00:00:01,000 --> 00:00:03,000\nBonjour\n',
        }
    );
    // The first one is only its place, in the summary.
    const size = film.lastIndexOf(Buffer.from('1654ae6b', 'hex')) + 4;
    assert.ok(size > 4, 'ffmpeg wrote no tracks.');
    const wide = Math.clz32(film[size]) - 23;
    let length = film[size] & (0xff >> wide);
    for (let at = 1; at < wide; at++) length = length * 256 + film[size + at];
    const end = size + wide + length;
    // Each sound's track: what ffmpeg says of its pieces, when it does (its Linux build may not), is emptied, in place.
    let sounds = 0;
    for (
        let sound = film.indexOf('A_VORBIS', size);
        sound > 0 && sound < end;
        sound = film.indexOf('A_VORBIS', sound + 1)
    ) {
        const several = film.lastIndexOf(Buffer.from('9c8100', 'hex'), sound);
        assert.ok(
            several > size && sound - several < 96,
            `ffmpeg no longer writes the sound as it did: ${film.toString('hex', size, size + 200)}`
        );
        film[several + 2] = 1;
        const said = film
            .subarray(0, sound + 64)
            .indexOf(Buffer.from('23e383', 'hex'), several);
        if (said > 0) film.set([0xec, film[said + 3] + 2], said);
        sounds++;
    }
    assert.equal(sounds, SOUNDS.length);
    return Buffer.concat([
        film.subarray(0, end),
        Buffer.from('ec4100', 'hex'),
        Buffer.alloc(256),
        film.subarray(end),
    ]);
}

const PLAIN_SECONDS = 40;
/** One sound, no subtitle: the page plays it by itself. Ten megabytes or so, more than it reads ahead; its index comes last, where a jump looks first. */
function plainFilm() {
    const folder = mkdtempSync(join(tmpdir(), 'aurora-film-'));
    const file = join(folder, 'plain.mkv');
    try {
        execFileSync(
            createRequire(import.meta.url)('ffmpeg-static'),
            [
                ...['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i'],
                'testsrc2=s=320x180:r=25,noise=alls=60:allf=t',
                ...['-f', 'lavfi', '-i', 'sine=frequency=440:r=48000'],
                ...['-c:v', 'libvpx', '-deadline', 'realtime', '-g', '25'],
                ...['-b:v', '2M', '-minrate', '2M', '-maxrate', '2M'],
                ...['-c:a', 'libopus', '-t', `${PLAIN_SECONDS}`, file],
            ],
            { timeout: 120000 }
        );
        return readFileSync(file);
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

/** Where a track says that its pieces last 1024 samples at 48000 Hz, as the app writes it; -1 nowhere. */
const lengthSaid = (film) =>
    film.indexOf(Buffer.from('23e3838401458555', 'hex'));

/** The page's side of its database, which nothing in the page opens yet. */
async function pageDatabase() {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const { outputFiles } = await build({
        stdin: {
            contents:
                "import { openPhoneDatabase } from './phone-database'; globalThis.phoneBase = openPhoneDatabase();",
            resolveDir: join(root, 'libs/services/src/lib'),
        },
        bundle: true,
        write: false,
        tsconfig: join(root, 'tsconfig.base.json'),
    });
    return outputFiles[0].text;
}

let reversed;
let provider;
let forwarded;
/** Through adb, a request reaches the phone's 127.0.0.1 as another app's would. */
function askAsAnotherApp(method, path, cookie, body) {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (body)
        Object.assign(headers, {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
        });
    return new Promise((resolve, reject) => {
        const asked = request(
            {
                host: '127.0.0.1',
                port: forwarded,
                method,
                path,
                headers,
                agent: false,
                timeout: 20000,
            },
            (answer) => {
                let text = '';
                answer.setEncoding('utf8');
                answer.on('data', (chunk) => {
                    text += chunk;
                });
                answer.on('end', () =>
                    resolve({
                        status: answer.statusCode,
                        headers: answer.headers,
                        text,
                    })
                );
            }
        );
        asked.on('timeout', () =>
            asked.destroy(new Error(`no answer: ${method} ${path}`))
        );
        asked.on('error', reject);
        asked.end(body);
    });
}

const device = (await _android.devices({ omitDriverInstall: true })).find(
    (value) => value.serial() === serial
);
assert.ok(device, 'Emulator was not found.');
try {
    adb(
        'shell',
        'am',
        'start',
        '-W',
        '-n',
        'aurora.app/fr.aurora.telephone.ui.MainActivity'
    );
    const page = await (await device.webView({ pkg: 'aurora.app' })).page();
    const opened = () =>
        page.waitForFunction(
            () =>
                window.AuroraPhone && !document.getElementById('initial-splash')
        );
    await opened();
    forwarded = adb('forward', 'tcp:0', `tcp:${new URL(page.url()).port}`);

    for (const [method, path, body] of ROUTES) {
        for (const cookie of WRONG_COOKIES) {
            const answer = await askAsAnotherApp(method, path, cookie, body);
            const what = `${method} ${path} with ${cookie ?? 'no cookie'}`;
            assert.equal(answer.status, 403, what);
            assert.equal(
                answer.text,
                "Only the app's own page is served",
                what
            );
            assert.equal(
                answer.headers['access-control-allow-origin'],
                undefined,
                what
            );
        }
    }
    console.log('PASS another app of the phone gets nothing from the server');

    // The same server, at the same moment, answers its page: the refusals above are the key's.
    const seen = () =>
        page.evaluate(
            async ({ target, question, fault }) => {
                const status = async (path, options) =>
                    (await fetch(path, options)).status;
                const base = async (body) =>
                    (await fetch('/api/base', { method: 'POST', body })).json();
                return {
                    cookie: document.cookie,
                    file: await status('/assets/app-config.js', {
                        cache: 'no-store',
                    }),
                    health: await status('/api/health'),
                    target: await status('/api/provider-targets', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: target,
                    }),
                    base: (await base(question)).r,
                    fault: /no such table: nowhere/.test(
                        (await base(fault)).message
                    ),
                };
            },
            { target: TARGET, question: QUESTION, fault: FAULT }
        );
    const letIn = {
        cookie: '',
        file: 200,
        health: 200,
        target: 200,
        base: [[1]],
        fault: true,
    };
    assert.deepEqual(await seen(), letIn);
    await page.reload();
    await opened();
    assert.deepEqual(await seen(), letIn, 'after a reload');
    console.log('PASS the page is served, and cannot read the key itself');

    // The worker the app brings, its own SQLite and this phone's browser: a catalogue is written, searched, and stopped on the way.
    await page.evaluate(await pageDatabase());
    const COUNT = 20_000;
    const kept = await page.evaluate(async (count) => {
        const films = Array.from({ length: count }, (_, at) => ({
            name: `Été ${at + 1}`,
            stream_id: at + 1,
            category_id: '1',
            stream_icon: '',
            rating: '5',
            added: String(1_700_000_000 + at),
            container_extension: 'mkv',
        }));
        const accounts = ['synthetic-whole', 'synthetic-stopped'];
        for (const id of accounts) {
            await phoneBase.dbCreatePlaylist({
                id,
                name: id,
                serverUrl: `http://${id}.example`,
                username: 'synthetic',
                password: 'synthetic',
                type: 'xtream',
            });
            await phoneBase.dbSaveCategories(
                id,
                [{ category_name: 'Films', category_id: '1' }],
                'movies'
            );
        }
        const [whole, stopped] = accounts;
        const written = async (id) =>
            (await phoneBase.dbCountContentByType(id)).movie;
        const start = performance.now();
        await phoneBase.dbSaveContent(whole, films, 'movie');
        const saved = performance.now();
        const found = await phoneBase.dbSearchContent(whole, 'ete 19999', [
            'movie',
        ]);
        const searched = performance.now();
        // An older SQLite than the PC's: linking a favorite to its title was refused here alone.
        await phoneBase.dbAddFavorite(
            found.find(({ title }) => title === 'Été 19999')?.id,
            whole
        );
        await phoneBase.dbSetAppState(
            `xtream-import-status:${whole}:movie`,
            'completed'
        );
        const favorites = await phoneBase.dbGetFavorites(whole);
        const leave = phoneBase.onDbOperationEvent(({ status }) => {
            if (status === 'started') void phoneBase.dbCancelOperation('long');
        });
        const end = await phoneBase
            .dbSaveContent(stopped, films, 'movie', 'long')
            .then(
                () => 'went on to its end',
                ({ name }) => name
            );
        leave();
        const counts = [await written(whole), await written(stopped)];
        for (const id of accounts) await phoneBase.dbDeletePlaylist(id);
        return {
            found: found.map(({ title }) => title),
            favorites: favorites.map(({ title, catalog_status }) => [
                title,
                catalog_status,
            ]),
            end,
            counts,
            left: await written(whole),
            ms: {
                save: Math.round(saved - start),
                search: Math.round(searched - saved),
            },
        };
    }, COUNT);
    assert.ok(kept.found.includes('Été 19999'), JSON.stringify(kept));
    assert.deepEqual(
        kept.favorites,
        [['Été 19999', 'present']],
        JSON.stringify(kept)
    );
    assert.equal(kept.end, 'AbortError', JSON.stringify(kept));
    assert.equal(kept.counts[0], COUNT);
    assert.ok(
        kept.counts[1] < COUNT,
        'An import that was stopped must not go on to its end.'
    );
    assert.equal(kept.left, 0);
    console.log(
        `PASS the page writes, finds, keeps a favorite and stops in the app's database (${COUNT} films in ${kept.ms.save} ms, a search in ${kept.ms.search} ms)`
    );

    const film = vorbisFilm();
    assert.equal(lengthSaid(film), -1, 'The film itself must not say it.');
    const plain = plainFilm();
    const asked = [];
    /** Those of « /mute.mkv », which takes the question and says nothing. */
    const silences = [];
    provider = createServer((ask, answer) => {
        if (ask.url === '/mute.mkv') return void silences.push(answer);
        asked.push(ask.headers.range);
        const sent = ask.url === '/plain.mkv' ? plain : film;
        const from = Number(/bytes=(\d+)-/.exec(ask.headers.range)?.[1] ?? 0);
        const place = ask.headers.range
            ? {
                  'Content-Range': `bytes ${from}-${sent.length - 1}/${sent.length}`,
              }
            : {};
        answer.writeHead(ask.headers.range ? 206 : 200, {
            'Content-Type': 'video/x-matroska',
            'Content-Length': sent.length - from,
            ...place,
        });
        answer.end(sent.subarray(from));
    }).listen(0, '127.0.0.1');
    await once(provider, 'listening');
    reversed = adb('reverse', 'tcp:0', `tcp:${provider.address().port}`);
    const url = `http://127.0.0.1:${reversed}/film.mkv`;
    const play = (track) =>
        page.evaluate(
            async ({ url, track }) => {
                const video = document.createElement('video');
                video.muted = true;
                video.src = window.AuroraPhone.film(url, 'vorbis', track);
                document.body.append(video);
                const ended = new Promise((resolve, reject) => {
                    video.onended = resolve;
                    video.onerror = () =>
                        reject(
                            new Error(
                                `the film stopped: ${video.error?.message}`
                            )
                        );
                    setTimeout(
                        () =>
                            reject(
                                new Error(
                                    `the film is still at ${video.currentTime} s`
                                )
                            ),
                        30000
                    );
                });
                await Promise.all([ended, video.play()]);
                const played = {
                    seconds: video.currentTime,
                    sound: video.webkitAudioDecodedByteCount,
                };
                video.remove();
                return played;
            },
            { url, track }
        );

    const listed = await page.evaluate(
        (url) => window.AuroraPhone.filmTracks(url),
        url
    );
    assert.deepEqual(listed, { audioTracks: SOUNDS });
    const noise = await play(0);
    assert.equal(
        asked.filter((range) => range === 'bytes=0-').length,
        1,
        `The film must go on with the connection its sounds were read on: ${asked}`
    );
    const silence = await play(1);
    // Played twice, its only line is said once.
    const subtitles = await page.evaluate(
        (url) => window.AuroraPhone.filmSubtitles(url, 0),
        url
    );
    const [line] = subtitles.cues;
    assert.deepEqual(subtitles, {
        tracks: [{ index: 0, language: 'fre', title: '' }],
        cues: [{ ...line, track: 0, text: 'Bonjour' }],
        next: 1,
    });
    // The film starts a few milliseconds late, for its sound.
    assert.ok(
        Math.abs(line.startSeconds - 1) < 0.1 &&
            Math.abs(line.endSeconds - 3) < 0.1,
        JSON.stringify(line)
    );
    console.log('PASS the subtitles of a film the app reads are said');
    const counted = await page.evaluate(
        (url) => window.AuroraPhone.filmLanguages(url),
        url
    );
    // Android's player opens it: no address for the page.
    assert.deepEqual(counted, {
        sounds: SOUNDS.length,
        subtitles: 1,
        kept: false,
    });
    console.log('PASS the sounds and subtitles of a film are counted');

    const mute = url.replace('film.mkv', 'mute.mkv');
    for (const ask of ['filmLanguages', 'filmTracks']) {
        silences.length = 0;
        const said = await page.evaluate(
            async ({ ask, mute }) => {
                const since = performance.now();
                const question = () => window.AuroraPhone[ask](mute, 1);
                const answers = [await question(), await question()];
                return { answers, ms: performance.now() - since };
            },
            { ask, mute }
        );
        assert.deepEqual(said.answers, [{ silent: true }, { silent: true }]);
        assert.ok(said.ms > 1900 && said.ms < 6000, `${ask}: ${said.ms} ms`);
        assert.equal(
            silences.length,
            1,
            `${ask}: a silent provider is asked once`
        );
        const gone = once(silences[0], 'close', {
            signal: AbortSignal.timeout(5000),
        });
        await page.evaluate((mute) => window.AuroraPhone.filmLeft(mute), mute);
        await gone;
    }
    console.log('PASS a provider that says nothing is told, then left');
    for (const played of [noise, silence])
        assert.ok(
            played.seconds > FILM_SECONDS - 0.5 && played.sound > 0,
            JSON.stringify(played)
        );
    assert.ok(
        noise.sound > 10 * silence.sound,
        `The sound asked must be the one that plays: ${JSON.stringify({ noise, silence })}`
    );
    console.log(
        `PASS a film the app reads plays in the sound asked (${noise.sound} bytes of noise, ${silence.sound} of silence)`
    );

    const read = await page.evaluate(async (url) => {
        const address = window.AuroraPhone.film(url, 'vorbis');
        const bytes = new Uint8Array(
            await (await fetch(address)).arrayBuffer()
        );
        return { address, bytes: Array.from(bytes) };
    }, url);
    assert.ok(
        read.address.startsWith(new URL('/film?u=', page.url()).href),
        read.address
    );
    const given = Buffer.from(read.bytes);
    assert.equal(given.length, film.length);
    assert.ok(
        lengthSaid(given) > 0,
        'The page must read how long a piece of the sound lasts.'
    );
    const rest = film.length - 100_000;
    assert.ok(
        rest > 0 && given.subarray(-rest).equals(film.subarray(-rest)),
        'The rest of the film must not move.'
    );
    assert.ok(
        asked.length >= 3,
        'The page must have read the film from its provider.'
    );
    console.log(
        `PASS a film in Vorbis is read through the app to its end (${noise.sound} bytes of sound)`
    );

    asked.length = 0;
    const jumped = await page.evaluate(
        async ({ url, places }) => {
            const { address, ...found } =
                await window.AuroraPhone.filmLanguages(url);
            const video = document.createElement('video');
            video.muted = true;
            const says = (event) =>
                new Promise((resolve, reject) => {
                    const where = () =>
                        `no « ${event} », at ${video.currentTime} s: ${video.error?.message}`;
                    video.addEventListener(event, resolve, { once: true });
                    video.addEventListener(
                        'error',
                        () => reject(new Error(where())),
                        { once: true }
                    );
                    setTimeout(() => reject(new Error(where())), 20000);
                });
            video.src = address;
            document.body.append(video);
            await Promise.all([says('playing'), video.play()]);
            for (const place of places) {
                video.currentTime = place;
                await says('seeked');
            }
            await says('ended');
            const { currentTime, webkitAudioDecodedByteCount } = video;
            video.remove();
            return { found, currentTime, sound: webkitAudioDecodedByteCount };
        },
        {
            url: url.replace('film.mkv', 'plain.mkv'),
            places: [PLAIN_SECONDS - 10, 8, PLAIN_SECONDS - 3],
        }
    );
    assert.deepEqual(jumped.found, { sounds: 1, subtitles: 0, kept: true });
    assert.ok(
        jumped.currentTime > PLAIN_SECONDS - 0.5 && jumped.sound > 0,
        JSON.stringify(jumped)
    );
    assert.equal(
        asked.filter((range) => range === 'bytes=0-').length,
        1,
        `The page must go on with the connection the film was counted on: ${asked}`
    );
    assert.ok(asked.length > 1, 'A jump must ask for another place.');
    console.log(
        `PASS a film with nothing to choose from plays on the connection it was counted on, three jumps and its end (${asked.length} requests, ${plain.length} bytes)`
    );

    assert.ok(
        !adb('logcat', '-d').includes('aurora-page='),
        'The key must never be logged.'
    );
    console.log('PASS the key is not in the phone log');
} finally {
    if (forwarded) adb('forward', '--remove', `tcp:${forwarded}`);
    if (reversed) adb('reverse', '--remove', `tcp:${reversed}`);
    provider?.close();
    await device.close();
}
