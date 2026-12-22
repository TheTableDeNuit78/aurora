import express from 'express';
import { withServer } from '../web-backend-app.spec-helpers';
import {
    createAccessAttempts,
    sharedAccessAttempts,
    type AccessAttempts,
} from './access-attempts';
import { createAccessGuard } from './access-guard';

function createApp(attempts?: AccessAttempts, token = 's3cret') {
    const app = express();
    app.use(createAccessGuard(token, attempts));
    app.get('/health', (_req, res) => res.json({ ok: true }));
    app.get('/v1/instance', (_req, res) => res.json({ ok: true }));
    app.get('/v1/playlists', (_req, res) => res.json([]));
    return app;
}

describe('createAccessGuard', () => {
    it('lets public routes through', () =>
        withServer(createApp(), async (baseUrl) => {
            expect((await fetch(`${baseUrl}/health`)).status).toBe(200);
            expect((await fetch(`${baseUrl}/v1/instance`)).status).toBe(200);
        }));

    it('rejects a missing or wrong token with a JSON 401', () =>
        withServer(createApp(), async (baseUrl) => {
            const missing = await fetch(`${baseUrl}/v1/playlists`);
            const wrong = await fetch(`${baseUrl}/v1/playlists`, {
                headers: { authorization: 'Bearer nope' },
            });

            expect(missing.status).toBe(401);
            await expect(missing.json()).resolves.toMatchObject({
                code: 'unauthorized',
            });
            expect(wrong.status).toBe(401);
            // Lets the PWA tell it from a provider's 401 on a proxy route.
            expect(wrong.headers.get('www-authenticate')).toBe(
                'Bearer realm="iptvnator"'
            );
            expect(wrong.headers.get('access-control-expose-headers')).toBe(
                'WWW-Authenticate'
            );
        }));

    it('accepts the right token and lets preflight through', () =>
        withServer(createApp(), async (baseUrl) => {
            const ok = await fetch(`${baseUrl}/v1/playlists`, {
                headers: { authorization: 'Bearer s3cret' },
            });
            const preflight = await fetch(`${baseUrl}/v1/playlists`, {
                method: 'OPTIONS',
            });

            expect(ok.status).toBe(200);
            expect(preflight.status).not.toBe(401);
        }));

    it('reads the scheme case-insensitively and trims the token', () =>
        withServer(createApp(), async (baseUrl) => {
            const ok = await fetch(`${baseUrl}/v1/playlists`, {
                headers: { authorization: 'bearer    s3cret  ' },
            });

            expect(ok.status).toBe(200);
        }));

    it('rejects a long whitespace header quickly', () =>
        withServer(createApp(), async (baseUrl) => {
            const started = Date.now();
            const response = await fetch(`${baseUrl}/v1/playlists`, {
                headers: {
                    // Under Node's 16 KB header limit, so the guard sees it.
                    authorization: `bearer ${' '.repeat(10_000)}x`,
                },
            });

            expect(response.status).toBe(401);
            expect(Date.now() - started).toBeLessThan(1_000);
        }));

    // 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:59): 6 digits are guessed fast
    // without a limit — 5 different wrong codes, and the address waits 60 s.
    describe('wrong codes', () => {
        let clock: number;
        let attempts: AccessAttempts;
        const code = '123456';
        const get = (baseUrl: string, token?: string) =>
            fetch(`${baseUrl}/v1/playlists`, {
                headers: token ? { authorization: `Bearer ${token}` } : {},
            });

        beforeEach(() => {
            clock = 1_000_000;
            attempts = createAccessAttempts(() => clock);
        });

        it('makes the address wait 60 s at the 5th different wrong code, even with the right one', () =>
            withServer(createApp(attempts, code), async (baseUrl) => {
                for (const wrong of ['000001', '000002', '000003', '000004'])
                    expect((await get(baseUrl, wrong)).status).toBe(401);
                expect((await get(baseUrl, code)).status).toBe(200);

                const blocked = await get(baseUrl, '000005');
                expect(blocked.status).toBe(429);
                expect(blocked.headers.get('retry-after')).toBe('60');
                await expect(blocked.json()).resolves.toMatchObject({
                    status: 429,
                    code: 'too-many-attempts',
                });
                expect((await get(baseUrl, code)).status).toBe(429);
                // Public routes stay open.
                expect((await fetch(`${baseUrl}/v1/instance`)).status).toBe(
                    200
                );

                clock += 59_000;
                const later = await get(baseUrl, code);
                expect(later.status).toBe(429);
                expect(later.headers.get('retry-after')).toBe('1');
                clock += 1_000;
                expect((await get(baseUrl, code)).status).toBe(200);

                // A code tried already does not make it wait again…
                expect((await get(baseUrl, '000001')).status).toBe(401);
                expect((await get(baseUrl, code)).status).toBe(200);
                // …a new one, within the 10 minutes, does at once.
                expect((await get(baseUrl, '000006')).status).toBe(429);
                expect((await get(baseUrl, code)).status).toBe(429);
            }));

        it('never makes a phone wait for the same old code sent again and again', () =>
            withServer(createApp(attempts, code), async (baseUrl) => {
                const oldCode = 'a1b2c3d4e5f6a7b8c9d0';
                const replies = await Promise.all(
                    Array.from({ length: 20 }, () => get(baseUrl, oldCode))
                );
                expect(replies.map((reply) => reply.status)).toEqual(
                    Array(20).fill(401)
                );
                expect((await get(baseUrl, code)).status).toBe(200);
            }));

        it('does not count a request without a code', () =>
            withServer(createApp(attempts, code), async (baseUrl) => {
                for (let index = 0; index < 10; index++)
                    expect((await get(baseUrl)).status).toBe(401);
                expect(attempts.size).toBe(0);
                expect((await get(baseUrl, code)).status).toBe(200);
            }));

        it('is one table for every guard of the server', () => {
            const wrong = jest
                .spyOn(sharedAccessAttempts, 'wrong')
                .mockReturnValue(0);
            return withServer(createApp(undefined, code), async (first) =>
                withServer(createApp(undefined, code), async (second) => {
                    await get(first, '000001');
                    await get(second, '000002');
                    expect(wrong.mock.calls.map(([, token]) => token)).toEqual([
                        '000001',
                        '000002',
                    ]);
                })
            ).finally(() => wrong.mockRestore());
        });
    });
});

describe('createAccessAttempts', () => {
    let clock: number;
    let attempts: AccessAttempts;
    const tryCodes = (address: string, codes: string[]) =>
        codes.map((code) => attempts.wrong(address, code));

    beforeEach(() => {
        clock = 5_000_000;
        attempts = createAccessAttempts(() => clock);
    });

    it('makes one address wait, never its neighbour', () => {
        expect(tryCodes('10.0.0.2', ['1', '2', '3', '4', '5'])).toEqual([
            0, 0, 0, 0, 60_000,
        ]);
        expect(attempts.waitFor('10.0.0.2')).toBe(60_000);
        expect(attempts.waitFor('10.0.0.3')).toBe(0);
        expect(tryCodes('10.0.0.3', ['1', '2', '3', '4'])).toEqual([
            0, 0, 0, 0,
        ]);
        expect(attempts.waitFor('10.0.0.3')).toBe(0);
    });

    it('forgets a wrong code after 10 minutes', () => {
        tryCodes('10.0.0.2', ['1', '2', '3', '4']);
        clock += 10 * 60_000;
        expect(tryCodes('10.0.0.2', ['5', '6', '7', '8'])).toEqual([
            0, 0, 0, 0,
        ]);
        expect(attempts.waitFor('10.0.0.2')).toBe(0);
    });

    it('follows 256 addresses at most, closed to a new one until they are forgotten', () => {
        for (let index = 0; index < 300; index++)
            attempts.wrong(`10.0.${index >> 8}.${index & 255}`, 'wrong');
        expect(attempts.size).toBe(256);
        // Full: a new address waits rather than guess uncounted.
        expect(attempts.waitFor('10.9.9.9')).toBe(60_000);
        expect(attempts.wrong('10.9.9.9', 'wrong')).toBe(60_000);
        expect(attempts.size).toBe(256);
        // A followed one still tries.
        expect(attempts.waitFor('10.0.0.1')).toBe(0);

        clock += 10 * 60_000;
        expect(attempts.waitFor('10.9.9.9')).toBe(0);
        expect(attempts.size).toBe(0);
    });
});
