import { get as httpGet } from 'node:http';
import {
    REFUSAL_FORGOTTEN_MS,
    REFUSED_LIVE_FOR_MS,
    refusedLiveClock,
} from './refused-live.js';
import { getScenario } from './scenarios.js';
import { createXtreamMockApp } from './server.js';
import { startLoopbackServer } from './testing/http-server.fixture.js';

jest.mock('@faker-js/faker', () => ({
    faker: { seed: jest.fn() },
}));

/**
 * Node's fetch turns a 407 into a network error, as the Fetch standard asks
 * outside a window: the app's probe (axios, over node:http) reads it as this.
 */
function plainGet(
    origin: string,
    path: string
): Promise<{ status: number; type: string; bytes: number }> {
    return new Promise((resolve, reject) => {
        httpGet(
            `${origin}${path}`,
            { headers: { Range: 'bytes=0-4095' } },
            (answer) => {
                let bytes = 0;
                answer.on('data', (chunk: Buffer) => {
                    bytes += chunk.length;
                });
                answer.on('end', () =>
                    resolve({
                        status: answer.statusCode ?? 0,
                        type: String(answer.headers['content-type'] ?? ''),
                        bytes,
                    })
                );
            }
        ).on('error', reject);
    });
}

/** The first answer of a stream that may never end: its status, its first bytes. */
function firstAnswer(
    origin: string,
    path: string
): Promise<{ status: number; bytes: number }> {
    let settled = false;
    return new Promise((resolve, reject) => {
        const request = httpGet(
            `${origin}${path}`,
            { headers: { Range: 'bytes=0-4095' } },
            (answer) => {
                const finish = (bytes: number) => {
                    if (settled) return;
                    settled = true;
                    resolve({ status: answer.statusCode ?? 0, bytes });
                    request.destroy();
                };
                answer.once('data', (chunk: Buffer) => finish(chunk.length));
                answer.once('end', () => finish(0));
            }
        );
        request.on('error', (error) => {
            if (!settled) reject(error);
        });
    });
}

// S2-1: what Hugo's provider answered on Ciné+ Classic (22:46, 28 Nov 2026).
describe('The refuse portal: every channel refused with a 407 (S2-1)', () => {
    it('says nobody holds the account', () => {
        expect(getScenario('refuse', 'refuse')).toMatchObject({
            downloadStreamFixture: 'refused-live',
            connections: { active: 0, max: 1 },
        });
    });

    it('refuses its channels 407 without a byte, and only its channels', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            for (const path of [
                '/live/refuse/refuse/1000.ts',
                '/live/refuse/refuse/1000.m3u8',
            ]) {
                const refused = await plainGet(running.origin, path);
                expect({ path, status: refused.status }).toEqual({
                    path,
                    status: 407,
                });
                expect(refused.type).toMatch(/^text\/html/u);
                expect(refused.bytes).toBe(0);
            }
            for (const path of [
                '/movie/refuse/refuse/50000.mkv',
                '/series/refuse/refuse/90000.mkv',
                '/live/user1/pass1/1000.ts',
            ]) {
                const ordinary = await plainGet(running.origin, path);
                expect({ path, status: ordinary.status }).toEqual({
                    path,
                    status: 302,
                });
            }
        } finally {
            await running.close();
        }
    });
});

// S2-2 (Hugo, 28 Nov 2026 at 21:35: « Peut-être qu'ils vont revenir d'un
// coup »): a channel refused for a while, then sent — what Direct's recheck
// takes its ⚠ off for.
describe('The revient portal: each channel refused a while, then back (S2-2)', () => {
    afterEach(() => {
        refusedLiveClock.now = () => Date.now();
    });

    it('says nobody holds the account', () => {
        expect(getScenario('revient', 'revient')).toMatchObject({
            downloadStreamFixture: 'refused-live-a-while',
            connections: { active: 0, max: 1 },
        });
    });

    it('refuses a channel from its first refusal on, then sends it, and refuses it again once forgotten', async () => {
        let now = 1_000_000;
        refusedLiveClock.now = () => now;
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const channel = '/live/revient/revient/1000';
        try {
            expect(
                (await firstAnswer(running.origin, `${channel}.ts`)).status
            ).toBe(407);
            now += REFUSED_LIVE_FOR_MS - 1;
            // Its other format is the same channel: still refused.
            expect(
                (await firstAnswer(running.origin, `${channel}.m3u8`)).status
            ).toBe(407);
            // Another channel has its own while.
            expect(
                (
                    await firstAnswer(
                        running.origin,
                        '/live/revient/revient/1001.ts'
                    )
                ).status
            ).toBe(407);

            now += 1;
            const back = await firstAnswer(running.origin, `${channel}.ts`);
            expect(back.status).toBe(200);
            expect(back.bytes).toBeGreaterThan(0);

            now += REFUSAL_FORGOTTEN_MS;
            expect(
                (await firstAnswer(running.origin, `${channel}.ts`)).status
            ).toBe(407);
            // Films and episodes are served as usual.
            expect(
                (
                    await firstAnswer(
                        running.origin,
                        '/movie/revient/revient/50000.mkv'
                    )
                ).status
            ).toBe(302);
        } finally {
            await running.close();
        }
    });

    // C484 C's e2e (10 Dec 2026): two tests in a row on `revient` — the 2nd
    // found its channel already sent, the 1st's refusal not forgotten.
    it('forgets its refusals on /reset, of the account or of all, not on another account’s', async () => {
        let now = 2_000_000;
        refusedLiveClock.now = () => now;
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const channel = '/live/revient/revient/1002.ts';
        const status = async () =>
            (await firstAnswer(running.origin, channel)).status;
        const reset = async (query: string) =>
            (await fetch(`${running.origin}/reset${query}`, { method: 'POST' }))
                .status;
        try {
            expect(await status()).toBe(407);
            for (const query of ['?username=revient&password=revient', '']) {
                now += REFUSED_LIVE_FOR_MS;
                expect(await status()).toBe(200);
                expect(await reset(query)).toBe(200);
                expect(await status()).toBe(407);
            }
            now += REFUSED_LIVE_FOR_MS;
            expect(await status()).toBe(200);
            expect(await reset('?username=refuse&password=refuse')).toBe(200);
            expect(await status()).toBe(200);
        } finally {
            await running.close();
        }
    });
});
