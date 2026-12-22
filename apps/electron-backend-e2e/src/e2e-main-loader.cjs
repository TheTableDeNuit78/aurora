'use strict';

/**
 * Main-process loader for every locally launched Electron E2E process
 * (`buildElectronLaunchArgs`), loaded with `-r` like Playwright's own loader
 * and the journeys' gate. It is not part of the application build.
 *
 * Silent: Playwright mutes the browsers it launches, not Electron, so a test
 * that plays a stream would be heard on the machine running the suite. The
 * media elements still play; only the audio output is muted.
 * `--mute-audio` silences the window's sound before a capture of it hears
 * anything (seen at 09:30 on 3 Dec 2026: the capture read -Infinity dB), so
 * `IPTVNATOR_E2E_AUDIO=fake-output` — for the opening found by ear — swaps
 * in Chromium's fake audio output instead: nothing reaches a device, while
 * the sound still flows to a capture of the window.
 *
 * English: Aurora opens in French on a first start (choice C33 A, Hugo,
 * 16 Nov 2026), while this suite's expectations were written in English by
 * IPTVnator. An init script registered after `electron.launch()` races the
 * first document (see performance/journey-renderer-gate.cjs), and a reload
 * would boot the app twice. Instead, before the app creates any window, this
 * registers a frame preload on the default session: it stores the cold-start
 * language hint `en` when the profile has none, before the renderer's own
 * scripts run. A profile that already holds a hint keeps it, so a test that
 * switches language and relaunches sees its own choice.
 * `IPTVNATOR_E2E_APP_LANGUAGE=app-default` leaves the app's own default, for
 * a test of the first-start language.
 *
 * No intro: the startup intro (Hugo, 17 Nov 2026) would cover the window for
 * its first 2.6 s; a second frame preload switches it off the same way.
 * `IPTVNATOR_E2E_INTRO=play` lets it play, for a test of the intro itself,
 * with a witness preload that notes its passage in DOM storage.
 *
 * The screen: on a screen too small for the app's 1280×720 main window (a
 * switched-off screen gives Windows' 1024×768), the window is given back the
 * size it has on a real screen, so the suite never depends on the machine's
 * screen (e2e-window-size.cjs). `IPTVNATOR_E2E_WINDOW=screen` leaves the
 * screen's cut-down size, for a test of that cut itself.
 *
 * The clipboard: the machine has one, shared with the person working on it,
 * so a third frame preload keeps every copy the page makes in the page
 * (e2e-clipboard.preload.cjs). A test that reads the real clipboard opens it
 * itself (`useSystemClipboard`, e2e-locks.ts); `IPTVNATOR_E2E_CLIPBOARD=system`
 * leaves the preload out for a whole launch.
 *
 * The mouse: Aurora on a PC is used with one, and the app reads it from the
 * media queries (the star of a poster, Material's tooltips). A machine with
 * none plugged in — GitHub's Windows runners — answers `(hover: none)`: those
 * tests then hover for real and see nothing. The mouse is declared to
 * Chromium, so the suite never depends on the machine's.
 *
 * The content trace: a launch given AURORA_E2E_CONTENT_TRACE_FILE (by
 * `launchElectronApp`, when AURORA_E2E_CONTENT_TRACE names a folder) starts
 * Electron's contentTracing at the native `ready`, before the app's own
 * ready handler runs (performance/e2e-content-trace.cjs says why it must be
 * here); the test saves it to that file before the app closes.
 */
const { join } = require('node:path');
const { app, contentTracing, screen, session } = require('electron');
const { keepMainWindowSize } = require('./e2e-window-size.cjs');

if (process.env.AURORA_E2E_CONTENT_TRACE_FILE) {
    // Checked by buildElectronLaunchArgs before every launch.
    require('./performance/e2e-content-trace.cjs').startContentTraceBeforeTheAppIsReady(
        app,
        contentTracing
    );
}

if (process.env.IPTVNATOR_E2E_WINDOW !== 'screen') {
    // `screen` is only usable once the app is ready; the main window is
    // created after that, by the app's own ready handler.
    app.once('ready', () => keepMainWindowSize(app, screen));
}

app.commandLine.appendSwitch(
    process.env.IPTVNATOR_E2E_AUDIO === 'fake-output'
        ? 'disable-audio-output'
        : 'mute-audio'
);

// Blink's own values: hover 2 = hovers (1 = none), pointer 4 = fine, a mouse
// (1 = none, 2 = a finger).
app.commandLine.appendSwitch(
    'blink-settings',
    'primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'
);

if (process.env.IPTVNATOR_E2E_APP_LANGUAGE !== 'app-default') {
    // Registered before main.js is required, so this listener runs before
    // the app's own ready handlers create the main window.
    app.once('ready', () => {
        session.defaultSession.registerPreloadScript({
            id: 'iptvnator-e2e-english-ui',
            type: 'frame',
            // Checked by buildElectronLaunchArgs before every launch.
            filePath: join(__dirname, 'e2e-english-ui.preload.cjs'),
        });
    });
}

if (process.env.IPTVNATOR_E2E_INTRO !== 'play') {
    app.once('ready', () => {
        session.defaultSession.registerPreloadScript({
            id: 'aurora-e2e-no-intro',
            type: 'frame',
            // Checked by buildElectronLaunchArgs before every launch.
            filePath: join(__dirname, 'e2e-no-intro.preload.cjs'),
        });
    });
} else {
    app.once('ready', () => {
        session.defaultSession.registerPreloadScript({
            id: 'aurora-e2e-intro-witness',
            type: 'frame',
            // Checked by buildElectronLaunchArgs before every launch.
            filePath: join(__dirname, 'e2e-intro-witness.preload.cjs'),
        });
    });
}

if (process.env.IPTVNATOR_E2E_CLIPBOARD !== 'system') {
    app.once('ready', () => {
        session.defaultSession.registerPreloadScript({
            id: 'aurora-e2e-clipboard',
            type: 'frame',
            // Checked by buildElectronLaunchArgs before every launch.
            filePath: join(__dirname, 'e2e-clipboard.preload.cjs'),
        });
    });
}
