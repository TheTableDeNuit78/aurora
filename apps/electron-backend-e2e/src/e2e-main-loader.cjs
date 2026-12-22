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
 */
const { join } = require('node:path');
const { app, session } = require('electron');

app.commandLine.appendSwitch(
    process.env.IPTVNATOR_E2E_AUDIO === 'fake-output'
        ? 'disable-audio-output'
        : 'mute-audio'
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
