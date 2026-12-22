/**
 * `releaseRoutesOnClose`, no browser: a fake one that notes its calls
 * (3R-E2E-SERVER-SETTINGS-INSTABLE-F4, 19 Dec 2026). What Playwright does
 * with a handler in flight is proven by `routes-in-flight.e2e.ts`.
 *   node --import tsx --test apps/web-e2e/src/routes-in-flight.test.ts
 */
/* eslint-disable playwright/expect-expect -- node:test, asserting with node:assert */
import type { Browser } from '@playwright/test';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { releaseRoutesOnClose } from './routes-in-flight';

const options = { serviceWorkers: 'block' } as const;

/**
 * Opens then closes a context of `pages` pages, and returns what it was asked,
 * in order; the pages and the context named in `closed` refuse to be released.
 */
async function openThenClose(pages: string[], closed: string[] = []) {
    const calls: string[] = [];
    const routed = (name: string) => ({
        unrouteAll: async (how?: { behavior?: string }) => {
            calls.push(`${name} ${how?.behavior}`);
            if (closed.includes(name)) {
                throw new Error(
                    'Target page, context or browser has been closed'
                );
            }
        },
    });
    const browser = {
        newContext: async (asked: unknown) => {
            assert.equal(asked, options);
            return {
                ...routed('context'),
                pages: () => pages.map(routed),
                close: async (how?: { reason?: string }) => {
                    calls.push(`close ${how?.reason}`);
                },
            };
        },
    } as unknown as Browser;
    releaseRoutesOnClose(browser);
    const context = await browser.newContext(options);
    assert.deepEqual(calls, []);
    await context.close({ reason: 'Test ended.' });
    return calls;
}

test('every page, then the context, ignoring errors, before it closes', async () => {
    assert.deepEqual(await openThenClose(['first', 'second']), [
        'first ignoreErrors',
        'second ignoreErrors',
        'context ignoreErrors',
        'close Test ended.',
    ]);
});

test('a page the test closed does not stop the others, nor fail the test', async () => {
    assert.deepEqual(await openThenClose(['first', 'second'], ['first']), [
        'first ignoreErrors',
        'second ignoreErrors',
        'context ignoreErrors',
        'close Test ended.',
    ]);
});

test('a context already gone is still asked to close', async () => {
    assert.deepEqual(await openThenClose([], ['context']), [
        'context ignoreErrors',
        'close Test ended.',
    ]);
});
