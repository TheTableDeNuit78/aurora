import { get as httpGet } from 'node:http';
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
