/** The page's side of the app (phone.js), without Android: `node --test mobile-shell/tests/phone-page.test.mjs`. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { injectPhoneLayer } from '../devserver/server.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const SCRIPT = read('../android/app/src/main/assets/tvshell/phone.js');
const HOME = 'http://127.0.0.1:43330/';

/** A page with this body, the script run in it; `told`: what the app heard; `engine.hidden`: what the
 * engine says of it (jsdom's says « hidden », always). */
function open(body, { inApp = true, copied = [], upright, engine } = {}) {
    const told = [];
    const { window } = new JSDOM(`<!doctype html><body>${body}</body>`, {
        url: HOME,
        runScripts: 'outside-only',
    });
    if (inApp) {
        window.TvShell = {
            postMessage: (message) => told.push(JSON.parse(message)),
        };
    }
    // jsdom asks no screen: the way the phone is held.
    if (upright) window.matchMedia = () => upright;
    if (engine)
        Object.defineProperty(window.Document.prototype, 'hidden', {
            configurable: true,
            get: () => engine.hidden,
        });
    // jsdom plays nothing: what a browser does, the events included.
    const media = window.HTMLMediaElement.prototype;
    Object.defineProperty(media, 'paused', {
        get() {
            return !this.playing;
        },
    });
    media.play = function () {
        this.playing = true;
        this.dispatchEvent(new window.Event('play'));
        if (this.playing) this.dispatchEvent(new window.Event('playing'));
    };
    media.pause = function () {
        if (!this.playing) return;
        this.playing = false;
        this.dispatchEvent(new window.Event('pause'));
    };
    let resized;
    window.ResizeObserver = class {
        constructor(callback) {
            resized = callback;
        }
        observe() {
            // jsdom lays nothing out: a test calls `resized` itself.
        }
        unobserve() {
            // Nothing watched, nothing to stop.
        }
    };
    window.HTMLElement.prototype.showPopover = function () {
        assert.equal(this.getAttribute('popover'), 'manual');
        this.over = true;
    };
    // The browser's own two ways to copy.
    window.document.execCommand = (command) => {
        copied.push([command, window.document.activeElement.value]);
        return true;
    };
    Object.defineProperty(window.navigator, 'clipboard', {
        value: { writeText: async (text) => void copied.push(['write', text]) },
    });
    window.eval(SCRIPT);
    // First of all: what the page before it had said to Android is void (PhoneScreen, PhoneBack).
    if (inApp) {
        assert.deepEqual(told.splice(0, 7), [
            ['player', false],
            ['lock', false],
            ['takesBack', false],
            ['keepEdges'],
            ['media', null],
            ['video', null],
            ['engine', 'reset'],
        ]);
    }
    return {
        window,
        told,
        find: (selector) => window.document.querySelector(selector),
        app: (order, ...args) => window.AuroraPhone.receive(order, args),
        resized: () => resized(),
        /** All that was said of one order since the last time, once the page is done with it. */
        async heard(order) {
            await delay(0);
            const said = told.filter(([name]) => name === order);
            told.length = 0;
            return said.map(([, value]) => value);
        },
    };
}

/** The player takes the page's media session, as in a browser (controls-media-keys.ts). */
function hold(page, title = 'Dark') {
    const pressed = [];
    const session = page.window.navigator.mediaSession;
    const actions = ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto'];
    for (const action of actions)
        session.setActionHandler(action, ({ seekTime }) =>
            pressed.push([action, seekTime])
        );
    session.metadata = new page.window.MediaMetadata({
        title,
        artist: 'S01E03',
    });
    const release = () => {
        for (const action of actions) session.setActionHandler(action, null);
        session.metadata = null;
    };
    return { session, pressed, release };
}

/** A picture of this shape, drawn in this frame of the page. */
function draw(video, [width, height], [left, top, w, h]) {
    Object.defineProperty(video, 'videoWidth', { value: width });
    Object.defineProperty(video, 'videoHeight', { value: height });
    video.getBoundingClientRect = () => ({ left, top, width: w, height: h });
}

test('an address copied goes by the app, which marks it as a secret; any other text does not', async () => {
    const copied = [];
    const page = open('<textarea></textarea>', { copied });
    const { document, navigator } = page.window;
    page.told.length = 0;
    const address = 'http://provider.example/movie/name/word/41.mkv';
    const field = page.find('textarea');
    const copy = (text) => {
        field.value = text;
        field.focus();
        field.select();
        return document.execCommand('copy');
    };

    assert.equal(copy(address), true);
    await navigator.clipboard.writeText(address);
    assert.deepEqual(page.told, [
        ['copySecret', address],
        ['copySecret', address],
    ]);
    assert.deepEqual(copied, []);

    page.told.length = 0;
    assert.equal(copy('Le titre'), true);
    await navigator.clipboard.writeText('Le titre');
    assert.deepEqual(page.told, []);
    assert.deepEqual(copied, [
        ['copy', 'Le titre'],
        ['write', 'Le titre'],
    ]);
});

test('says it is ready as soon as the waiting picture goes, without the opening film', async () => {
    const page = open('<div id="initial-splash"></div>');
    assert.equal(page.window.sessionStorage.getItem('aurora:intro'), 'off');
    await delay(20);
    // A page that does not say it keeps the time's room: the app keeps it.
    assert.deepEqual(page.told, [['top', false]]);
    page.find('#initial-splash').remove();
    await delay(0);
    assert.deepEqual(page.told.slice(1), [['onReady', HOME]]);

    assert.deepEqual(open('').told.slice(1), [['onReady', HOME]]);
});

test('keeps the time’s room itself where the page says so, upright only (6.7)', () => {
    const upright = Object.assign(new EventTarget(), { matches: true });
    const page = open('<meta name="aurora-phone-top" content="upright" />', {
        upright,
    });
    assert.deepEqual(page.told[0], ['top', true]);
    page.told.length = 0;
    upright.matches = false;
    upright.dispatchEvent(new Event('change'));
    assert.deepEqual(page.told, [['top', false]]);
});

test('does nothing in a browser', () => {
    const page = open('', { inApp: false });
    assert.equal(page.window.AuroraPhone, undefined);
    assert.equal(page.window.sessionStorage.length, 0);
});

test('keeps the screen on while something plays, a player taken away included', () => {
    const page = open('<video id="a"></video><video id="b"></video>');
    page.told.length = 0;
    page.find('#a').play();
    page.find('#b').play();
    page.find('#a').pause();
    assert.deepEqual(page.told, [['setKeepScreenOn', true]]);
    const last = page.find('#b');
    last.remove();
    last.pause();
    assert.deepEqual(page.told.slice(1), [['setKeepScreenOn', false]]);
});

test('hidden: everything is cut at once, and « quiet » waits for what must be written', async () => {
    const page = open(
        `<video></video><audio></audio><app-trailer-dialog><iframe src="about:blank"></iframe>
         <button data-test-id="trailer-dialog-close"></button></app-trailer-dialog>`
    );
    const [video, audio] = [page.find('video'), page.find('audio')];
    const frame = page.find('iframe');
    page.find('button').onclick = () =>
        page.find('app-trailer-dialog').remove();
    const heard = [];
    page.window.addEventListener('aurora:app', ({ detail }) =>
        heard.push(detail.order)
    );
    let written;
    let cut;
    page.window.addEventListener('aurora:leave', ({ detail }) => {
        cut ??= detail.playing;
        detail.waitUntil(Promise.reject(new Error('one that fails')));
        detail.waitUntil(new Promise((resolve) => (written = resolve)));
    });
    video.play();
    audio.play();
    page.told.length = 0;

    page.app('leave', 3);
    assert.ok(video.paused && audio.paused);
    assert.deepEqual([...cut], [video, audio]);
    assert.equal(frame.getAttribute('src'), null);
    assert.equal(page.find('app-trailer-dialog'), null);
    // A player that starts late.
    video.play();
    assert.ok(video.paused);
    await delay(20);
    assert.deepEqual(page.told, [['setKeepScreenOn', false]]);
    written();
    await delay(0);
    assert.deepEqual(page.told.at(-1), ['quiet', 3]);

    page.app('back');
    assert.ok(video.paused, 'nothing starts by itself');
    video.play();
    assert.ok(!video.paused);
    assert.deepEqual(heard, ['leave', 'back']);

    // Back before everything is written: the app must not be told to sleep.
    page.app('leave', 4);
    page.app('back');
    page.told.length = 0;
    written();
    await delay(0);
    assert.deepEqual(page.told, []);
});

test('at night the engine sees the page, which hears of it in the morning only', () => {
    const engine = { hidden: false };
    const page = open('', { engine });
    const { document, Event } = page.window;
    const heard = [];
    document.addEventListener('visibilitychange', () =>
        heard.push([document.hidden, document.visibilityState])
    );
    const says = (hidden) => {
        engine.hidden = hidden;
        document.dispatchEvent(
            new Event('visibilitychange', { bubbles: true })
        );
    };
    const leave = () => {
        page.app('leave', 1);
        says(true);
        assert.deepEqual(heard.splice(0), [[true, 'hidden']]);
    };

    leave();
    page.app('night');
    says(false);
    assert.deepEqual(
        [document.hidden, document.visibilityState],
        [true, 'hidden']
    );
    page.app('nightStop');
    says(true);
    page.app('back');
    assert.deepEqual(heard, [], 'the engine does not see it yet');
    says(false);
    assert.deepEqual(heard.splice(0), [[false, 'visible']]);

    // Opened in the middle of a night, or seen just before « back »: said all the same, and once.
    leave();
    says(false);
    assert.deepEqual(heard, []);
    page.app('back');
    assert.deepEqual(heard, [[false, 'visible']]);
});

test('the films kept on the phone answer under the names of the PC', async (t) => {
    const page = open('');
    const asked = [];
    let revision = 5;
    let pictures;
    const rows = [
        { id: 1, status: 'downloading', bytesDownloaded: 10 },
        { id: 2, status: 'completed', bytesDownloaded: 300 },
    ];
    page.window.fetch = async (path, { method, body }) => {
        const { do: what, ...more } = JSON.parse(body);
        assert.deepEqual([path, method], ['/api/films', 'POST']);
        asked.push([what, more]);
        const answers = {
            list:
                more.seen === revision
                    ? { revision, pictures, id: 1, bytesDownloaded: 20 }
                    : { revision, pictures, films: rows },
            open: { success: true, url: '/kept/key/2.mkv' },
        };
        return {
            ok: true,
            json: async () => answers[what] ?? { success: true },
        };
    };
    const last = () => asked.splice(0).filter(([what]) => what !== 'list');
    const { downloads: films } = page.window.AuroraPhone;
    let looked = 0;
    const leave = films.onDownloadsUpdate(() => {
        looked++;
        void films.downloadsGetList();
    });
    // Fallen half way, the page would look for ever, and this file never end.
    t.after(() => leave());

    assert.deepEqual([...(await films.downloadsGetList())], rows);
    const next = await films.downloadsGetList();
    assert.deepEqual(asked, [
        // A page loaded again while he watched: its films would wait for ever.
        ['watches', { accounts: [] }],
        ['list', { seen: 0 }],
        ['list', { seen: 5 }],
    ]);
    assert.equal(next[0].bytesDownloaded, 20, 'only the one that comes moved');
    assert.notEqual(next[0], rows[0], 'another row, or the page sees nothing');
    assert.equal(looked, 0);
    await delay(1100);
    assert.equal(looked, 1, 'something comes: looked at again by itself');

    asked.length = 0;
    await films.downloadsMove(1, { position: 'before', targetId: 2 });
    assert.equal(looked, 2, 'at once after an order');
    assert.deepEqual(last(), [
        ['move', { id: 1, position: 'before', target: 2 }],
    ]);
    const opened = await films.downloadsOpenFileHere('2/Film: the « 2 ».mkv');
    assert.equal(opened.url, `${HOME}kept/key/2.mkv`);
    assert.deepEqual(last(), [['open', { id: 2 }]]);
    assert.deepEqual(
        JSON.parse(JSON.stringify(await films.downloadsDeleteFiles([2]))),
        {
            success: true,
            results: [{ id: 2, deleted: true, bytes: 300 }],
            freedBytes: 300,
        }
    );
    last();

    // Its pictures are asked of the sites where they are now.
    const sites = { 'http://old': 'http://new' };
    page.window.localStorage.setItem(
        'aurora.moved-pictures',
        JSON.stringify({ one: { at: 1, sites } })
    );
    await films.downloadsStart({ title: 'Film' });
    assert.deepEqual(last(), [
        ['start', { film: { title: 'Film', movedSites: sites } }],
    ]);

    // He watches: said once, and again when the app comes back.
    await films.downloadsWatches(['one']);
    await films.downloadsWatches(['one']);
    assert.deepEqual(last(), [['watches', { accounts: ['one'] }]]);
    page.app('leave', 1);
    page.app('back');
    await delay(0);
    assert.deepEqual(last(), [['watches', { accounts: ['one'] }]]);

    rows[0].status = 'paused';
    revision = 6;
    await films.downloadsGetList();
    looked = 0;
    await delay(1100);
    assert.equal(looked, 0, 'nothing comes: nothing is asked');

    // Its film whole, its pictures come: followed until they are here.
    pictures = true;
    revision = 7;
    const poster = 'https://site/poster.jpg';
    rows[1] = { ...rows[1], keptImages: { [poster]: '/kept/key/2/0.jpg' } };
    const [, whole] = await films.downloadsGetList();
    assert.equal(whole.keptImages[poster], `${HOME}kept/key/2/0.jpg`);
    await delay(1100);
    assert.equal(looked, 1, 'its pictures come: looked at again by itself');
    looked = 0;
    leave();
    await films.downloadsPause(1);
    assert.equal(looked, 0, 'nobody follows any more');
});

test('Back leaves the full screen, unless the page has another use for it', () => {
    const page = open('');
    let left = 0;
    page.window.document.exitFullscreen = () => left++;
    page.app('takeBack');
    assert.equal(left, 0, 'nothing is full screen');

    Object.defineProperty(page.window.document, 'fullscreenElement', {
        value: page.window.document.body,
    });
    page.app('back');
    assert.equal(left, 0, 'the app is only back in sight');
    page.app('takeBack');
    assert.equal(left, 1);
    // The player's lock, or a sheet (phone-app-back.ts).
    page.window.addEventListener('aurora:app', (event) =>
        event.preventDefault()
    );
    page.app('takeBack');
    assert.equal(left, 1);
});

test('Android is told what plays and where it is, again only as it changes', async () => {
    const page = open('<video></video>');
    const video = page.find('video');
    const { session } = hold(page);
    session.setPositionState({ position: 60, duration: 3000, playbackRate: 2 });
    assert.deepEqual(await page.heard('media'), [], 'nothing asked to play');

    const media = {
        title: 'Dark',
        artist: 'S01E03',
        playing: true,
        position: 60,
        duration: 3000,
        rate: 2,
        next: true,
        previous: true,
    };
    video.play();
    assert.deepEqual(await page.heard('media'), [media]);
    // The app counts by itself: only a jump is news.
    session.setPositionState({ position: 61, duration: 3000, playbackRate: 2 });
    assert.deepEqual(await page.heard('media'), []);
    session.setPositionState({ position: 90, duration: 3000, playbackRate: 2 });
    assert.deepEqual(await page.heard('media'), [{ ...media, position: 90 }]);
    video.pause();
    assert.deepEqual(await page.heard('media'), [
        { ...media, position: 90, playing: false },
    ]);

    // A channel, live: no place to show, none to go to.
    session.setPositionState();
    assert.deepEqual(await page.heard('media'), [
        { ...media, playing: false, position: 0, duration: 0, rate: 1 },
    ]);
});

test('the card stays from one episode to the next, and goes with the player', async () => {
    const page = open('<video id="a"></video><video id="b"></video>');
    const first = hold(page);
    page.find('#a').play();
    await page.heard('media');

    first.release();
    page.find('#a').remove();
    assert.deepEqual(await page.heard('media'), []);
    const second = hold(page, 'Next');
    page.find('#b').play();
    assert.deepEqual(
        (await page.heard('media')).map(({ title }) => title),
        ['Next']
    );
    await delay(1100);
    assert.deepEqual(await page.heard('media'), []);

    second.release();
    await delay(1100);
    assert.deepEqual(await page.heard('media'), [null]);
    assert.deepEqual(await page.heard('media'), []);

    // Hidden, the page's timers stop: said at once.
    const third = hold(page);
    page.find('#b').play();
    third.release();
    hold(page);
    await page.heard('media');
    page.window.navigator.mediaSession.setActionHandler('play', null);
    page.app('leave', 1);
    assert.deepEqual(await page.heard('media'), [null]);
});

test('the buttons outside the app are the player’s own', async () => {
    const page = open('<video></video>');
    const video = page.find('video');
    const { session, pressed } = hold(page);
    session.setPositionState({ position: 60, duration: 3000 });
    video.play();
    await page.heard('media');

    // Already so: a player that toggles would pause.
    page.app('media', 'play', 0);
    assert.deepEqual(pressed, []);
    page.app('media', 'pause', 0);
    page.app('media', 'nexttrack', 0);
    assert.deepEqual(pressed.splice(0), [
        ['pause', 0],
        ['nexttrack', 0],
    ]);
    // The app showed it paused, and it is not: said as it is.
    assert.deepEqual(
        (await page.heard('media')).map(({ playing }) => playing),
        [true]
    );

    // A film that refuses the jump: the card goes back to where the film is.
    page.app('media', 'seekto', 900);
    assert.deepEqual(pressed.splice(0), [['seekto', 900]]);
    assert.deepEqual(await page.heard('media'), []);
    await delay(1100);
    assert.deepEqual(
        (await page.heard('media')).map(({ position }) => position),
        [60]
    );

    // The headphones went, or the phone rings.
    page.app('pause');
    assert.ok(video.paused);
    // The call over, the browser goes on by itself: the page asked for nothing.
    const browserPlays = () =>
        page.window.HTMLMediaElement.prototype.play.call(video);
    browserPlays();
    browserPlays();
    assert.ok(video.paused, 'a call over starts nothing');
    page.app('media', 'play', 0);
    assert.deepEqual(pressed, [['play', 0]]);
    video.play();
    assert.ok(!video.paused, 'the page asks, it plays');
    video.pause();
    browserPlays();
    assert.ok(!video.paused, 'and it is held no more');

    // Another film in the same element starts by itself (`autoplay`).
    page.app('pause');
    video.dispatchEvent(new page.window.Event('emptied'));
    browserPlays();
    assert.ok(!video.paused, 'another film is not held');
});

test('an alarm, or another app that takes the sound: what the browser paused waits for « play »', () => {
    const page = open('<video></video>');
    const video = page.find('video');
    const say = (type) => video.dispatchEvent(new page.window.Event(type));
    const heard = [];
    page.window.addEventListener('aurora:app', ({ detail }) =>
        heard.push(detail.order)
    );
    /** The browser goes through neither `play` nor `pause`. */
    const byItself = (playing) => {
        video.playing = playing;
        say(playing ? 'play' : 'pause');
    };

    // The page's own pause holds nothing.
    video.play();
    video.pause();
    byItself(true);
    assert.ok(!video.paused);
    assert.deepEqual(heard, []);

    // As for a call, and the page is told so: a channel gives its place back (4.24).
    byItself(false);
    assert.deepEqual(heard, ['pause']);
    byItself(true);
    assert.ok(video.paused, 'the alarm over starts nothing');
    video.play();
    assert.ok(!video.paused, 'his « Lecture » does');

    // At its end, a film is paused by the browser too.
    Object.defineProperty(video, 'ended', { configurable: true, value: true });
    byItself(false);
    delete video.ended;
    assert.deepEqual(heard, ['pause']);

    // Two pauses asked for in a row, heard of later; then the browser's own.
    video.playing = true;
    const late = [];
    video.dispatchEvent = (event) => late.push(event);
    video.pause();
    video.playing = true;
    video.pause();
    delete video.dispatchEvent;
    for (const event of late) video.dispatchEvent(event);
    assert.deepEqual(heard, ['pause']);
    video.playing = true;
    byItself(false);
    assert.deepEqual(heard, ['pause', 'pause']);
    video.play();

    // One asked for, never heard of: another film took its place.
    video.dispatchEvent = () => true;
    video.pause();
    delete video.dispatchEvent;
    say('emptied');
    video.play();
    byItself(false);
    assert.equal(heard.length, 3);
    video.play();

    // A film of Android's says its own pauses: it sees to them itself.
    video.pause = () => byItself(false);
    video.pause();
    assert.equal(heard.length, 3);
});

test('a film of Android’s has a `play` of its own: held like any other, then given back', () => {
    const page = open('<video></video>');
    const video = page.find('video');
    const natural = page.window.HTMLMediaElement.prototype.play;
    let asked = 0;
    const face = () => {
        asked++;
        return natural.call(video);
    };
    const wear = (value) =>
        Object.defineProperty(video, 'play', { configurable: true, value });
    wear(face);
    video.play();
    assert.ok(!video.paused, 'its own `play` does not say it is held');

    page.app('pause');
    page.app('pause');
    natural.call(video);
    assert.ok(video.paused, 'a call over starts nothing');
    video.play();
    assert.deepEqual([video.paused, asked], [false, 2]);
    assert.equal(video.play, face);

    // The film goes, and another wears its own: what was held is forgotten.
    page.app('pause');
    delete video.play;
    const next = () => natural.call(video);
    wear(next);
    video.dispatchEvent(new page.window.Event('emptied'));
    assert.equal(video.play, next, 'the film before it has its place');
    video.play();
    assert.ok(!video.paused);
});

test('the small window grows out of the picture, without its black bars', async () => {
    const page = open('<main><video></video></main>');
    const video = page.find('video');
    hold(page);
    video.play();
    assert.deepEqual(await page.heard('video'), [], 'no picture yet');
    draw(video, [1920, 800], [10, 50, 400, 225]);
    video.dispatchEvent(new page.window.Event('resize'));
    const picture = {
        width: 1920,
        height: 800,
        x: 10,
        y: 79,
        w: 400,
        h: 167,
        playing: true,
        ended: false,
    };
    assert.deepEqual(await page.heard('video'), [picture]);

    page.resized();
    assert.deepEqual(await page.heard('video'), [], 'it did not move');
    const moves = [
        page.resized,
        // A film of Android's, its small player moved (phone-video-window.ts).
        () => page.window.dispatchEvent(new page.window.Event('aurora:place')),
        () => page.window.dispatchEvent(new page.window.Event('resize')),
        () =>
            page.find('main').dispatchEvent(new page.window.Event('scrollend')),
    ];
    for (const [at, move] of moves.entries()) {
        const left = 20 + at;
        video.getBoundingClientRect = () => ({
            left,
            top: 50,
            width: 400,
            height: 225,
        });
        move();
        assert.deepEqual(await page.heard('video'), [{ ...picture, x: left }]);
    }
    // Seen through the hole of a small player, where a finger has it between two points.
    const root = page.window.document.documentElement;
    root.setAttribute('data-phone-film', 'mini');
    video.getBoundingClientRect = () => ({
        left: 30.126,
        top: 50.5,
        width: 200.4,
        height: 112.725,
    });
    page.window.dispatchEvent(new page.window.Event('aurora:place'));
    const hole = { x: 30.13, y: 65.11, w: 200.4, h: 83.5, mini: true };
    // From side to side, its own bars above and below.
    const reaches = { across: true, down: false };
    assert.deepEqual(await page.heard('video'), [
        { ...picture, ...hole, ...reaches },
    ]);
    root.removeAttribute('data-phone-film');
    // « Pause » pressed outside, and it plays on: said again, the app took it for stopped.
    page.app('media', 'pause', 0);
    assert.deepEqual(
        (await page.heard('video')).map(({ playing }) => playing),
        [true]
    );
    // Left in pause, the app opens the window too; once the film is over, no more.
    video.pause();
    const paused = { ...picture, x: 30, y: 65, w: 200, h: 84, playing: false };
    assert.deepEqual(await page.heard('video'), [paused]);
    Object.defineProperty(video, 'ended', { configurable: true, value: true });
    video.dispatchEvent(new page.window.Event('ended'));
    assert.deepEqual(await page.heard('video'), [{ ...paused, ended: true }]);
});

test('filled, enlarged or stretched: Android hears where the picture is seen, and where all of it goes', async () => {
    const page = open('<main><video></video></main>');
    const video = page.find('video');
    hold(page);
    video.play();
    draw(video, [1920, 800], [10, 50, 400, 240]);
    /** What is said once the page has drawn another format. */
    const drawn = async (format, cut = '', sides = '') => {
        video.style.setProperty('--picture-cut', cut);
        video.style.setProperty('--picture-sides', sides);
        video.setAttribute('data-picture-format', format);
        await delay(0);
        const [said] = await page.heard('video');
        return [[said.x, said.y, said.w, said.h], said.whole];
    };
    const full = [10, 50, 400, 240];
    assert.deepEqual(await drawn('cover'), [
        full,
        { x: -78, y: 50, w: 576, h: 240 },
    ]);
    assert.deepEqual(await drawn('zoom', '12.5%'), [
        full,
        { x: -174, y: 10, w: 768, h: 320 },
    ]);
    assert.deepEqual(await drawn('zoom', '', '20%'), [
        full,
        { x: -123, y: 31, w: 667, h: 278 },
    ]);
    assert.deepEqual(await drawn('fill'), [full, undefined]);
    assert.deepEqual(await drawn('no'), [[10, 87, 400, 167], undefined]);
});

test('a photo of a film, or of a place of the page: each answer goes to who asked for it', async () => {
    const page = open('<main></main>');
    const { photograph } = page.window.AuroraPhone;
    const place = { left: 0, top: 0.25, right: 1, bottom: 0.75 };
    const [film, shown, none] = [photograph(), photograph(place), photograph()];
    assert.deepEqual(
        page.told.filter(([order]) => order === 'photo'),
        [
            ['photo', 1, null],
            ['photo', 2, place],
            ['photo', 3, null],
        ]
    );
    const photo = (width, ...dots) => ({
        width,
        height: dots.length / width,
        light: Buffer.from(dots).toString('base64'),
    });
    page.app('photo', 3, null);
    page.app('photo', 2, photo(1, 40));
    page.app('photo', 1, photo(3, 0, 255, 40, 7, 200, 16));
    // Nobody waits for it any more.
    page.app('photo', 1, null);
    assert.equal(await none, null);
    assert.deepEqual([...(await shown).data], [40, 40, 40, 40]);
    const { data, width, height } = await film;
    assert.deepEqual([width, height, data.length], [3, 2, 24]);
    const first = [...data].filter((_, at) => at % 4 === 0);
    assert.deepEqual(first, [0, 255, 40, 7, 200, 16]);
});

test('in the small window, the video alone, over everything', async () => {
    const page = open('<video id="a"></video><video id="b"></video>');
    const [first, second] = [page.find('#a'), page.find('#b')];
    const alone = (video) => {
        const { position, objectFit } = page.window.getComputedStyle(video);
        return video.hasAttribute('popover') && position === 'fixed'
            ? objectFit
            : null;
    };
    hold(page);
    // Out of a small player.
    const root = page.window.document.documentElement;
    root.setAttribute('data-phone-film', 'mini');
    draw(first, [1920, 1080], [0, 50, 160, 90]);
    draw(second, [800, 800], [0, 0, 300, 300]);
    first.play();
    await page.heard('video');

    // The page's code asks Android for a film only where this is said.
    assert.equal(page.window.AuroraPhone.player, true);
    assert.equal(page.window.AuroraPhone.small, false);
    page.app('smallWindow', true);
    assert.equal(page.window.AuroraPhone.small, true);
    assert.ok(first.over);
    assert.equal(alone(first), 'contain');
    first.getBoundingClientRect = () => ({
        left: 0,
        top: 0,
        width: 300,
        height: 169,
    });
    assert.deepEqual(await page.heard('video'), [], 'its place is kept');
    // The next one: the window takes its shape, and keeps the way back.
    root.removeAttribute('data-phone-film');
    second.play();
    assert.equal(alone(first), null);
    assert.equal(alone(second), 'contain');
    const back = { x: 0, y: 50, w: 160, h: 90 };
    const seen = { mini: true, across: true, down: true };
    const shape = { width: 800, height: 800, playing: true, ended: false };
    assert.deepEqual(await page.heard('video'), [
        { ...shape, ...back, ...seen },
    ]);

    // Android's own picture fills the window: nothing of the page over it.
    first.setAttribute('data-phone-film-glass', '');
    first.play();
    assert.deepEqual([alone(first), alone(second)], [null, null]);
    second.play();
    assert.equal(alone(second), 'contain');

    page.app('smallWindow', false);
    assert.equal(page.window.AuroraPhone.small, false);
    assert.equal(alone(second), null);
    assert.deepEqual(
        (await page.heard('video')).map(({ y, h }) => [y, h]),
        [[0, 300]]
    );

    // Itself in full screen, it is alone already, and a popover would refuse it.
    Object.defineProperty(page.window.document, 'fullscreenElement', {
        value: second,
    });
    page.app('smallWindow', true);
    assert.equal(alone(second), null);

    // Android opens it on the last it was told: the film just gone, it is told to close it.
    const empty = () =>
        page.told.some(([order]) => order === 'smallWindowEmpty');
    assert.equal(empty(), false);
    page.app('smallWindow', false);
    second.remove();
    assert.equal(empty(), false);
    page.app('smallWindow', true);
    assert.equal(empty(), true);
});

test('hot or short of battery: kept for the page’s code, and said to its sheets', () => {
    const page = open('');
    const heard = [];
    page.window.addEventListener('aurora:app', ({ detail }) =>
        heard.push([detail.order, page.window.AuroraPhone.calm])
    );
    const { classList } = page.window.document.documentElement;
    assert.equal(page.window.AuroraPhone.calm, false);
    for (const calm of [true, true, false]) {
        page.app('calm', calm);
        assert.equal(classList.contains('phone-calm'), calm);
    }
    // Already so when the page's own code hears of it.
    assert.deepEqual(heard, [
        ['calm', true],
        ['calm', true],
        ['calm', false],
    ]);
});

test('the phone’s network: kept for the page’s code before it hears of it', () => {
    const page = open('');
    const heard = [];
    page.window.addEventListener('aurora:app', ({ detail }) =>
        heard.push([detail.order, page.window.AuroraPhone.network])
    );
    // Not said yet: the page's own guess holds (phone-network.ts).
    assert.equal(page.window.AuroraPhone.network, undefined);
    const hotel = { state: 'signIn', counted: false };
    page.app('network', hotel);
    assert.deepEqual(heard, [['network', hotel]]);

    // 4.37: the browser was « online » all along; who waits for the network hears it once, the word already kept.
    const back = [];
    page.window.addEventListener('online', () =>
        back.push(page.window.AuroraPhone.network.state)
    );
    page.app('network', { state: 'signIn', counted: true });
    page.app('network', { state: 'unproven' });
    page.app('network', { state: 'internet' });
    // No network at all: the browser says that one itself.
    page.app('network', { state: 'none' });
    page.app('network', { state: 'internet' });
    assert.deepEqual(back, ['unproven']);
});

test('the wait of a start never speaks of a PC: the page is the phone’s own', () => {
    const waits =
        '<div id="initial-splash"><form><p>Vérifie que ton PC est allumé.</p></form></div>';
    assert.equal(
        open(waits).find('#initial-splash p').textContent,
        'C’est plus long que d’habitude.'
    );
    assert.match(
        open(waits, { inApp: false }).find('#initial-splash p').textContent,
        /ton PC/
    );
});

test('offers another player what ours cannot read, never a lost connection', () => {
    const page = open('<app-panel></app-panel>');
    page.told.length = 0;
    const codes = read(
        '../../libs/playback/util/src/lib/diagnostics/playback-diagnostics.model.ts'
    );
    const issue = (code, detail) => {
        assert.ok(codes.includes(`'${code}'`), `${code} exists in the page`);
        page.find('app-panel').dispatchEvent(
            new page.window.CustomEvent('iptvnator:playback-issue', {
                bubbles: true,
                detail: { code, ...detail },
            })
        );
    };
    const film = {
        url: 'http://provider.example/film.mkv',
        title: 'Film',
        startTime: 754.2,
        // What the page wants back with where the other player stopped.
        film: '{"url":"http://provider.example/film.mkv"}',
    };
    const unreadable = [
        'unsupported-codec',
        'unsupported-container',
        'media-decode-error',
        'browser-access-error',
    ];
    for (const code of unreadable) issue(code, film);
    issue('network-error', film);
    issue('unsupported-codec', {});
    // A channel, or a page older than the app: no second to go back to.
    issue('unsupported-codec', { url: film.url });
    assert.deepEqual(page.told, [
        ...unreadable.map(() => [
            'onPlaybackError',
            film.url,
            film.title,
            754.2,
            film.film,
        ]),
        ['onPlaybackError', film.url, '', 0, null],
    ]);
});

test('a film in Vorbis is asked to the app, in the sound wanted, every other to its provider', async () => {
    const { window } = open('');
    const { film, filmTracks, filmLanguages, filmLeft, filmSubtitles } =
        window.AuroraPhone;
    const url = 'http://provider.example/movie/a b/c&d/1.mkv?x=1+2';
    const asked = new URL(film(url, 'vorbis'));
    assert.equal(asked.origin + asked.pathname, `${HOME}film`);
    assert.equal(asked.searchParams.get('u'), url);
    // Its first sound is the one it plays by itself.
    assert.equal(film(url, 'vorbis', 0), asked.href);
    const second = new URL(film(url, 'vorbis', 1));
    assert.equal(second.searchParams.get('sound'), '1');
    assert.equal(second.searchParams.get('u'), url);
    assert.equal(film(url, 'aac', 1), url);
    for (const sound of ['aac', 'opus', '', null, undefined])
        assert.equal(film(url, sound), url);
    // Kept on the phone: nothing to ask of anyone.
    assert.equal(film('blob:kept', 'vorbis'), 'blob:kept');

    // Its sounds, before it loads; refused, none: the film says why.
    const tracks = { audioTracks: [] };
    const answers = [{ ok: true, json: async () => tracks }, { ok: false }];
    const listed = [];
    window.fetch = async (address) => {
        listed.push(new URL(address));
        return answers.shift();
    };
    assert.equal(await filmTracks(url), tracks);
    assert.equal(await filmTracks(url), null);
    for (const { origin, pathname, searchParams } of listed.splice(0)) {
        assert.equal(origin + pathname, `${HOME}film/tracks`);
        assert.equal(searchParams.get('u'), url);
        assert.ok(!searchParams.has('patience'));
    }

    // How many one has that the page could play by itself; refused, none.
    const count = { sounds: 2, subtitles: 3, kept: false };
    const plain = { sounds: 1, subtitles: 0, kept: true };
    answers.push(
        { ok: true, json: async () => count },
        { ok: false },
        { ok: true, json: async () => plain }
    );
    assert.equal(await filmLanguages(url), count);
    assert.ok(!('address' in count));
    assert.equal(await filmLanguages(url), null);
    // Nothing to choose from: read on, as the app reads any film.
    assert.equal((await filmLanguages(url)).address, film(url, 'vorbis'));
    for (const { origin, pathname, searchParams } of listed.splice(0)) {
        assert.equal(origin + pathname, `${HOME}film/languages`);
        assert.equal(searchParams.get('u'), url);
        assert.ok(!searchParams.has('patience'));
    }

    // Its provider may say nothing: told so after a while, the page leaves it.
    const silent = { silent: true };
    for (const ask of [filmTracks, filmLanguages]) {
        answers.push({ ok: true, json: async () => silent });
        assert.equal(await ask(url, 12), silent);
        const [{ searchParams }] = listed.splice(0);
        assert.equal(searchParams.get('u'), url);
        assert.equal(searchParams.get('patience'), '12');
    }
    answers.push({ ok: true, json: async () => ({}) });
    await filmLeft(url);
    const [left] = listed.splice(0);
    assert.equal(left.origin + left.pathname, `${HOME}film/leave`);
    assert.equal(left.searchParams.get('u'), url);

    // Its subtitles since the last ones; none, once another film is read.
    const update = { tracks: [], cues: [], next: 3 };
    answers.push({ ok: true, json: async () => update }, { ok: false });
    assert.equal(await filmSubtitles(url, 3), update);
    assert.equal(await filmSubtitles(url, 3), null);
    for (const { origin, pathname, searchParams } of listed) {
        assert.equal(origin + pathname, `${HOME}film/subtitles`);
        assert.equal(searchParams.get('u'), url);
        assert.equal(searchParams.get('after'), '3');
    }
});

test('the page keeps a phone’s width, and hears the app before its own code', () => {
    const index = read('../../apps/web/src/index.html');
    const served = injectPhoneLayer(index);
    const width = '<meta name="viewport" content="width=device-width';
    assert.ok(index.includes(width) && served.includes(width));
    assert.equal(served.match(/name="viewport"/g).length, 1);
    const phone = served.indexOf('<script src="tvshell/phone.js" defer>');
    const config = served.indexOf('<script src="assets/app-config.js"');
    assert.ok(phone > 0 && phone < config);
});
