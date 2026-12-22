import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { machineFault, machineFaultRetries } from '@iptvnator/shared/testing';

/** The machine let go: seen on GitHub or on the PC, or written by Playwright. */
const machine = [
    'Error: electron.launch: Target page, context or browser has been closed\nBrowser logs:\n\n<launching> electron.exe',
    'Error: electron.launch: WebSocket error: read ECONNRESET',
    'Error: browserType.launch: Target page, context or browser has been closed',
    'Error: Process failed to launch!',
    'Error: electron.launch: Process failed to launch!',
    'Error: worker process exited unexpectedly (code=3221225477, signal=null)',
    'AggregateError: apiRequestContext.post: connect ECONNREFUSED ::1:3211',
    'Error: apiRequestContext.get: read ECONNRESET',
    'Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:4200/',
];

/** A check failed, time ran out or the app fell: red at once. */
const defects = [
    'Error: expect(locator).toBeVisible() failed\n\nLocator: getByTestId("aurora-home")\nExpected: visible\nTimeout: 10000ms',
    // The app itself names the codes of an unreachable provider.
    'Error: expect(received).toBe(expected)\n\nExpected: "Connected"\nReceived: "connect ECONNREFUSED 127.0.0.1:3211"',
    'Error: expect(locator).toHaveText(expected) failed\n\nReceived: "net::ERR_CONNECTION_REFUSED"',
    'Timeout 10000ms exceeded while waiting on the predicate\n\nError: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:4200/',
    'Test timeout of 180000ms exceeded.',
    'TimeoutError: electron.launch: Timeout 30000ms exceeded.',
    'TimeoutError: locator.click: Timeout 10000ms exceeded.',
    // The app crashed (dashboard-hero-window-return.e2e.ts:28).
    'Error: electronApplication.evaluate: Target page, context or browser has been closed\nBrowser logs:\n\n<launching> electron.exe',
    'Error: page.waitForEvent: Page crashed',
    // The cleanup of a test past its time (source-sync.e2e.ts:852).
    'Error: browserContext.close: Target page, context or browser has been closed',
    'Error: page.reload: net::ERR_FILE_NOT_FOUND',
    'Error: electron.launch: Failed to launch: Error: spawn electron.exe ENOENT',
];

const named = (message: string) => message.replaceAll('\n', ' ').slice(0, 90);

async function retriesOf(app: string): Promise<unknown> {
    const path = join(__dirname, '../../..', app, 'playwright.config.ts');
    let loaded = await import(pathToFileURL(path).href);
    // A config compiled to CommonJS wraps its default export once more.
    while (loaded.default) loaded = loaded.default;
    return loaded.retries;
}

describe('e2e retries (3O-IDEE-187-REPRISE-SI-MACHINE-F1)', () => {
    for (const message of machine) {
        it(`replays: ${named(message)}`, () => {
            assert.match(message, machineFault);
        });
    }

    for (const message of defects) {
        it(`never replays: ${named(message)}`, () => {
            assert.doesNotMatch(message, machineFault);
        });
    }

    it('replays a machine fault twice on CI, and nothing else', () => {
        assert.deepEqual(machineFaultRetries({ CI: 'true' }), [
            { count: 2, condition: machineFault },
        ]);
    });

    it('replays nothing on the PC', () => {
        assert.equal(machineFaultRetries({}), 0);
    });

    for (const app of ['electron-backend-e2e', 'web-e2e']) {
        it(`is the rule of ${app}, on CI`, async () => {
            const before = process.env['CI'];
            process.env['CI'] = 'true';
            try {
                assert.deepEqual(await retriesOf(app), [
                    { count: 2, condition: machineFault },
                ]);
            } finally {
                if (before === undefined) delete process.env['CI'];
                else process.env['CI'] = before;
            }
        });
    }
});
