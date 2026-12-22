import {
    assertSourceRequestAllowed,
    sourceAuthorization,
    verifySourceInstance,
} from '@iptvnator/services/source-sync/authorization';
import {
    HttpErrorResponse,
    HttpHeaders,
    HttpRequest,
    HttpResponse,
} from '@angular/common/http';
import {
    firstValueFrom,
    map,
    Observable,
    of,
    Subject,
    throwError,
    timer,
} from 'rxjs';
import {
    invalidateSourceVerification,
    prepareSourceConnection,
    tokenKey,
} from '@iptvnator/services/source-sync/connection';
import { sourceAuthInterceptor } from './source-sync.providers';
import {
    ensureSourceProxy,
    PC_FIRST_LOOK_MS,
    PC_NEXT_LOOK_MS,
} from './source-proxy';
import { isPcNoAnswer } from './request-failure-toast';
import { requestSourceServer } from '@iptvnator/services/source-sync';

describe('selected source-server proxy recovery', () => {
    const originalElectron = window.electron;
    const originalFetch = globalThis.fetch;
    const connection = { apiUrl: 'https://nas.test/api', instanceId: 'nas' };
    const url = `${connection.apiUrl}/xtream`;
    const instance = {
        service: 'iptvnator',
        apiVersion: 1,
        storage: 'server',
        instanceId: 'nas',
        capabilities: ['sources-v1'],
    };
    beforeEach(async () => {
        Reflect.deleteProperty(window, 'electron');
        localStorage.setItem(
            'iptvnator:source-server',
            JSON.stringify(connection)
        );
        sessionStorage.setItem(tokenKey(connection), 'nas-secret');
        await prepareSourceConnection();
        verifySourceInstance(instance);
    });
    afterEach(async () => {
        localStorage.clear();
        sessionStorage.clear();
        await prepareSourceConnection();
        window.electron = originalElectron;
        globalThis.fetch = originalFetch;
    });

    it.each([0, 502, 503, 504])(
        'revokes authorization after HTTP proxy status %s and probes anonymously before retrying',
        async (status) => {
            const request = new HttpRequest('POST', url, {
                providerPassword: 'private',
            });
            const next = jest.fn((_request: HttpRequest<unknown>) =>
                throwError(
                    () =>
                        new HttpErrorResponse({
                            status,
                            headers: new HttpHeaders({
                                'content-type': 'text/html',
                            }),
                        })
                )
            );
            await expect(
                firstValueFrom(sourceAuthInterceptor(request, next))
            ).rejects.toBeInstanceOf(HttpErrorResponse);
            expect(next.mock.calls[0][0].headers.get('Authorization')).toBe(
                'Bearer nas-secret'
            );
            expect(sourceAuthorization(url)).toEqual({});
            globalThis.fetch = jest.fn().mockResolvedValue({
                ok: true,
                json: async () => ({
                    ...instance,
                    instanceId: 'replacement',
                }),
            });
            next.mockClear();
            await expect(
                firstValueFrom(sourceAuthInterceptor(request, next))
            ).rejects.toThrow('SOURCE_SYNC.INSTANCE_CHANGED');
            expect(next).not.toHaveBeenCalled();
            expect(globalThis.fetch).toHaveBeenCalledWith(
                `${connection.apiUrl}/v1/instance`,
                expect.objectContaining({
                    redirect: 'error',
                    cache: 'no-store',
                })
            );
            expect(
                (globalThis.fetch as jest.Mock).mock.calls[0][1].headers
            ).toBeUndefined();
        }
    );

    it('resumes immediately after a successful identity probe and deduplicates concurrent retries', async () => {
        invalidateSourceVerification();
        let finish!: (value: unknown) => void;
        globalThis.fetch = jest.fn(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        ) as never;
        const first = ensureSourceProxy(url);
        const second = ensureSourceProxy(url);
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        finish({ ok: true, json: async () => instance });
        await Promise.all([first, second]);
        const next = jest.fn((_request: HttpRequest<unknown>) =>
            of(new HttpResponse({ status: 200 }))
        );
        await firstValueFrom(
            sourceAuthInterceptor(new HttpRequest('GET', url), next)
        );
        expect(next.mock.calls[0][0].headers.get('Authorization')).toBe(
            'Bearer nas-secret'
        );
    });

    it('does not restore verification from an older probe after a second outage', async () => {
        invalidateSourceVerification();
        let finish!: (value: unknown) => void;
        globalThis.fetch = jest.fn(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        ) as never;
        const request = ensureSourceProxy(url);
        invalidateSourceVerification();
        finish({ ok: true, json: async () => instance });
        await expect(request).rejects.toThrow('SOURCE_SYNC.OFFLINE');
        expect(() => assertSourceRequestAllowed(url)).toThrow();
    });

    it('keeps verification for an application JSON provider failure', async () => {
        const next = () =>
            throwError(
                () =>
                    new HttpErrorResponse({
                        status: 503,
                        headers: new HttpHeaders({
                            'content-type': 'application/json',
                        }),
                    })
            );
        await expect(
            firstValueFrom(
                sourceAuthInterceptor(new HttpRequest('GET', url), next)
            )
        ).rejects.toBeInstanceOf(HttpErrorResponse);
        expect(sourceAuthorization(url)).toEqual({
            Authorization: 'Bearer nas-secret',
        });
    });

    it('probes before sending provider secrets after a direct source import fails', async () => {
        const fetchMock = jest
            .fn()
            .mockRejectedValueOnce(new TypeError('offline'))
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({ ...instance, instanceId: 'replacement' }),
            });
        globalThis.fetch = fetchMock;
        await expect(
            requestSourceServer({ operation: 'create', id: 'import' })
        ).rejects.toThrow('SOURCE_SYNC.OFFLINE');
        const next = jest.fn(() => of(new HttpResponse({ status: 200 })));
        await expect(
            firstValueFrom(
                sourceAuthInterceptor(new HttpRequest('GET', url), next)
            )
        ).rejects.toThrow('SOURCE_SYNC.INSTANCE_CHANGED');
        expect(next).not.toHaveBeenCalled();
        expect(fetchMock.mock.calls[1][0]).toBe(
            `${connection.apiUrl}/v1/instance`
        );
        expect(fetchMock.mock.calls[1][1].headers).toBeUndefined();
    });

    // 3R-TEL-PC-INJOIGNABLE-QUESTION-F4 (Hugo, 10 Dec 2026 at 15:45: « Je
    // n'ai pas vu le bandeau en bas de mon écran »): the PC gone, a film's
    // 2nd request failed at its check with `fetch`'s « Failed to fetch », no
    // status: the phone's toast said « Échec de la requête Xtream : Failed to
    // fetch » in place of « Ton PC ne répond pas ».
    it.each([
        ['no connection', new TypeError('Failed to fetch')],
        [
            'no answer within its 5 s',
            new DOMException('signal timed out', 'TimeoutError'),
        ],
    ])(
        'a check the PC did not answer (%s) fails the request as no answer would: status 0',
        async (_what, failure) => {
            invalidateSourceVerification();
            globalThis.fetch = jest.fn().mockRejectedValue(failure);
            const next = jest.fn(() => of(new HttpResponse({ status: 200 })));

            const error = await firstValueFrom(
                sourceAuthInterceptor(new HttpRequest('GET', url), next)
            ).catch((rejected: unknown) => rejected);

            expect(error).toBeInstanceOf(HttpErrorResponse);
            // What Angular's own backend says of a request with no answer
            // (its statusText, Angular's default for status 0).
            expect(error).toMatchObject({
                status: 0,
                statusText: 'Unknown Error',
                url,
                error: failure,
            });
            expect(next).not.toHaveBeenCalled();
            expect(() => assertSourceRequestAllowed(url)).toThrow();
        }
    );

    it('a check the PC answered keeps its own failure', async () => {
        invalidateSourceVerification();
        globalThis.fetch = jest.fn().mockResolvedValue({ ok: false });

        const error = await firstValueFrom(
            sourceAuthInterceptor(new HttpRequest('GET', url), jest.fn())
        ).catch((rejected: unknown) => rejected);

        expect(error).not.toBeInstanceOf(HttpErrorResponse);
        expect(error).toEqual(new Error('SOURCE_SYNC.OFFLINE'));
        // 3R-TEL-BANDEAU-STALKER-PC-MUET-F4: the PC answered — no mark of the
        // silent PC; its toast says the PC by the key itself
        // (3R-TEL-BANDEAU-SOURCE-OFFLINE-CLE-F4, `request-failure-toast.ts`).
        expect(isPcNoAnswer(error)).toBe(false);
    });

    it('a failed request keeps its own answer, its status too', async () => {
        const failure = new HttpErrorResponse({ status: 0, url });
        const next = () => throwError(() => failure);

        await expect(
            firstValueFrom(
                sourceAuthInterceptor(new HttpRequest('GET', url), next)
            )
        ).rejects.toBe(failure);
    });

    it('the Stalker path keeps fetch’s own error from a check the PC did not answer', async () => {
        invalidateSourceVerification();
        const failure = new TypeError('Failed to fetch');
        globalThis.fetch = jest.fn().mockRejectedValue(failure);

        await expect(ensureSourceProxy(url)).rejects.toBe(failure);
        // 3R-TEL-BANDEAU-STALKER-PC-MUET-F4: marked for its toast, its text
        // unchanged (the Stalker discovery and the sources' health read it).
        expect(isPcNoAnswer(failure)).toBe(true);
        expect(failure.message).toBe('Failed to fetch');
    });

    it('a check that failed with no error object keeps what it failed with', async () => {
        invalidateSourceVerification();
        globalThis.fetch = jest.fn().mockRejectedValue('offline');

        await expect(ensureSourceProxy(url)).rejects.toBe('offline');
    });

    // 3R-TEL-BANDEAU-PC-QUITTE-FICHE-OUVERTE-F5 (Hugo, 10 Dec 2026 at 19:31:
    // no « Ton PC ne répond pas », the summary loading with no end): Aurora
    // quit, the PC's firewall drops the phone's packets — a request already
    // verified waited minutes.
    describe('a request the PC leaves without an answer', () => {
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        /** A request whose answer never comes; tells when it is cancelled. */
        function silentRequest() {
            const state = { cancelled: false };
            const next = jest.fn(
                () =>
                    new Observable<never>(() => () => {
                        state.cancelled = true;
                    })
            );
            return { next, state };
        }

        it.each([
            ['no connection', new TypeError('Failed to fetch')],
            [
                'no answer within its 5 s',
                new DOMException('signal timed out', 'TimeoutError'),
            ],
        ])(
            'still unanswered after 2 s, the PC silent too (%s): fails as no answer would (status 0), its wait cancelled',
            async (_what, failure) => {
                globalThis.fetch = jest.fn().mockRejectedValue(failure);
                const { next, state } = silentRequest();
                let error: unknown;
                sourceAuthInterceptor(
                    new HttpRequest('GET', url),
                    next
                ).subscribe({ error: (rejected) => (error = rejected) });
                await jest.advanceTimersByTimeAsync(PC_FIRST_LOOK_MS - 1);
                expect(globalThis.fetch).not.toHaveBeenCalled();

                await jest.advanceTimersByTimeAsync(1);

                expect(globalThis.fetch).toHaveBeenCalledTimes(1);
                expect(globalThis.fetch).toHaveBeenCalledWith(
                    `${connection.apiUrl}/v1/instance`,
                    {
                        redirect: 'error',
                        cache: 'no-store',
                        signal: expect.any(AbortSignal),
                    }
                );
                expect(error).toBeInstanceOf(HttpErrorResponse);
                expect(error).toMatchObject({
                    status: 0,
                    statusText: 'Unknown Error',
                    url,
                    // What the logs keep of it (logger.error, the request's
                    // error event).
                    error: new Error('The PC did not answer'),
                });
                expect(state.cancelled).toBe(true);
                // As any request without an answer: checked again first.
                expect(() => assertSourceRequestAllowed(url)).toThrow();
            }
        );

        it.each([
            ['ok', { ok: true, status: 200 }],
            ['refusing', { ok: false, status: 401 }],
        ])(
            'the PC answering (%s), a long download keeps waiting, looked at every 10 s, and its answer passes',
            async (_what, answer) => {
                globalThis.fetch = jest.fn().mockResolvedValue(answer);
                const response = new Subject<HttpResponse<string>>();
                const next = jest.fn(() => response);
                const events: unknown[] = [];
                let failed = false;
                sourceAuthInterceptor(
                    new HttpRequest('GET', url),
                    next
                ).subscribe({
                    next: (event) => events.push(event),
                    error: () => (failed = true),
                });

                await jest.advanceTimersByTimeAsync(PC_FIRST_LOOK_MS);
                expect(globalThis.fetch).toHaveBeenCalledTimes(1);
                await jest.advanceTimersByTimeAsync(PC_NEXT_LOOK_MS - 1);
                expect(globalThis.fetch).toHaveBeenCalledTimes(1);
                await jest.advanceTimersByTimeAsync(1);
                expect(globalThis.fetch).toHaveBeenCalledTimes(2);
                expect(failed).toBe(false);

                const done = new HttpResponse({ status: 200, body: '{}' });
                response.next(done);
                response.complete();
                await jest.advanceTimersByTimeAsync(10 * PC_NEXT_LOOK_MS);

                expect(events).toEqual([done]);
                expect(failed).toBe(false);
                expect(globalThis.fetch).toHaveBeenCalledTimes(2);
                expect(sourceAuthorization(url)).toEqual({
                    Authorization: 'Bearer nas-secret',
                });
            }
        );

        it('the server forgotten while a request waits (Settings): nothing to ask, the request keeps waiting', async () => {
            globalThis.fetch = jest.fn();
            const { next, state } = silentRequest();
            let failed = false;
            sourceAuthInterceptor(new HttpRequest('GET', url), next).subscribe({
                error: () => (failed = true),
            });
            await jest.advanceTimersByTimeAsync(0);
            expect(next).toHaveBeenCalledTimes(1);
            localStorage.removeItem('iptvnator:source-server');
            await prepareSourceConnection();

            await jest.advanceTimersByTimeAsync(PC_FIRST_LOOK_MS);

            expect(globalThis.fetch).not.toHaveBeenCalled();
            expect(failed).toBe(false);
            expect(state.cancelled).toBe(false);
        });

        it('the server forgotten for one look, then paired again: the next look still asks, and a silent PC still fails the request', async () => {
            globalThis.fetch = jest
                .fn()
                .mockRejectedValue(new TypeError('Failed to fetch'));
            const { next, state } = silentRequest();
            let error: unknown;
            sourceAuthInterceptor(new HttpRequest('GET', url), next).subscribe({
                error: (rejected) => (error = rejected),
            });
            await jest.advanceTimersByTimeAsync(0);
            localStorage.removeItem('iptvnator:source-server');
            await prepareSourceConnection();
            await jest.advanceTimersByTimeAsync(PC_FIRST_LOOK_MS);
            expect(globalThis.fetch).not.toHaveBeenCalled();
            expect(error).toBeUndefined();

            localStorage.setItem(
                'iptvnator:source-server',
                JSON.stringify(connection)
            );
            await prepareSourceConnection();
            await jest.advanceTimersByTimeAsync(PC_NEXT_LOOK_MS);

            expect(globalThis.fetch).toHaveBeenCalledTimes(1);
            expect(error).toBeInstanceOf(HttpErrorResponse);
            expect(error).toMatchObject({ status: 0, url });
            expect(state.cancelled).toBe(true);
        });

        it('answered within 2 s, it never asks the PC', async () => {
            globalThis.fetch = jest.fn();
            const done = new HttpResponse({ status: 200 });
            const next = jest.fn(() =>
                timer(PC_FIRST_LOOK_MS - 1).pipe(map(() => done))
            );
            const events: unknown[] = [];
            sourceAuthInterceptor(new HttpRequest('GET', url), next).subscribe(
                (event) => events.push(event)
            );

            await jest.advanceTimersByTimeAsync(10 * PC_NEXT_LOOK_MS);

            expect(events).toEqual([done]);
            expect(globalThis.fetch).not.toHaveBeenCalled();
        });

        it('requests waiting together share one look, and all fail with it', async () => {
            let silent!: (failure: unknown) => void;
            globalThis.fetch = jest.fn(
                () =>
                    new Promise((_resolve, reject) => {
                        silent = reject;
                    })
            ) as never;
            const errors: unknown[] = [];
            for (const path of ['/xtream', '/provider-targets']) {
                const { next } = silentRequest();
                sourceAuthInterceptor(
                    new HttpRequest('GET', `${connection.apiUrl}${path}`),
                    next
                ).subscribe({ error: (error) => errors.push(error) });
            }

            await jest.advanceTimersByTimeAsync(PC_FIRST_LOOK_MS);
            expect(globalThis.fetch).toHaveBeenCalledTimes(1);
            silent(new DOMException('signal timed out', 'TimeoutError'));
            await jest.advanceTimersByTimeAsync(0);

            expect(errors).toHaveLength(2);
            for (const error of errors)
                expect(error).toMatchObject({ status: 0 });
        });
    });
});
