// The sound at the start of a relayed film, in ms (5-5, window 5, 27 Nov 2026). Hugo, 26 Nov 2026 at 23:48: « le convertisseur
// de son au debut d'une serie et ou film on puet aller plus vite ? »; 27 Nov at 00:35: « faire en sorte qu'il va plus vite et
// du coup mettre un verrou ». The lock of the cause is `audio-relay-fragments.spec.ts`; this is the ceiling in ms.
//
// Runs in the copy's Electron (hidden window, page muted; launched on the hidden desktop by audio-relay-start.sh). It reads
// THE APP'S OWN ffmpeg arguments by transpiling `audio-relay-args.ts` (no copy kept by hand), then, for each pass:
//   - the witness: ffmpeg's track probe on the film (`buildAudioRelayProbeArgs`), which 5-5 does not touch — a loaded machine
//     makes it slow, and then nothing is judged;
//   - « from 0 » (a film whose sound needs the relay, from its start): a <video> on the relay, from the relay's request to the
//     first decoded sound (`webkitAudioDecodedByteCount`, polled by setTimeout — requestAnimationFrame beats once a second in a
//     hidden window);
//   - « resume at 60 s » (a resume, and a far place on the bar: from the keyframe there, 5-REPRISE-RELAYEE-IMAGE-CLE-F3), then a 2 h
//     MP4, its 3 MB table last, « from 0 » and « resume at 1 h » (5-REPRISE-RELAYEE-TROIS-DEMANDES-F3, 24 Dec 2026): the same
//     time, by THE APP'S OWN `AudioRelayServer`, set as the player's (audio-relay.events.ts). It lists the film's tracks first, as
//     at each opening, out of the time: what that listing read of the film is not asked of the provider again;
//   - « resume at 60 s, led elsewhere » (5-SAUT-RELAYE-ADRESSE-REDEMANDEE-F4, 24 Dec 2026): the same resume at a panel that answers
//     the film's address by a redirect, 120 ms later. The listing was led there already: the resume must cost what the one above does.
//     The lock of the cause is `audio-relay-source.spec.ts`;
//   - « restart from 60 s » (« Recommencer depuis le début », 5-6): the relay plays at 1 min, then the same <video> swaps to
//     the relay at 0, as `HtmlVideoAudioRelay.seek` does; from the swap to its first sound;
//   - « jump of 10 s, kept » (5-LECTEUR-GESTES-F5, 22 Dec 2026; Hugo: « convertisseur son, image, avant c'est de 10 secondes »): the
//     relay plays at 1 min, then the same <video> asks for 1 min 10, which the app's `KeptRelayRun` already converted: ffmpeg
//     and the provider are not asked again. The lock of the cause is `audio-relay-kept.spec.ts`;
//   - « convert from 0 » and « convert, jump of 10 s » (23 Dec 2026): the same start and the same jump, for a film whose picture is
//     converted too (`convertVideo`, C367 C). Its ceilings read `playing`: the picture and the sound are both there.
// The server plays a provider: 40 ms before each answer, one 2.5 MB/s line shared by all connections; the film is 120 s of
// 1280×720 at 25 i/s, one keyframe every 4 s, ≈ 4 Mb/s, AC-3 sound (made once, in <main>/.aurora/audio-relay-start/).
// Usage: <electron.exe> audio-relay-start.cjs <out.json> [passes=3] [--old-args | --direct | --ask-again]
//   --old-args: the arguments without `-frag_duration`, as before 5-5, nothing kept, a resume exact — every ceiling must fall there.
//   --direct: ffmpeg straight at the provider, nothing of the film kept, as before 5-REPRISE-RELAYEE-TROIS-DEMANDES-F3 — the resume's
//   ceiling and the MP4's must fall there.
//   --ask-again: the address a film led to never answers in time, so its own is asked at each start, as before
//   5-SAUT-RELAYE-ADRESSE-REDEMANDEE-F4 — the ceiling of the resume led elsewhere must fall there, and it alone.
const { app, BrowserWindow } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { loadAppTs } = require('./load-app-ts.cjs');
const { mainFolder } = require('./main-folder.cjs');

const ROOT = path.resolve(__dirname, '../..');
const MAIN = mainFolder(ROOT);
const FOLDER = path.join(MAIN, '.aurora', 'audio-relay-start');
const OUT = process.argv[2] || path.join(FOLDER, 'result.json');
const PASSES = Number(process.argv[3] || 3);
const OLD_ARGS = process.argv.includes('--old-args');
const DIRECT = OLD_ARGS || process.argv.includes('--direct');
const ASK_AGAIN = process.argv.includes('--ask-again');
const RATE = 2500000;
const LATENCY = 40;
/** A panel's own answer, when it leads a film elsewhere. */
const LED_LATENCY = 120;

// Every `.ts` it requires is transpiled the same way: since 3R-SOUS-TITRES-FILM (3 Dec 2026), `audio-relay-args.ts` imports
// `./audio-relay-subtitles`, which plain require() could not find — the lock threw at load, and Electron's error box held the
// hidden desktop until someone killed it (window 5, 12 Dec 2026 at 05:25: 26 min, the whole queue behind it). And the workspace
// aliases resolve (`@iptvnator/shared/interfaces`, through `secure-https.ts`): load-app-ts.cjs (3R-VERROU-SON-ALIAS-NON-RESOLU-F2).
function loadRelay(file) {
    return loadAppTs(
        ROOT,
        `apps/electron-backend/src/app/services/audio-relay/${file}`
    );
}

const FFMPEG = require(path.join(ROOT, 'node_modules', 'ffmpeg-static'));
let appArgs;
let appElement;
let appServer;
let appSource;
try {
    appArgs = loadRelay('audio-relay-args.ts');
    appElement = loadRelay('audio-relay-element.ts');
    appServer = loadRelay('audio-relay.server.ts');
    appSource = loadRelay('audio-relay-source.ts');
} catch (error) {
    // Never Electron's error box: it waits for a click nobody gives on the hidden desktop.
    console.error(
        `the app's relay could not be read: ${error && error.stack ? error.stack : error}`
    );
    app.exit(2);
    process.exit(2);
}
const { buildAudioRelayArgs, buildAudioRelayProbeArgs } = appArgs;
const { MP4_HEADERS, serveRelayElement } = appElement;

function relayArgs(url, start, convertVideo = false) {
    return asAsked(buildAudioRelayArgs({ url, convertVideo }, start));
}

/** The app's arguments, or with --old-args those of before 5-5. */
function asAsked(given) {
    const args = [...given];
    if (!OLD_ARGS) return args;
    const at = args.indexOf('-frag_duration');
    if (at >= 0) args.splice(at, 2);
    return args;
}

function makeFilm() {
    fs.mkdirSync(FOLDER, { recursive: true });
    const film = path.join(FOLDER, 'film-ac3.mkv');
    if (fs.existsSync(film)) return film;
    const made = spawnSync(
        FFMPEG,
        [
            '-hide_banner',
            '-loglevel',
            'error',
            '-y',
            '-f',
            'lavfi',
            '-i',
            'testsrc2=size=1280x720:rate=25',
            '-f',
            'lavfi',
            '-i',
            'sine=frequency=440:sample_rate=48000',
            '-t',
            '120',
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-b:v',
            '4M',
            '-maxrate',
            '4M',
            '-bufsize',
            '8M',
            '-pix_fmt',
            'yuv420p',
            '-g',
            '100',
            '-keyint_min',
            '100',
            '-sc_threshold',
            '0',
            '-c:a',
            'ac3',
            '-b:a',
            '384k',
            `${film}.part.mkv`,
        ],
        { windowsHide: true }
    );
    if (made.status !== 0) throw new Error(`ffmpeg: ${made.stderr}`);
    fs.renameSync(`${film}.part.mkv`, film);
    return film;
}

/** 2 h in a small picture: its table, written last as ffmpeg does, weighs 3 MB, like a real film's. Made once. */
function makeLongMp4() {
    const film = path.join(FOLDER, 'film-2h-ac3.mp4');
    if (fs.existsSync(film)) return film;
    // prettier-ignore
    const made = spawnSync(FFMPEG, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', 'testsrc2=size=128x72:rate=25',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
        '-t', '7200', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
        '-g', '100', '-keyint_min', '100', '-sc_threshold', '0',
        '-c:a', 'ac3', '-b:a', '64k', `${film}.part.mp4`,
    ], { windowsHide: true });
    if (made.status !== 0) throw new Error(`ffmpeg: ${made.stderr}`);
    fs.renameSync(`${film}.part.mp4`, film);
    return film;
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

// The shared line: each chunk books its passage after the others'.
let lineFree = 0;
async function passTheLine(bytes) {
    const now = performance.now();
    lineFree = Math.max(lineFree, now) + (bytes / RATE) * 1000;
    const delay = lineFree - now;
    if (delay > 1) await wait(delay);
}

async function serveFile(req, res, film) {
    await wait(LATENCY);
    const size = fs.statSync(film).size;
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range && range[2] ? Number(range[2]) : size - 1;
    res.writeHead(range ? 206 : 200, {
        'Content-Type': film.endsWith('.mp4')
            ? 'video/mp4'
            : 'video/x-matroska',
        'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
        'Content-Length': end - start + 1,
    });
    if (req.method === 'HEAD' || res.destroyed) {
        res.end();
        return;
    }
    for await (const chunk of fs.createReadStream(film, {
        start,
        end,
        highWaterMark: 32768,
    })) {
        if (res.destroyed) return;
        await passTheLine(chunk.length);
        if (res.destroyed) return;
        if (!res.write(chunk))
            await new Promise((done) => {
                const go = () => {
                    res.off('drain', go);
                    res.off('close', go);
                    done();
                };
                res.on('drain', go);
                res.on('close', go);
            });
    }
    res.end();
}

function probe(url) {
    return new Promise((done) => {
        const t0 = performance.now();
        const child = spawn(FFMPEG, buildAudioRelayProbeArgs({ url }), {
            windowsHide: true,
            stdio: ['ignore', 'ignore', 'pipe'],
        });
        child.stderr.resume();
        child.on('close', () => done(Math.round(performance.now() - t0)));
    });
}

const PAGE = `
window.relay = function (src) {
  const v = document.createElement('video');
  v.preload = 'auto';
  document.body.appendChild(v);
  const t0 = performance.now();
  const m = {};
  v.addEventListener('playing', () => { if (m.playing == null) m.playing = Math.round(performance.now() - t0); });
  v.addEventListener('error', () => { m.error = v.error && v.error.code; });
  const sound = () => {
    if (m.sound == null && v.webkitAudioDecodedByteCount > 0) m.sound = Math.round(performance.now() - t0);
    if (m.sound == null && performance.now() - t0 < 20000) setTimeout(sound, 2);
  };
  setTimeout(sound, 2);
  v.src = src; v.play().catch(() => {});
  return new Promise((done) => {
    const turn = () => {
      if ((m.sound != null && m.playing != null) || m.error || performance.now() - t0 > 20000) {
        v.pause(); v.removeAttribute('src'); v.load(); v.remove(); done(m);
      } else setTimeout(turn, 5);
    };
    turn();
  });
};
// « Recommencer depuis le début » as the app does it (html-video-audio-relay.ts, seek → load): the relay plays at 1 min,
// then the same <video> gets the relay at 0 and load()s it; timed from that swap to its first sound. With « kept », the
// swap waits until the relay says it holds that second (204).
window.restart = async function (from, to, kept) {
  const v = document.createElement('video');
  v.preload = 'auto';
  document.body.appendChild(v);
  const m = {};
  const until = (ok, ms) => new Promise((done) => {
    const t = performance.now();
    const turn = () => (ok() || performance.now() - t > ms ? done(ok()) : setTimeout(turn, 2));
    turn();
  });
  v.src = from; v.play().catch(() => {});
  if (!(await until(() => v.webkitAudioDecodedByteCount > 0 && v.currentTime > 0.5, 20000))) {
    m.error = 'no sound at 1 min';
  } else if (kept && !(await window.isKept(to))) {
    m.error = 'that second was never kept';
  } else {
    let playing = null;
    const t0 = performance.now();
    v.addEventListener('playing', () => { if (playing == null) playing = Math.round(performance.now() - t0); });
    v.src = to; v.load(); v.play().catch(() => {});
    m.reset = v.webkitAudioDecodedByteCount;
    if (await until(() => v.webkitAudioDecodedByteCount > 0 && playing != null, 20000)) {
      m.sound = Math.round(performance.now() - t0);
      m.playing = playing;
    } else m.error = v.error ? v.error.code : 'no sound after the restart';
  }
  v.pause(); v.removeAttribute('src'); v.load(); v.remove();
  return m;
};
window.isKept = async function (url) {
  const t = performance.now();
  while (performance.now() - t < 20000) {
    if ((await fetch(url, { method: 'HEAD' })).status === 204) return true;
    await new Promise((done) => setTimeout(done, 50));
  }
  return false;
};
0;
`;

const CHAINS = {
    from_0: 'relay?start=0',
    convert_from_0: 'relay?start=0&convert',
};
/** By the app's own server, the film's tracks listed first. */
const OPENED = {
    resume_60: ['film-ac3.mkv', 60],
    resume_60_led: ['led/film-ac3.mkv', 60],
    mp4_from_0: ['film-2h-ac3.mp4', 0],
    mp4_resume_1h: ['film-2h-ac3.mp4', 3600],
};

process.on('unhandledRejection', (e) => {
    console.error('FAILED', e && (e.message || e));
    app.exit(2);
});

app.whenReady().then(async () => {
    const films = {
        '/film-ac3.mkv': makeFilm(),
        '/film-2h-ac3.mp4': makeLongMp4(),
    };
    let base = '';
    const spawnRelay = (start, convert) =>
        spawn(FFMPEG, relayArgs(`${base}/film-ac3.mkv`, start, convert), {
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'ignore'],
        });
    // The player's one ffmpeg, held and started as the app's server does.
    let session = null;
    let resumeArgs = null;
    const runner = {
        keepConverted: true,
        spawnProcess: (binary, given) =>
            spawn(binary, asAsked(given), {
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'ignore'],
            }),
    };
    /** A film opened as the player opens it, by a server that knows nothing of it yet. */
    const openFilm = async (name) => {
        const relay = new appServer.AudioRelayServer({
            binary: () => FFMPEG,
            everyAudioTrack: true,
            filmSubtitles: true,
            keepConverted: !OLD_ARGS,
            endsWhenCut: true,
            sources: DIRECT
                ? undefined
                : new appSource.RelaySources(
                      undefined,
                      undefined,
                      undefined,
                      ASK_AGAIN ? 0 : undefined
                  ),
            spawnProcess: (binary, given, extraPipes = 0) => {
                const args = asAsked(given);
                if (args.includes('-ss')) resumeArgs ??= args;
                return spawn(binary, args, {
                    windowsHide: true,
                    stdio: [
                        'ignore',
                        'pipe',
                        'pipe',
                        ...Array(extraPipes).fill('pipe'),
                    ],
                });
            },
        });
        const source = { url: `${base}/${name}` };
        const listed = await relay.inspectDetails(source);
        // Unread, the first request would list them again, inside the time.
        if (!listed.subtitles)
            throw new Error(
                `${name}: its tracks were not read (${listed.verdict})`
            );
        const opened = await relay.open(source, 1, {
            subtitleTracks: listed.subtitles,
        });
        return { relay, url: opened.url };
    };
    const stopRun = () => {
        session?.kept?.stop();
        session?.process?.kill();
        session = null;
    };
    const serveKept = (req, res, start, convert) => {
        if (req.method === 'HEAD') {
            const status = session?.kept?.holds(start, false) ? 204 : 200;
            res.writeHead(status, { 'Access-Control-Allow-Origin': '*' }).end();
            return;
        }
        if (!OLD_ARGS && session?.kept?.answerJump(start, false, res)) return;
        stopRun();
        session = {
            source: { url: `${base}/film-ac3.mkv`, convertVideo: convert },
            subtitles: null,
            process: null,
            kept: null,
        };
        serveRelayElement(runner, session, start, false, FFMPEG, res);
    };
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (films[url.pathname]) {
            void serveFile(req, res, films[url.pathname]);
            return;
        }
        if (url.pathname.startsWith('/led/')) {
            const Location = url.pathname.slice('/led'.length);
            void wait(LED_LATENCY).then(() =>
                res.writeHead(302, { Location }).end()
            );
            return;
        }
        const start = Number(url.searchParams.get('start') || 0);
        const convert = url.searchParams.has('convert');
        if (url.pathname === '/kept') {
            serveKept(req, res, start, convert);
            return;
        }
        if (url.pathname === '/relay') {
            const child = spawnRelay(start, convert);
            res.writeHead(200, MP4_HEADERS);
            child.stdout.pipe(res);
            res.on('close', () => child.kill());
            return;
        }
        res.writeHead(404);
        res.end();
    });
    await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
    base = `http://127.0.0.1:${server.address().port}`;
    const window = new BrowserWindow({
        show: false,
        webPreferences: {
            autoplayPolicy: 'no-user-gesture-required',
            backgroundThrottling: false,
        },
    });
    window.webContents.setAudioMuted(true);
    await window.loadURL('data:text/html,<body></body>');
    await window.webContents.executeJavaScript(PAGE);
    const passes = [];
    for (let p = 0; p < PASSES; p++) {
        await wait(400);
        lineFree = 0;
        const pass = { witness: await probe(`${base}/film-ac3.mkv`) };
        for (const [name, query] of Object.entries(CHAINS)) {
            await wait(400);
            lineFree = 0;
            pass[name] = await window.webContents.executeJavaScript(
                `relay(${JSON.stringify(`${base}/${query}`)})`
            );
            stopRun();
        }
        for (const [name, [file, start]] of Object.entries(OPENED)) {
            const { relay, url } = await openFilm(file);
            await wait(400);
            lineFree = 0;
            const near = start > 0 && !OLD_ARGS ? '&near=1' : '';
            pass[name] = await window.webContents.executeJavaScript(
                `relay(${JSON.stringify(`${url}?start=${start}${near}`)})`
            );
            relay.shutdown();
        }
        await wait(400);
        lineFree = 0;
        pass.restart_from_60 = await window.webContents.executeJavaScript(
            `restart(${JSON.stringify(`${base}/relay?start=60`)}, ${JSON.stringify(`${base}/relay?start=0`)})`
        );
        for (const [name, mode] of [
            ['jump_10_kept', ''],
            ['convert_jump_10', '&convert'],
        ]) {
            await wait(400);
            lineFree = 0;
            pass[name] = await window.webContents.executeJavaScript(
                `restart(${JSON.stringify(`${base}/kept?start=60${mode}`)}, ${JSON.stringify(`${base}/kept?start=70${mode}`)}, true)`
            );
            stopRun();
        }
        passes.push(pass);
        console.log(JSON.stringify(pass));
    }
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(
        OUT,
        JSON.stringify(
            {
                electron: process.versions.electron,
                oldArgs: OLD_ARGS,
                direct: DIRECT,
                askAgain: ASK_AGAIN,
                rate: RATE,
                latency: LATENCY,
                args: resumeArgs,
                passes,
            },
            null,
            1
        )
    );
    server.close();
    app.exit(judge(passes));
});

// The verdict against audio-relay-ceilings-f5.json, and window 4's beside it: 0 every lock holds, 1 one falls, 3 the witness says the machine is loaded
// (run again on a calm machine: nothing is judged).
function judge(passes) {
    const median = (xs) => {
        const s = xs.filter((x) => x != null).sort((a, b) => a - b);
        return s.length ? s[Math.floor(s.length / 2)] : null;
    };
    const range = (xs) =>
        `${Math.min(...xs.filter((x) => x != null))}–${Math.max(...xs.filter((x) => x != null))}`;
    const read = (name) =>
        JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8'));
    const ceilings = read('audio-relay-ceilings-f5.json');
    const beside = 'audio-relay-ceilings-f4.json';
    const locks = fs.existsSync(path.join(__dirname, beside))
        ? [...ceilings.verrous, ...read(beside).verrous]
        : ceilings.verrous;
    const witness = passes.map((p) => p.witness);
    const w = median(witness);
    console.log(
        `audio-relay-ceilings-f5.json${OLD_ARGS ? ' (OLD ARGS, without -frag_duration, nothing kept)' : DIRECT ? ' (DIRECT, straight at the provider)' : ASK_AGAIN ? " (the film's own address asked at each start)" : ''} — witness: ${ceilings.temoin.nom}: ${w} (${range(witness)}) ms, ceiling ${ceilings.temoin.max}`
    );
    if (w == null || w > ceilings.temoin.max) {
        console.log(
            'THE MACHINE IS LOADED: nothing judged, run again on a calm machine.'
        );
        return 3;
    }
    let fell = false;
    console.log('| Lock | ms (min–max) | ceiling | |\n|---|---|---|---|');
    for (const lock of locks) {
        const values = passes.map((p) =>
            p[lock.chaine] && !p[lock.chaine].error
                ? p[lock.chaine][lock.mesure]
                : null
        );
        const v = median(values);
        const holds =
            v != null && values.every((x) => x != null) && v <= lock.max;
        if (!holds) fell = true;
        console.log(
            `| ${lock.nom} | ${v} (${values.some((x) => x != null) ? range(values) : '—'}) | ${lock.max} | ${holds ? 'holds' : '**FALLS**'} |`
        );
    }
    if (fell)
        console.log(
            'A LOCK FELL: read the slowness, then fix it; a ceiling is only raised on a written reason.'
        );
    return fell ? 1 : 0;
}
