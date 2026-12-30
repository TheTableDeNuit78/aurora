import {
    HttpClientTestingModule,
    HttpTestingController,
} from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { TextDecoder, TextEncoder } from 'node:util';
import { signalStore, withState } from '@ngrx/signals';
import { TranslateService } from '@ngx-translate/core';
import {
    PwaXtreamDataSource,
    withContent,
    XTREAM_DATA_SOURCE,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import {
    DataService,
    DatabaseService,
    RuntimeCapabilitiesService,
    SourceActivityService,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { ERROR, XTREAM_RESPONSE } from '@iptvnator/shared/interfaces';
import { PwaService } from './pwa.service';

const credentials = {
    serverUrl: 'http://synthetic.test',
    username: 'synthetic',
    password: 'synthetic',
};
const createImportStore = () =>
    signalStore(
        withState({
            playlistId: 'p',
            currentPlaylist: {
                ...credentials,
                id: 'p',
                name: 'Synthetic',
                type: 'xtream',
            },
            portalStatus: 'active' as const,
        }),
        withContent()
    );
let ImportStore: ReturnType<typeof createImportStore>;
beforeEach(() => {
    ImportStore = createImportStore();
});

async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('PWA Xtream request cancellation', () => {
    let http: HttpTestingController;
    let source: PwaXtreamDataSource;
    let snackBar: { open: jest.Mock };
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
        localStorage.clear();
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        jest.spyOn(console, 'debug').mockImplementation(() => undefined);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(console, 'groupCollapsed').mockImplementation(
            () => undefined
        );
        jest.spyOn(console, 'groupEnd').mockImplementation(() => undefined);
        jest.spyOn(window, 'postMessage').mockImplementation(() => undefined);
        snackBar = { open: jest.fn().mockResolvedValue(null) };
        globalThis.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ reset: true }),
        });
        let operation = 0;
        TestBed.configureTestingModule({
            imports: [HttpClientTestingModule],
            providers: [
                PwaService,
                PwaXtreamDataSource,
                XtreamApiService,
                ImportStore,
                { provide: DataService, useExisting: PwaService },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useExisting: PwaXtreamDataSource,
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: false },
                },
                {
                    provide: DatabaseService,
                    useValue: {
                        createOperationId: () => `synthetic-${++operation}`,
                        cancelOperation: async () => false,
                    },
                },
                {
                    provide: XtreamPendingRestoreService,
                    useValue: {
                        getSnapshotOrThrow: () => null,
                        getOrThrow: () => null,
                    },
                },
                { provide: LazySnackBar, useValue: snackBar },
                // XtreamApiService's backup addresses read the accounts
                // through `selectSignal` (XtreamServerMirrorsService): none
                // here, so the one address of the account is used.
                {
                    provide: Store,
                    useValue: {
                        dispatch: jest.fn(),
                        selectSignal: () => signal([]),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        source = TestBed.inject(PwaXtreamDataSource);
    });

    afterEach(() => {
        http.verify();
        globalThis.fetch = originalFetch;
        localStorage.clear();
        jest.restoreAllMocks();
    });

    it('unsubscribes stalled siblings on category failure, releases busy state and permits retry', async () => {
        const store = TestBed.inject(ImportStore);
        const running = store.initializeContent();
        await settle();
        http.expectOne((request) =>
            request.url.endsWith('/provider-targets')
        ).flush({ targetId: 'synthetic' });
        await settle();
        const requests = http.match((request) =>
            request.url.endsWith('/xtream')
        );
        expect(requests).toHaveLength(3);
        requests[0].flush({}, { status: 503, statusText: 'Synthetic failure' });
        await settle();
        const cancelled = requests
            .slice(1)
            .every((request) => request.cancelled);
        const busy = TestBed.inject(SourceActivityService).isBusy('p');
        // Settle the broken implementation too, so a failing assertion leaves no live requests.
        for (const request of requests.slice(1))
            if (!request.cancelled) request.flush({ payload: [] });
        await running;
        expect(cancelled).toBe(true);
        expect(busy).toBe(false);
        expect(store.contentInitBlockReason()).toBe('error');
        expect(store.isImporting()).toBe(false);

        const retry = store.retryContentInitialization();
        for (let step = 0; step < 5; step++) {
            await settle();
            for (const request of http.match((candidate) =>
                candidate.url.endsWith('/xtream')
            ))
                request.flush({ payload: [] });
        }
        await retry;
        expect(store.isContentInitialized()).toBe(true);
        expect(TestBed.inject(SourceActivityService).isBusy('p')).toBe(false);
    });

    it('settles an aborted target-registration wait without starting a late catalog request', async () => {
        const controller = new AbortController();
        let settled = false;
        const outcome = source
            .getCategories('p', credentials, 'live', {
                signal: controller.signal,
            })
            .catch((error: unknown) => {
                settled = true;
                return error;
            });
        await settle();
        const registration = http.expectOne((request) =>
            request.url.endsWith('/provider-targets')
        );
        controller.abort();
        await settle();
        const settledBeforeRegistration = settled;
        registration.flush({ targetId: 'synthetic' });
        await settle();
        const late = http.match((request) => request.url.endsWith('/xtream'));
        for (const request of late) request.flush({ payload: [] });
        await expect(outcome).resolves.toMatchObject({ name: 'AbortError' });
        expect(settledBeforeRegistration).toBe(true);
        expect(late).toHaveLength(0);
        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it.each([
        ['get_live_categories', false, false],
        ['get_vod_streams', true, false],
        ['get_vod_streams', false, true],
    ])(
        'preserves malformed-response handling for %s (suppressed=%s)',
        async (action, suppressErrorLog, publish) => {
            const result = TestBed.inject(PwaService).forwardXtreamRequest({
                url: credentials.serverUrl,
                params: { action },
                suppressErrorLog,
                macAddress: 'synthetic-mac',
                userAgent: ' Synthetic agent ',
            });
            await settle();
            http.expectOne((request) =>
                request.url.endsWith('/provider-targets')
            ).flush({ targetId: 'synthetic' });
            await settle();
            const request = http.expectOne((candidate) =>
                candidate.url.endsWith('/xtream')
            );
            expect(request.request.headers.get('Cookie')).toBe(
                'mac=synthetic-mac'
            );
            expect(request.request.params.get('userAgent')).toBe(
                'Synthetic agent'
            );
            request.flush({
                status: 502,
                message: 'Synthetic invalid response',
            });
            await expect(result).resolves.toMatchObject({
                type: ERROR,
                status: 502,
            });
            expect(window.postMessage).toHaveBeenCalledTimes(publish ? 1 : 0);
            expect(snackBar.open).not.toHaveBeenCalled();
        }
    );

    it('retains the server size-limit code in the Xtream error envelope', async () => {
        const result = TestBed.inject(PwaService).forwardXtreamRequest({
            url: credentials.serverUrl,
            params: { action: 'get_vod_streams' },
        });
        await settle();
        http.expectOne((request) =>
            request.url.endsWith('/provider-targets')
        ).flush({ targetId: 'synthetic' });
        await settle();
        const error = {
            code: 'PROVIDER_RESPONSE_TOO_LARGE',
            status: 413,
            message: 'Provider response exceeds the configured size limit',
        };
        http.expectOne((request) => request.url.endsWith('/xtream')).flush(
            error
        );

        await expect(result).resolves.toEqual({ type: ERROR, ...error });
    });

    it.each([
        [{ status: 502 }, 'PORTALS.REQUEST_ERRORS.XTREAM_CONNECTION'],
        [
            { message: 'Synthetic provider failure' },
            'Synthetic provider failure',
        ],
        [
            { message: '[object Object]', error: 'Synthetic nested failure' },
            'Synthetic nested failure',
        ],
        [
            {
                message: '[object Object]',
                error: { message: 'Synthetic nested failure' },
            },
            'Synthetic nested failure',
        ],
        [
            { message: '[object Object]', error: { message: 42 } },
            'PORTALS.REQUEST_ERRORS.XTREAM_CONNECTION',
        ],
        [{ statusText: 'Synthetic unavailable' }, 'Synthetic unavailable'],
    ])(
        'retains readable provider error text for %j',
        async (response, message) => {
            const result = TestBed.inject(PwaService).forwardXtreamRequest({
                url: credentials.serverUrl,
                params: { action: 'get_vod_streams' },
            });
            await settle();
            http.expectOne((request) =>
                request.url.endsWith('/provider-targets')
            ).flush({ targetId: 'synthetic' });
            await settle();
            http.expectOne((request) => request.url.endsWith('/xtream')).flush(
                response
            );
            await expect(result).resolves.toMatchObject({
                type: ERROR,
                message,
            });
            expect(window.postMessage).toHaveBeenCalledWith(
                expect.objectContaining({ type: ERROR, message })
            );
        }
    );

    it('shows foreground transport errors and allows a failed registration to be retried', async () => {
        const service = TestBed.inject(PwaService);
        const payload = {
            url: credentials.serverUrl,
            params: { action: 'get_vod_streams' },
        };
        const failed = service.forwardXtreamRequest(payload);
        await settle();
        http.expectOne((request) =>
            request.url.endsWith('/provider-targets')
        ).flush({}, { status: 503, statusText: 'Synthetic failure' });
        await expect(failed).resolves.toMatchObject({
            type: ERROR,
            status: 503,
        });
        expect(snackBar.open).toHaveBeenCalledTimes(1);
        const retry = service.forwardXtreamRequest(payload);
        await settle();
        http.expectOne((request) =>
            request.url.endsWith('/provider-targets')
        ).flush({ targetId: 'synthetic' });
        await settle();
        http.expectOne((request) => request.url.endsWith('/xtream')).flush({
            payload: [],
        });
        await expect(retry).resolves.toMatchObject({ payload: [] });
        // A list is its caller's alone: the window would copy it whole.
        expect(window.postMessage).not.toHaveBeenCalled();
    });

    it('recovers a missing backend registration before importing categories', async () => {
        const result = source
            .getCategories('p', credentials, 'live')
            .catch((error: unknown) => error);
        await settle();
        http.expectOne((request) =>
            request.url.endsWith('/provider-targets')
        ).flush({ targetId: 'old' });
        await settle();
        http.expectOne((request) => request.url.endsWith('/xtream')).flush(
            { code: 'PROVIDER_TARGET_NOT_FOUND' },
            { status: 404, statusText: 'Not Found' }
        );
        await settle();
        http.expectOne((request) =>
            request.url.endsWith('/provider-targets')
        ).flush({ targetId: 'new' });
        await settle();
        const retry = http.expectOne((request) =>
            request.url.endsWith('/xtream')
        );
        expect(retry.request.params.get('targetId')).toBe('new');
        retry.flush({
            payload: [{ category_id: '1', category_name: 'Synthetic' }],
        });
        await expect(result).resolves.toHaveLength(1);
        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('cancels a registration recovery wait without cancelling its independent reader', async () => {
        const controller = new AbortController();
        let settled = false;
        const importing = source
            .getCategories('p', credentials, 'live', {
                signal: controller.signal,
            })
            .catch((error: unknown) => {
                settled = true;
                return error;
            });
        await settle();
        http.expectOne((request) =>
            request.url.endsWith('/provider-targets')
        ).flush({ targetId: 'old' });
        await settle();
        http.expectOne((request) => request.url.endsWith('/xtream')).flush(
            { code: 'PROVIDER_TARGET_NOT_FOUND' },
            { status: 404, statusText: 'Not Found' }
        );
        await settle();
        const registration = http.expectOne((request) =>
            request.url.endsWith('/provider-targets')
        );
        const independent = source.getCategories('p', credentials, 'vod');
        await settle();
        controller.abort();
        await settle();
        expect(settled).toBe(true);
        registration.flush({ targetId: 'new' });
        await settle();
        const remaining = http.match((request) =>
            request.url.endsWith('/xtream')
        );
        expect(remaining).toHaveLength(1);
        expect(remaining[0].request.params.get('action')).toBe(
            'get_vod_categories'
        );
        remaining[0].flush({ payload: [] });
        await expect(importing).resolves.toMatchObject({ name: 'AbortError' });
        await expect(independent).resolves.toEqual([]);
        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('does not abort an independent request sharing the provider-target registration', async () => {
        const controller = new AbortController();
        const importing = source
            .getCategories('p', credentials, 'live', {
                signal: controller.signal,
            })
            .catch((error: unknown) => error);
        const independent = source.getCategories('p', credentials, 'vod');
        await settle();
        http.expectOne((request) =>
            request.url.endsWith('/provider-targets')
        ).flush({ targetId: 'synthetic' });
        await settle();
        const owned = http.expectOne(
            (request) => request.params.get('action') === 'get_live_categories'
        );
        const reader = http.expectOne(
            (request) => request.params.get('action') === 'get_vod_categories'
        );
        controller.abort();
        await settle();
        const ownedCancelled = owned.cancelled;
        if (!owned.cancelled) owned.flush({ payload: [] });
        reader.flush({
            payload: [{ category_id: '1', category_name: 'Synthetic' }],
        });
        await expect(importing).resolves.toMatchObject({ name: 'AbortError' });
        await expect(independent).resolves.toHaveLength(1);
        expect(ownedCancelled).toBe(true);
    });

    /** 4.13: there, the app's own server answers, and the page reads as it comes. */
    describe('a whole list, in the phone app', () => {
        const PIECE = 16 * 1024;
        const FILMS = Array.from({ length: 20_000 }, (_, id) => ({
            stream_id: id,
            name: `L'été « ${id} »`,
        }));
        const LIST = JSON.stringify({
            action: 'get_vod_streams',
            payload: FILMS,
        });
        const decoder = Object.getOwnPropertyDescriptor(
            globalThis,
            'TextDecoder'
        );

        beforeEach(() => {
            Object.assign(globalThis, { AuroraPhone: { tell: jest.fn() } });
            Object.defineProperty(globalThis, 'TextDecoder', {
                configurable: true,
                value: TextDecoder,
            });
        });
        afterEach(() => {
            Reflect.deleteProperty(globalThis, 'AuroraPhone');
            if (decoder)
                Object.defineProperty(globalThis, 'TextDecoder', decoder);
            else Reflect.deleteProperty(globalThis, 'TextDecoder');
        });

        /** The app's server: `text`, a piece at a time. */
        function serve(
            text: string,
            {
                status = 200,
                size = PIECE,
                before = (_at: number): void => undefined,
            } = {}
        ) {
            const bytes = new TextEncoder().encode(text);
            const served = {
                url: '',
                at: 0,
                all: bytes.length,
                signal: undefined as AbortSignal | undefined,
            };
            globalThis.fetch = jest.fn(async (url, init) => {
                served.url = String(url);
                served.signal = init?.signal ?? undefined;
                const read = async () => {
                    before(served.at);
                    if (served.signal?.aborted) throw served.signal.reason;
                    const value = bytes.subarray(served.at, served.at + size);
                    served.at += value.length;
                    return value.length
                        ? { done: false, value }
                        : { done: true };
                };
                return {
                    ok: status < 400,
                    status,
                    text: async () => text,
                    body: {
                        getReader: () => ({
                            read,
                            cancel: async () => undefined,
                        }),
                    },
                } as unknown as Response;
            });
            return served;
        }

        async function register(targetId = 'synthetic') {
            await settle();
            for (const request of http.match((candidate) =>
                candidate.url.endsWith('/provider-targets')
            ))
                request.flush({ targetId });
            await settle();
        }

        /** What was asked, held: awaiting this function does not await it. */
        async function ask(stop?: AbortSignal) {
            const asked = TestBed.inject(PwaService)
                .forwardXtreamRequest(
                    {
                        url: credentials.serverUrl,
                        params: { action: 'get_vod_streams' },
                    },
                    stop
                )
                .catch((error: unknown) => error);
            await register();
            return { asked };
        }

        it('gives every row, and never parses a long text at one go', async () => {
            const served = serve(LIST);
            const parse = jest.spyOn(JSON, 'parse');
            const { asked } = await ask();
            expect(await asked).toEqual({
                type: XTREAM_RESPONSE,
                action: 'get_vod_streams',
                payload: FILMS,
            });
            const lengths = parse.mock.calls.map(([text]) => text.length);
            expect(served.all).toBeGreaterThan(40 * PIECE);
            expect(Math.max(...lengths)).toBeLessThan(2 * PIECE);
            expect(served.url).toMatch(
                /\/xtream\?targetId=synthetic&action=get_vod_streams$/
            );
        });

        it('says of anything but a list what a browser says', async () => {
            const refusals = [
                { message: 'Synthetic provider failure', status: 502 },
                { message: 'é'.repeat(3000), status: 413, code: 'TOO_LARGE' },
                { action: 'get_vod_streams', payload: null },
                {
                    action: 'get_vod_streams',
                    payload: { user_info: { auth: 0, message: 'Été' } },
                },
            ];
            const inTheApp: unknown[] = [];
            for (const refusal of refusals) {
                serve(JSON.stringify(refusal), { size: 7 });
                inTheApp.push(await (await ask()).asked);
            }
            Reflect.deleteProperty(globalThis, 'AuroraPhone');
            for (const [index, refusal] of refusals.entries()) {
                const { asked } = await ask();
                http.expectOne((request) =>
                    request.url.endsWith('/xtream')
                ).flush(refusal);
                expect(inTheApp[index]).toEqual(await asked);
            }
        });

        it('never gives half a list for a whole one', async () => {
            const lost = (at: number) => {
                if (at > 5 * PIECE) throw new TypeError('network error');
            };
            for (const cut of [
                () => serve(LIST, { before: lost }),
                () => serve(LIST.slice(0, LIST.length / 2)),
            ]) {
                cut();
                const answer = await (await ask()).asked;
                expect(answer).toMatchObject({ type: ERROR, status: 0 });
                expect(answer).not.toHaveProperty('payload');
            }
            expect(snackBar.open).toHaveBeenCalled();
        });

        it('stops the download once nobody waits for it', async () => {
            const stop = new AbortController();
            const served = serve(LIST, {
                before: (at) => {
                    if (at > 5 * PIECE) stop.abort();
                },
            });
            const { asked } = await ask(stop.signal);
            expect(await asked).toMatchObject({ name: 'AbortError' });
            await settle();
            expect(served.signal?.aborted).toBe(true);
            expect(served.at).toBeLessThan(7 * PIECE);
            expect(snackBar.open).not.toHaveBeenCalled();
        });

        it('asks again where the server forgot the address', async () => {
            serve('{"code":"PROVIDER_TARGET_NOT_FOUND"}', { status: 404 });
            const { asked } = await ask();
            const served = serve('{"action":null,"payload":[]}');
            await register('new');
            expect(await asked).toMatchObject({ payload: [] });
            expect(served.url).toContain('targetId=new');
        });

        it.each([false, true])(
            'lets the screen move between two pieces (hidden: %s)',
            async (hidden) => {
                jest.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
                let clock = 0;
                jest.spyOn(performance, 'now').mockImplementation(() => clock);
                const parse = JSON.parse;
                jest.spyOn(JSON, 'parse').mockImplementation((text) => {
                    clock += 5;
                    return parse(text);
                });
                let turns = 0;
                const served = serve(LIST, {
                    before: (at) => {
                        if (at === 0)
                            setTimeout(function turn() {
                                turns++;
                                if (served.at < served.all) setTimeout(turn);
                            });
                    },
                });
                const { asked } = await ask();
                expect(await asked).toMatchObject({ type: XTREAM_RESPONSE });
                if (hidden) expect(turns).toBeLessThan(3);
                else expect(turns).toBeGreaterThan(15);
            }
        );
    });
});
