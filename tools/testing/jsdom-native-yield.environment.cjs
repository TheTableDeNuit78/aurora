// The jsdom test environment, with one change: the fake timers' async
// helpers (advanceTimersByTimeAsync, runAllTimersAsync, …) hand control back
// to the event loop through Node's setImmediate instead of a real
// setTimeout(0).
//
// Why (3R-SPECS-5S-SOUS-CHARGE-F5, 11 Dec 2026): @sinonjs/fake-timers yields
// with `_global.setImmediate || _global.setTimeout`, read once when Jest
// builds the environment's ModernFakeTimers. jsdom's window has no
// setImmediate, so every async advance paid a real setTimeout(0): 15.4 ms on
// Windows (its timer resolution; 1 ms elsewhere), against 0.006 ms for
// setImmediate (notes/fenetre-5-outils/specs-5s/attente-reelle-1.txt). A spec
// that settles ten times paid 154 ms of nothing, and four specs crossed
// Jest's 5 s under load.
//
// What does not change: the window still has no setImmediate or
// clearImmediate — not before, not while timers are faked, not after — and
// every other timer is faked exactly as before.
'use strict';

const timers = require('node:timers');
const { TestEnvironment } = require('jest-environment-jsdom');

class JsdomNativeYieldEnvironment extends TestEnvironment {
    constructor(config, context) {
        super(config, context);
        const window = this.global;
        const ModernFakeTimers = this.fakeTimersModern.constructor;
        // Read here, not when this file loads: the test of this file swaps
        // it to see the yield go through it.
        window.setImmediate = timers.setImmediate;
        window.clearImmediate = timers.clearImmediate;
        let fakeTimers;
        try {
            fakeTimers = new ModernFakeTimers({
                config: config.projectConfig,
                global: window,
            });
        } finally {
            delete window.setImmediate;
            delete window.clearImmediate;
        }
        // The list Jest fakes on useFakeTimers() is this one's keys: without
        // them, the window stays without setImmediate while timers are fake.
        const fakeable = fakeTimers._fakeTimers?.timers;
        if (
            fakeable === null ||
            typeof fakeable !== 'object' ||
            !('setImmediate' in fakeable) ||
            !('clearImmediate' in fakeable)
        ) {
            throw new Error(
                'tools/testing/jsdom-native-yield.environment.cjs: ' +
                    '@jest/fake-timers changed shape (no _fakeTimers.timers with setImmediate); ' +
                    'see the comment at the top of this file.'
            );
        }
        delete fakeable.setImmediate;
        delete fakeable.clearImmediate;
        this.fakeTimersModern.dispose();
        this.fakeTimersModern = fakeTimers;
    }
}

module.exports = JsdomNativeYieldEnvironment;
module.exports.TestEnvironment = JsdomNativeYieldEnvironment;
