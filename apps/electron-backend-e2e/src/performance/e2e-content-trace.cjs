'use strict';

/**
 * The main-process half of an Electron E2E launch's content trace (the test
 * half, which names and saves it: e2e-content-trace.ts). Loaded by
 * e2e-main-loader.cjs, before main.js, only for a launch given
 * AURORA_E2E_CONTENT_TRACE_FILE. It is not part of the application build.
 *
 * Why Electron's contentTracing: one timeline for every process, where a
 * Playwright trace only sees the page — the main process's JavaScript
 * sampled by V8, its blocking file reads (node.fs.sync), its IPC
 * (electron), the tasks of each thread (toplevel), the renderer's frames.
 * The place to look when the main process is what is slow.
 *
 * Why here and not from the test after `electron.launch()`: contentTracing
 * cannot start before `ready`, and Playwright's own loader
 * (playwright-core lib/server/electron/loader.js) holds the native `ready`
 * back and gives it to the app only in `globalThis.__playwright_run()`,
 * which its server calls once connected, without waiting for it. Started by
 * the test, the trace would begin after the app's own ready handler — its
 * database, its IPC, its window: the start of the main process. Even a
 * `ready` listener here would be too late, since `startRecording` only
 * takes effect a few tasks later. So the native `ready` is caught on
 * `app.emit` (the way Playwright catches it), and `__playwright_run` is
 * wrapped: the native `ready`, then the recording started, and only then
 * Playwright's run, which hands the app its `ready` under the trace.
 * Without `__playwright_run` (a launch Playwright does not drive), the
 * recording starts at the native `ready` without holding anything.
 *
 * A diagnostic only: a start that fails, or does not answer within
 * `startTimeoutMs`, is a warning, and the app starts all the same.
 */
const contentTraceFileVariable = 'AURORA_E2E_CONTENT_TRACE_FILE';
const playwrightRunKey = '__playwright_run';
const DEFAULT_START_TIMEOUT_MS = 5000;

/**
 * Chrome DevTools' own recording (Electron's TraceConfig documentation),
 * without the `.hires` sampler, whose cost would weigh on an e2e that is
 * sensitive to time, plus what the main process is made of.
 */
const contentTraceConfig = {
    recording_mode: 'record-until-full',
    included_categories: [
        'devtools.timeline',
        'disabled-by-default-devtools.timeline',
        'disabled-by-default-devtools.timeline.frame',
        'disabled-by-default-devtools.timeline.stack',
        'v8.execute',
        'blink.console',
        'blink.user_timing',
        'latencyInfo',
        'disabled-by-default-v8.cpu_profiler',
        'toplevel',
        'electron',
        'node.fs.sync',
        'node.perf.usertiming',
    ],
    excluded_categories: ['*'],
};

/**
 * @param {{ emit: (event: string, ...args: unknown[]) => unknown }} app
 * @param {{ startRecording: (config: object) => Promise<unknown> }} contentTracing
 * @param {{ global?: Record<string, unknown>, warn?: (...args: unknown[]) => void, startTimeoutMs?: number, config?: object }} [options]
 * @returns {Promise<boolean>} whether the recording started
 */
function startContentTraceBeforeTheAppIsReady(
    app,
    contentTracing,
    options = {}
) {
    const target = options.global ?? globalThis;
    const warn = options.warn ?? console.warn;
    const startTimeoutMs = options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS;
    const config = options.config ?? contentTraceConfig;

    let nativeReady = () => undefined;
    const ready = new Promise((resolve) => {
        nativeReady = resolve;
    });
    const emit = app.emit;
    app.emit = function (event, ...args) {
        if (event === 'ready') nativeReady();
        return emit.apply(this, [event, ...args]);
    };

    const started = ready.then(() =>
        startWithin(contentTracing, config, startTimeoutMs).then(
            () => true,
            (error) => {
                warn('Could not start the E2E content trace:', error);
                return false;
            }
        )
    );

    const run = target[playwrightRunKey];
    if (typeof run === 'function') {
        target[playwrightRunKey] = async (...args) => {
            await started;
            return run.apply(target, args);
        };
    }
    return started;
}

function startWithin(contentTracing, config, timeoutMs) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(
            () => reject(new Error(`no answer within ${timeoutMs} ms`)),
            timeoutMs
        );
    });
    return Promise.race([
        Promise.resolve().then(() => contentTracing.startRecording(config)),
        timeout,
    ]).finally(() => clearTimeout(timer));
}

module.exports = {
    contentTraceConfig,
    contentTraceFileVariable,
    playwrightRunKey,
    startContentTraceBeforeTheAppIsReady,
};
