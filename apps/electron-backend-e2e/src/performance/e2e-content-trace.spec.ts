import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import {
    type ContentTracedElectronApplication,
    e2eContentTraceFileVariable,
    e2eContentTraceVariable,
    electronContentTraceWhenAsked,
} from './e2e-content-trace';

type TraceConfig = {
    excluded_categories: string[];
    included_categories: string[];
    recording_mode: string;
};

type ContentTraceMain = {
    contentTraceConfig: TraceConfig;
    contentTraceFileVariable: string;
    playwrightRunKey: string;
    startContentTraceBeforeTheAppIsReady(
        app: { emit: (event: string, ...args: unknown[]) => unknown },
        contentTracing: { startRecording(config: object): Promise<unknown> },
        options?: {
            global?: Record<string, unknown>;
            startTimeoutMs?: number;
            warn?: (...args: unknown[]) => void;
        }
    ): Promise<boolean>;
};

type ModuleLoad = (request: string, ...rest: unknown[]) => unknown;

// The e2e project compiles to CommonJS, so the main-process half is loaded with require.
const main = require('./e2e-content-trace.cjs') as ContentTraceMain;
const nodeModule = require('node:module') as { _load: ModuleLoad };

/** A recording the test answers by hand. */
function fakeContentTracing(log: string[]) {
    let answer: (() => void) | undefined;
    let refuse: ((error: Error) => void) | undefined;
    const configs: object[] = [];
    return {
        answer: () => answer?.(),
        configs,
        contentTracing: {
            startRecording: (config: object) => {
                log.push('startRecording');
                configs.push(config);
                return new Promise<void>((resolve, reject) => {
                    answer = resolve;
                    refuse = reject;
                });
            },
        },
        refuse: (error: Error) => refuse?.(error),
    };
}

type HeldApp = {
    emit: (event: string, ...args: unknown[]) => unknown;
    on: (event: string, listener: (...args: unknown[]) => void) => unknown;
};

/** An Electron app whose `emit` is Playwright's: it keeps the native `ready`. */
function appBehindPlaywright(log: string[]): HeldApp {
    const emitter = new EventEmitter();
    return {
        emit: (event, ...args) => {
            if (event === 'ready') {
                log.push('ready held by Playwright');
                return 'held';
            }
            return emitter.emit(event, ...args);
        },
        on: (event, listener) => emitter.on(event, listener),
    };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('E2E content trace, the main process (#26, 3O-PETITES-IDEES-OUTILS-OUI-F4)', () => {
    it("holds Playwright's run until the recording has started after the native ready", async () => {
        const log: string[] = [];
        const tracing = fakeContentTracing(log);
        const app = appBehindPlaywright(log);
        const global: Record<string, unknown> = {
            [main.playwrightRunKey]: async () => log.push('the app gets ready'),
        };
        const started = main.startContentTraceBeforeTheAppIsReady(
            app,
            tracing.contentTracing,
            { global }
        );
        const run = (global[main.playwrightRunKey] as () => Promise<unknown>)();
        await settle();
        assert.deepEqual(log, [], 'nothing before the native ready');
        assert.equal(app.emit('ready', { launchInfo: 1 }), 'held');
        await settle();
        assert.deepEqual(log, ['ready held by Playwright', 'startRecording']);
        tracing.answer();
        await run;
        assert.equal(await started, true);
        assert.deepEqual(log, [
            'ready held by Playwright',
            'startRecording',
            'the app gets ready',
        ]);
        assert.deepEqual(tracing.configs, [main.contentTraceConfig]);
    });

    it('a refused start is a warning, and the app starts all the same', async () => {
        const log: string[] = [];
        const warnings: unknown[][] = [];
        const tracing = fakeContentTracing(log);
        const app = appBehindPlaywright(log);
        const global: Record<string, unknown> = {
            [main.playwrightRunKey]: async () => log.push('the app gets ready'),
        };
        const started = main.startContentTraceBeforeTheAppIsReady(
            app,
            tracing.contentTracing,
            { global, warn: (...args) => warnings.push(args) }
        );
        const run = (global[main.playwrightRunKey] as () => Promise<unknown>)();
        app.emit('ready');
        await settle();
        tracing.refuse(new Error('tracing already in progress'));
        await run;
        assert.equal(await started, false);
        assert.equal(log.at(-1), 'the app gets ready');
        assert.equal(warnings.length, 1);
        assert.match(
            String(warnings[0][0]),
            /could not start the e2e content trace/i
        );
    });

    it('a start that does not answer lets the app start after its time limit', async () => {
        const log: string[] = [];
        const warnings: unknown[][] = [];
        const tracing = fakeContentTracing(log);
        const app = appBehindPlaywright(log);
        const global: Record<string, unknown> = {
            [main.playwrightRunKey]: async () => log.push('the app gets ready'),
        };
        const started = main.startContentTraceBeforeTheAppIsReady(
            app,
            tracing.contentTracing,
            {
                global,
                startTimeoutMs: 20,
                warn: (...args) => warnings.push(args),
            }
        );
        const run = (global[main.playwrightRunKey] as () => Promise<unknown>)();
        app.emit('ready');
        await run;
        assert.equal(await started, false);
        assert.equal(log.at(-1), 'the app gets ready');
        assert.match(String(warnings[0][1]), /no answer within 20 ms/);
    });

    it('a launch Playwright does not drive: the recording starts at the native ready, nothing held', async () => {
        const log: string[] = [];
        const tracing = fakeContentTracing(log);
        const app = new EventEmitter();
        app.on('ready', () => log.push('the app gets ready'));
        const global: Record<string, unknown> = {};
        const started = main.startContentTraceBeforeTheAppIsReady(
            app,
            tracing.contentTracing,
            { global }
        );
        app.emit('ready');
        assert.deepEqual(log, ['the app gets ready']);
        await settle();
        assert.deepEqual(log, ['the app gets ready', 'startRecording']);
        tracing.answer();
        assert.equal(await started, true);
        assert.deepEqual(Object.keys(global), [], 'no run invented');
    });

    it("leaves Playwright's emit its say: other events pass, its return is kept", () => {
        const log: string[] = [];
        const app = appBehindPlaywright(log);
        const seen: unknown[] = [];
        app.on('browser-window-created', (_event, window) => seen.push(window));
        main.startContentTraceBeforeTheAppIsReady(
            app,
            fakeContentTracing(log).contentTracing,
            { global: {} }
        );
        assert.equal(
            app.emit('browser-window-created', {}, 'main window'),
            true
        );
        assert.deepEqual(seen, ['main window']);
        assert.equal(app.emit('ready'), 'held');
    });

    it("records DevTools' categories and the main process's, nothing else, without the .hires sampler", () => {
        const { included_categories: included } = main.contentTraceConfig;
        for (const category of [
            'devtools.timeline',
            'disabled-by-default-devtools.timeline',
            'disabled-by-default-v8.cpu_profiler',
            'toplevel',
            'electron',
            'node.fs.sync',
            'node.perf.usertiming',
        ]) {
            assert.ok(included.includes(category), category);
        }
        assert.equal(
            included.some((category) => category.endsWith('.hires')),
            false
        );
        assert.deepEqual(main.contentTraceConfig.excluded_categories, ['*']);
        assert.equal(
            main.contentTraceConfig.recording_mode,
            'record-until-full'
        );
    });

    it("Playwright's own loader still holds the native ready until __playwright_run (why the start is in the main loader)", () => {
        const fromHere = createRequire(__filename);
        const testPackage = fromHere.resolve('@playwright/test/package.json');
        const playwrightPackage = createRequire(testPackage).resolve(
            'playwright/package.json'
        );
        const corePackage = createRequire(playwrightPackage).resolve(
            'playwright-core/package.json'
        );
        const loader = readFileSync(
            join(dirname(corePackage), 'lib/server/electron/loader.js'),
            'utf8'
        );
        assert.match(loader, /globalThis\.__playwright_run\s*=/);
        assert.match(loader, /\.app\.emit\s*=/);
        assert.match(loader, /event === ["']ready["']/);
        assert.equal(main.playwrightRunKey, '__playwright_run');
    });
});

/** Loads e2e-main-loader.cjs with a fake `electron`, as Electron's `-r` does. */
function loadMainLoader(environment: Record<string, string | undefined>) {
    const log: string[] = [];
    const tracing = fakeContentTracing(log);
    const app = Object.assign(new EventEmitter(), {
        commandLine: { appendSwitch: () => undefined },
    });
    const fake = {
        app,
        contentTracing: tracing.contentTracing,
        screen: {
            getPrimaryDisplay: () => ({
                workArea: { x: 0, y: 0, width: 1920, height: 1040 },
            }),
        },
        session: { defaultSession: { registerPreloadScript: () => undefined } },
    };
    const loaderPath = require.resolve('../e2e-main-loader.cjs');
    const loaderEnvironment = {
        IPTVNATOR_E2E_WINDOW: 'screen',
        ...environment,
    };
    const saved = new Map(
        Object.keys(loaderEnvironment).map((key) => [key, process.env[key]])
    );
    const setEnvironment = (values: Iterable<[string, string | undefined]>) => {
        for (const [key, value] of values) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    };
    const originalLoad = nodeModule._load;
    setEnvironment(Object.entries(loaderEnvironment));
    delete require.cache[loaderPath];
    nodeModule._load = function (
        this: unknown,
        request: string,
        ...rest: unknown[]
    ) {
        return request === 'electron'
            ? fake
            : originalLoad.call(this, request, ...rest);
    };
    try {
        require(loaderPath);
    } finally {
        nodeModule._load = originalLoad;
        delete require.cache[loaderPath];
        setEnvironment(saved);
    }
    return { app, log, tracing };
}

describe('E2E content trace, the main loader', () => {
    it('starts the recording at the native ready of a launch given its file', async () => {
        const loaded = loadMainLoader({
            [main.contentTraceFileVariable]: join(tmpdir(), 'trace.json'),
        });
        assert.deepEqual(loaded.log, [], 'nothing before ready');
        loaded.app.emit('ready');
        await settle();
        assert.deepEqual(loaded.log, ['startRecording']);
        loaded.tracing.answer();
    });

    it('never touches contentTracing for a launch without it', async () => {
        const loaded = loadMainLoader({
            [main.contentTraceFileVariable]: undefined,
        });
        loaded.app.emit('ready');
        await settle();
        assert.deepEqual(loaded.log, []);
    });

    it('the two halves read the same variable', () => {
        assert.equal(
            main.contentTraceFileVariable,
            e2eContentTraceFileVariable
        );
    });
});

function fakeApplication({ stopFails = false } = {}) {
    const calls: string[] = [];
    const application: ContentTracedElectronApplication & { calls: string[] } =
        {
            calls,
            close: async () => {
                calls.push('close');
            },
            // Runs the function as Playwright would in the main process.
            evaluate: async (pageFunction, path) =>
                pageFunction(
                    {
                        contentTracing: {
                            stopRecording: async (file?: string) => {
                                calls.push(`stopRecording ${file}`);
                                if (stopFails)
                                    throw new Error('no trace in progress');
                                return file ?? '';
                            },
                        },
                    },
                    path
                ),
        };
    return application;
}

function traceFolder(): string {
    return join(
        mkdtempSync(join(tmpdir(), 'aurora-e2e-content-trace-')),
        'traces'
    );
}

function quietly<T>(run: () => Promise<T>): Promise<T> {
    const warn = console.warn;
    console.warn = () => undefined;
    return run().finally(() => {
        console.warn = warn;
    });
}

describe('E2E content trace, the test side', () => {
    it('changes nothing when the variable is not set', () => {
        assert.equal(electronContentTraceWhenAsked({}, 'a test'), undefined);
    });

    it('names one file per launch in its folder, after the test, and hands it to the launch', () => {
        const folder = traceFolder();
        try {
            const environment = { [e2eContentTraceVariable]: folder };
            const first = electronContentTraceWhenAsked(
                environment,
                'opens the guide: 21:00 › sheet'
            );
            const second = electronContentTraceWhenAsked(
                environment,
                'opens the guide: 21:00 › sheet'
            );
            assert.ok(first && second);
            assert.equal(dirname(first.path), folder);
            assert.match(
                first.path,
                /[\\/]opens-the-guide-21-00-sheet-\d+-\d+\.json$/
            );
            assert.notEqual(first.path, second.path);
            assert.ok(existsSync(folder), 'the folder is created');
            assert.deepEqual(first.launchEnvironment, {
                [e2eContentTraceFileVariable]: first.path,
            });
        } finally {
            rmSync(dirname(folder), { force: true, recursive: true });
        }
    });

    it('saves the trace once, through the main process, right before the app closes', async () => {
        const folder = traceFolder();
        try {
            const trace = electronContentTraceWhenAsked(
                { [e2eContentTraceVariable]: folder },
                'twice'
            );
            assert.ok(trace);
            const app = fakeApplication();
            trace.saveBeforeClose(app);
            assert.deepEqual(app.calls, [], 'nothing before the close');
            await app.close();
            await app.close();
            assert.deepEqual(app.calls, [
                `stopRecording ${trace.path}`,
                'close',
                'close',
            ]);
        } finally {
            rmSync(dirname(folder), { force: true, recursive: true });
        }
    });

    it('never fails the test: a trace that cannot be saved still closes the app', async () => {
        const folder = traceFolder();
        try {
            const trace = electronContentTraceWhenAsked(
                { [e2eContentTraceVariable]: folder },
                'lost'
            );
            assert.ok(trace);
            const app = fakeApplication({ stopFails: true });
            trace.saveBeforeClose(app);
            await quietly(() => app.close());
            assert.deepEqual(app.calls, [
                `stopRecording ${trace.path}`,
                'close',
            ]);
        } finally {
            rmSync(dirname(folder), { force: true, recursive: true });
        }
    });

    it('names a launch outside a Playwright test after Electron', () => {
        const folder = traceFolder();
        try {
            const trace = electronContentTraceWhenAsked({
                [e2eContentTraceVariable]: folder,
            });
            assert.match(trace?.path ?? '', /[\\/]electron-\d+-\d+\.json$/);
        } finally {
            rmSync(dirname(folder), { force: true, recursive: true });
        }
    });
});
