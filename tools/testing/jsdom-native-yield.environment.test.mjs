// The jsdom environment whose fake timers yield through Node's setImmediate
// (jsdom-native-yield.environment.cjs, 3R-SPECS-5S-SOUS-CHARGE-F5): the
// yield goes through it, the window still has no setImmediate, the fake
// timers fake as before, and Jest gets the file as it is (as-is.transform.cjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import timers from 'node:timers';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const NativeYield = require('./jsdom-native-yield.environment.cjs');
const { TestEnvironment: StockJsdom } = require('jest-environment-jsdom');

const config = {
    globalConfig: {},
    projectConfig: { testEnvironmentOptions: {}, globals: {}, fakeTimers: {} },
};
const context = {
    console,
    docblockPragmas: {},
    testPath: fileURLToPath(import.meta.url),
};

/**
 * Builds an environment while Node's setImmediate counts its calls: the
 * environment keeps whatever it read then, the module gets the real one back.
 */
function buildCounting(Environment) {
    const real = timers.setImmediate;
    let calls = 0;
    timers.setImmediate = function countedSetImmediate(...args) {
        calls += 1;
        return real(...args);
    };
    try {
        return { env: new Environment(config, context), calls: () => calls };
    } finally {
        timers.setImmediate = real;
    }
}

test('an async advance yields through Node’s setImmediate', async () => {
    const { env, calls } = buildCounting(NativeYield);
    try {
        env.fakeTimersModern.useFakeTimers();
        await env.fakeTimersModern.advanceTimersByTimeAsync(0);
        const afterOne = calls();
        assert.ok(afterOne > 0, `no yield went through setImmediate`);
        await env.fakeTimersModern.advanceTimersByTimeAsync(0);
        assert.ok(calls() > afterOne);
    } finally {
        env.fakeTimersModern.useRealTimers();
        await env.teardown();
    }
});

test('the stock jsdom environment never yields through it (the control)', async () => {
    const { env, calls } = buildCounting(StockJsdom);
    try {
        env.fakeTimersModern.useFakeTimers();
        await env.fakeTimersModern.advanceTimersByTimeAsync(0);
        assert.equal(calls(), 0);
    } finally {
        env.fakeTimersModern.useRealTimers();
        await env.teardown();
    }
});

test('the window has no setImmediate before, during and after fake timers', async () => {
    const env = new NativeYield(config, context);
    const window = env.global;
    const absent = () =>
        !('setImmediate' in window) && !('clearImmediate' in window);
    try {
        assert.ok(absent(), 'before');
        env.fakeTimersModern.useFakeTimers();
        // Timers are fake now: setTimeout is the clock's.
        assert.ok(window.setTimeout.clock);
        assert.ok(absent(), 'during');
        env.fakeTimersModern.useFakeTimers({ doNotFake: ['nextTick'] });
        assert.ok(absent(), 'during, with doNotFake');
        env.fakeTimersModern.useRealTimers();
        assert.equal(window.setTimeout.clock, undefined);
        assert.ok(absent(), 'after');
    } finally {
        await env.teardown();
    }
});

test('the fake clock still runs timers and moves Date', async () => {
    const env = new NativeYield(config, context);
    const window = env.global;
    try {
        env.fakeTimersModern.useFakeTimers({ now: 1_000_000 });
        let fired = 0;
        window.setTimeout(() => (fired += 1), 1000);
        window.setInterval(() => (fired += 10), 400);
        await env.fakeTimersModern.advanceTimersByTimeAsync(999);
        assert.equal(fired, 20);
        await env.fakeTimersModern.advanceTimersByTimeAsync(1);
        assert.equal(fired, 21);
        assert.equal(window.Date.now(), 1_001_000);
        assert.equal(env.fakeTimersModern.getTimerCount(), 1);
    } finally {
        env.fakeTimersModern.useRealTimers();
        await env.teardown();
    }
});

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

/** Every apps/ or libs/ jest.config.ts built on jest.preset.js. */
function presetProjectConfigs() {
    const found = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (['node_modules', 'dist'].includes(entry.name)) continue;
            if (entry.name.startsWith('.')) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (
                entry.name === 'jest.config.ts' &&
                fs.readFileSync(full, 'utf8').includes('jest.preset.js')
            ) {
                found.push(full);
            }
        }
    };
    walk(path.join(repoRoot, 'apps'));
    walk(path.join(repoRoot, 'libs'));
    return found;
}

/** The single-quoted '^…' strings of a config (its transform patterns among them), unescaped. */
function quotedPatterns(file) {
    const text = fs.readFileSync(file, 'utf8');
    return [...text.matchAll(/'(\^(?:[^'\\]|\\.)*)'/g)].map(([, raw]) =>
        raw.replace(/\\(.)/g, '$1')
    );
}

test('every project gives a test 15 s, not Jest’s 5', () => {
    // On GitHub the first test of a heavy screen paid its templates past 5 s
    // (jest.preset.js says why): one config left at 5 s brings that back.
    const preset = require('../../jest.preset.js');
    assert.equal(preset.testTimeout, 15_000);
    const own = (file) =>
        /^\s*testTimeout: ([\d_]+),/m
            .exec(fs.readFileSync(file, 'utf8'))?.[1]
            .replaceAll('_', '');
    // Without the preset, each says it for itself.
    for (const file of ['apps/web/jest.config.ts', 'jest.web-esm.workspace.ts'])
        assert.equal(own(path.join(repoRoot, file)), '15000', file);
    // On it, a project's own value would win: none may go lower.
    for (const config of presetProjectConfigs())
        assert.ok(Number(own(config) ?? 15_000) >= 15_000, config);
});

test('Jest gets the environment as it is, never through ts-jest', () => {
    // Compiled by nx's plain ts-jest, the environment left ts-jest's cached
    // compiler without jest-preset-angular's templateUrl inlining, and every
    // component spec of the project failed (as-is.transform.cjs says why).
    const environment = require.resolve('./jsdom-native-yield.environment.cjs');
    const asIsPath = require.resolve('./as-is.transform.cjs');
    const matches = (pattern) => new RegExp(pattern).test(environment);

    // The preset: the first pattern that takes the file is the as-is one,
    // ahead of nx's ts-jest, which would take it otherwise.
    const preset = require('../../jest.preset.js');
    const first = Object.entries(preset.transform).find(([p]) => matches(p));
    assert.equal(first?.[1], asIsPath);
    const nxTransform = require('@nx/jest/preset').default.transform;
    assert.ok(
        Object.keys(nxTransform).some(matches),
        'nx no longer takes .cjs'
    );

    // Jest puts a project's own transform before the preset's (jest-config,
    // mergeOptionWithPreset): no project on the preset may take the file.
    const configs = presetProjectConfigs();
    assert.ok(configs.length >= 30, `only ${configs.length} preset projects`);
    for (const config of configs) {
        for (const pattern of quotedPatterns(config)) {
            assert.ok(!matches(pattern), `${config} takes it: ${pattern}`);
        }
    }

    // apps/web and jest.web-esm.workspace.ts use jest-preset-angular's ESM
    // transform, without the preset: it must leave the file alone too.
    const { createEsmPreset } = require('jest-preset-angular/presets');
    assert.ok(!Object.keys(createEsmPreset().transform).some(matches));

    // And the as-is transform hands the file back unchanged.
    const { process: asIs } = require('./as-is.transform.cjs');
    const source = fs.readFileSync(environment, 'utf8');
    assert.deepEqual(asIs(source, environment), { code: source });
});
