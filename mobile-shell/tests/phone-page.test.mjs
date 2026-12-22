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

/** A page with this body, the script run in it; `told`: what the app heard. */
function open(body, { inApp = true } = {}) {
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
    window.eval(SCRIPT);
    // First of all: what the page before it had asked of Android is void (PhoneBack.java).
    if (inApp) {
        assert.deepEqual(told.splice(0, 2), [
            ['takesBack', false],
            ['keepEdges'],
        ]);
    }
    return {
        window,
        told,
        find: (selector) => window.document.querySelector(selector),
        app: (order, ...args) => window.AuroraPhone.receive(order, args),
    };
}

test('says it is ready as soon as the waiting picture goes, without the opening film', async () => {
    const page = open('<div id="initial-splash"></div>');
    assert.equal(page.window.sessionStorage.getItem('aurora:intro'), 'off');
    await delay(20);
    assert.deepEqual(page.told, []);
    page.find('#initial-splash').remove();
    await delay(0);
    assert.deepEqual(page.told, [['onReady', HOME]]);

    assert.deepEqual(open('').told, [['onReady', HOME]]);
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
    page.window.addEventListener('aurora:leave', ({ detail }) => {
        detail.waitUntil(Promise.reject(new Error('one that fails')));
        detail.waitUntil(new Promise((resolve) => (written = resolve)));
    });
    video.play();
    audio.play();
    page.told.length = 0;

    page.app('leave', 3);
    assert.ok(video.paused && audio.paused);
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
    const film = { url: 'http://provider.example/film.mkv', title: 'Film' };
    const unreadable = [
        'unsupported-codec',
        'unsupported-container',
        'media-decode-error',
    ];
    for (const code of unreadable) issue(code, film);
    issue('network-error', film);
    issue('unsupported-codec', {});
    assert.deepEqual(
        page.told,
        unreadable.map(() => ['onPlaybackError', film.url, film.title])
    );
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
