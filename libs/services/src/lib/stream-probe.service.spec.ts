import { computed, Injector, runInInjectionContext } from '@angular/core';
import type { StreamProbeHeaders } from '@iptvnator/shared/interfaces';
import { StreamProbeService } from './stream-probe.service';

type ProbeFn = jest.Mock<
    Promise<{
        status: number;
        url: string;
        latencyMs?: number;
        emptyBody?: boolean;
    }>,
    [
        string,
        ('GET' | 'HEAD')?,
        StreamProbeHeaders?,
        { detectEmptyBody?: boolean; waitMs?: number }?,
    ]
>;

/**
 * jsdom owns `window`, so the bridge is attached to it rather than replacing
 * it — assigning over `globalThis.window` silently does nothing here.
 */
function withBridge(probeStreamUrl: ProbeFn | undefined) {
    const host = window as unknown as { electron?: unknown };
    if (probeStreamUrl) {
        host.electron = { probeStreamUrl };
    } else {
        delete host.electron;
    }
    const injector = Injector.create({ providers: [] });
    return runInInjectionContext(injector, () => new StreamProbeService());
}

function ok(status: number, latencyMs = 42): ProbeFn {
    return jest.fn().mockResolvedValue({ status, url: 'u', latencyMs });
}

describe('StreamProbeService', () => {
    afterEach(() => {
        delete (window as unknown as { electron?: unknown }).electron;
    });

    it('reports unknown, not fail, without a bridge', async () => {
        const service = withBridge(undefined);

        expect(service.isAvailable).toBe(false);
        await expect(service.probe('http://x/y.mkv')).resolves.toEqual({
            status: 'unknown',
        });
    });

    it('maps a success status to ok with its latency', async () => {
        const probe = ok(200);
        const service = withBridge(probe);

        const result = await service.probe('http://x/y.mkv');

        expect(probe).toHaveBeenCalledWith('http://x/y.mkv', 'HEAD', undefined);
        expect(result).toEqual(
            expect.objectContaining({ status: 'ok', latencyMs: 42 })
        );
    });

    it('carries the main process verdict on an empty body (C72 A)', async () => {
        const probe = jest
            .fn()
            .mockResolvedValueOnce({ status: 200, url: 'u', emptyBody: true })
            .mockResolvedValueOnce({ status: 206, url: 'v', emptyBody: false })
            .mockResolvedValueOnce({ status: 200, url: 'w' });
        const service = withBridge(probe as ProbeFn);
        const body = { detectEmptyBody: true };

        const empty = await service.probe('http://x/1.mkv', 'GET', {}, body);
        const full = await service.probe('http://x/2.mkv', 'GET', {}, body);
        const unknown = await service.probe('http://x/3.mkv', 'GET', {}, body);

        expect(probe).toHaveBeenCalledWith('http://x/1.mkv', 'GET', {}, body);
        expect(empty).toEqual(
            expect.objectContaining({ status: 'ok', emptyBody: true })
        );
        expect(full.emptyBody).toBe(false);
        expect('emptyBody' in unknown).toBe(false);
    });

    it('never answers a body check with a cached status-only probe', async () => {
        const probe = jest
            .fn()
            .mockResolvedValueOnce({ status: 200, url: 'u' })
            .mockResolvedValueOnce({ status: 200, url: 'u', emptyBody: true });
        const service = withBridge(probe as ProbeFn);

        await service.probe('http://x/1.mkv', 'GET');
        const checked = await service.probe(
            'http://x/1.mkv',
            'GET',
            undefined,
            {
                detectEmptyBody: true,
            }
        );

        // The first call keeps the old shape: no fourth argument at all.
        expect(probe.mock.calls[0]).toEqual([
            'http://x/1.mkv',
            'GET',
            undefined,
        ]);
        expect(probe).toHaveBeenCalledTimes(2);
        expect(checked.emptyBody).toBe(true);
    });

    it('hands the ⚠ probe’s wait to the main process, and never joins a 25 s probe from a 10 s one (C361 a)', async () => {
        let answer: (value: { status: number; url: string }) => void = () =>
            undefined;
        const probe = jest
            .fn()
            .mockReturnValueOnce(
                new Promise((resolve) => {
                    answer = resolve;
                })
            )
            .mockResolvedValueOnce({ status: 200, url: 'u', emptyBody: true })
            .mockResolvedValueOnce({ status: 200, url: 'u' });
        const service = withBridge(probe as ProbeFn);
        const long = { detectEmptyBody: true, waitMs: 25_000 };

        const slow = service.probe('http://x/1.ts', 'GET', {}, long);
        const quick = await service.probe(
            'http://x/1.ts',
            'GET',
            {},
            {
                detectEmptyBody: true,
            }
        );
        // The wait alone still reaches the main process.
        await service.probe('http://x/2.ts', 'GET', {}, { waitMs: 25_000 });
        answer({ status: 200, url: 'u' });
        await slow;

        expect(probe.mock.calls).toEqual([
            ['http://x/1.ts', 'GET', {}, long],
            ['http://x/1.ts', 'GET', {}, { detectEmptyBody: true }],
            ['http://x/2.ts', 'GET', {}, { waitMs: 25_000 }],
        ]);
        expect(quick.emptyBody).toBe(true);
    });

    it('does not answer one playlist with another’s probe result', async () => {
        const probe = jest
            .fn()
            .mockResolvedValueOnce({ status: 200, url: 'http://x/y.mkv' })
            // 404, not 403: this test is about cache keying, and a 403 would
            // now earn a ranged-GET retry and muddy the call count.
            .mockResolvedValueOnce({ status: 404, url: 'http://x/y.mkv' });
        const service = withBridge(probe as ProbeFn);

        const first = await service.probe('http://x/y.mkv', 'HEAD', {
            userAgent: 'PlayerOne/1.0',
        });
        const second = await service.probe('http://x/y.mkv', 'HEAD', {
            userAgent: 'PlayerTwo/2.0',
        });

        // Two playlists can share a stream URL and require different headers.
        // Reusing the first answer would state the second source is dead
        // without ever having asked it.
        expect(probe).toHaveBeenCalledTimes(2);
        expect(first.status).toBe('ok');
        expect(second.status).toBe('fail');
    });

    it('carries the playlist headers into both attempts', async () => {
        const headers = { userAgent: 'MyPlayer/2.0', referer: 'http://x/' };
        const probe = jest
            .fn()
            .mockResolvedValueOnce({ status: 405, url: 'http://x/y.mkv' })
            .mockResolvedValueOnce({ status: 200, url: 'http://x/y.mkv' });
        const service = withBridge(probe as ProbeFn);

        await service.probe('http://x/y.mkv', 'HEAD', headers);

        // The GET retry has to carry them too, or the fallback answers 403
        // for a stream the first attempt was merely not allowed to HEAD.
        expect(probe).toHaveBeenNthCalledWith(
            1,
            'http://x/y.mkv',
            'HEAD',
            headers
        );
        expect(probe).toHaveBeenNthCalledWith(
            2,
            'http://x/y.mkv',
            'GET',
            headers
        );
    });

    it('maps a refusal to fail once the GET retry agrees', async () => {
        // 403 earns a retry, but a 403 to the ranged GET too is a real answer.
        const service = withBridge(ok(403));

        await expect(service.probe('http://x/y.mkv')).resolves.toEqual(
            expect.objectContaining({ status: 'fail', httpStatus: 403 })
        );
    });

    it('maps status 0 to unknown — never to unavailable', async () => {
        // 0 covers a timeout and a policy rejection as well as a dead host, so
        // it means "could not check", not "the source is dead".
        const service = withBridge(ok(0));

        await expect(service.probe('http://x/y.mkv')).resolves.toEqual(
            expect.objectContaining({ status: 'unknown', httpStatus: 0 })
        );
    });

    it.each([400, 403, 405, 501])(
        'retries with a ranged GET when the server refuses HEAD with %i',
        async (status) => {
            // Plenty of stream servers reject HEAD yet serve the media over
            // GET; reporting those as unavailable would be a confident lie.
            // 400 and 403 are what a WAF returns for an unexpected HEAD, and
            // treating those as dead ranks a working source below worse ones.
            const probe = jest
                .fn()
                .mockResolvedValueOnce({ status, url: 'u' })
                .mockResolvedValueOnce({ status: 206, url: 'u', latencyMs: 30 })
                .mockName('probeStreamUrl') as ProbeFn;
            const service = withBridge(probe);

            const result = await service.probe('http://x/y.mkv');

            expect(probe).toHaveBeenNthCalledWith(
                1,
                'http://x/y.mkv',
                'HEAD',
                undefined
            );
            expect(probe).toHaveBeenNthCalledWith(
                2,
                'http://x/y.mkv',
                'GET',
                undefined
            );
            expect(result.status).toBe('ok');
        }
    );

    it('does not retry a status that names the resource, not the method', async () => {
        // 404 is about this URL; retrying it with another verb proves nothing.
        const probe = ok(404);
        const service = withBridge(probe);

        await service.probe('http://x/y.mkv');

        expect(probe).toHaveBeenCalledTimes(1);
    });

    // 3R-T1, add (4): the ⚠'s background probe is cut in the main process as
    // soon as a playback starts, and says nothing.
    describe('a probe its caller cuts', () => {
        type Answer = { status: number; url: string; emptyBody?: boolean };
        function withCut() {
            const answers: ((answer: Answer) => void)[] = [];
            const probe = jest.fn(
                () =>
                    new Promise<Answer>((resolve) => {
                        answers.push(resolve);
                    })
            ) as unknown as ProbeFn;
            const cancelStreamProbe = jest.fn().mockResolvedValue(undefined);
            const service = withBridge(probe);
            Object.assign(
                (window as unknown as { electron: object }).electron,
                { cancelStreamProbe }
            );
            return { probe, cancelStreamProbe, service, answers };
        }
        const body = { detectEmptyBody: true };

        it.each([
            ['nothing', { status: 0, url: 'u' }],
            [
                'a 200 come too late',
                { status: 200, url: 'u', emptyBody: false },
            ],
        ])(
            'names it for the main process, cuts it there, and keeps %s',
            async (_name, late) => {
                const { probe, cancelStreamProbe, service, answers } =
                    withCut();
                const cut = new AbortController();

                const answer = service.probe(
                    'http://x/1.ts',
                    'GET',
                    {},
                    body,
                    cut.signal
                );
                const options = probe.mock.calls[0]?.[3] as {
                    probeId?: string;
                };
                expect(options).toEqual({
                    detectEmptyBody: true,
                    probeId: expect.stringMatching(/^probe-\d+$/u),
                });
                expect(cancelStreamProbe).not.toHaveBeenCalled();

                cut.abort();
                expect(cancelStreamProbe).toHaveBeenCalledWith(options.probeId);
                answers[0]?.(late);

                await expect(answer).resolves.toEqual({ status: 'unknown' });
                expect(service.peek('http://x/1.ts', 'GET', {}, body)).toBe(
                    null
                );
                expect(service.openedWithin(60_000, Date.now())).toEqual([]);
            }
        );

        it('answers as before when never cut, and is never cut once over', async () => {
            const { probe, cancelStreamProbe, service, answers } = withCut();
            const cut = new AbortController();

            const answer = service.probe(
                'http://x/2.ts',
                'GET',
                {},
                body,
                cut.signal
            );
            answers[0]?.({ status: 200, url: 'u', emptyBody: true });
            await expect(answer).resolves.toEqual(
                expect.objectContaining({ status: 'ok', emptyBody: true })
            );
            cut.abort();

            expect(cancelStreamProbe).not.toHaveBeenCalled();
            expect(probe).toHaveBeenCalledTimes(1);
            expect(service.openedWithin(60_000, Date.now())).toEqual([
                'http://x/2.ts',
            ]);
        });

        it('asks nothing once cut, and never lends itself to another caller', async () => {
            const { probe, service, answers } = withCut();
            const gone = new AbortController();
            gone.abort();
            await expect(
                service.probe('http://x/3.ts', 'GET', {}, body, gone.signal)
            ).resolves.toEqual({ status: 'unknown' });
            expect(probe).not.toHaveBeenCalled();

            const cut = new AbortController();
            const cuttable = service.probe(
                'http://x/3.ts',
                'GET',
                {},
                body,
                cut.signal
            );
            const plain = service.probe('http://x/3.ts', 'GET', {}, body);
            cut.abort();
            answers.forEach((settle) => settle({ status: 206, url: 'u' }));

            await expect(cuttable).resolves.toEqual({ status: 'unknown' });
            await expect(plain).resolves.toEqual(
                expect.objectContaining({ status: 'ok' })
            );
            expect(probe).toHaveBeenCalledTimes(2);
        });
    });

    it('serves a repeat probe from cache', async () => {
        const probe = ok(200);
        const service = withBridge(probe);

        await service.probe('http://x/y.mkv');
        await service.probe('http://x/y.mkv');

        expect(probe).toHaveBeenCalledTimes(1);
    });

    it('collapses concurrent probes of the same url into one request', async () => {
        const probe = ok(200);
        const service = withBridge(probe);

        await Promise.all([
            service.probe('http://x/y.mkv'),
            service.probe('http://x/y.mkv'),
        ]);

        expect(probe).toHaveBeenCalledTimes(1);
    });

    it('does not cache an unknown outcome', async () => {
        // Caching "could not measure" would keep a good source looking
        // unverified for the whole TTL.
        const probe = ok(0);
        const service = withBridge(probe);

        await service.probe('http://x/y.mkv');
        expect(service.peek('http://x/y.mkv')).toBeNull();
    });

    it('keeps each stream a GET opened, for the « Compte plein » check (R4-compte-plein-faux)', async () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
        try {
            const byUrl: Record<string, number> = {
                'http://x/live/u/p/1.ts': 200, // a channel that plays
                'http://x/live/u/p/2.ts': 407, // refused: nothing opened
                'http://x/live/u/p/3.ts': 404,
                'http://x/live/u/p/4.ts': 0, // no answer
                'http://x/movie/u/p/5.mp4': 200, // asked by HEAD only
                'http://x/movie/u/p/6.mp4': 403, // HEAD refused, then a GET
                'http://x/live/u/p/7.ts': 200, // 15 minutes later
            };
            const probe = jest.fn(
                async (url: string, method?: 'GET' | 'HEAD') => ({
                    status:
                        url.endsWith('6.mp4') && method === 'GET'
                            ? 206
                            : byUrl[url],
                    url,
                })
            );
            const service = withBridge(probe as unknown as ProbeFn);
            const body = { detectEmptyBody: true };
            for (const url of Object.keys(byUrl).slice(0, 4))
                await service.probe(url, 'GET', {}, body);
            await service.probe('http://x/movie/u/p/5.mp4', 'HEAD');
            await service.probe('http://x/movie/u/p/6.mp4', 'HEAD');
            // Its answer from the cache asks nobody: not kept twice.
            await service.probe('http://x/live/u/p/1.ts', 'GET', {}, body);

            expect(service.openedWithin(60_000, 1_000_000)).toEqual([
                'http://x/live/u/p/1.ts',
                'http://x/movie/u/p/6.mp4',
            ]);
            // Each reader asks its own window.
            expect(service.openedWithin(60_000, 1_059_999)).toHaveLength(2);
            expect(service.openedWithin(60_000, 1_060_000)).toEqual([]);

            // A probe 15 minutes later drops what no reader asks anymore.
            now.mockReturnValue(1_000_000 + 15 * 60_000);
            await service.probe('http://x/live/u/p/7.ts', 'GET', {}, body);
            expect(
                service.openedWithin(Number.POSITIVE_INFINITY, Date.now())
            ).toEqual(['http://x/live/u/p/7.ts']);
        } finally {
            now.mockRestore();
        }
    });

    it('tells when each stream opened, and changes its signal at each one (C407 D, the PC tells its phone)', async () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(2_000_000);
        try {
            const statusOf: Record<string, number> = {
                'http://x/live/u/p/1.ts': 200,
                'http://x/live/u/p/2.ts': 407,
                'http://x/live/u/p/3.ts': 200,
            };
            const service = withBridge(
                jest.fn(async (url: string) => ({
                    status: statusOf[url],
                    url,
                })) as unknown as ProbeFn
            );
            const body = { detectEmptyBody: true };
            expect(service.streamsOpened()).toBe(0);
            await service.probe('http://x/live/u/p/1.ts', 'GET', {}, body);
            expect(service.streamsOpened()).toBe(1);
            // Refused: nothing opened, the signal stays.
            await service.probe('http://x/live/u/p/2.ts', 'GET', {}, body);
            expect(service.streamsOpened()).toBe(1);
            now.mockReturnValue(2_000_500);
            await service.probe('http://x/live/u/p/3.ts', 'GET', {}, body);
            expect(service.streamsOpened()).toBe(2);
            // From the cache: asks nobody, opens nothing.
            await service.probe('http://x/live/u/p/1.ts', 'GET', {}, body);
            expect(service.streamsOpened()).toBe(2);

            expect(service.openedSince(60_000, 2_000_500)).toEqual([
                { url: 'http://x/live/u/p/1.ts', at: 2_000_000 },
                { url: 'http://x/live/u/p/3.ts', at: 2_000_500 },
            ]);
            // The same window as openedWithin, its edge included.
            expect(service.openedSince(60_000, 2_059_999)).toHaveLength(2);
            expect(service.openedSince(60_000, 2_060_000)).toEqual([
                { url: 'http://x/live/u/p/3.ts', at: 2_000_500 },
            ]);
            expect(service.openedWithin(60_000, 2_060_000)).toEqual([
                'http://x/live/u/p/3.ts',
            ]);
        } finally {
            now.mockRestore();
        }
    });

    // 3R-PC-REPRENDRE-CONTENEUR-F5 (Hugo, 10 Dec 2026 at 02:24): his provider
    // refused every connection that night, and the player blamed the file.
    describe('a server that lets no connection in', () => {
        const refused = { status: 0, url: 'u', unreachable: true as const };
        const episode = 'http://provider.test:8080/series/u/p/921625.mkv';
        let now: jest.SpyInstance<number, []>;
        beforeEach(() => {
            now = jest.spyOn(Date, 'now').mockReturnValue(5_000_000);
        });
        afterEach(() => now.mockRestore());

        it('marks its server — not one title, never another server — for two minutes', async () => {
            const service = withBridge(
                jest.fn().mockResolvedValue(refused) as ProbeFn
            );
            const seen = computed(() =>
                service.isUnreachable(episode, 5_000_000)
            );
            expect(seen()).toBe(false);

            const result = await service.probe(episode);

            expect(result).toEqual(
                expect.objectContaining({
                    status: 'unknown',
                    httpStatus: 0,
                    unreachable: true,
                })
            );
            // The signal: what reads it follows.
            expect(seen()).toBe(true);
            expect(
                service.isUnreachable(
                    'http://provider.test:8080/movie/u/p/1.mp4',
                    5_000_000
                )
            ).toBe(true);
            expect(
                service.isUnreachable(
                    'http://provider.test/series/u/p/921625.mkv',
                    5_000_000
                )
            ).toBe(false);
            expect(
                service.isUnreachable(
                    'http://other.test:8080/series/u/p/921625.mkv',
                    5_000_000
                )
            ).toBe(false);
            expect(
                service.isUnreachable(episode, 5_000_000 + 120_000 - 1)
            ).toBe(true);
            expect(service.isUnreachable(episode, 5_000_000 + 120_000)).toBe(
                false
            );
            // Its own clock when none is given.
            now.mockReturnValue(5_000_000 + 119_999);
            expect(service.isUnreachable(episode)).toBe(true);
            now.mockReturnValue(5_000_000 + 120_000);
            expect(service.isUnreachable(episode)).toBe(false);
        });

        it('forgets it as soon as the server answers anything, even a refusal', async () => {
            const probe = jest
                .fn()
                .mockResolvedValueOnce(refused)
                .mockResolvedValueOnce({ status: 404, url: 'u' });
            const service = withBridge(probe as ProbeFn);

            await service.probe(episode);
            expect(service.isUnreachable(episode, 5_000_000)).toBe(true);
            await service.probe('http://provider.test:8080/movie/u/p/2.mp4');

            expect(service.isUnreachable(episode, 5_000_000)).toBe(false);
        });

        it('marks it again from a newer refusal: the two minutes start over', async () => {
            const service = withBridge(
                jest.fn().mockResolvedValue(refused) as ProbeFn
            );

            await service.probe(episode);
            now.mockReturnValue(5_000_000 + 100_000);
            // An « unknown » is never cached: the second probe asks again.
            await service.probe(episode);

            expect(
                service.isUnreachable(episode, 5_000_000 + 100_000 + 119_999)
            ).toBe(true);
        });

        it('reads nothing into a timeout, a bridge failure, a cut probe or a stray flag', async () => {
            const timeout = withBridge(ok(0));
            await timeout.probe(episode);
            expect(timeout.isUnreachable(episode, 5_000_000)).toBe(false);

            const broken = withBridge(
                jest.fn().mockRejectedValue(new Error('bridge')) as ProbeFn
            );
            jest.spyOn(console, 'warn').mockImplementation(() => undefined);
            await expect(broken.probe(episode)).resolves.toEqual({
                status: 'unknown',
            });
            expect(broken.isUnreachable(episode, 5_000_000)).toBe(false);

            const cut = new AbortController();
            const cutProbe = withBridge(
                jest.fn(async () => {
                    cut.abort();
                    return refused;
                }) as unknown as ProbeFn
            );
            await expect(
                cutProbe.probe(episode, 'GET', {}, {}, cut.signal)
            ).resolves.toEqual({ status: 'unknown' });
            expect(cutProbe.isUnreachable(episode, 5_000_000)).toBe(false);

            // An answer is never « unreachable », whatever the bridge adds.
            const stray = withBridge(
                jest
                    .fn()
                    .mockResolvedValue({ ...refused, status: 200 }) as ProbeFn
            );
            const answered = await stray.probe(episode);
            expect(answered.status).toBe('ok');
            expect('unreachable' in answered).toBe(false);
            expect(stray.isUnreachable(episode, 5_000_000)).toBe(false);
        });

        it('keeps an answer that clears nothing from touching the marks', async () => {
            const probe = jest
                .fn()
                .mockResolvedValueOnce(refused)
                .mockResolvedValueOnce({ status: 200, url: 'u' });
            const service = withBridge(probe as ProbeFn);

            await service.probe(episode);
            const marks = computed(() =>
                service.isUnreachable(episode, 5_000_000)
            );
            expect(marks()).toBe(true);
            // Another server answers: this one stays marked.
            await service.probe('http://other.test/movie/u/p/3.mp4');

            expect(marks()).toBe(true);
        });

        it('keeps the mark through a timeout: only an answer clears it', async () => {
            const probe = jest
                .fn()
                .mockResolvedValueOnce(refused)
                .mockResolvedValueOnce({ status: 0, url: 'u' });
            const service = withBridge(probe as ProbeFn);

            await service.probe(episode);
            await service.probe('http://provider.test:8080/movie/u/p/2.mp4');

            expect(probe).toHaveBeenCalledTimes(2);
            expect(service.isUnreachable(episode, 5_000_000)).toBe(true);
        });

        it('wakes nothing when a server never marked answers', async () => {
            const service = withBridge(ok(200));
            let runs = 0;
            const seen = computed(() => {
                runs += 1;
                return service.isUnreachable(episode, 5_000_000);
            });
            expect(seen()).toBe(false);

            // A whole catalogue answering: each answer would re-run every
            // reader of the marks for nothing.
            await service.probe('http://provider.test:8080/movie/u/p/4.mp4');
            await service.probe('http://other.test/movie/u/p/5.mp4');

            expect(seen()).toBe(false);
            expect(runs).toBe(1);
        });

        it('never marks an address with no server of its own', async () => {
            const probe = jest.fn().mockResolvedValue(refused);
            const service = withBridge(probe as ProbeFn);
            let runs = 0;
            const seen = computed(() => {
                runs += 1;
                return service.isUnreachable(episode, 5_000_000);
            });
            expect(seen()).toBe(false);

            await service.probe('file:///C:/films/921625.mkv');

            expect(probe).toHaveBeenCalledTimes(1);
            // Nothing kept for it: no reader of the marks wakes.
            expect(seen()).toBe(false);
            expect(runs).toBe(1);
            expect(
                service.isUnreachable('file:///C:/films/921625.mkv', 5_000_000)
            ).toBe(false);
            expect(
                service.isUnreachable('file:///C:/films/other.mkv', 5_000_000)
            ).toBe(false);
        });

        it('says no for an address it cannot place', () => {
            const service = withBridge(ok(200));

            expect(service.isUnreachable(undefined)).toBe(false);
            expect(service.isUnreachable('')).toBe(false);
            expect(service.isUnreachable('not an address')).toBe(false);
            expect(service.isUnreachable('data:video/mp4;base64,AAAA')).toBe(
                false
            );
        });
    });

    // 3R-DIAG-SANS-CAUSE-F5 (Hugo, 10 Dec 2026 at 02:07): his copied
    // diagnostic could not say what the provider's server answered.
    describe('the last answer of an address, for the copied diagnostic', () => {
        const episode = 'http://provider.test:8080/series/u/p/921625.mkv';
        let now: jest.SpyInstance<number, []>;
        beforeEach(() => {
            now = jest.spyOn(Date, 'now').mockReturnValue(5_000_000);
        });
        afterEach(() => now.mockRestore());

        it('keeps what this very address heard, newest first, for two minutes', async () => {
            const probe = jest
                .fn()
                // His provider at 04:13: « 200 », 17 bytes, no video.
                .mockResolvedValueOnce({
                    status: 200,
                    url: 'u',
                    emptyBody: true,
                })
                .mockResolvedValueOnce({
                    status: 0,
                    url: 'u',
                    unreachable: true,
                })
                .mockResolvedValueOnce({ status: 407, url: 'u' });
            const service = withBridge(probe as ProbeFn);
            const heard = computed(() => service.lastAnswer(episode));
            expect(heard()).toBeNull();

            await service.probe(episode, 'GET', {}, { detectEmptyBody: true });
            expect(heard()).toEqual({
                httpStatus: 200,
                emptyBody: true,
                at: 5_000_000,
            });
            // Another title of the same server is not this one.
            expect(
                service.lastAnswer('http://provider.test:8080/movie/u/p/1.mp4')
            ).toBeNull();

            now.mockReturnValue(5_010_000);
            await service.probe(episode);
            // 3R-STRYKER-C-D-OUBLIE-F4: no `emptyBody` key when the probe
            // did not tell (strict: never one set to undefined).
            expect(heard()).toStrictEqual({
                httpStatus: 0,
                unreachable: true,
                at: 5_010_000,
            });
            await service.probe(episode, 'GET');
            expect(heard()).toStrictEqual({ httpStatus: 407, at: 5_010_000 });

            expect(service.lastAnswer(episode, 5_010_000 + 119_999)).toEqual(
                expect.objectContaining({ httpStatus: 407 })
            );
            expect(service.lastAnswer(episode, 5_010_000 + 120_000)).toBeNull();
            expect(service.lastAnswer(undefined)).toBeNull();
            expect(service.lastAnswer('')).toBeNull();
        });

        it('keeps nothing from a timeout, a bridge failure or a cut probe', async () => {
            const timeout = withBridge(ok(0));
            await timeout.probe(episode);
            expect(timeout.lastAnswer(episode)).toBeNull();

            const broken = withBridge(
                jest.fn().mockRejectedValue(new Error('bridge')) as ProbeFn
            );
            jest.spyOn(console, 'warn').mockImplementation(() => undefined);
            await broken.probe(episode);
            expect(broken.lastAnswer(episode)).toBeNull();

            const cut = new AbortController();
            const cutProbe = withBridge(
                jest.fn(async () => {
                    cut.abort();
                    return { status: 200, url: 'u' };
                }) as unknown as ProbeFn
            );
            await cutProbe.probe(episode, 'GET', {}, {}, cut.signal);
            expect(cutProbe.lastAnswer(episode)).toBeNull();
        });

        it('wakes its readers for their address alone: a catalogue wakes none', async () => {
            const service = withBridge(ok(200));
            let runs = 0;
            const heard = computed(() => {
                runs += 1;
                return service.lastAnswer(episode);
            });
            expect(heard()).toBeNull();

            for (let i = 0; i < 5; i += 1)
                await service.probe(
                    `http://provider.test:8080/movie/u/p/${i}.mp4`
                );
            expect(heard()).toBeNull();
            expect(runs).toBe(1);

            await service.probe(episode);
            expect(heard()).toEqual(
                expect.objectContaining({ httpStatus: 200 })
            );
            expect(runs).toBe(2);
        });

        it('keeps the last 200 addresses, the oldest dropped, and its readers’ last 50', async () => {
            const service = withBridge(ok(200));
            const address = (i: number) =>
                `http://provider.test:8080/movie/u/p/${i}.mp4`;
            for (let i = 0; i < 201; i += 1) await service.probe(address(i));
            expect(service.lastAnswer(address(0))).toBeNull();
            expect(service.lastAnswer(address(1))).not.toBeNull();
            expect(service.lastAnswer(address(200))).not.toBeNull();

            // A reader asked about 51 addresses: the first no longer wakes.
            const asked = withBridge(ok(200));
            let runs = 0;
            const first = computed(() => {
                runs += 1;
                return asked.lastAnswer(address(0));
            });
            first();
            for (let i = 1; i <= 50; i += 1) asked.lastAnswer(address(i));
            await asked.probe(address(0));
            expect(first()).toBeNull();
            expect(runs).toBe(1);
            // Asked again, it is among the last 50.
            asked.lastAnswer(address(0));
            await asked.probe(address(0), 'GET');
            expect(first()).toEqual(
                expect.objectContaining({ httpStatus: 200 })
            );
            expect(runs).toBe(2);
        });

        // 3R-STRYKER-C-D-OUBLIE-F4 (the 4th window, 10 Dec 2026): exactly 50
        // asked keep the first; an address that is none takes no place.
        it('keeps exactly its readers’ last 50, and an empty address takes none of them', async () => {
            const asked = withBridge(ok(200));
            const address = (i: number) =>
                `http://provider.test:8080/movie/u/p/${i}.mp4`;
            let runs = 0;
            const first = computed(() => {
                runs += 1;
                return asked.lastAnswer(address(0));
            });
            first();
            for (let i = 1; i < 50; i += 1) asked.lastAnswer(address(i));
            expect(asked.lastAnswer(undefined)).toBeNull();
            expect(asked.lastAnswer('')).toBeNull();
            await asked.probe(address(0));
            expect(first()).toEqual(
                expect.objectContaining({ httpStatus: 200 })
            );
            expect(runs).toBe(2);
        });
    });
});
