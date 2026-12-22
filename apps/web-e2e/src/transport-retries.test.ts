/**
 * `retryTransportResets` against a real Playwright request context and a
 * server that resets connections, no browser:
 *   node --import tsx --test apps/web-e2e/src/transport-retries.test.ts
 * (3R-E2E-FAUX-XTREAM-GET-ECONNRESET-F2, 15 Dec 2026).
 */
/* eslint-disable playwright/expect-expect -- node:test, asserting with node:assert */
import { request as playwright } from '@playwright/test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import {
    retryTransportResets,
    TRANSPORT_RESET_RETRIES,
} from './transport-retries';

let server: Server;
let origin = '';
/** Requests that reached the server, by path. */
const arrived = new Map<string, number>();
/** How many more requests of a path the server resets (TCP RST). */
const resetsLeft = new Map<string, number>();

before(async () => {
    server = createServer((request, response) => {
        const path = new URL(request.url ?? '/', 'http://localhost').pathname;
        arrived.set(path, (arrived.get(path) ?? 0) + 1);
        const left = resetsLeft.get(path) ?? 0;
        if (left > 0) {
            resetsLeft.set(path, left - 1);
            request.socket.resetAndDestroy();
            return;
        }
        response.statusCode = path === '/unavailable' ? 503 : 200;
        response.setHeader('content-type', 'application/json');
        response.end('{"ok":true}');
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => new Promise<void>((resolve) => server.close(() => resolve())));

/** A fresh context, `path` reset `resets` times; disposed after `run`. */
async function withContext(
    path: string,
    resets: number,
    run: (
        request: Awaited<ReturnType<typeof playwright.newContext>>
    ) => Promise<void>,
    wrapped = true
): Promise<void> {
    arrived.delete(path);
    resetsLeft.set(path, resets);
    const context = await playwright.newContext();
    try {
        await run(wrapped ? retryTransportResets(context) : context);
    } finally {
        await context.dispose();
    }
}

test('the server under these tests does reset: an unwrapped GET fails at once', async () => {
    await withContext(
        '/player_api.php',
        1,
        async (request) => {
            await assert.rejects(
                request.get(`${origin}/player_api.php`),
                /ECONNRESET/
            );
            assert.equal(arrived.get('/player_api.php'), 1);
        },
        false
    );
});

test('a GET met by connection resets is sent again, and answers', async () => {
    await withContext(
        '/player_api.php',
        TRANSPORT_RESET_RETRIES,
        async (request) => {
            const response = await request.get(`${origin}/player_api.php`);
            assert.deepEqual(await response.json(), { ok: true });
            assert.equal(
                arrived.get('/player_api.php'),
                TRANSPORT_RESET_RETRIES + 1
            );
        }
    );
});

test('a GET gives up after its retries, its error pointing at the line that called it', async () => {
    await withContext(
        '/player_api.php',
        TRANSPORT_RESET_RETRIES + 1,
        async (request) => {
            const error = await request
                .get(`${origin}/player_api.php`)
                .then(() => assert.fail('the GET answered'))
                .catch((caught: Error) => caught);
            assert.match(error.message, /ECONNRESET/);
            assert.equal(
                arrived.get('/player_api.php'),
                TRANSPORT_RESET_RETRIES + 1
            );
            const frames = (error.stack ?? '')
                .split('\n')
                .filter((line) => /^\s+at /.test(line));
            assert.ok(frames.length > 0, error.stack);
            assert.match(frames[0], /transport-retries\.test\.ts:\d+/);
            assert.ok(
                frames.every((line) => !/transport-retries\.ts:\d+/.test(line)),
                error.stack
            );
        }
    );
});

test('a call that passes its own maxRetries keeps it', async () => {
    await withContext('/player_api.php', 1, async (request) => {
        await assert.rejects(
            request.get(`${origin}/player_api.php`, { maxRetries: 0 }),
            /ECONNRESET/
        );
        assert.equal(arrived.get('/player_api.php'), 1);
    });
});

test('a HEAD is sent again too', async () => {
    await withContext('/health', 1, async (request) => {
        const response = await request.head(`${origin}/health`);
        assert.equal(response.status(), 200);
        assert.equal(arrived.get('/health'), 2);
    });
});

test("a POST to a mock server's /reset is sent again, any other POST once", async () => {
    await withContext('/reset', 1, async (request) => {
        const response = await request.post(
            `${origin}/reset?username=user1&password=pass1`
        );
        assert.equal(response.status(), 200);
        assert.equal(arrived.get('/reset'), 2);
    });
    await withContext('/invalidate-session', 1, async (request) => {
        await assert.rejects(
            request.post(`${origin}/invalidate-session`),
            /ECONNRESET/
        );
        assert.equal(arrived.get('/invalidate-session'), 1);
    });
});

test('an HTTP error status is never sent again', async () => {
    await withContext('/unavailable', 0, async (request) => {
        const response = await request.get(`${origin}/unavailable`);
        assert.equal(response.status(), 503);
        assert.equal(arrived.get('/unavailable'), 1);
    });
});
