const registeredHandlers = new Map<string, (...args: unknown[]) => unknown>();
const axiosMock = Object.assign(jest.fn(), {
    isAxiosError: jest.fn(),
});

jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(
            (channel: string, handler: (...args: unknown[]) => unknown) => {
                registeredHandlers.set(channel, handler);
            }
        ),
    },
}));

jest.mock('axios', () => ({
    __esModule: true,
    default: axiosMock,
}));

describe('stream probe', () => {
    beforeEach(async () => {
        jest.resetModules();
        registeredHandlers.clear();
        axiosMock.mockReset();
        axiosMock.isAxiosError.mockReset();

        const { registerStreamProbeHandlers } = await import('./stream-probe');
        registerStreamProbeHandlers();
    });

    it('registers both the generic and the legacy Xtream channel', () => {
        expect(registeredHandlers.get('STREAM_PROBE_URL')).toBeDefined();
        // The catchup variant probe still calls the old channel.
        expect(registeredHandlers.get('XTREAM_PROBE_URL')).toBeDefined();
    });

    it('defaults to HEAD and reports latency', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        axiosMock.mockImplementation((config: { url?: string }) =>
            Promise.resolve({ status: 200, headers: {}, config })
        );

        const result = (await probeHandler?.(
            {},
            { url: 'http://example.com/movie.mkv' }
        )) as { status: number; latencyMs?: number };

        expect(result.status).toBe(200);
        expect(typeof result.latencyMs).toBe('number');
        expect(result.latencyMs).toBeGreaterThanOrEqual(0);

        const request = axiosMock.mock.calls[0][0] as {
            method?: string;
            headers?: Record<string, string>;
            responseType?: string;
        };
        expect(request.method).toBe('HEAD');
        // No Range header on HEAD — that is only the GET fallback's job.
        expect(request.headers?.['Range']).toBeUndefined();
        expect(request.responseType).toBeUndefined();
    });

    it('probes with the playlist headers the stream needs', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        axiosMock.mockImplementation((config: { url?: string }) =>
            Promise.resolve({ status: 200, headers: {}, config })
        );

        await probeHandler?.(
            {},
            {
                url: 'http://example.com/movie.mkv',
                userAgent: 'MyPlayer/2.0',
                referer: 'http://example.com/',
                origin: 'http://example.com',
            }
        );

        // A panel configured to require these answers 401/403 without them,
        // and reporting a stream that plays fine as dead is the one thing
        // this probe must not do.
        const request = axiosMock.mock.calls[0][0] as {
            headers?: Record<string, string>;
        };
        expect(request.headers?.['User-Agent']).toBe('MyPlayer/2.0');
        expect(request.headers?.['Referer']).toBe('http://example.com/');
        expect(request.headers?.['Origin']).toBe('http://example.com');
    });

    it('keeps its own client User-Agent when the playlist sets none', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        axiosMock.mockImplementation((config: { url?: string }) =>
            Promise.resolve({ status: 200, headers: {}, config })
        );

        await probeHandler?.(
            {},
            { url: 'http://example.com/movie.mkv', userAgent: '   ' }
        );

        const request = axiosMock.mock.calls[0][0] as {
            headers?: Record<string, string>;
        };
        expect(request.headers?.['User-Agent']).toContain('VLC');
        expect(request.headers?.['Referer']).toBeUndefined();
    });

    it('follows validated redirects for range GET media probes', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        const destroyProbeBody = jest.fn();
        expect(probeHandler).toBeDefined();

        axiosMock
            .mockImplementationOnce((config: { url?: string }) =>
                Promise.resolve({
                    status: 302,
                    headers: { location: '/media.ts' },
                    config,
                })
            )
            .mockImplementationOnce((config: { url?: string }) =>
                Promise.resolve({
                    status: 206,
                    headers: {},
                    data: { destroy: destroyProbeBody },
                    config,
                })
            );

        const result = (await probeHandler?.(
            {},
            {
                url: 'http://localhost:3211/streaming/timeshift.php?stream=45',
                method: 'GET',
            }
        )) as { status: number; url: string };

        expect(result.status).toBe(206);
        expect(result.url).toBe('http://localhost:3211/media.ts');
        expect(axiosMock).toHaveBeenCalledTimes(2);
        const firstRequest = axiosMock.mock.calls[0][0] as {
            headers?: Record<string, string>;
            maxRedirects?: number;
            method?: string;
            responseType?: string;
        };
        expect(firstRequest.method).toBe('GET');
        expect(firstRequest.headers).toEqual(
            expect.objectContaining({ Range: 'bytes=0-4095' })
        );
        expect(firstRequest.headers?.['User-Agent']).not.toBe(
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        );
        expect(firstRequest.maxRedirects).toBe(0);
        expect(firstRequest.responseType).toBe('stream');
        // The ranged GET opens a stream nobody reads — it must be released.
        expect(destroyProbeBody).toHaveBeenCalledTimes(1);
    });

    // 3R-T1, add (4) (the 5, 30 Nov 2026 at 18:17): a probe in flight is cut
    // when a playback starts — the account's single place is never held by
    // it when Hugo clicks.
    describe('a probe its caller cuts (STREAM_PROBE_CANCEL)', () => {
        const cuttableGet = (probeId?: string) =>
            registeredHandlers.get('STREAM_PROBE_URL')?.(
                {},
                {
                    url: 'http://example.com/live/1.ts',
                    method: 'GET',
                    detectEmptyBody: true,
                    ...(probeId ? { probeId } : {}),
                }
            ) as Promise<Record<string, unknown>>;
        const cancel = (probeId: unknown) =>
            registeredHandlers.get('STREAM_PROBE_CANCEL')?.({}, probeId);

        it('aborts the request in flight, and answers 0: no verdict', async () => {
            let signal: AbortSignal | undefined;
            axiosMock.mockImplementationOnce(
                (config: { signal?: AbortSignal }) =>
                    new Promise((_resolve, reject) => {
                        signal = config.signal;
                        config.signal?.addEventListener('abort', () =>
                            reject(new Error('canceled'))
                        );
                    })
            );
            axiosMock.isAxiosError.mockReturnValue(false);

            const answer = cuttableGet('p1');
            while (!signal)
                await new Promise((resolve) => setTimeout(resolve, 0));
            expect(signal.aborted).toBe(false);
            await cancel('p1');

            expect(signal?.aborted).toBe(true);
            await expect(answer).resolves.toEqual({
                status: 0,
                url: 'http://example.com/live/1.ts',
                error: 'cancelled',
            });
        });

        it('stops waiting for the first byte, releases the stream, and still says nothing', async () => {
            const { PassThrough } = await import('node:stream');
            const silent = new PassThrough();
            axiosMock.mockImplementationOnce((config: { url?: string }) =>
                Promise.resolve({
                    status: 200,
                    headers: {},
                    data: silent,
                    config,
                })
            );

            const answer = cuttableGet('p2');
            while (silent.listenerCount('data') === 0)
                await new Promise((resolve) => setTimeout(resolve, 0));
            await cancel('p2');

            await expect(answer).resolves.toEqual(
                expect.objectContaining({ status: 0, error: 'cancelled' })
            );
            expect(silent.destroyed).toBe(true);
        });

        it('never cuts a probe without an id, nor another one, nor one already over', async () => {
            const configs: { signal?: AbortSignal }[] = [];
            axiosMock.mockImplementation((config: { signal?: AbortSignal }) => {
                configs.push(config);
                return Promise.resolve({ status: 200, headers: {}, config });
            });

            await cancel('p3');
            await cancel(42);
            const plain = await cuttableGet();
            const over = await cuttableGet('p3');
            await cancel('p3');

            expect(configs[0]?.signal).toBeUndefined();
            expect(configs[1]?.signal?.aborted).toBe(false);
            expect([plain['status'], over['status']]).toEqual([200, 200]);
        });
    });

    // C72 A (Hugo, 18 Nov 2026 at 20:05): a title that answers with no byte at
    // all is « muet », like the old app's `vide` (relay.ts:481-492).
    describe('whether a ranged GET sent any byte', () => {
        const probeGet = async (
            response: Record<string, unknown>
        ): Promise<{ status: number; emptyBody?: boolean }> => {
            const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
            axiosMock.mockImplementationOnce((config: { url?: string }) =>
                Promise.resolve({ headers: {}, config, ...response })
            );
            return (await probeHandler?.(
                {},
                {
                    url: 'http://example.com/movie/1.mkv',
                    method: 'GET',
                    detectEmptyBody: true,
                }
            )) as { status: number; emptyBody?: boolean };
        };

        it('does not read the body unless asked: other callers answer at the headers', async () => {
            const { PassThrough } = await import('node:stream');
            const silent = new PassThrough();
            const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
            axiosMock.mockImplementationOnce((config: { url?: string }) =>
                Promise.resolve({
                    status: 200,
                    headers: {},
                    data: silent,
                    config,
                })
            );
            const result = (await probeHandler?.(
                {},
                { url: 'http://example.com/movie/1.mkv', method: 'GET' }
            )) as Record<string, unknown>;
            expect(result['status']).toBe(200);
            expect('emptyBody' in result).toBe(false);
            expect(silent.destroyed).toBe(true);
        });

        it('says empty when the body ends before its first byte', async () => {
            const { Readable } = await import('node:stream');
            const result = await probeGet({
                status: 200,
                data: Readable.from([]),
            });
            expect(result).toEqual(
                expect.objectContaining({ status: 200, emptyBody: true })
            );
        });

        it('says not empty as soon as a byte arrives, and releases the body', async () => {
            const { Readable } = await import('node:stream');
            const body = Readable.from([Buffer.from('#EXTM3U')]);
            const result = await probeGet({ status: 206, data: body });
            expect(result.emptyBody).toBe(false);
            expect(body.destroyed).toBe(true);
        });

        it('trusts a Content-Length of 0 without waiting for the body', async () => {
            const { PassThrough } = await import('node:stream');
            const silent = new PassThrough();
            const result = await probeGet({
                status: 200,
                headers: { 'content-length': '0' },
                data: silent,
            });
            expect(result.emptyBody).toBe(true);
            expect(silent.destroyed).toBe(true);
        });

        // 3R-PC-REPRENDRE-CONTENEUR-F5 (10 Dec 2026, 04:13): Hugo's provider
        // answered every title « 200 », text/html, « FAILED TO CONNECT ».
        describe('a short HTML page in the video’s place', () => {
            it('is no media: « muet », read to its end, then released', async () => {
                const { Readable } = await import('node:stream');
                const asked: { headers?: Record<string, string> }[] = [];
                const body = Readable.from([Buffer.from('FAILED TO CONNECT')]);
                const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
                axiosMock.mockImplementationOnce(
                    (config: { headers?: Record<string, string> }) => {
                        asked.push(config);
                        return Promise.resolve({
                            status: 200,
                            headers: {
                                'content-type': 'text/html; charset=UTF-8',
                                'transfer-encoding': 'chunked',
                            },
                            data: body,
                            config,
                        });
                    }
                );
                const result = (await probeHandler?.(
                    {},
                    {
                        url: 'http://example.com/series/u/p/921625.mkv',
                        method: 'GET',
                        detectEmptyBody: true,
                    }
                )) as { status: number; emptyBody?: boolean };

                expect(result).toEqual(
                    expect.objectContaining({ status: 200, emptyBody: true })
                );
                expect(asked[0]?.headers?.['Range']).toBe('bytes=0-4095');
                expect(body.destroyed).toBe(true);
            });

            it('counts every chunk, whatever the type’s case', async () => {
                const { Readable } = await import('node:stream');
                const result = await probeGet({
                    status: 206,
                    headers: { 'content-type': 'Text/HTML' },
                    data: Readable.from([
                        Buffer.alloc(2000, 60),
                        Buffer.alloc(2095, 60),
                    ]),
                });
                expect(result.emptyBody).toBe(true);
            });

            it('reads a page whose type comes after a space', async () => {
                const { Readable } = await import('node:stream');
                const result = await probeGet({
                    status: 200,
                    headers: { 'content-type': ' text/html' },
                    data: Readable.from([Buffer.from('FAILED TO CONNECT')]),
                });
                expect(result.emptyBody).toBe(true);
            });

            it('says nothing of a page that came with no body to read', async () => {
                const result = await probeGet({
                    status: 200,
                    headers: { 'content-type': 'text/html' },
                });
                expect(result.status).toBe(200);
                expect('emptyBody' in result).toBe(false);
            });

            it('stays a stream once the 4096 bytes asked came, labelled HTML or not', async () => {
                const { PassThrough } = await import('node:stream');
                const mislabelled = new PassThrough();
                const pending = probeGet({
                    status: 206,
                    headers: { 'content-type': 'text/html' },
                    data: mislabelled,
                });
                mislabelled.write(Buffer.alloc(4000, 1));
                mislabelled.write(Buffer.alloc(96, 1));
                const result = await pending;
                expect(result.emptyBody).toBe(false);
                expect(mislabelled.destroyed).toBe(true);
            });

            it('leaves a short playlist or any other type at its first byte', async () => {
                const { Readable } = await import('node:stream');
                for (const type of [
                    'text/plain',
                    'application/vnd.apple.mpegurl',
                    'video/x-matroska',
                    // Only a type that IS text/html: one naming it after
                    // its own stays what it says.
                    'video/x-matroska; name="text/html"',
                    undefined,
                ]) {
                    const result = await probeGet({
                        status: 200,
                        headers: type ? { 'content-type': type } : {},
                        data: Readable.from([Buffer.from('#EXTM3U\n')]),
                    });
                    expect(result.emptyBody).toBe(false);
                }
            });

            it('says nothing of a page that breaks before its end', async () => {
                const { PassThrough } = await import('node:stream');
                const broken = new PassThrough();
                const pending = probeGet({
                    status: 200,
                    headers: { 'content-type': 'text/html' },
                    data: broken,
                });
                broken.write(Buffer.from('FAILED'));
                // Broken once the probe reads it, as a reset connection is.
                while (broken.listenerCount('error') === 0)
                    await new Promise((resolve) => setImmediate(resolve));
                broken.destroy(new Error('reset'));
                expect('emptyBody' in (await pending)).toBe(false);
            });
        });

        it('reads the body of an answer that carries no headers', async () => {
            const { Readable } = await import('node:stream');
            const result = await probeGet({
                status: 200,
                headers: undefined,
                data: Readable.from([]),
            });
            expect(result).toEqual(
                expect.objectContaining({ status: 200, emptyBody: true })
            );
        });

        it('says nothing about a refusal or a HEAD', async () => {
            const { Readable } = await import('node:stream');
            const refused = await probeGet({
                status: 404,
                data: Readable.from([]),
            });
            expect(refused.status).toBe(404);
            expect('emptyBody' in refused).toBe(false);

            const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
            axiosMock.mockImplementationOnce((config: { url?: string }) =>
                Promise.resolve({ status: 200, headers: {}, config })
            );
            const head = (await probeHandler?.(
                {},
                { url: 'http://example.com/movie/1.mkv' }
            )) as Record<string, unknown>;
            expect('emptyBody' in head).toBe(false);
        });
    });

    it('rejects private cross-origin redirects for range GET media probes', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        expect(probeHandler).toBeDefined();

        axiosMock.mockResolvedValueOnce({
            status: 302,
            headers: { location: 'http://127.0.0.1/admin' },
            config: {
                url: 'http://localhost:3211/streaming/timeshift.php?stream=45',
            },
        });

        const result = (await probeHandler?.(
            {},
            {
                url: 'http://localhost:3211/streaming/timeshift.php?stream=45',
                method: 'GET',
            }
        )) as { error?: string; status: number; url: string };

        // A policy rejection carries no latency: it never left the process,
        // and callers must be able to tell it apart from a real timing.
        expect(result).toEqual({
            error: 'URL points to a private or local network address',
            status: 0,
            url: 'http://localhost:3211/streaming/timeshift.php?stream=45',
        });
        expect(axiosMock).toHaveBeenCalledTimes(1);
    });

    it('reports a refusal status rather than treating it as unreachable', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        const refusal = Object.assign(new Error('forbidden'), {
            response: { status: 403 },
        });
        axiosMock.mockRejectedValueOnce(refusal);
        axiosMock.isAxiosError.mockImplementation(
            (error: unknown) => error === refusal
        );

        const result = (await probeHandler?.(
            {},
            { url: 'http://example.com/movie.mkv' }
        )) as { status: number; latencyMs?: number };

        // 403 answers "is anything there" — it is a fact, not a failure to check.
        expect(result.status).toBe(403);
        expect(typeof result.latencyMs).toBe('number');
    });

    it('returns status 0 without latency when no response is obtained', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        axiosMock.mockRejectedValueOnce(new Error('ETIMEDOUT'));
        axiosMock.isAxiosError.mockReturnValue(false);

        const result = (await probeHandler?.(
            {},
            { url: 'http://example.com/movie.mkv' }
        )) as { status: number; url: string; latencyMs?: number };

        expect(result).toEqual({
            status: 0,
            url: 'http://example.com/movie.mkv',
        });
    });

    // 3R-PC-REPRENDRE-CONTENEUR-F5 (Hugo, 10 Dec 2026 at 02:24): his
    // provider refused every connection, and the player said « conteneur ».
    it('says a server that never let a connection in is unreachable, a timeout or a cut never', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        const failWith = async (code: string) => {
            const error = Object.assign(new Error(`connect ${code}`), {
                code,
            });
            axiosMock.mockRejectedValueOnce(error);
            axiosMock.isAxiosError.mockReturnValue(true);
            return (await probeHandler?.(
                {},
                { url: 'http://example.com/series/u/p/921625.mkv' }
            )) as Record<string, unknown>;
        };

        for (const code of [
            'ECONNREFUSED',
            'EHOSTUNREACH',
            'ENETUNREACH',
            'ENOTFOUND',
            'EAI_AGAIN',
        ]) {
            expect(await failWith(code)).toEqual({
                status: 0,
                url: 'http://example.com/series/u/p/921625.mkv',
                unreachable: true,
            });
        }
        for (const code of [
            'ECONNABORTED',
            'ETIMEDOUT',
            'ECONNRESET',
            'ERR_CANCELED',
        ]) {
            expect(await failWith(code)).not.toHaveProperty('unreachable');
        }
    });

    // The case of 3R-PC-REPRENDRE-CONTENEUR-F5, « coupe le Wi-Fi »: with no
    // network, the provider's name never resolves — no connection either.
    it('says a host that never resolved is unreachable, a guard refusal never', async () => {
        jest.resetModules();
        registeredHandlers.clear();
        let fail: unknown = null;
        jest.doMock('node:dns/promises', () => ({
            lookup: jest.fn(async () => {
                throw fail;
            }),
        }));
        try {
            const { registerStreamProbeHandlers } =
                await import('./stream-probe');
            registerStreamProbeHandlers();
            const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
            const url = 'http://provider.test/series/u/p/921625.mkv';
            const probe = (code: string) => {
                fail = Object.assign(new Error(`getaddrinfo ${code}`), {
                    code,
                });
                return probeHandler?.({}, { url, method: 'GET' });
            };
            for (const code of ['ENOTFOUND', 'EAI_AGAIN']) {
                expect(await probe(code)).toEqual({
                    status: 0,
                    url,
                    error: 'URL host could not be resolved',
                    unreachable: true,
                });
            }
            expect(await probe('ESERVFAIL')).toEqual({
                status: 0,
                url,
                error: 'URL host could not be resolved',
            });
            expect(axiosMock).not.toHaveBeenCalled();
        } finally {
            jest.dontMock('node:dns/promises');
        }
    });

    it('answers 0 even when the request fails with no error at all', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        axiosMock.mockRejectedValueOnce(null);
        axiosMock.isAxiosError.mockReturnValue(false);

        expect(
            await probeHandler?.({}, { url: 'http://example.com/movie.mkv' })
        ).toEqual({ status: 0, url: 'http://example.com/movie.mkv' });
    });

    // C361 a (Hugo, 5 Dec 2026 at 02:48): some dead channels answer « 200 »
    // only after 20.5 s, then end without a byte. The ⚠'s probe asks 25 s;
    // every other probe keeps its 10 s, and no caller gets past 30 s.
    it('waits as long as the ⚠’s probe asks, 10 s for any other, never past 30 s (C361 a)', async () => {
        const probeHandler = registeredHandlers.get('STREAM_PROBE_URL');
        axiosMock.mockImplementation((config: { url?: string }) =>
            Promise.resolve({ status: 200, headers: {}, config })
        );
        const waited = async (extra: Record<string, unknown>) => {
            axiosMock.mockClear();
            await probeHandler?.(
                {},
                { url: 'http://example.com/live/1.ts', ...extra }
            );
            return (axiosMock.mock.calls[0][0] as { timeout?: number }).timeout;
        };

        expect(await waited({})).toBe(10_000);
        expect(
            await waited({
                method: 'GET',
                detectEmptyBody: true,
                waitMs: 25_000,
            })
        ).toBe(25_000);
        expect(await waited({ waitMs: 600_000 })).toBe(30_000);
        expect(await waited({ waitMs: 5 })).toBe(1_000);
        expect(await waited({ waitMs: '25000' })).toBe(10_000);
        expect(await waited({ waitMs: Number.NaN })).toBe(10_000);
    });
});
