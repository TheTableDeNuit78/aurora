'use strict';
/* eslint-disable playwright/expect-expect -- node:test with node:assert, not a Playwright test */

// The main window's size on a screen too small for it (e2e-window-size.cjs,
// 3O-E2E-ECRAN-1024-FENETRE-1280-F2). Run: node --test apps/electron-backend-e2e/src/e2e-window-size.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const Module = require('node:module');

const {
    APP_MAIN_WINDOW_SIZE,
    boundsToRestore,
    keepMainWindowSize,
} = require('./e2e-window-size.cjs');

const switchedOff = { x: 0, y: 0, width: 1024, height: 720 }; // 1024×768, its task bar
const realScreen = { x: 0, y: 0, width: 1920, height: 1040 };

test('a real screen: nothing changes, whatever the window', () => {
    assert.equal(
        boundsToRestore(realScreen, {
            x: 320,
            y: 160,
            width: 1280,
            height: 720,
        }),
        null
    );
    assert.equal(
        boundsToRestore(realScreen, { x: 0, y: 0, width: 1024, height: 720 }),
        null
    );
    assert.equal(
        boundsToRestore(
            { x: 0, y: 0, width: 1280, height: 720 },
            { x: 0, y: 0, width: 1280, height: 720 }
        ),
        null
    );
});

test('a switched-off screen: the window born cut down gets back 1280×720, where it stands', () => {
    assert.deepEqual(
        boundsToRestore(switchedOff, { x: 0, y: 0, width: 1024, height: 720 }),
        {
            x: 0,
            y: 0,
            width: 1280,
            height: 720,
        }
    );
    assert.deepEqual(
        boundsToRestore(switchedOff, { x: -8, y: 4, width: 1024, height: 720 }),
        {
            x: -8,
            y: 4,
            width: 1280,
            height: 720,
        }
    );
});

test('a screen too short only: the height comes back, the width stays the app’s', () => {
    const short = { x: 0, y: 0, width: 1920, height: 680 };
    assert.deepEqual(
        boundsToRestore(short, { x: 0, y: 0, width: 1280, height: 680 }),
        {
            x: 0,
            y: 0,
            width: 1280,
            height: 720,
        }
    );
});

test('a window the app opens at another size is left as it is', () => {
    // saved bounds, the legacy profile reader, fullscreen (the whole screen)
    assert.equal(
        boundsToRestore(switchedOff, { x: 10, y: 10, width: 900, height: 600 }),
        null
    );
    assert.equal(
        boundsToRestore(switchedOff, { x: 0, y: 0, width: 800, height: 600 }),
        null
    );
    assert.equal(
        boundsToRestore(switchedOff, { x: 0, y: 0, width: 1024, height: 768 }),
        null
    );
});

/**
 * A fake window: its bounds, every setBounds it was given, and a `center()`
 * that does what Windows does (CenterAndSizeWindow → AdjustWindowToFit): a
 * window larger than the work area is fitted back into it.
 */
function fakeWindow(start) {
    let bounds = { ...start };
    let destroyed = false;
    const set = [];
    return {
        set,
        getBounds: () => ({ ...bounds }),
        setBounds: (next) => {
            set.push(next);
            bounds = { ...next };
        },
        center: (workArea) => {
            const width = Math.min(bounds.width, workArea.width);
            const height = Math.min(bounds.height, workArea.height);
            bounds = {
                x: workArea.x + Math.floor((workArea.width - width) / 2),
                y: workArea.y + Math.floor((workArea.height - height) / 2),
                width,
                height,
            };
        },
        destroy: () => (destroyed = true),
        isDestroyed: () => destroyed,
    };
}

/** A `later` the test runs by hand: what keepMainWindowSize left for later. */
function laterByHand() {
    const waiting = [];
    const later = (run) => waiting.push(run);
    later.run = () => waiting.splice(0).forEach((run) => run());
    return later;
}

test('keepMainWindowSize: each window created is looked at, only the cut-down one is resized', () => {
    const app = new EventEmitter();
    let display = switchedOff;
    const later = laterByHand();
    keepMainWindowSize(
        app,
        { getPrimaryDisplay: () => ({ workArea: display }) },
        later
    );
    const main = fakeWindow({ x: 0, y: 0, width: 1024, height: 720 });
    const reader = fakeWindow({ x: 0, y: 0, width: 800, height: 600 });
    app.emit('browser-window-created', {}, main);
    app.emit('browser-window-created', {}, reader);
    later.run();
    assert.deepEqual(main.set, [{ x: 0, y: 0, width: 1280, height: 720 }]);
    assert.deepEqual(reader.set, []);
    display = realScreen;
    const onRealScreen = fakeWindow({
        x: 320,
        y: 160,
        width: 1280,
        height: 720,
    });
    app.emit('browser-window-created', {}, onRealScreen);
    later.run();
    assert.deepEqual(onRealScreen.set, []);
});

test('the app centring its new window right after creating it does not undo the size (first launches, 14 Dec 04:52)', () => {
    const app = new EventEmitter();
    const later = laterByHand();
    keepMainWindowSize(
        app,
        { getPrimaryDisplay: () => ({ workArea: switchedOff }) },
        later
    );
    // app.ts, initMainWindow: the constructor (which emits the event), then
    // center() when there are no saved bounds — all in the same task.
    const main = fakeWindow({ x: 0, y: 0, width: 1024, height: 720 });
    app.emit('browser-window-created', {}, main);
    main.center(switchedOff);
    assert.deepEqual(
        main.set,
        [],
        'nothing is resized inside the app’s set-up'
    );
    later.run();
    assert.deepEqual(main.getBounds(), {
        x: 0,
        y: 0,
        width: 1280,
        height: 720,
    });
});

test('a relaunch at its saved cut-down bounds, not centred, gets back 1280×720 too', () => {
    const app = new EventEmitter();
    const later = laterByHand();
    keepMainWindowSize(
        app,
        { getPrimaryDisplay: () => ({ workArea: switchedOff }) },
        later
    );
    const main = fakeWindow({ x: 0, y: 0, width: 1024, height: 720 });
    app.emit('browser-window-created', {}, main);
    later.run();
    assert.deepEqual(main.getBounds(), {
        x: 0,
        y: 0,
        width: 1280,
        height: 720,
    });
});

test('a window closed before it is looked at is left alone', () => {
    const app = new EventEmitter();
    const later = laterByHand();
    keepMainWindowSize(
        app,
        { getPrimaryDisplay: () => ({ workArea: switchedOff }) },
        later
    );
    const main = fakeWindow({ x: 0, y: 0, width: 1024, height: 720 });
    main.getBounds = () => {
        throw new Error('Object has been destroyed');
    };
    app.emit('browser-window-created', {}, main);
    main.destroy();
    assert.doesNotThrow(() => later.run());
    assert.deepEqual(main.set, []);
});

/**
 * Loads e2e-main-loader.cjs with a fake `electron`, as Electron's `-r` does,
 * then plays the app's start: `ready`, then the main window created.
 */
function loadLoader(env) {
    const app = new EventEmitter();
    const switches = [];
    const preloads = [];
    const fake = {
        app: Object.assign(app, {
            commandLine: { appendSwitch: (...args) => switches.push(args) },
        }),
        screen: { getPrimaryDisplay: () => ({ workArea: switchedOff }) },
        session: {
            defaultSession: {
                registerPreloadScript: (script) => preloads.push(script.id),
            },
        },
    };
    const loaderPath = require.resolve('./e2e-main-loader.cjs');
    const originalLoad = Module._load;
    const saved = { ...process.env };
    // The loader's other switches, at their defaults unless the test sets them.
    const loaderEnv = {
        IPTVNATOR_E2E_AUDIO: null,
        IPTVNATOR_E2E_APP_LANGUAGE: null,
        IPTVNATOR_E2E_CLIPBOARD: null,
        IPTVNATOR_E2E_INTRO: null,
        IPTVNATOR_E2E_WINDOW: null,
        ...env,
    };
    for (const [key, value] of Object.entries(loaderEnv)) {
        if (value === null) delete process.env[key];
        else process.env[key] = value;
    }
    delete require.cache[loaderPath];
    Module._load = function (request, ...rest) {
        return request === 'electron'
            ? fake
            : originalLoad.call(this, request, ...rest);
    };
    try {
        require(loaderPath);
    } finally {
        Module._load = originalLoad;
        delete require.cache[loaderPath];
        for (const key of Object.keys(loaderEnv)) {
            if (key in saved) process.env[key] = saved[key];
            else delete process.env[key];
        }
    }
    app.emit('ready');
    // A first launch: created, then centred by the app in the same task.
    const main = fakeWindow({ x: 0, y: 0, width: 1024, height: 720 });
    app.emit('browser-window-created', {}, main);
    main.center(switchedOff);
    return { main, switches, preloads };
}

/** Lets the loader's real `later` (setImmediate) run. */
const afterTheAppSetUp = () => new Promise((resolve) => setImmediate(resolve));

test('the e2e main loader gives the main window back its size on a switched-off screen, and still mutes, declares the mouse and preloads', async () => {
    const loaded = loadLoader({});
    await afterTheAppSetUp();
    assert.deepEqual(loaded.main.getBounds(), {
        x: 0,
        y: 0,
        width: 1280,
        height: 720,
    });
    assert.deepEqual(loaded.switches, [
        ['mute-audio'],
        // Hovers, with a fine pointer: a GitHub runner has no mouse of its own.
        [
            'blink-settings',
            'primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
        ],
    ]);
    assert.deepEqual(loaded.preloads, [
        'iptvnator-e2e-english-ui',
        'aurora-e2e-no-intro',
        'aurora-e2e-clipboard',
    ]);
});

test('IPTVNATOR_E2E_CLIPBOARD=system leaves the page’s copies on the machine’s clipboard', async () => {
    const loaded = loadLoader({ IPTVNATOR_E2E_CLIPBOARD: 'system' });
    await afterTheAppSetUp();
    assert.deepEqual(loaded.preloads, [
        'iptvnator-e2e-english-ui',
        'aurora-e2e-no-intro',
    ]);
});

test('IPTVNATOR_E2E_WINDOW=screen keeps the screen’s cut, for a test of that cut', async () => {
    const loaded = loadLoader({ IPTVNATOR_E2E_WINDOW: 'screen' });
    await afterTheAppSetUp();
    assert.deepEqual(loaded.main.set, []);
    assert.deepEqual(loaded.main.getBounds(), switchedOff);
});

test('the size kept is still the app’s own default (app.ts, initMainWindow)', () => {
    const appTs = readFileSync(
        join(__dirname, '../../electron-backend/src/app/app.ts'),
        'utf8'
    );
    assert.match(
        appTs,
        new RegExp(
            `Math\\.min\\(${APP_MAIN_WINDOW_SIZE.width}, workAreaSize\\.width`
        ),
        'the app opens its main window at another width: change APP_MAIN_WINDOW_SIZE with it'
    );
    assert.match(
        appTs,
        new RegExp(
            `Math\\.min\\(${APP_MAIN_WINDOW_SIZE.height}, workAreaSize\\.height`
        ),
        'the app opens its main window at another height: change APP_MAIN_WINDOW_SIZE with it'
    );
});
