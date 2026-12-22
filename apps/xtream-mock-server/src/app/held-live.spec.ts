import { get as httpGet } from 'node:http';
import { HELD_LIVE_FOR_MS, heldLiveClock } from './held-live.js';
import { getScenario } from './scenarios.js';
import { createXtreamMockApp } from './server.js';
import { startLoopbackServer } from './testing/http-server.fixture.js';

// The same fixed generators as live-versions-fixture.spec.ts: the account's
// info is read, so its catalog is generated.
jest.mock('@faker-js/faker', () => {
    const fixedDate = new Date('2020-01-01T00:00:00.000Z');
    const fixedText = 'Fixture value';
    return {
        faker: {
            seed: jest.fn(),
            company: {
                catchPhrase: () => fixedText,
                name: () => fixedText,
            },
            date: {
                past: () => fixedDate,
                recent: () => fixedDate,
            },
            location: { country: () => fixedText },
            lorem: {
                paragraph: () => fixedText,
                sentence: () => fixedText,
                words: () => fixedText,
            },
            music: {
                genre: () => fixedText,
                songName: () => fixedText,
            },
            number: {
                int: ({ min = 0 }: { min?: number }) => min,
            },
            person: { fullName: () => fixedText },
        },
    };
});

jest.setTimeout(60_000);

/** Status and byte count, over node:http (Node's fetch turns a 407 into a
 * network error). */
function plainGet(
    origin: string,
    path: string
): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
        httpGet(`${origin}${path}`, (answer) => {
            let body = '';
            answer.setEncoding('utf8');
            answer.on('data', (chunk: string) => {
                body += chunk;
            });
            answer.on('end', () =>
                resolve({ status: answer.statusCode ?? 0, body })
            );
        }).on('error', reject);
    });
}

async function activeConnections(origin: string): Promise<string> {
    const info = await plainGet(
        origin,
        '/player_api.php?username=garde&password=garde'
    );
    if (!info.body.startsWith('{'))
        throw new Error(`HTTP ${info.status}: ${info.body.slice(0, 600)}`);
    return (
        JSON.parse(info.body) as {
            user_info: { active_cons: string; max_connections: string };
        }
    ).user_info.active_cons;
}

// 3R-C361A-E2E-PLACE-GARDEE: what Hugo's provider did on a dead channel, his
// account having one place (5 Dec 2026, `VERDICT-CASE-B-0704.md`).
describe('The garde portal: a channel sent as nothing, then its place kept a while', () => {
    afterEach(() => {
        heldLiveClock.now = () => Date.now();
    });

    it('has one place, nobody on it', () => {
        expect(getScenario('garde', 'garde')).toMatchObject({
            downloadStreamFixture: 'held-after-muted',
            connections: { active: 0, max: 1 },
        });
    });

    it('sends a channel as nothing, then says 1 of 1 and refuses every channel with a 407 until the place is let go', async () => {
        let now = 2_000_000;
        heldLiveClock.now = () => now;
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            expect(await activeConnections(running.origin)).toBe('0');
            const sent = await plainGet(
                running.origin,
                '/live/garde/garde/1000.ts'
            );
            expect(sent).toEqual({ status: 200, body: '' });

            // Held: the account says so, the same channel and any other are
            // refused, and its films are served as usual.
            expect(await activeConnections(running.origin)).toBe('1');
            for (const path of [
                '/live/garde/garde/1000.ts',
                '/live/garde/garde/1000.m3u8',
                '/live/garde/garde/1001.ts',
            ]) {
                expect({
                    path,
                    status: (await plainGet(running.origin, path)).status,
                }).toEqual({ path, status: 407 });
            }
            expect(
                (await plainGet(running.origin, '/movie/garde/garde/50000.mkv'))
                    .status
            ).toBe(302);
            // A refusal keeps nothing longer.
            now += HELD_LIVE_FOR_MS - 1;
            expect(await activeConnections(running.origin)).toBe('1');
            expect(
                (await plainGet(running.origin, '/live/garde/garde/1000.ts'))
                    .status
            ).toBe(407);

            // Let go: nobody on it, and the channel is sent as nothing again.
            now += 1;
            expect(await activeConnections(running.origin)).toBe('0');
            expect(
                await plainGet(running.origin, '/live/garde/garde/1000.ts')
            ).toEqual({ status: 200, body: '' });
            expect(await activeConnections(running.origin)).toBe('1');
            // Another account is never held by it.
            expect(
                (await plainGet(running.origin, '/live/muted/muted/1000.ts'))
                    .status
            ).toBe(200);
        } finally {
            await running.close();
        }
    });
});

// 3R-SON-1ER-LANCEMENT-NOIR: the muted portal leaves two places free, so a
// film's or a series' page still asks beside the player.
describe('The muted portal: one place taken of three', () => {
    it('says 1 of 3 on its account', async () => {
        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        try {
            const info = await plainGet(
                running.origin,
                '/player_api.php?username=muted&password=muted'
            );
            expect(info.status).toBe(200);
            expect(
                (
                    JSON.parse(info.body) as {
                        user_info: {
                            active_cons: string;
                            max_connections: string;
                        };
                    }
                ).user_info
            ).toMatchObject({ active_cons: '1', max_connections: '3' });
        } finally {
            await running.close();
        }
    });
});
