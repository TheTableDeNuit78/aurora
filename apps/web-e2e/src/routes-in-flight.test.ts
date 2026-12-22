/**
 * `releaseRoutesInFlight`, no browser: a fake context that notes its calls
 * (3R-E2E-SERVER-SETTINGS-INSTABLE-F4, 19 Dec 2026). What Playwright does
 * with a handler in flight is proven by `routes-in-flight.e2e.ts`.
 *   node --import tsx --test apps/web-e2e/src/routes-in-flight.test.ts
 */
/* eslint-disable playwright/expect-expect -- node:test, asserting with node:assert */
import type { BrowserContext } from '@playwright/test';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { releaseRoutesInFlight } from './routes-in-flight';

/** A context of `pages` pages; the ones named in `closed` refuse the call. */
function fakeContext(pages: string[], closed: string[] = []) {
    const calls: string[] = [];
    const routed = (name: string) => ({
        unrouteAll: async (options?: { behavior?: string }) => {
            calls.push(`${name} ${options?.behavior}`);
            if (closed.includes(name)) {
                throw new Error(
                    'Target page, context or browser has been closed'
                );
            }
        },
    });
    const context = { ...routed('context'), pages: () => pages.map(routed) };
    return { calls, context: context as unknown as BrowserContext };
}

test('every page of the context, then the context, ignoring errors', async () => {
    const { calls, context } = fakeContext(['first', 'second']);
    await releaseRoutesInFlight(context);
    assert.deepEqual(calls, [
        'first ignoreErrors',
        'second ignoreErrors',
        'context ignoreErrors',
    ]);
});

test('a page the test closed does not stop the others, nor fail the test', async () => {
    const { calls, context } = fakeContext(['first', 'second'], ['first']);
    await releaseRoutesInFlight(context);
    assert.deepEqual(calls, [
        'first ignoreErrors',
        'second ignoreErrors',
        'context ignoreErrors',
    ]);
});

test('a context the test closed itself is left alone', async () => {
    const { calls, context } = fakeContext([], ['context']);
    await releaseRoutesInFlight(context);
    assert.deepEqual(calls, ['context ignoreErrors']);
});
