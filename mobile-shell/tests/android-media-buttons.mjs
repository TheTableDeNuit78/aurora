/** The headset's and the locked screen's buttons, and the small window, on a test emulator with the
 * app installed (MediaButtons.java, SmallWindow.java, PhoneLock.java, SpareMemory.java, phone.js). Requires ffmpeg-static.
 * ANDROID_HOME=/path/to/sdk node mobile-shell/tests/android-media-buttons.mjs emulator-5554
 * SHOTS=/a/folder keeps an image of the card and of the small window. Takes up to 480 s.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _android } from '@playwright/test';
import sharp from 'sharp';

const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-') && process.env.ANDROID_HOME,
    'Set ANDROID_HOME and pass an emulator serial.'
);
const run = (args, options) =>
    execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        ['-s', serial, ...args],
        { timeout: 20000, maxBuffer: 64 * 1024 * 1024, ...options }
    );
const adb = (...args) => run(args, { encoding: 'utf8' });
const key = (code) => adb('shell', 'input', 'keyevent', String(code));
const HOME = 3;
const CALL = 5;
const RECENTS = 187;
const SLEEP = 223;
const WAKE = 224;
const APP = 'aurora.app/fr.aurora.telephone.ui.MainActivity';
/** Its icon touched, or its card. */
const open = (...how) => adb('shell', 'am', 'start', '-W', ...how, '-n', APP);
/** A headset's button: Android hands it to whoever played last. */
const press = (button) =>
    adb('shell', 'cmd', 'media_session', 'dispatch', button);
const shot = (name) => {
    if (process.env.SHOTS)
        writeFileSync(
            join(process.env.SHOTS, `${name}.png`),
            run(['exec-out', 'screencap', '-p'])
        );
};

/** Polls until `right(value)`, and says the last value otherwise. */
async function until(read, right, message, attempts = 40) {
    let value;
    for (let attempt = 0; attempt < attempts; attempt++) {
        value = await read();
        if (right(value)) return value;
        await delay(250);
    }
    assert.fail(`${message} Last read: ${JSON.stringify(value)}`);
}

/** What Android's card says of us, or null: no card. */
function card() {
    const dump = adb('shell', 'dumpsys', 'media_session');
    const ours = dump.split(/^\s*package=/m).slice(1);
    const session = ours.find((block) => block.startsWith('aurora.app'));
    if (!session) return null;
    const state = /state=(?:PlaybackState \{state=)?(?:[A-Z_]+\()?(\d+)/.exec(
        session
    );
    const about = /description=(.*)/.exec(session);
    return {
        plays: state?.[1] === '3',
        about: about?.[1].trim() ?? '',
    };
}
const service = () =>
    adb('shell', 'dumpsys', 'activity', 'services', 'aurora.app').includes(
        'MediaButtonsService'
    );
/** Android has the app in its small window. */
const inSmallWindow = () =>
    adb('shell', 'dumpsys', 'activity', 'activities').includes('mode=pinned');
/** Every word on Android's own screen; none while it moves: Android reads a still one only. */
function written() {
    const file = '/sdcard/aurora-screen.xml';
    const screen = adb(
        'shell',
        `rm -f ${file}; uiautomator dump ${file} >/dev/null 2>&1; cat ${file} 2>/dev/null || true`
    );
    return [...screen.matchAll(/ text="([^"]+)"/g)].map(([, word]) => word);
}

/** A film in colours, from one side to the other: of a plain one, an empty window would look the same. */
function colouredClip() {
    const folder = mkdtempSync(join(tmpdir(), 'buttons-'));
    try {
        const file = join(folder, 'clip.webm');
        execFileSync(createRequire(import.meta.url)('ffmpeg-static'), [
            ...['-hide_banner', '-loglevel', 'error'],
            ...['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25'],
            ...['-c:v', 'libvpx', '-deadline', 'realtime', '-b:v', '1M'],
            ...['-t', '5', file],
        ]);
        return readFileSync(file).toString('base64');
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}
/** How many kinds of colours Android's small window has: the film has many, an empty window one or two. */
async function coloursInSmallWindow() {
    const said = adb('shell', 'dumpsys', 'activity', 'activities');
    const place =
        /mode=pinned[\s\S]*?[bB]ounds=(?:Rect\()?\[?(\d+), ?(\d+)(?: - |\]\[)(\d+), ?(\d+)/.exec(
            said
        );
    assert.ok(place, 'Android does not say where its small window is.');
    const [left, top, right, bottom] = place.slice(1).map(Number);
    // Its edges are round, and Android's shadow is around it.
    const edge = 20;
    const dots = await sharp(run(['exec-out', 'screencap', '-p']))
        .extract({
            left: left + edge,
            top: top + edge,
            width: right - left - 2 * edge,
            height: bottom - top - 2 * edge,
        })
        .resize(32, 18, { fit: 'fill' })
        .removeAlpha()
        .raw()
        .toBuffer();
    const kinds = new Set();
    for (let at = 0; at < dots.length; at += 3)
        kinds.add([...dots.subarray(at, at + 3)].map((one) => one >> 6).join());
    return kinds.size;
}

/** The phone's own clock, as it writes it in front of its lines. */
const began = adb('shell', 'date', "'+%m-%d %H:%M:%S'").trim();
let device;
try {
    // Once per phone, Android explains the full screen in a window of its own, which takes the keys of a locked
    // player: said to be read already.
    adb(
        ...['shell', 'settings', 'put', 'secure'],
        ...['immersive_mode_confirmations', 'confirmed']
    );
    open();
    device = (await _android.devices({ omitDriverInstall: true })).find(
        (value) => value.serial() === serial
    );
    assert.ok(device, 'Emulator was not found.');
    const page = await (await device.webView({ pkg: 'aurora.app' })).page();
    await page.waitForFunction(
        () => window.AuroraPhone && !document.getElementById('initial-splash'),
        null,
        { timeout: 60000 }
    );

    // A player as ours is to the page: a video, and the media session's buttons
    // (controls-media-keys.ts). With a sound, silent: Android gives the sound to one app at a time.
    const clip = colouredClip();
    await page.evaluate(async (base64) => {
        const bytes = Uint8Array.from(atob(base64), (letter) =>
            letter.charCodeAt(0)
        );
        const video = document.createElement('video');
        video.id = 'synthetic-video';
        video.muted = true;
        video.loop = true;
        video.style.cssText =
            'position:fixed;top:120px;left:0;width:100%;height:220px;z-index:2147483647;background:#000';
        video.src = URL.createObjectURL(
            new Blob([bytes], { type: 'video/webm' })
        );
        const pcm = new DataView(new ArrayBuffer(44 + 160000));
        const text = (offset, value) =>
            [...value].forEach((letter, at) =>
                pcm.setUint8(offset + at, letter.charCodeAt(0))
            );
        text(0, 'RIFF');
        pcm.setUint32(4, pcm.byteLength - 8, true);
        text(8, 'WAVE');
        text(12, 'fmt ');
        pcm.setUint32(16, 16, true);
        pcm.setUint16(20, 1, true);
        pcm.setUint16(22, 1, true);
        pcm.setUint32(24, 8000, true);
        pcm.setUint32(28, 16000, true);
        pcm.setUint16(32, 2, true);
        pcm.setUint16(34, 16, true);
        text(36, 'data');
        pcm.setUint32(40, 160000, true);
        const sound = document.createElement('audio');
        sound.id = 'synthetic-sound';
        sound.loop = true;
        sound.src = URL.createObjectURL(new Blob([pcm], { type: 'audio/wav' }));
        document.body.append(sound, video);

        window.syntheticCuts = 0;
        for (const media of [sound, video])
            media.addEventListener('pause', () => window.syntheticCuts++);
        window.syntheticPressed = [];
        window.addEventListener('aurora:leave', ({ detail }) => {
            window.syntheticPlayed = detail.playing.length;
        });
        window.syntheticLeft = false;
        window.syntheticSpared = 0;
        window.addEventListener('aurora:app', ({ detail: { order } }) => {
            if (order === 'memory') window.syntheticSpared++;
            if (order === 'leave' || order === 'back')
                window.syntheticLeft = order === 'leave';
        });
        const { mediaSession } = navigator;
        const both = (what) => () => {
            sound[what]();
            video[what]();
        };
        mediaSession.setActionHandler('play', both('play'));
        mediaSession.setActionHandler('pause', both('pause'));
        for (const action of ['nexttrack', 'previoustrack', 'seekto'])
            mediaSession.setActionHandler(action, () =>
                window.syntheticPressed.push(action)
            );
        mediaSession.metadata = new MediaMetadata({
            title: 'Synthetic film',
            artist: 'Synthetic line',
        });
        mediaSession.setPositionState({ position: 60, duration: 3000 });
        await sound.play();
        await video.play();
    }, clip);
    const read = () =>
        page.evaluate(() => {
            const video = document.getElementById('synthetic-video');
            return {
                plays:
                    !video.paused &&
                    !document.getElementById('synthetic-sound').paused,
                at: video.currentTime,
                over: video.ended,
                cuts: window.syntheticCuts,
                pressed: window.syntheticPressed,
                played: window.syntheticPlayed,
                alone: video.matches(':popover-open'),
                width: innerWidth,
            };
        });
    const plays = (value) => value?.plays === true;
    const stopped = (value) => value?.plays === false;
    /** Its picture moves on: a window that opens frozen would say « playing » too. */
    const moves = async (message) => {
        const { at } = await read();
        await until(read, (value) => value.at !== at, message);
    };
    /**
     * Left, the page cuts whatever starts, until Android has told it « back » (phone.js). Its `document.hidden`
     * says nothing here: Playwright has the engine hold the page as seen.
     */
    const isLeft = () => page.evaluate(() => window.syntheticLeft);
    const reopen = async () => {
        open();
        await until(
            isLeft,
            (is) => !is,
            'Back in the app, the page must know it.'
        );
    };
    const session = await page.context().newCDPSession(page);
    /** Megabytes held by the page's code; what it no longer uses counts, until it is given back. */
    const held = async () =>
        (await session.send('Runtime.getHeapUsage')).usedSize / 1024 / 1024;
    /** Used once, and no more. Says what the page held before. */
    const litter = async () => {
        const before = await held();
        await page.evaluate(() => {
            window.syntheticLitter = Array.from(
                { length: 1500000 },
                (_, at) => ({
                    at,
                    word: `${at} synthetic`,
                })
            );
        });
        await page.evaluate(() => {
            delete window.syntheticLitter;
        });
        const after = await held();
        assert.ok(after > before + 40, `Nothing to give back: ${after} MB.`);
        return before;
    };

    // ---------------------------------------------------------------- the card
    const shown = await until(card, plays, 'Android must show what plays.');
    assert.match(shown.about, /Synthetic film, Synthetic line/);
    assert.ok(service(), 'The card must have its service.');

    press('pause');
    await until(read, stopped, 'The headset must pause the film.');
    await until(card, stopped, 'The card must show it paused.');
    // Android opens its own panel, or once in a while does not: asked again until it is there. A card
    // that is not in it still fails.
    let asked = 0;
    const panel = () => {
        adb('shell', 'cmd', 'statusbar', 'expand-notifications');
        asked++;
        return written();
    };
    try {
        await until(
            panel,
            (words) =>
                ['Synthetic film', 'Synthetic line'].every((word) =>
                    words.includes(word)
                ),
            'Its card must be seen, not only known to Android.',
            10
        );
    } finally {
        shot('boutons carte');
        adb('shell', 'cmd', 'statusbar', 'collapse');
    }
    console.log(
        `PASS Android shows what plays, its title and its line (panel asked ${asked} time(s))`
    );

    press('play');
    await until(read, plays, 'The headset must play the film.');
    await until(card, plays, 'The card must show it playing.');
    const { cuts } = await read();
    // An app that asks Android for the sound takes it from its own page: paused, played, without end.
    await delay(10000);
    const later = await read();
    assert.ok(later.plays && later.cuts === cuts, 'It must go on playing.');
    press('next');
    press('previous');
    await until(
        read,
        ({ pressed }) => pressed.join() === 'nexttrack,previoustrack',
        '« Next » and « previous » must reach the player.'
    );
    console.log(
        'PASS a headset’s buttons pause, play, go on, and nothing else'
    );

    // -------------------------------------------------------- the small window
    const full = (await read()).width;
    const small = ({ alone, width }) => alone && width < full;
    const whole = ({ alone, width }) => !alone && width === full;
    const windowed = await litter();
    key(HOME);
    await until(read, small, 'Left while it plays, the small window opens.');
    await moves('It must play in the small window.');
    await until(
        held,
        (now) => now < windowed + 15,
        `Under the small window, what is not used is given back (${windowed} MB before).`,
        60
    );
    assert.ok(
        await page.evaluate(() => window.syntheticSpared > 0),
        'The page must be told, to let go of the screens it keeps aside.'
    );
    await moves('It must go on playing once the memory is given back.');
    assert.equal((await read()).cuts, cuts, 'It must not be cut meanwhile.');
    console.log('PASS the page gives its memory back under the small window');
    shot('petite fenetre');
    const kinds = await coloursInSmallWindow();
    assert.ok(kinds >= 6, `No picture in the small window: ${kinds} colours.`);
    console.log(`PASS the small window shows the film: ${kinds} colours`);
    press('pause');
    await until(read, stopped, 'Its buttons must pause it.');
    press('play');
    await until(read, plays, 'Its buttons must play it.');
    open();
    await until(read, whole, 'Back in the app, the page is as it was.');
    assert.ok((await read()).plays, 'It must not be cut on the way back.');
    console.log(
        'PASS left while it plays, the film goes on in the small window'
    );

    await page.evaluate(() => window.AuroraPhone.tell('smallWindow'));
    await until(read, small, 'The player’s button opens it too.');
    open();
    await until(read, whole, 'Back in the app, the page is as it was.');
    console.log('PASS the player’s own button opens the small window');

    // ------------------------------------------------ left with its lock closed
    /** The screen in front; none while Android opens another one. */
    const inFront = () =>
        /topResumedActivity=ActivityRecord\{(.+)\}/.exec(
            adb('shell', 'dumpsys', 'activity', 'activities')
        )?.[1];
    const ours = (screen) => screen?.includes('aurora.app') === true;
    const lock = (on) =>
        page.evaluate((closed) => window.AuroraPhone.tell('lock', closed), on);
    /** Its question to pin an app, in a window that never takes the keys: read among them all. */
    const asks = () => {
        const file = '/sdcard/aurora-lock.xml';
        return adb(
            'shell',
            `rm -f ${file}; uiautomator dump --windows ${file} >/dev/null 2>&1; cat ${file} 2>/dev/null; true`
        ).includes(':id/screen_pinning_');
    };
    /** Who got the keys, who lost them, and when: under the recent apps, nothing else says Aurora was left. */
    const given = () =>
        [
            ...adb(
                ...['logcat', '-d', '-b', 'events', '-v', 'epoch'],
                ...['-s', 'input_focus']
            ).matchAll(
                /^\s*(\d+\.\d+).*Focus (entering|leaving) ([^,\]\n]+)/gm
            ),
        ].map(([, at, how, screen]) => ({
            at: Number(at) * 1000,
            got: how === 'entering',
            screen,
        }));
    /** Aurora loses them, or another screen gets them. */
    const left = (keys) => keys.find(({ got, screen }) => got !== ours(screen));
    // Whatever he chose for the small window.
    await page.evaluate(() =>
        window.AuroraPhone.tell('smallWindowAuto', false)
    );
    const cut = (await read()).cuts;
    await lock(true);
    await delay(2000);
    assert.equal(asks(), false, 'Its lock closed, Android must ask nothing.');
    // Asked at the wrong moment, Android gives it back two times in three: three times each.
    const gone = [];
    try {
        for (const [name, code] of [
            ['Home', HOME],
            ['the recent apps', RECENTS],
        ])
            for (let turn = 1; turn <= 3; turn++) {
                adb('logcat', '-b', 'events', '-c');
                key(code);
                await until(
                    given,
                    (keys) =>
                        left(keys) &&
                        keys.at(-1).got &&
                        ours(keys.at(-1).screen),
                    `Locked, ${name}: Android must leave Aurora, then give it back.`
                );
                await until(
                    inFront,
                    ours,
                    `Locked, ${name}: Aurora must be back.`
                );
                await until(
                    read,
                    whole,
                    `Locked, ${name}: the page is as it was.`
                );
                await delay(2000);
                assert.ok(
                    ours(inFront()),
                    `Locked, ${name}: Aurora must stay.`
                );
                const keys = given();
                const back = keys.filter(
                    ({ got, screen }) => got && ours(screen)
                );
                const over = keys.find(
                    ({ got, screen }) => got && !ours(screen)
                );
                gone.push(
                    `${name} ${Math.round(back[0].at - left(keys).at)} ms, ${back.length} time(s), under ${over?.screen ?? 'none'}`
                );
                assert.equal(
                    back.length,
                    1,
                    `Locked, ${name}: once, and no more.`
                );
            }
    } finally {
        console.log(`SEEN locked, gone: ${gone.join(' ; ')}`);
    }
    await moves('Locked, the film must go on.');
    assert.equal((await read()).cuts, cut, 'Locked, it must not be cut.');
    await page.evaluate(() => window.AuroraPhone.tell('smallWindowAuto', true));
    await lock(false);
    key(HOME);
    await until(read, small, 'Unlocked, Home must work again.');
    await delay(2000);
    assert.ok(!ours(inFront()), 'Unlocked, Aurora must not come back alone.');
    open();
    await until(read, whole, 'Back in the app, the page is as it was.');
    console.log(
        'PASS its lock closed, Home and the recent apps give Aurora back, and Android asks nothing'
    );

    // ------------------------------------------------------------------ a call
    const CALLER = '5550100';
    assert.ok((await read()).plays, 'The film must play before the call.');
    adb('emu', 'gsm', 'call', CALLER);
    try {
        await until(read, stopped, 'The phone rings: the film must pause.');
        await delay(1500);
    } finally {
        adb('emu', 'gsm', 'cancel', CALLER);
    }
    // Android gives the sound back: the page's engine would go on by itself.
    await delay(5000);
    assert.ok(stopped(await read()), 'After a call, the film stays paused.');
    press('play');
    await until(read, plays, 'Asked for, the film goes on.');
    console.log(
        'PASS a call pauses the film, which waits for « play » after it'
    );

    // --------------------------------------------------------------- an alarm
    // The phone's own clock: it takes the sound without a word to the app, then gives it back.
    const SET_TIMER = 'android.intent.action.SET_TIMER';
    const extra = 'android.intent.extra.alarm';
    const clock = adb(
        ...['shell', 'cmd', 'package', 'resolve-activity', '--brief'],
        ...['-a', SET_TIMER]
    )
        .trim()
        .split(/\s+/)
        .at(-1)
        .split('/')[0];
    assert.ok(/clock/i.test(clock), `This phone has no clock: ${clock}`);
    /** Who holds the sound, as Android lists them. */
    const rings = () =>
        /USAGE_ALARM/.test(
            /Audio Focus stack entries[\s\S]*?\n\s*\n/.exec(
                adb('shell', 'dumpsys', 'audio')
            )?.[0] ?? ''
        );
    try {
        adb(
            ...['shell', 'am', 'start', '-a', SET_TIMER],
            ...['--ei', `${extra}.LENGTH`, '8'],
            ...['--ez', `${extra}.SKIP_UI`, 'true']
        );
        // Covered before its process is there, the clock never hears of its timer: Android opens no hidden screen.
        await until(inFront, Boolean, 'The clock must take its timer.', 80);
        await reopen();
        press('play');
        await until(read, plays, 'The film must play before the alarm.');
        await until(rings, (yes) => yes, 'The alarm must ring.', 120);
        await until(read, stopped, 'The alarm rings: the film must pause.');
        await delay(1500);
    } finally {
        adb('shell', 'am', 'force-stop', clock);
    }
    await until(rings, (yes) => !yes, 'The alarm must stop.');
    await delay(5000);
    assert.ok(stopped(await read()), 'After an alarm, the film stays paused.');
    press('play');
    await until(read, plays, 'Asked for, the film goes on.');
    console.log(
        'PASS an alarm pauses the film, which waits for « play » after it'
    );

    // ------------------------------------------------------------ left in pause
    press('pause');
    await until(read, stopped, 'The headset must pause the film.');
    key(HOME);
    const still = await until(
        read,
        small,
        'Left in pause, the small window opens too.'
    );
    assert.ok(stopped(still), 'It must not play by itself.');
    const paused = await until(
        coloursInSmallWindow,
        (count) => count >= 6,
        'In pause too, the small window must show the film.',
        10
    );
    shot('petite fenetre en pause');
    press('play');
    await until(read, plays, 'Its button must play the film.');
    await moves('It must play in the small window.');
    open();
    await until(read, whole, 'Back in the app, the page is as it was.');
    console.log(
        `PASS left in pause, the film waits in the small window: ${paused} colours, and its button plays it`
    );

    // ----------------------------------------------------- left without a window
    const hidden = async (message) => {
        await until(read, stopped, message);
        await until(isLeft, Boolean, 'The page must know it is left.');
        assert.equal((await read()).alone, false, 'No small window here.');
        const said = await until(
            card,
            ({ about }) => !about.includes('Synthetic line'),
            'The card must say to touch it.'
        );
        assert.ok(!said.plays && said.about.includes('Synthetic film'));
    };
    const loops = (on) =>
        page.evaluate((loop) => {
            for (const id of ['synthetic-video', 'synthetic-sound']) {
                const media = document.getElementById(id);
                media.loop = loop;
                if (!loop) media.currentTime = media.duration - 0.3;
            }
        }, on);
    await loops(false);
    await until(read, ({ over }) => over, 'The film must come to its end.');
    // Android opens it on the last it was told: left at that very moment, the film would still play for it.
    await until(card, stopped, 'The card must show it paused.');
    await delay(1000);
    key(HOME);
    await hidden('Over, the film opens no small window.');
    await reopen();
    await loops(true);
    press('play');
    await until(read, plays, 'The headset must play the film.');
    console.log('PASS the film over, no small window opens by itself');

    const seen = await litter();
    key(SLEEP);
    await hidden('The screen off, the film pauses.');
    // Told it played, a channel comes back by itself, live (phone-live-connection.ts).
    await until(
        read,
        ({ played }) => played === 2,
        'The page must know what the screen off cut.'
    );
    // The engine hears one request a minute: it may have to wait for the end of the one before.
    await until(
        held,
        (now) => now < seen + 15,
        `Hidden, its card still there, what is not used is given back (${seen} MB before).`,
        320
    );
    assert.ok(service(), 'Its card must still be there.');
    console.log('PASS hidden with its card, the page gives its memory back');
    key(WAKE);
    adb('shell', 'wm', 'dismiss-keyguard');
    await delay(1500);
    assert.ok(stopped(await read()), 'Nothing starts by itself.');
    console.log(
        'PASS the screen off pauses the film, and nothing starts alone'
    );

    await page.evaluate(() =>
        window.AuroraPhone.tell('smallWindowAuto', false)
    );
    press('play');
    await until(read, plays, 'The headset must play the film.');
    key(HOME);
    await hidden('Without its setting, leaving pauses the film.');
    console.log('PASS the setting off, no small window opens by itself');
    // Android lets no button open an app: only its card does.
    open('-a', 'fr.aurora.telephone.RESUME');
    await until(read, plays, 'The card touched, the film goes on.');
    await until(card, plays, 'The card must show it playing.');
    console.log('PASS its card touched, the app opens and the film goes on');

    // -------------------------------------------------------- left during a call
    await page.evaluate(() => window.AuroraPhone.tell('smallWindowAuto', true));
    /** 0: none; 1: it rings; 2: off the hook, as Android's own phone says it. */
    const callState = () =>
        Math.max(
            ...[
                ...adb('shell', 'dumpsys', 'telephony.registry').matchAll(
                    /mCallState=(\d)/g
                ),
            ].map(([, state]) => Number(state))
        );
    // Answered as it begins to ring, the test phone itself may lose the call (Telecom: « Call state did not move
    // to active in designated time »): a second first, as a finger takes, and it rings again if it is lost.
    const answered = async () => {
        adb('emu', 'gsm', 'call', CALLER);
        await until(read, stopped, 'The phone rings: the film must pause.');
        await until(callState, (state) => state === 1, 'It must ring.');
        await delay(1000);
        key(CALL);
        const state = await until(
            callState,
            (now) => now !== 1,
            'Android must take the call key.'
        );
        return state === 2;
    };
    try {
        let rings = 1;
        while (!(await answered())) {
            console.log(`SEEN Android lost the call it answered (${rings})`);
            assert.ok(rings < 3, 'The call must be answered.');
            rings += 1;
            adb('emu', 'gsm', 'cancel', CALLER);
            await delay(3000);
        }
        // Android's own call screen may be in front: leaving that one says nothing of Aurora.
        open();
        await until(
            inFront,
            (screen) => screen?.includes('aurora.app'),
            'Aurora must be in front during the call.'
        );
        await until(
            read,
            whole,
            'In front during the call, the page is whole.'
        );
        assert.equal(callState(), 2, 'The call must still be on.');
        await delay(1000);
        key(HOME);
        await until(
            inFront,
            (screen) => screen && !screen.includes('aurora.app'),
            'Aurora must be left during the call.'
        );
        await delay(2000);
        const during = await read();
        assert.ok(
            stopped(during) && !during.alone,
            'The film a call paused must not come over it.'
        );
    } finally {
        adb('emu', 'gsm', 'cancel', CALLER);
    }
    await until(callState, (state) => state === 0, 'The call must be over.');
    open();
    await until(read, whole, 'Back in the app, the page is as it was.');
    // The sound comes back a moment after the call: a film asked for before is cut again.
    await delay(5000);
    assert.ok(stopped(await read()), 'After a call, the film stays paused.');
    press('play');
    await until(read, plays, 'Asked for, the film goes on.');
    console.log('PASS during a call, no small window opens by itself');

    // ------------------------------------------------- left as the player closes
    // The page is busy closing it: Android, not told yet, opens the small window all the same.
    await page.evaluate(() => {
        window.syntheticFilm = document.getElementById('synthetic-video');
        setTimeout(() => {
            window.syntheticFilm.remove();
            const busy = performance.now() + 4000;
            while (performance.now() < busy);
        });
    });
    key(HOME);
    await until(inSmallWindow, Boolean, 'Not told yet, Android must open it.');
    await until(
        inSmallWindow,
        (on) => !on,
        'Empty, the small window must close.'
    );
    await until(service, (runs) => !runs, 'Its card must go with it.');
    await until(isLeft, Boolean, 'The page must know it is left.');
    await reopen();
    await page.evaluate(async () => {
        document.body.append(window.syntheticFilm);
        await document.getElementById('synthetic-sound').play();
        await window.syntheticFilm.play();
    });
    await until(read, plays, 'Back in the app, another film plays.');
    console.log(
        'PASS the player closed as the app is left, no empty small window stays'
    );

    // ------------------------------------------------------------- it goes away
    await until(service, Boolean, 'The card must be there.');
    await page.evaluate(() => {
        for (const id of ['synthetic-video', 'synthetic-sound'])
            document.getElementById(id).remove();
        for (const action of [
            'play',
            'pause',
            'nexttrack',
            'previoustrack',
            'seekto',
        ])
            navigator.mediaSession.setActionHandler(action, null);
    });
    await until(service, (runs) => !runs, 'The player closed, all of it goes.');
    assert.equal(card(), null, 'No card without a player.');
    console.log('PASS the player closed, the card and its service go');
    // Android 17 silences an app out of sight without a word to it, and writes it down. The lines from before
    // are other tests': killing an app while it plays writes some too, « full » among them.
    const silenced = [adb('shell', 'dumpsys', 'audio'), adb('logcat', '-d')]
        .flatMap((said) => said.split('\n'))
        .map((line) => line.trim())
        .filter((line) => /AudioHardening.*aurora\.app/.test(line))
        .filter((line) => line.slice(0, began.length) > began);
    assert.deepEqual(silenced, [], 'Android must never have silenced it.');
} catch (error) {
    try {
        console.log(JSON.stringify({ card: card(), service: service() }));
        // Posted or refused: Android keeps both, by the name of the app.
        console.log(
            adb('shell', 'dumpsys', 'notification', '--noredact')
                .split('\n')
                .filter((line) => /aurora\.app/.test(line))
                .slice(0, 12)
                .map((line) => line.trim().slice(0, 220))
                .join('\n')
        );
        console.log(
            adb('logcat', '-d', '-t', '4000')
                .split('\n')
                .filter((line) =>
                    /TvShell|MediaSession|PictureInP|Telecom|Background activity/.test(
                        line
                    )
                )
                .slice(-25)
                .join('\n')
        );
    } catch (unread) {
        console.log(`Android says nothing: ${unread.message}`);
    }
    throw error;
} finally {
    key(WAKE);
    await device?.close();
}
