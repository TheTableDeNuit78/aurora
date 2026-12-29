import { request as httpRequest } from 'node:http';
import express, { type RequestHandler } from 'express';
import { TmdbApiClient } from '@iptvnator/shared/tmdb';
import {
    getPlatforms,
    getPlatformTitles,
    searchPerson,
} from '@iptvnator/shared/tmdb/people-and-platforms';
import { createWebBackendApp } from '../web-backend-app';
import { withServer } from '../web-backend-app.spec-helpers';
import { TMDB_UPSTREAM, isTmdbProxyPath } from './tmdb-proxy-paths';
import { mountTmdbProxy, upstreamUrl } from './tmdb-proxy-router';

type Answer = (url: string, init: RequestInit) => Promise<Response>;

const pass: RequestHandler = (_req, _res, next) => next();
const person = { id: 31, name: 'Tom Hanks', biography: 'Acteur.' };
const json = (body: unknown, init: ResponseInit = {}) =>
    Promise.resolve(new Response(JSON.stringify(body), init));

/** The proxy alone, with a fake TMDB that records every outgoing call. */
function proxy(
    key: () => string | null,
    answer: Answer = () => json(person),
    timeoutMs?: number
) {
    const appelsSortants: string[] = [];
    const inits: RequestInit[] = [];
    const app = express();
    mountTmdbProxy(app, pass, {
        tmdbKey: key,
        timeoutMs,
        fetch: (url, init) => {
            appelsSortants.push(url);
            inits.push(init);
            return answer(url, init);
        },
    });
    return { app, appelsSortants, inits };
}

async function get(base: string, path: string, init: RequestInit = {}) {
    const response = await fetch(`${base}${path}`, init);
    const text = await response.text();
    return {
        status: response.status,
        headers: response.headers,
        body: text ? (JSON.parse(text) as unknown) : null,
    };
}

/** A raw request target: `fetch` would resolve `..` and `//` first. */
function rawGet(base: string, path: string) {
    const { hostname, port } = new URL(base);
    return new Promise<{ status: number; body: unknown }>((resolve, reject) => {
        const request = httpRequest(
            { hostname, port, path, method: 'GET' },
            (response) => {
                let text = '';
                response.setEncoding('utf8');
                response.on('data', (chunk: string) => (text += chunk));
                response.on('end', () =>
                    resolve({
                        status: response.statusCode ?? 0,
                        body: text ? (JSON.parse(text) as unknown) : null,
                    })
                );
            }
        );
        request.on('error', reject);
        request.end();
    });
}

describe('TMDB through the PC (3R-TEL-ACTEUR-TMDB-F5)', () => {
    it('adds the PC key as api_key, on the fixed host, and relays the answer without it', async () => {
        const { app, appelsSortants, inits } = proxy(() => 'CLE');
        await withServer(app, async (base) => {
            const reponse = await get(base, '/tmdb/3/person/31?language=fr-FR');
            expect(appelsSortants).toEqual([
                'https://api.themoviedb.org/3/person/31?language=fr-FR&api_key=CLE',
            ]);
            expect(reponse.status).toBe(200);
            expect(reponse.body).toEqual(person);
            expect(JSON.stringify(reponse.body)).not.toContain('CLE');
            expect(reponse.headers.get('cache-control')).toBe('no-store');
            expect(inits[0].headers).toEqual({ accept: 'application/json' });
            expect(inits[0].redirect).toBe('error');
            expect(inits[0].signal).toBeInstanceOf(AbortSignal);
        });
    });

    it('keeps the request parameters but never its own api_key', async () => {
        const { app, appelsSortants } = proxy(() => 'CLE');
        await withServer(app, async (base) => {
            await get(
                base,
                '/tmdb/3/search/movie?query=Alien%20%26%20co&api_key=VOLEE&API_KEY=x&year=1979'
            );
            expect(appelsSortants).toEqual([
                'https://api.themoviedb.org/3/search/movie?query=Alien+%26+co&year=1979&api_key=CLE',
            ]);
        });
        expect(upstreamUrl('/configuration', '/configuration', 'CLE')).toBe(
            `${TMDB_UPSTREAM}/configuration?api_key=CLE`
        );
        expect(
            upstreamUrl(
                '/configuration',
                `/configuration?q=${'x'.repeat(2049)}`,
                'CLE'
            )
        ).toBeNull();
    });

    it('sends a v4 token as Bearer, never in the address nor the answer', async () => {
        const token = 'eyJhbGciOiJIUzI1NiJ9.e30.signature';
        const { app, appelsSortants, inits } = proxy(() => token);
        await withServer(app, async (base) => {
            const reponse = await get(base, '/tmdb/3/movie/603?language=fr-FR');
            expect(appelsSortants).toEqual([
                'https://api.themoviedb.org/3/movie/603?language=fr-FR',
            ]);
            expect(inits[0].headers).toEqual({
                accept: 'application/json',
                authorization: `Bearer ${token}`,
            });
            expect(JSON.stringify(reponse.body)).not.toContain(token);
        });
    });

    it('answers 404 to every path off the list, without any outgoing call', async () => {
        const { app, appelsSortants } = proxy(() => 'CLE');
        await withServer(app, async (base) => {
            for (const path of [
                '/tmdb/3/account',
                '/tmdb/3/../x',
                '/tmdb//evil.com/3/movie/1',
                '/tmdb/3//evil.com/movie/1',
                '/tmdb/3/%2e%2e/account',
                '/tmdb/3/person/31%2F..%2Faccount',
                '/tmdb/3/person/31/',
                '/tmdb/3/person/abc',
                '/tmdb/3/person/-1',
                '/tmdb/3/movie/1/account_states',
                '/tmdb/3/search/person/31',
                '/tmdb/3/search/company',
                '/tmdb/3',
                '/tmdb/4/list/1',
                '/tmdb/30/person/31',
            ]) {
                const reponse = await rawGet(base, path);
                expect({ path, status: reponse.status }).toEqual({
                    path,
                    status: 404,
                });
            }
            const reponse = await get(base, '/tmdb/3/account');
            expect(reponse.status).toBe(404);
            expect(appelsSortants).toEqual([]);
        });
    });

    it('takes GET only: 405 for anything else, without any outgoing call', async () => {
        const { app, appelsSortants } = proxy(() => 'CLE');
        await withServer(app, async (base) => {
            for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
                const reponse = await fetch(`${base}/tmdb/3/person/31`, {
                    method,
                });
                expect({ method, status: reponse.status }).toEqual({
                    method,
                    status: 405,
                });
                expect(reponse.headers.get('allow')).toBe('GET');
            }
            const status = await get(base, '/tmdb/status', { method: 'POST' });
            expect(status.status).toBe(405);
            expect(appelsSortants).toEqual([]);
        });
    });

    it('answers 503 without a key, and status follows the key', async () => {
        let key: string | null = null;
        const { app, appelsSortants } = proxy(() => key);
        await withServer(app, async (base) => {
            const reponse = await get(base, '/tmdb/3/person/31');
            expect(reponse.status).toBe(503);
            expect(appelsSortants).toEqual([]);
            const sansCle = await get(base, '/tmdb/status');
            expect(sansCle.body).toEqual({ available: false });
            key = 'not a key';
            expect((await get(base, '/tmdb/status')).body).toEqual({
                available: false,
            });
            key = 'CLE';
            const avecCle = await get(base, '/tmdb/status');
            expect(avecCle.body).toEqual({ available: true });
            expect(JSON.stringify(avecCle.body)).not.toContain('CLE');
        });
    });

    it('takes the new key at the next call when the PC changes it', async () => {
        let key: string | null = 'CLE';
        const { app, appelsSortants } = proxy(() => key);
        await withServer(app, async (base) => {
            await get(base, '/tmdb/3/person/31');
            key = 'NEUVE';
            await get(base, '/tmdb/3/person/31');
            key = null;
            expect((await get(base, '/tmdb/3/person/31')).status).toBe(503);
            expect(appelsSortants).toEqual([
                'https://api.themoviedb.org/3/person/31?api_key=CLE',
                'https://api.themoviedb.org/3/person/31?api_key=NEUVE',
            ]);
        });
    });

    it.each([401, 404, 429, 500, 503])(
        'relays TMDB status %i, never its body nor the key',
        async (status) => {
            const { app } = proxy(
                () => 'CLE',
                () =>
                    json(
                        { status_message: 'Invalid API key: CLE' },
                        { status, headers: { 'retry-after': '7' } }
                    )
            );
            await withServer(app, async (base) => {
                const reponse = await get(base, '/tmdb/3/person/31');
                expect(reponse.status).toBe(status);
                expect(reponse.body).toEqual({ status, code: 'tmdb_error' });
                expect(JSON.stringify(reponse.body)).not.toContain('CLE');
                expect(reponse.headers.get('retry-after')).toBe('7');
            });
        }
    );

    it('answers 502 when TMDB is unreachable, too slow or too big, never hanging', async () => {
        const slow: Answer = (_url, init) =>
            new Promise((_resolve, reject) =>
                init.signal?.addEventListener('abort', () =>
                    reject(new Error('aborted'))
                )
            );
        const megabyte = new Uint8Array(1024 * 1024).fill(32);
        const big: Answer = () => {
            let sent = 0;
            const stream = new ReadableStream<Uint8Array>({
                pull(controller) {
                    if (sent++ < 9) controller.enqueue(megabyte);
                    else controller.close();
                },
            });
            return Promise.resolve(new Response(stream));
        };
        for (const answer of [
            () => Promise.reject(new TypeError('fetch failed')),
            slow,
            big,
            () => json({ echo: 'api_key=CLE' }),
        ]) {
            const { app } = proxy(() => 'CLE', answer, 50);
            await withServer(app, async (base) => {
                const started = Date.now();
                const reponse = await get(base, '/tmdb/3/person/31');
                expect(reponse.status).toBe(502);
                expect(JSON.stringify(reponse.body)).not.toContain('CLE');
                expect(Date.now() - started).toBeLessThan(5000);
            });
        }
    });

    it('allows every path the app client asks TMDB for', async () => {
        const asked: string[] = [];
        const spy = jest
            .spyOn(globalThis, 'fetch')
            .mockImplementation(async (input) => {
                asked.push(String(input));
                return new Response('{}');
            });
        try {
            const api = new TmdbApiClient();
            const k = 'key';
            const page = { providers: [8, 1796], region: 'FR', page: 1 };
            const calls: Promise<unknown>[] = [
                getPlatforms(api, 'movie', 'FR', 'fr-FR', k),
                getPlatforms(api, 'tv', 'FR', 'fr-FR', k),
                getPlatformTitles(api, 'movie', page, 'fr-FR', k),
                getPlatformTitles(api, 'tv', page, 'fr-FR', k),
                api.searchMovie('Alien', 1979, 'fr-FR', k),
                api.searchTv('Lost', null, 'fr-FR', k),
                searchPerson(api, 'Jason Statham', 'fr-FR', k),
                api.getMovieDetails(603, 'fr-FR', k),
                api.getTvDetails(1399, 'fr-FR', k),
                api.getMovieWithCredits(603, k),
                api.getMovieSummary(603, 'fr-FR', k),
                api.getTvAiring(1399, 'fr-FR', k),
                api.getPosterFiles('movie', 603, k),
                api.getPosterFiles('tv', 1399, k),
                api.getCollection(10, 'fr-FR', k),
                api.getTrending('movie', 'fr-FR', k),
                api.getTrending('tv', 'fr-FR', k),
                api.getPersonDetails(31, 'fr-FR', k),
                api.getPersonBiography(31, 'fr-FR', k),
                api.getSeasonDetails(1399, 0, 'fr-FR', k),
                api.getMakers('movie', 603, k),
                api.getMakers('tv', 1399, k),
                api.validateApiKey(k),
            ];
            await Promise.all(calls.map((call) => call.catch(() => null)));
        } finally {
            spy.mockRestore();
        }
        expect(asked.length).toBeGreaterThanOrEqual(23);
        for (const url of asked) {
            const { origin, pathname } = new URL(url);
            expect(`${origin}/3`).toBe(TMDB_UPSTREAM);
            expect({
                pathname,
                allowed: isTmdbProxyPath(pathname.slice(2)),
            }).toEqual({ pathname, allowed: true });
        }
    });

    it('stays behind the access code of the server, like the storage routes', async () => {
        const outside: string[] = [];
        const realFetch = globalThis.fetch;
        const spy = jest
            .spyOn(globalThis, 'fetch')
            .mockImplementation((input, init) => {
                const url = String(input);
                if (!url.startsWith('http://127.0.0.1:')) {
                    outside.push(url);
                    return Promise.reject(new TypeError('offline'));
                }
                return realFetch(input, init);
            });
        try {
            const app = createWebBackendApp({
                accessToken: 's3cret',
                tmdbKey: () => 'CLE',
            });
            await withServer(app, async (base) => {
                for (const path of ['/tmdb/status', '/tmdb/3/person/31']) {
                    const refused = await get(base, path);
                    expect(refused.status).toBe(401);
                    expect(JSON.stringify(refused.body)).not.toContain('CLE');
                    const wrong = await get(base, path, {
                        headers: { authorization: 'Bearer faux' },
                    });
                    expect(wrong.status).toBe(401);
                }
                const status = await get(base, '/tmdb/status', {
                    headers: { authorization: 'Bearer s3cret' },
                });
                expect(status.body).toEqual({ available: true });
                const offList = await get(base, '/tmdb/3/account', {
                    headers: { authorization: 'Bearer s3cret' },
                });
                expect(offList.status).toBe(404);
            });
            const withoutKey = createWebBackendApp({});
            await withServer(withoutKey, async (base) => {
                expect((await get(base, '/tmdb/status')).body).toEqual({
                    available: false,
                });
                expect((await get(base, '/tmdb/3/person/31')).status).toBe(503);
            });
        } finally {
            spy.mockRestore();
        }
        expect(outside).toEqual([]);
    });
});
