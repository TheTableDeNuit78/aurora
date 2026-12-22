import {
    sourceAuthorization,
    verifySourceInstance,
} from '@iptvnator/services/source-sync/authorization';
import {
    HttpClientTestingModule,
    HttpTestingController,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { NavigationError, Router } from '@angular/router';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { SwUpdate } from '@angular/service-worker';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { config as rxjsConfig, Subject } from 'rxjs';
import {
    buildHostConnectivityFastFailMessage,
    CONNECTIVITY_GUARD_RESET,
    PLAYLIST_PARSE_BY_URL,
    PLAYLIST_UPDATE,
    type Playlist,
    STALKER_REQUEST,
    XTREAM_REQUEST,
} from '@iptvnator/shared/interfaces';
import {
    getStalkerRequestErrorStatus,
    isStalkerProbeTimeout,
} from '@iptvnator/portal/stalker/data-access';
import {
    clearServerAccessToken,
    ServerStorageStatusService,
    writeServerAccessToken,
} from '@iptvnator/services';
import { PwaService } from './pwa.service';
import { isPcNoAnswer } from './request-failure-toast';
import {
    prepareSourceConnection,
    tokenKey,
} from '@iptvnator/services/source-sync/connection';

describe('PwaService', () => {
    let http: HttpTestingController;
    let navigation: Subject<unknown>;
    let routerGone: boolean;
    let service: PwaService;
    let versionUpdates: Subject<void>;

    beforeEach(() => {
        versionUpdates = new Subject<void>();
        navigation = new Subject<unknown>();
        routerGone = false;
        jest.spyOn(console, 'log').mockImplementation(() => undefined);

        TestBed.configureTestingModule({
            imports: [HttpClientTestingModule],
            providers: [
                PwaService,
                {
                    provide: Router,
                    useValue: {
                        get events() {
                            if (routerGone) throw new Error('No router');
                            return navigation;
                        },
                    },
                },
                {
                    provide: LazySnackBar,
                    useValue: {
                        open: jest.fn().mockResolvedValue(null),
                    },
                },
                {
                    provide: Store,
                    useValue: {
                        dispatch: jest.fn(),
                    },
                },
                {
                    provide: SwUpdate,
                    useValue: {
                        versionUpdates,
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: jest.fn((key: string) => key),
                    },
                },
            ],
        });

        http = TestBed.inject(HttpTestingController);
        service = TestBed.inject(PwaService);
    });

    afterEach(() => {
        http.verify();
        jest.restoreAllMocks();
    });

    // 3R-TEL-PC-INJOIGNABLE-QUESTION-F4 (Hugo, 10 Dec 2026 at 15:45: « Je
    // n'ai pas vu le bandeau en bas de mon écran »).
    it('watches, from its creation, for a screen the PC no longer serves', async () => {
        await service.pcUnreachable;
        navigation.next(
            new NavigationError(
                1,
                '/workspace/xtreams/acc-1/vod/201/502',
                new TypeError(
                    'Failed to fetch dynamically imported module: http://192.168.1.20:4333/chunk-V66WPMC7.js'
                )
            )
        );
        await new Promise((resolve) => setTimeout(resolve));

        expect(TestBed.inject(LazySnackBar).open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PC_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );
    });

    it('a watch that could not start throws nothing', async () => {
        await service.pcUnreachable;
        routerGone = true;
        const other = TestBed.runInInjectionContext(() => new PwaService());

        await expect(other.pcUnreachable).resolves.toBeUndefined();
    });

    // 3B-BIENVENUE-MAQUETTE: the PWA server has no light route for a list
    // (`/parse` downloads and parses it all): no check while typed, and no
    // request at all (`http.verify()` above).
    it('has no list check while the address is typed', async () => {
        await expect(
            service.probePlaylistUrl('http://list.example/tv.m3u')
        ).resolves.toBeNull();
    });

    it.each([undefined, 'Captured agent'])(
        'binds a delayed refresh result to its requested URL and User-Agent (%s)',
        async (userAgent) => {
            const response = new Subject<Playlist>();
            jest.spyOn(service, 'getPlaylistFromUrl').mockReturnValue(response);
            const payload = {
                id: 'shared',
                url: 'https://old.test/list',
                userAgent,
            };
            const refreshing = service.refreshPlaylist(payload);
            payload.url = 'https://changed.test/list';
            response.next({
                _id: 'parsed',
                playlist: { items: [] },
            } as unknown as Playlist);
            response.complete();
            await refreshing;
            expect(TestBed.inject(Store).dispatch).toHaveBeenCalledWith(
                expect.objectContaining({
                    playlistId: payload.id,
                    playlist: expect.objectContaining({
                        url: 'https://old.test/list',
                        userAgent,
                    }),
                })
            );
        }
    );

    it('passes explicit connection-test evidence through without a playback response', async () => {
        const failure = {
            connectionFailure: { kind: 'connection', canTryHttp: true },
        };
        const pending = service.sendIpcEvent(XTREAM_REQUEST, {
            url: 'https://provider.example',
            userAgent:
                ' Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ',
            params: { username: 'user', password: 'pass' },
            connectionTest: true,
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        http.expectOne((req) => req.url.endsWith('/provider-targets')).flush({
            targetId: 'test-target',
        });
        await new Promise((resolve) => setTimeout(resolve));
        const request = http.expectOne((req) => req.url.endsWith('/xtream'));
        expect(request.request.params.get('connectionTest')).toBe('true');
        expect(request.request.params.get('userAgent')).toBe(
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        );
        request.flush(failure);
        expect(await pending).toEqual(failure);
        expect(TestBed.inject(LazySnackBar).open).not.toHaveBeenCalled();
    });

    it('ignores URL imports without a payload or URL instead of calling the backend', () => {
        service.sendIpcEvent(PLAYLIST_PARSE_BY_URL);
        service.sendIpcEvent(PLAYLIST_PARSE_BY_URL, {});

        expect(http.match(() => true)).toHaveLength(0);
    });

    it('ignores playlist refreshes without a payload, URL, or id instead of calling the backend', () => {
        service.sendIpcEvent(PLAYLIST_UPDATE);
        service.sendIpcEvent(PLAYLIST_UPDATE, { id: 'playlist-1' });
        service.sendIpcEvent(PLAYLIST_UPDATE, {
            url: 'https://example.test/playlist.m3u',
        });

        expect(http.match(() => true)).toHaveLength(0);
    });

    it.each([PLAYLIST_PARSE_BY_URL, PLAYLIST_UPDATE])(
        'passes the saved User-Agent through the proxy for %s',
        async (event) => {
            service.sendIpcEvent(event, {
                id: 'playlist-1',
                url: 'https://provider.example/list.m3u',
                userAgent: '  IPTVnator-Test/1.0  ',
            });
            http.expectOne((req) =>
                req.url.endsWith('/provider-targets')
            ).flush({ targetId: 'target-ua' });
            await new Promise((resolve) => setTimeout(resolve));
            const parse = http.expectOne((req) => req.url.endsWith('/parse'));
            expect(parse.request.params.get('userAgent')).toBe(
                'IPTVnator-Test/1.0'
            );
            expect(parse.request.headers.has('User-Agent')).toBe(false);
            parse.flush({ _id: 'playlist-1', userAgent: 'IPTVnator-Test/1.0' });
            expect(TestBed.inject(Store).dispatch).toHaveBeenCalledWith(
                expect.objectContaining({
                    playlist: expect.objectContaining({
                        userAgent: 'IPTVnator-Test/1.0',
                    }),
                })
            );
        }
    );

    it.each([undefined, '', '   '])(
        'omits a blank User-Agent from proxy requests: %s',
        async (userAgent) => {
            service
                .getPlaylistFromUrl(
                    'https://provider.example/list.m3u',
                    userAgent
                )
                .subscribe();
            http.expectOne((req) =>
                req.url.endsWith('/provider-targets')
            ).flush({ targetId: 'target-default' });
            await new Promise((resolve) => setTimeout(resolve));
            const parse = http.expectOne((req) => req.url.endsWith('/parse'));
            expect(parse.request.params.keys()).toEqual(['targetId']);
            expect(parse.request.headers.has('User-Agent')).toBe(false);
            parse.flush({});
        }
    );

    it('translates the too-large upload message', () => {
        expect(service.getErrorMessageByStatusCode(413)).toBe(
            'HOME.URL_UPLOAD.ERROR_413'
        );
    });

    /**
     * A URL import that failed: its toast. The /parse proxy reports
     * connection-level failures with the Node `code` in its body (#1400:
     * status-only mapping collapsed them all into the generic fetch error);
     * 3R-TEL-BANDEAU-LISTE-CODE-F4 (C481 C) says that cause in plain words,
     * never the raw code. The rethrow after the toast has no downstream error
     * observer, so RxJS's unhandled-error hook is parked for the test.
     */
    async function importFailsWith(
        body: Record<string, unknown>,
        status = 500,
        statusText = 'Internal Server Error'
    ): Promise<void> {
        const previousHandler = rxjsConfig.onUnhandledError;
        rxjsConfig.onUnhandledError = () => undefined;
        try {
            service.sendIpcEvent(PLAYLIST_PARSE_BY_URL, {
                url: 'https://provider.example/list.m3u',
            });

            await Promise.resolve();
            http.expectOne((req) =>
                req.url.endsWith('/provider-targets')
            ).flush({ targetId: 'target-1' });
            await new Promise((resolve) => setTimeout(resolve));

            http.expectOne((req) => req.url.endsWith('/parse')).flush(body, {
                status,
                statusText,
            });
            await new Promise((resolve) => setTimeout(resolve));
        } finally {
            rxjsConfig.onUnhandledError = previousHandler;
        }
    }

    it.each([
        [
            'a provider that did not answer in time',
            {
                message: 'Error, something went wrong (ETIMEDOUT)',
                status: 500,
                code: 'ETIMEDOUT',
            },
            'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
        ],
        [
            'an address whose name is not found',
            {
                message: 'Bad Gateway (ENOTFOUND)',
                status: 502,
                code: 'ENOTFOUND',
            },
            'HOME.URL_UPLOAD.ERROR_HOST_NOT_FOUND',
        ],
        [
            'another code',
            { message: 'Bad Gateway (EPROTO)', status: 502, code: 'EPROTO' },
            'HOME.URL_UPLOAD.ERROR_FETCH_FAILED',
        ],
    ])(
        'says %s in plain words on a URL import, without its code',
        async (_label, body, sentence) => {
            await importFailsWith(body, body.status);

            expect(TestBed.inject(LazySnackBar).open).toHaveBeenCalledTimes(1);
            expect(TestBed.inject(LazySnackBar).open).toHaveBeenCalledWith(
                sentence,
                'CLOSE',
                { duration: 5000 }
            );
        }
    );

    it('keeps the too-large sentence alone on a URL import', async () => {
        await importFailsWith(
            {
                message: 'Provider response is too large',
                status: 413,
                code: 'PROVIDER_RESPONSE_TOO_LARGE',
            },
            413,
            'Payload Too Large'
        );

        expect(TestBed.inject(LazySnackBar).open).toHaveBeenCalledWith(
            'HOME.URL_UPLOAD.ERROR_413',
            'CLOSE',
            { duration: 5000 }
        );
    });

    it('says the address it could not register in plain words', async () => {
        const previousHandler = rxjsConfig.onUnhandledError;
        rxjsConfig.onUnhandledError = () => undefined;
        try {
            service.sendIpcEvent(PLAYLIST_PARSE_BY_URL, {
                url: 'https://liste-introuvable.invalid/list.m3u',
            });
            await Promise.resolve();
            http.expectOne((req) =>
                req.url.endsWith('/provider-targets')
            ).flush(
                {
                    message: 'Provider URL host could not be resolved',
                    status: 400,
                },
                { status: 400, statusText: 'Bad Request' }
            );
            await new Promise((resolve) => setTimeout(resolve));
        } finally {
            rxjsConfig.onUnhandledError = previousHandler;
        }

        expect(TestBed.inject(LazySnackBar).open).toHaveBeenCalledWith(
            'HOME.URL_UPLOAD.ERROR_HOST_NOT_FOUND',
            'CLOSE',
            { duration: 5000 }
        );
    });

    it('keeps the detailed sentence on a URL import when the helper does not load', async () => {
        service.loadRequestFailureToasts = () =>
            Promise.reject(new Error('chunk not loaded'));

        await importFailsWith({
            message: 'Error, something went wrong (ETIMEDOUT)',
            status: 500,
            code: 'ETIMEDOUT',
        });

        expect(TestBed.inject(LazySnackBar).open).toHaveBeenCalledWith(
            'HOME.URL_UPLOAD.ERROR_FETCH_FAILED',
            'CLOSE',
            { duration: 5000 }
        );
    });

    it('settles a playlist refresh only once the backend has answered', async () => {
        let settled = false;
        const pending = Promise.resolve(
            service.sendIpcEvent(PLAYLIST_UPDATE, {
                id: 'playlist-1',
                url: 'https://provider.example/list.m3u',
            })
        ).then(() => {
            settled = true;
        });

        http.expectOne((req) => req.url.endsWith('/provider-targets')).flush({
            targetId: 'target-1',
        });
        await new Promise((resolve) => setTimeout(resolve));
        // The caller keeps the source busy while the parse is in flight.
        expect(settled).toBe(false);

        http.expectOne((req) => req.url.endsWith('/parse')).flush({
            _id: 'playlist-1',
        });
        await pending;
        expect(settled).toBe(true);
        expect(TestBed.inject(Store).dispatch).toHaveBeenCalled();
    });

    it('settles a failed playlist refresh after reporting it', async () => {
        const pending = service.sendIpcEvent(PLAYLIST_UPDATE, {
            id: 'playlist-1',
            url: 'https://provider.example/list.m3u',
        });

        http.expectOne((req) => req.url.endsWith('/provider-targets')).flush({
            targetId: 'target-1',
        });
        await new Promise((resolve) => setTimeout(resolve));
        http.expectOne((req) => req.url.endsWith('/parse')).flush(
            { message: 'failed', status: 500 },
            { status: 500, statusText: 'Internal Server Error' }
        );

        await expect(pending).resolves.toBeUndefined();
        expect(TestBed.inject(LazySnackBar).open).toHaveBeenCalledWith(
            expect.any(String),
            'CLOSE',
            { duration: 5000 }
        );
    });

    it.each([
        [
            'a provider out of reach',
            {
                message: 'Error, something went wrong (ENETUNREACH)',
                status: 500,
                code: 'ENETUNREACH',
            },
            'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
        ],
        [
            'an address whose name is not found',
            {
                message: 'Bad Gateway (EAI_AGAIN)',
                status: 502,
                code: 'EAI_AGAIN',
            },
            'HOME.URL_UPLOAD.ERROR_HOST_NOT_FOUND',
        ],
    ])(
        'says %s in plain words on a playlist refresh, without its code, then settles',
        async (_label, body, sentence) => {
            let settled = false;
            const pending = Promise.resolve(
                service.sendIpcEvent(PLAYLIST_UPDATE, {
                    id: 'playlist-1',
                    url: 'https://provider.example/list.m3u',
                })
            ).then(() => {
                settled = true;
            });

            await Promise.resolve();
            http.expectOne((req) =>
                req.url.endsWith('/provider-targets')
            ).flush({ targetId: 'target-1' });
            await new Promise((resolve) => setTimeout(resolve));
            http.expectOne((req) => req.url.endsWith('/parse')).flush(body, {
                status: body.status,
                statusText: 'Bad Gateway',
            });
            await pending;

            expect(settled).toBe(true);
            expect(TestBed.inject(LazySnackBar).open).toHaveBeenCalledTimes(1);
            expect(TestBed.inject(LazySnackBar).open).toHaveBeenCalledWith(
                sentence,
                'CLOSE',
                { duration: 5000 }
            );
        }
    );

    it('settles a failed playlist refresh even when the helper does not load', async () => {
        service.loadRequestFailureToasts = () =>
            Promise.reject(new Error('chunk not loaded'));
        const pending = service.sendIpcEvent(PLAYLIST_UPDATE, {
            id: 'playlist-1',
            url: 'https://provider.example/list.m3u',
        });

        http.expectOne((req) => req.url.endsWith('/provider-targets')).flush({
            targetId: 'target-1',
        });
        await new Promise((resolve) => setTimeout(resolve));
        http.expectOne((req) => req.url.endsWith('/parse')).flush(
            {
                message: 'Bad Gateway (ETIMEDOUT)',
                status: 502,
                code: 'ETIMEDOUT',
            },
            { status: 502, statusText: 'Bad Gateway' }
        );

        await expect(pending).resolves.toBeUndefined();
        expect(TestBed.inject(LazySnackBar).open).toHaveBeenCalledWith(
            expect.not.stringContaining('ETIMEDOUT'),
            'CLOSE',
            { duration: 5000 }
        );
    });

    it('surfaces the stalker proxy error envelope as an HTTP error instead of undefined', async () => {
        // The web-backend converts an upstream 404 into HTTP 200 with a
        // `{ message, status }` body and NO `payload` key. Unwrapping
        // `payload` silently returned undefined, so endpoint discovery and
        // the lazy portal repair could never classify a dead endpoint.
        // JSDOM ships no global fetch — install one for the call under test.
        const originalFetch = globalThis.fetch;
        globalThis.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ message: 'Not Found', status: 404 }),
        } as unknown as Response) as unknown as typeof fetch;

        const request = service.sendIpcEvent(STALKER_REQUEST, {
            url: 'http://portal.example/portal.php',
            macAddress: '00:1A:79:AA:BB:CC',
            params: { action: 'get_genres' },
            silent: true,
        }) as Promise<unknown>;
        const outcome = (request as Promise<unknown>).then(
            () => {
                throw new Error('expected rejection');
            },
            (error: unknown) => error
        );

        // Provider-target registration goes through HttpClient first.
        await Promise.resolve();
        const registration = http.expectOne((candidate) =>
            candidate.url.endsWith('/provider-targets')
        );
        registration.flush({ targetId: 'target-1' });

        const error = (await outcome) as Error & { status?: number };
        expect(error.message).toBe('HTTP Error 404: Not Found');
        expect(error.status).toBe(404);
        // silent flag: discovery probes expect failures — no snackbar.
        expect(TestBed.inject(LazySnackBar).open).not.toHaveBeenCalled();

        globalThis.fetch = originalFetch;
    });

    it('sends a stored server token only while server mode runs', async () => {
        writeServerAccessToken('kept-token', 'i');
        const originalFetch = globalThis.fetch;
        const fetchMock = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            statusText: 'OK',
            headers: new Headers(),
            json: async () => ({ js: [] }),
        } as unknown as Response);
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        const call = async () => {
            const outcome = (
                service.sendIpcEvent(STALKER_REQUEST, {
                    url: 'http://portal.example/portal.php',
                    macAddress: '00:1A:79:AA:BB:CC',
                    params: { action: 'get_genres' },
                    silent: true,
                }) as Promise<unknown>
            ).catch((error: unknown) => error);
            await Promise.resolve();
            for (const request of http.match((candidate) =>
                candidate.url.endsWith('/provider-targets')
            )) {
                request.flush({ targetId: 'target-1' });
            }
            await outcome;
        };

        try {
            // A token kept from another backend: server mode is not active.
            await call();
            expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty(
                'Authorization'
            );

            TestBed.inject(ServerStorageStatusService).activate(
                {
                    service: 'iptvnator',
                    apiVersion: 1,
                    instanceId: 'i',
                    storage: 'server',
                    auth: 'token',
                },
                () => undefined
            );
            await call();
            expect(fetchMock.mock.calls[1][1].headers).toMatchObject({
                Authorization: 'Bearer kept-token',
            });
        } finally {
            globalThis.fetch = originalFetch;
            clearServerAccessToken();
        }
    });

    it('asks for a new server token when the access guard refuses a Stalker call', async () => {
        const status = TestBed.inject(ServerStorageStatusService);
        status.activate(
            {
                service: 'iptvnator',
                apiVersion: 1,
                instanceId: 'i',
                storage: 'server',
                auth: 'token',
            },
            () => undefined
        );
        const originalFetch = globalThis.fetch;
        globalThis.fetch = jest.fn().mockResolvedValue({
            ok: false,
            status: 401,
            statusText: 'Unauthorized',
            headers: new Headers({
                'WWW-Authenticate': 'Bearer realm="iptvnator"',
            }),
            json: async () => ({ code: 'unauthorized' }),
        } as unknown as Response) as unknown as typeof fetch;

        const outcome = (
            service.sendIpcEvent(STALKER_REQUEST, {
                url: 'http://portal.example/portal.php',
                macAddress: '00:1A:79:AA:BB:CC',
                params: { action: 'get_genres' },
                silent: true,
            }) as Promise<unknown>
        ).catch((error: unknown) => error);
        await Promise.resolve();
        http.expectOne((candidate) =>
            candidate.url.endsWith('/provider-targets')
        ).flush({ targetId: 'target-1' });
        await outcome;

        expect(status.state()).toBe('unauthorized');
        globalThis.fetch = originalFetch;
    });

    it('sends Stalker credentials as /stalker control params, including the serial', async () => {
        // JSDOM ships no fetch; install one for the proxy call.
        const fetchMock = jest.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({ payload: { js: [] } }),
        } as unknown as Response);
        const globalWithFetch = globalThis as { fetch?: typeof fetch };
        globalWithFetch.fetch = fetchMock as unknown as typeof fetch;

        try {
            const request = service.forwardStalkerRequest({
                url: 'http://portal.example/stalker_portal/server/load.php',
                macAddress: '00:1A:79:AA:BB:CC',
                token: 'TOKEN123',
                serialNumber: 'SN1234',
                params: { type: 'itv', action: 'get_ordered_list' },
            });

            http.expectOne((req) =>
                req.url.endsWith('/provider-targets')
            ).flush({ targetId: 'target-1' });

            await expect(request).resolves.toEqual({ js: [] });

            const requestUrl = new URL(String(fetchMock.mock.calls[0][0]));
            // The proxy turns these into the portal-facing
            // Cookie/Authorization/SN headers; they must all reach it so the
            // PWA transport can match the Electron one.
            expect(requestUrl.searchParams.get('macAddress')).toBe(
                '00:1A:79:AA:BB:CC'
            );
            expect(requestUrl.searchParams.get('token')).toBe('TOKEN123');
            expect(requestUrl.searchParams.get('serialNumber')).toBe('SN1234');
            expect(requestUrl.searchParams.get('action')).toBe(
                'get_ordered_list'
            );
        } finally {
            delete globalWithFetch.fetch;
        }
    });

    it('surfaces a connectivity-guard fast-fail as a status-less connection failure', async () => {
        // The backend refuses to contact a host that stopped answering, using
        // the same HTTP 200 `{ message, status }` envelope as every other
        // provider failure. It must NOT come out of here as the test above
        // does: an `HTTP Error <code>` message or a numeric `status` both read
        // as "the endpoint answered", so endpoint discovery would keep walking
        // candidates, and a 4xx reading would fire lazy portal repair against
        // a host just declared unreachable.
        const message = buildHostConnectivityFastFailMessage(
            'portal.example:8080'
        );
        const originalFetch = globalThis.fetch;
        globalThis.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ message, status: 502 }),
        } as unknown as Response) as unknown as typeof fetch;

        const request = service.sendIpcEvent(STALKER_REQUEST, {
            url: 'http://portal.example:8080/portal.php',
            macAddress: '00:1A:79:AA:BB:CC',
            params: { action: 'get_genres' },
            silent: true,
        }) as Promise<unknown>;
        const outcome = request.then(
            () => {
                throw new Error('expected rejection');
            },
            (error: unknown) => error
        );

        await Promise.resolve();
        http.expectOne((candidate) =>
            candidate.url.endsWith('/provider-targets')
        ).flush({ targetId: 'target-1' });

        const error = (await outcome) as Error & { status?: number };
        expect(error.message).toBe(message);
        expect(error.status).toBeUndefined();
        expect(getStalkerRequestErrorStatus(error)).toBeUndefined();
        expect(isStalkerProbeTimeout(error)).toBe(false);

        globalThis.fetch = originalFetch;
    });

    it('carries the discovery guard bypass through to the /stalker proxy', async () => {
        // The Electron transport honours `skipConnectionGuard` on the payload.
        // Dropping it here let two probe timeouts open the backend's breaker
        // and fast-fail the healthy candidate discovery was looking for.
        const fetchMock = jest.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({ payload: { js: [] } }),
        } as unknown as Response);
        const globalWithFetch = globalThis as { fetch?: typeof fetch };
        globalWithFetch.fetch = fetchMock as unknown as typeof fetch;

        try {
            const request = service.forwardStalkerRequest({
                url: 'http://portal.example/portal.php',
                macAddress: '00:1A:79:AA:BB:CC',
                params: { action: 'get_genres' },
                silent: true,
                skipConnectionGuard: true,
            });

            http.expectOne((req) =>
                req.url.endsWith('/provider-targets')
            ).flush({ targetId: 'target-1' });

            await expect(request).resolves.toEqual({ js: [] });

            const requestUrl = new URL(String(fetchMock.mock.calls[0][0]));
            expect(requestUrl.searchParams.get('skipConnectionGuard')).toBe(
                'true'
            );
        } finally {
            delete globalWithFetch.fetch;
        }
    });

    it('omits the discovery guard bypass for ordinary Stalker requests', async () => {
        const fetchMock = jest.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({ payload: { js: [] } }),
        } as unknown as Response);
        const globalWithFetch = globalThis as { fetch?: typeof fetch };
        globalWithFetch.fetch = fetchMock as unknown as typeof fetch;

        try {
            const request = service.forwardStalkerRequest({
                url: 'http://portal.example/portal.php',
                macAddress: '00:1A:79:AA:BB:CC',
                params: { action: 'get_categories' },
            });

            http.expectOne((req) =>
                req.url.endsWith('/provider-targets')
            ).flush({ targetId: 'target-1' });

            await expect(request).resolves.toEqual({ js: [] });

            const requestUrl = new URL(String(fetchMock.mock.calls[0][0]));
            expect(requestUrl.searchParams.has('skipConnectionGuard')).toBe(
                false
            );
        } finally {
            delete globalWithFetch.fetch;
        }
    });

    // 3R-TEL-BANDEAU-STALKER-F4 (the 4th window, 10 Dec 2026): a Stalker
    // portal down, on the phone, said « HTTP Error 502: Bad Gateway
    // (ENOTFOUND) » — and, once the PC's guard skipped it, the portal's
    // address. Only the toast changes: the thrown error keeps its wording.
    describe('the toast of a Stalker portal down, on the phone', () => {
        const portal = 'http://portal.example:8080/portal.php';
        const noConnection = {
            message: 'Bad Gateway (ECONNREFUSED)',
            status: 502,
            code: 'ECONNREFUSED',
        };
        // provider-url-policy.ts: a name the PC cannot resolve.
        const unresolved = {
            message: 'Provider URL host could not be resolved',
            status: 400,
        };
        // Built in each test, never as the file loads (Stryker counts a call
        // made outside a test against every mutant).
        let guardSkip: { message: string; status: number };
        let originalFetch: typeof fetch;

        beforeEach(() => {
            originalFetch = globalThis.fetch;
            guardSkip = {
                message: buildHostConnectivityFastFailMessage(
                    'http://portal.example:8080'
                ),
                status: 502,
            };
        });

        afterEach(() => {
            globalThis.fetch = originalFetch;
        });

        const toast = () => TestBed.inject(LazySnackBar).open as jest.Mock;
        const translate = () =>
            TestBed.inject(TranslateService).instant as jest.Mock;

        /**
         * Stalker requests the PC answers with `body` — or, `refused`, whose
         * address it refuses to register with that body — their errors.
         */
        async function failWith(
            body: Record<string, unknown>,
            options: {
                silent?: boolean;
                requests?: number;
                refused?: boolean;
            } = {}
        ): Promise<Array<Error & { status?: number }>> {
            globalThis.fetch = jest.fn().mockResolvedValue({
                ok: true,
                json: async () => body,
            } as unknown as Response) as unknown as typeof fetch;
            const outcomes = Array.from({ length: options.requests ?? 1 }, () =>
                (
                    service.sendIpcEvent(STALKER_REQUEST, {
                        url: portal,
                        macAddress: '00:1A:79:AA:BB:CC',
                        params: { action: 'get_ordered_list' },
                        ...(options.silent ? { silent: true } : {}),
                    }) as Promise<unknown>
                ).then(
                    () => {
                        throw new Error('expected rejection');
                    },
                    (error: unknown) => error as Error & { status?: number }
                )
            );
            await Promise.resolve();
            // The portal registers once; a later request reuses it.
            for (const registration of http.match((candidate) =>
                candidate.url.endsWith('/provider-targets')
            ))
                if (options.refused)
                    registration.flush(body, {
                        status: 400,
                        statusText: 'Bad Request',
                    });
                else registration.flush({ targetId: 'target-1' });
            return Promise.all(outcomes);
        }

        it('says the provider is not answering, without the code or English, when the portal let no connection in', async () => {
            const [error] = await failWith(noConnection);

            expect(toast()).toHaveBeenCalledTimes(1);
            expect(toast()).toHaveBeenCalledWith(
                'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
                'CLOSE',
                { duration: 5000 }
            );
            expect(translate()).not.toHaveBeenCalledWith(
                'PORTALS.REQUEST_ERRORS.STALKER',
                expect.anything()
            );
            // What endpoint discovery and source health read, unchanged.
            expect(error.message).toBe(
                'HTTP Error 502: Bad Gateway (ECONNREFUSED)'
            );
            expect(error.status).toBe(502);
        });

        it('says it too for a portal name the PC cannot resolve', async () => {
            const [error] = await failWith(unresolved);

            expect(toast()).toHaveBeenCalledTimes(1);
            expect(toast()).toHaveBeenCalledWith(
                'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
                'CLOSE',
                { duration: 5000 }
            );
            expect(error.message).toBe(
                'HTTP Error 400: Provider URL host could not be resolved'
            );
            expect(error.status).toBe(400);
        });

        it('says it too when the PC cannot resolve it as the address registers, without the PC’s address', async () => {
            const [error] = await failWith(unresolved, { refused: true });

            expect(globalThis.fetch).not.toHaveBeenCalled();
            expect(toast()).toHaveBeenCalledTimes(1);
            expect(toast()).toHaveBeenCalledWith(
                'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
                'CLOSE',
                { duration: 5000 }
            );
            // Angular's own rejection, as before.
            expect(error.message).toMatch(
                /^Http failure response for .*\/provider-targets: 400 Bad Request$/
            );
            expect(error.status).toBe(400);
        });

        it('keeps the detailed toast for an address the PC refuses for another reason', async () => {
            await failWith(
                {
                    message:
                        'Provider URL points to a private or local network address',
                    status: 400,
                },
                { refused: true }
            );

            expect(toast()).toHaveBeenCalledWith(
                'PORTALS.REQUEST_ERRORS.STALKER',
                'CLOSE',
                { duration: 5000 }
            );
        });

        it('says it too once the guard skipped the portal, without its address', async () => {
            const [error] = await failWith(guardSkip);

            expect(toast()).toHaveBeenCalledTimes(1);
            expect(toast()).toHaveBeenCalledWith(
                'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
                'CLOSE',
                { duration: 5000 }
            );
            expect(error.message).toBe(guardSkip.message);
            expect(error.status).toBeUndefined();
        });

        // 3R-BANDEAU-STALKER-DELAI-F4: a portal that ran out of time is said
        // as a provider that does not answer for now — the toast only: the
        // error keeps its text (the Stalker discovery and the sources'
        // health read « timeout » in it).
        it.each([
            [
                'a timeout',
                { message: 'Bad Gateway (ETIMEDOUT)', status: 502 },
                'HTTP Error 502: Bad Gateway (ETIMEDOUT)',
            ],
            [
                'a timeout before any answer',
                { message: 'Bad Gateway (ECONNABORTED)', status: 502 },
                'HTTP Error 502: Bad Gateway (ECONNABORTED)',
            ],
        ])(
            'says the provider does not answer for %s, the error unchanged',
            async (_label, body, message) => {
                const [error] = await failWith(body);

                expect(toast()).toHaveBeenCalledTimes(1);
                expect(toast()).toHaveBeenCalledWith(
                    'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
                    'CLOSE',
                    { duration: 5000 }
                );
                expect(translate()).not.toHaveBeenCalledWith(
                    'PORTALS.REQUEST_ERRORS.STALKER',
                    expect.anything()
                );
                expect(error.message).toBe(message);
                expect(error.status).toBe(502);
            }
        );

        it.each([
            [
                'a portal that answered',
                { message: 'Not Found', status: 404 },
                'HTTP Error 404: Not Found',
                404,
            ],
        ])(
            'keeps the detailed toast for %s',
            async (_label, body, message, status) => {
                await failWith(body);

                expect(translate()).toHaveBeenCalledWith(
                    'PORTALS.REQUEST_ERRORS.STALKER',
                    { message, status }
                );
                expect(toast()).toHaveBeenCalledTimes(1);
                expect(toast()).toHaveBeenCalledWith(
                    'PORTALS.REQUEST_ERRORS.STALKER',
                    'CLOSE',
                    { duration: 5000 }
                );
            }
        );

        it('opens one toast for requests that fail together', async () => {
            toast().mockResolvedValue({
                afterDismissed: () => new Subject<void>(),
            });

            const errors = await failWith(noConnection, { requests: 2 });

            expect(errors).toHaveLength(2);
            expect(toast()).toHaveBeenCalledTimes(1);
        });

        it('still opens a toast, and keeps the error, when the helper does not load', async () => {
            service.loadRequestFailureToasts = () =>
                Promise.reject(new Error('chunk not loaded'));

            const [skipped] = await failWith(guardSkip);
            const [refused] = await failWith(noConnection);

            // The plain sentence lives in the helper (the initial-bytes
            // ratchet): without it, each failure keeps the detailed toast.
            expect(toast().mock.calls).toEqual([
                ['PORTALS.REQUEST_ERRORS.STALKER', 'CLOSE', { duration: 5000 }],
                ['PORTALS.REQUEST_ERRORS.STALKER', 'CLOSE', { duration: 5000 }],
            ]);
            expect(skipped.message).toBe(guardSkip.message);
            expect(refused.message).toBe(
                'HTTP Error 502: Bad Gateway (ECONNREFUSED)'
            );
        });

        it('stays silent for endpoint discovery', async () => {
            await failWith(noConnection, { silent: true });
            await failWith(guardSkip, { silent: true });

            expect(toast()).not.toHaveBeenCalled();
        });
    });

    it('gives up on a reset the backend never answers', async () => {
        // Every caller awaits the reset BEFORE the request it is clearing the
        // way for, and `fetch` has no timeout of its own — so a backend that
        // accepts the POST and goes quiet would leave Retry doing nothing at
        // all, which is the failure this whole change exists to stop.
        jest.useFakeTimers();
        const globalWithFetch = globalThis as { fetch?: typeof fetch };
        let capturedSignal: AbortSignal | undefined;
        globalWithFetch.fetch = jest.fn((_url: unknown, init: RequestInit) => {
            capturedSignal = init.signal ?? undefined;
            // Never settles on its own; only the abort can end this.
            return new Promise<Response>((_resolve, reject) => {
                init.signal?.addEventListener('abort', () =>
                    reject(new DOMException('Aborted', 'AbortError'))
                );
            });
        }) as unknown as typeof fetch;

        try {
            const request = service.sendIpcEvent(CONNECTIVITY_GUARD_RESET, {
                url: 'http://portal.example:8080/portal.php',
            }) as Promise<unknown>;
            let rejected: unknown;
            const outcome = request.then(
                () => 'resolved',
                (error: unknown) => {
                    rejected = error;
                    return (error as Error).name;
                }
            );

            expect(capturedSignal).toBeDefined();
            expect(capturedSignal?.aborted).toBe(false);

            jest.advanceTimersByTime(5_000);

            await expect(outcome).resolves.toBe('AbortError');
            expect(capturedSignal?.aborted).toBe(true);
            // 3R-TEL-BANDEAU-STALKER-PC-MUET-F4: the page's own time-out is
            // no silent PC — never « Ton PC ne répond pas ».
            expect(isPcNoAnswer(rejected)).toBe(false);
        } finally {
            jest.useRealTimers();
            delete globalWithFetch.fetch;
        }
    });

    it('sends the server token to the backend only, also with BACKEND_URL=/', async () => {
        writeServerAccessToken('kept-token', 'i');
        TestBed.inject(ServerStorageStatusService).activate(
            {
                service: 'iptvnator',
                apiVersion: 1,
                instanceId: 'i',
                storage: 'server',
                auth: 'token',
            },
            () => undefined
        );
        window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: '/' };
        const atRoot = TestBed.runInInjectionContext(() => new PwaService());
        delete window.__IPTVNATOR_CONFIG__;
        const originalFetch = globalThis.fetch;
        const fetchMock = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({ reset: true }),
        } as unknown as Response);
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        const reset = () =>
            atRoot.sendIpcEvent(CONNECTIVITY_GUARD_RESET, {
                url: 'http://portal.example:8080/portal.php',
            });

        try {
            await reset();
            // Not `//connectivity-guard/reset`: that is another host.
            expect(fetchMock.mock.calls[0][0]).toBe(
                '/connectivity-guard/reset'
            );
            expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
                Authorization: 'Bearer kept-token',
            });

            atRoot.corsProxyUrl = 'https://elsewhere.example';
            await reset();
            expect(fetchMock.mock.calls[1][1].headers).not.toHaveProperty(
                'Authorization'
            );
        } finally {
            globalThis.fetch = originalFetch;
            clearServerAccessToken();
        }
    });

    it.each(['network', 'gateway'])(
        'revokes the selected source identity after a raw-fetch %s outage and blocks a replacement',
        async (failure) => {
            const originalFetch = globalThis.fetch;
            const originalElectron = window.electron;
            const connection = {
                apiUrl: 'https://nas.test/api',
                instanceId: 'nas',
            };
            const instance = {
                service: 'iptvnator',
                apiVersion: 1,
                storage: 'server',
                instanceId: 'nas',
                capabilities: ['sources-v1'],
            };
            const raw = service as unknown as {
                backendFetch(url: string, init: RequestInit): Promise<Response>;
            };
            const url = `${connection.apiUrl}/stalker`;
            try {
                Reflect.deleteProperty(window, 'electron');
                localStorage.setItem(
                    'iptvnator:source-server',
                    JSON.stringify(connection)
                );
                sessionStorage.setItem(tokenKey(connection), 'nas-secret');
                await prepareSourceConnection();
                verifySourceInstance(instance);
                const fetchMock = jest.fn();
                globalThis.fetch = fetchMock;
                if (failure === 'network')
                    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
                else
                    fetchMock.mockResolvedValueOnce({
                        status: 502,
                        headers: new Headers({ 'content-type': 'text/html' }),
                    });
                await raw
                    .backendFetch(url, {
                        method: 'POST',
                        body: 'provider-secret',
                    })
                    .catch(() => undefined);
                expect(sourceAuthorization(url)).toEqual({});
                fetchMock.mockResolvedValueOnce({
                    ok: true,
                    json: async () => ({
                        ...instance,
                        instanceId: 'replacement',
                    }),
                });
                await expect(
                    raw.backendFetch(url, {
                        method: 'POST',
                        body: 'provider-secret',
                    })
                ).rejects.toThrow('SOURCE_SYNC.INSTANCE_CHANGED');
                expect(fetchMock).toHaveBeenCalledTimes(2);
                const [probeUrl, probeInit] = fetchMock.mock.calls[1];
                expect(probeUrl).toBe(`${connection.apiUrl}/v1/instance`);
                expect(probeInit.headers).toBeUndefined();
                expect(probeInit.body).toBeUndefined();
            } finally {
                localStorage.clear();
                sessionStorage.clear();
                await prepareSourceConnection();
                window.electron = originalElectron;
                globalThis.fetch = originalFetch;
            }
        }
    );

    it('reports a backend outage seen by its raw fetches', async () => {
        const status = TestBed.inject(ServerStorageStatusService);
        const activate = () =>
            status.activate(
                {
                    service: 'iptvnator',
                    apiVersion: 1,
                    instanceId: 'i',
                    storage: 'server',
                    auth: 'none',
                },
                () => undefined
            );
        const originalFetch = globalThis.fetch;
        const reset = () =>
            (
                service.sendIpcEvent(CONNECTIVITY_GUARD_RESET, {
                    url: 'http://portal.example:8080/portal.php',
                }) as Promise<unknown>
            ).catch(() => undefined);
        const answer = (code: number, contentType: string) =>
            ({
                ok: false,
                status: code,
                headers: new Headers({ 'content-type': contentType }),
                json: async () => ({}),
            }) as unknown as Response;

        try {
            activate();
            // The backend's own JSON error: it answered.
            globalThis.fetch = jest
                .fn()
                .mockResolvedValue(
                    answer(502, 'application/json')
                ) as unknown as typeof fetch;
            await reset();
            expect(status.state()).toBe('online');

            // A gateway's page in front of a backend that is down.
            globalThis.fetch = jest
                .fn()
                .mockResolvedValue(
                    answer(502, 'text/html')
                ) as unknown as typeof fetch;
            await reset();
            expect(status.state()).toBe('offline');
            expect(status.isVerified()).toBe(false);

            // No answer at all.
            activate();
            globalThis.fetch = jest
                .fn()
                .mockRejectedValue(
                    new TypeError('Failed to fetch')
                ) as unknown as typeof fetch;
            await reset();
            expect(status.state()).toBe('offline');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    it('asks the backend to forget a host when the connectivity guard is reset', async () => {
        const fetchMock = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ reset: true }),
        } as unknown as Response);
        const globalWithFetch = globalThis as { fetch?: typeof fetch };
        globalWithFetch.fetch = fetchMock as unknown as typeof fetch;

        try {
            // The breaker lives in the backend process, not the browser, so
            // the reset has to travel over HTTP. Before this it was a no-op,
            // and a PWA user's "retry" never cleared anything.
            await expect(
                service.sendIpcEvent(CONNECTIVITY_GUARD_RESET, {
                    url: 'http://portal.example:8080/portal.php',
                }) as Promise<{ reset: boolean }>
            ).resolves.toEqual({ reset: true });

            expect(fetchMock).toHaveBeenCalledTimes(1);
            const [url, init] = fetchMock.mock.calls[0];
            expect(String(url)).toContain('/connectivity-guard/reset');
            expect(init.method).toBe('POST');
            expect(JSON.parse(init.body)).toEqual({
                url: 'http://portal.example:8080/portal.php',
            });

            // Nothing to reset without a URL, and nothing sent either.
            await expect(
                service.sendIpcEvent(CONNECTIVITY_GUARD_RESET, {}) as Promise<{
                    reset: boolean;
                }>
            ).resolves.toEqual({ reset: false });
            expect(fetchMock).toHaveBeenCalledTimes(1);
        } finally {
            delete globalWithFetch.fetch;
        }
    });
});
