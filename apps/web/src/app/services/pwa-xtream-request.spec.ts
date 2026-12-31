import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { NEVER, of, throwError } from 'rxjs';
import { ERROR } from '@iptvnator/shared/interfaces';
import { PROVIDER_HTTP_ERROR_MESSAGE } from '@iptvnator/shared/interfaces/provider-http-error';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import { forwardPwaXtreamRequest } from './pwa-xtream-request';
import { ProviderTargetClient } from './provider-target-client';

/**
 * 3R-TEL-BANDEAU-PC-INJOIGNABLE-F4 (the 4th window, 10 Dec 2026): on the
 * phone, the app asks the PC that serves it; when the PC does not answer,
 * Angular's XHR backend fails with status 0 and « Http failure response for
 * <the PC's address>/xtream: 0 Unknown Error », which the toast showed as is.
 */
describe('forwardPwaXtreamRequest: the toast of a failed request', () => {
    const pcAddress = 'http://192.168.1.20:4334/api/xtream';
    const setup = (failure: HttpErrorResponse) => {
        const snackBar = { open: jest.fn().mockResolvedValue(null) };
        const translate = {
            instant: jest.fn(
                (key: string, params?: Record<string, string>) =>
                    `${key}${params ? ` ${JSON.stringify(params)}` : ''}`
            ),
        };
        const http = {
            get: jest.fn(() => throwError(() => failure)),
        } as unknown as HttpClient;
        const transport = {
            http,
            send: jest.fn(),
            proxyUrl: 'http://192.168.1.20:4334/api',
            providerTargets: new ProviderTargetClient(async () => 'target-1'),
            logger: createLogger('test'),
            translate,
            snackBar,
            errorStatus: (error: unknown) =>
                (error as { status?: number }).status,
        };
        return { transport, snackBar, translate };
    };
    const request = (action: string) => ({
        url: 'http://provider.example',
        params: { username: 'user', password: 'pass', action },
    });

    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(console, 'debug').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('says the PC is not answering, without its address, when nothing answered', async () => {
        const failure = new HttpErrorResponse({
            status: 0,
            statusText: 'Unknown Error',
            url: pcAddress,
        });
        const { transport, snackBar, translate } = setup(failure);

        const result = await forwardPwaXtreamRequest(
            transport,
            request('get_vod_info')
        );

        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PC_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );
        expect(translate.instant).not.toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.XTREAM',
            expect.anything()
        );
        // The result keeps Angular's wording, for the logs and the callers.
        expect(result).toEqual({
            type: ERROR,
            status: 0,
            message: failure.message,
        });
        expect(failure.message).toContain(pcAddress);
    });

    it('keeps the detailed toast when the PC answered with an error', async () => {
        const failure = new HttpErrorResponse({
            status: 502,
            statusText: 'Bad Gateway',
            url: pcAddress,
        });
        const { transport, snackBar } = setup(failure);

        await forwardPwaXtreamRequest(transport, request('get_vod_info'));

        expect(snackBar.open).toHaveBeenCalledWith(
            `PORTALS.REQUEST_ERRORS.XTREAM ${JSON.stringify({
                message: failure.message,
            })}`,
            'CLOSE',
            { duration: 5000 }
        );
    });

    it('says it once while its toast shows, for two requests failing together', async () => {
        const { transport, snackBar } = setup(
            new HttpErrorResponse({ status: 0, url: pcAddress })
        );
        // The toast stays on screen for the whole test.
        snackBar.open.mockResolvedValue({ afterDismissed: () => NEVER });

        await Promise.all([
            forwardPwaXtreamRequest(transport, request('get_vod_info')),
            forwardPwaXtreamRequest(transport, request('get_series_info')),
        ]);
        await forwardPwaXtreamRequest(transport, request('get_vod_info'));

        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PC_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );
    });

    it('keeps a background action off the toast', async () => {
        const { transport, snackBar } = setup(
            new HttpErrorResponse({ status: 0, url: pcAddress })
        );

        await forwardPwaXtreamRequest(transport, request('get_vod_categories'));

        expect(snackBar.open).not.toHaveBeenCalled();
    });

    // 3R-TEL-BANDEAU-SOURCE-OFFLINE-CLE-F4: the PC answered its check
    // (`source-proxy.ts`), but not as Aurora — before, « Échec de la requête
    // Xtream : SOURCE_SYNC.OFFLINE ».
    it('says the PC is not answering when its check failed, never the key', async () => {
        const failure = new Error('SOURCE_SYNC.OFFLINE');
        const { transport, snackBar, translate } = setup(
            failure as HttpErrorResponse
        );

        const result = await forwardPwaXtreamRequest(
            transport,
            request('get_vod_info')
        );

        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PC_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );
        expect(translate.instant).not.toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.XTREAM',
            expect.anything()
        );
        // The sheet reads the key from the result (`detailFailureCause`).
        expect(result).toEqual({
            type: ERROR,
            status: 500,
            message: 'SOURCE_SYNC.OFFLINE',
        });
    });

    // 3R-TEL-BANDEAU-XTREAM-NOM-INTROUVABLE-F4: the PC refuses to register an
    // address whose name it cannot resolve (provider-url-policy.ts, 400).
    it('says the provider is not answering when the PC cannot resolve its name at registration', async () => {
        const refusal = new HttpErrorResponse({
            status: 400,
            statusText: 'Bad Request',
            url: 'http://192.168.1.20:4334/api/provider-targets',
            error: {
                message: 'Provider URL host could not be resolved',
                status: 400,
            },
        });
        const { transport, snackBar, translate } = setup(refusal);
        transport.providerTargets = new ProviderTargetClient(async () => {
            throw refusal;
        });

        const result = await forwardPwaXtreamRequest(
            transport,
            request('get_vod_info')
        );

        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );
        expect(translate.instant).not.toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.XTREAM',
            expect.anything()
        );
        expect(result).toEqual({
            type: ERROR,
            status: 400,
            message: refusal.message,
        });
    });
});

/**
 * 3R-TEL-BANDEAU-XTREAM-FOURNISSEUR-COUPE-F4 (cédée à la 5, 10 Dec 2026): the
 * PC answers a provider's failure in HTTP 200 with its error body
 * (`web-backend-app.ts`, `normalizeProviderError`, `host-guard.ts`). The
 * phone said nothing in its toast where the desktop says the provider is not
 * answering.
 */
describe('forwardPwaXtreamRequest: the PC answered with a provider error', () => {
    const setup = (body: Record<string, unknown>) => {
        const snackBar = { open: jest.fn().mockResolvedValue(null) };
        const translate = {
            instant: jest.fn(
                (key: string, params?: Record<string, string>) =>
                    `${key}${params ? ` ${JSON.stringify(params)}` : ''}`
            ),
        };
        const transport = {
            http: { get: jest.fn(() => of(body)) } as unknown as HttpClient,
            send: jest.fn(),
            proxyUrl: 'http://192.168.1.20:4334/api',
            providerTargets: new ProviderTargetClient(async () => 'target-1'),
            logger: createLogger('test'),
            translate,
            snackBar,
            errorStatus: (error: unknown) =>
                (error as { status?: number }).status,
        };
        return { transport, snackBar };
    };
    const request = (action: string) => ({
        url: 'http://provider.example',
        params: { username: 'user', password: 'pass', action },
    });

    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(console, 'debug').mockImplementation(() => undefined);
        jest.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it.each([
        [
            'let no connection in',
            {
                message: 'Bad Gateway (ECONNREFUSED)',
                status: 502,
                code: 'ECONNREFUSED',
            },
        ],
        [
            'has a name the PC cannot resolve',
            { message: 'Provider URL host could not be resolved', status: 400 },
        ],
        [
            'ran out of time',
            {
                message: 'Bad Gateway (ECONNABORTED)',
                status: 502,
                code: 'ECONNABORTED',
            },
        ],
        [
            "was skipped by the PC's connectivity guard",
            {
                message:
                    'Portal provider.example is not responding; skipped after repeated connection failures',
                status: 503,
            },
        ],
    ])('says the provider is not answering when it %s', async (_case, body) => {
        const { transport, snackBar } = setup(body);

        const result = await forwardPwaXtreamRequest(
            transport,
            request('get_vod_info')
        );

        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );
        // The result keeps the PC's words, for the logs and the callers.
        expect(result).toEqual(
            expect.objectContaining({
                type: ERROR,
                status: body.status,
                message: body.message,
            })
        );
    });

    it('keeps any other error body off the toast, as before', async () => {
        const { transport, snackBar } = setup({
            message: 'Not Found',
            status: 404,
        });

        const result = await forwardPwaXtreamRequest(
            transport,
            request('get_vod_info')
        );

        expect(snackBar.open).not.toHaveBeenCalled();
        expect(result).toEqual({
            type: ERROR,
            status: 404,
            message: 'Not Found',
        });
    });

    // 3R-TEL-XTREAM-ERREUR-FOURNISSEUR-MUETTE-F5 (the 5th window, 11 Dec
    // 2026): the PC now says a provider's error answer in the desktop's words
    // (`xtreamProviderErrorBody`). Before, its reason phrase alone, and no
    // toast here, where the desktop says the provider could not answer.
    it.each([503, 404])(
        'says the provider could not answer when it answered %s',
        async (status) => {
            const message = `${PROVIDER_HTTP_ERROR_MESSAGE} (${status})`;
            const { transport, snackBar } = setup({ message, status });

            const result = await forwardPwaXtreamRequest(
                transport,
                request('get_vod_info')
            );

            expect(snackBar.open).toHaveBeenCalledTimes(1);
            expect(snackBar.open).toHaveBeenCalledWith(
                'PORTALS.REQUEST_ERRORS.PROVIDER_ERROR',
                'CLOSE',
                { duration: 5000 }
            );
            expect(result).toEqual({ type: ERROR, status, message });
        }
    );

    it.each([
        [
            "the PC's refusal of an address",
            { message: 'Provider URL is not a valid URL', status: 400 },
        ],
        ['an account refused', { message: 'Unauthorized', status: 401 }],
    ])('keeps %s off the toast, as before', async (_label, body) => {
        const { transport, snackBar } = setup(body);

        await forwardPwaXtreamRequest(transport, request('get_vod_info'));

        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it("keeps a background action's provider error off the toast", async () => {
        const { transport, snackBar } = setup({
            message: `${PROVIDER_HTTP_ERROR_MESSAGE} (503)`,
            status: 503,
        });

        await forwardPwaXtreamRequest(transport, request('get_vod_categories'));

        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('keeps a background action off the toast', async () => {
        const { transport, snackBar } = setup({
            message: 'Bad Gateway (ECONNREFUSED)',
            status: 502,
            code: 'ECONNREFUSED',
        });

        await forwardPwaXtreamRequest(transport, request('get_vod_categories'));

        expect(snackBar.open).not.toHaveBeenCalled();
    });
});

/**
 * 3R-TEL-BANDEAU-RESTE-APRES-RETOUR-F5 (the 5th window, 11 Dec 2026, seen on
 * the captures of 3R-FICHE-HORS-LIGNE-F5): the sheet came back by itself, its
 * toast « Ton PC ne répond pas » stayed up to 5 s next to it. The next answer
 * of the PC closes it; a detailed failure's toast stays.
 */
describe('forwardPwaXtreamRequest: an answer closes the toast that said otherwise', () => {
    const pcAddress = 'http://192.168.1.20:4334/api/xtream';
    const setup = (failure: HttpErrorResponse) => {
        const toast = {
            afterDismissed: () => NEVER,
            dismiss: jest.fn(),
        };
        const snackBar = { open: jest.fn().mockResolvedValue(toast) };
        const http = {
            get: jest
                .fn()
                .mockReturnValueOnce(throwError(() => failure))
                .mockReturnValue(of({ payload: { info: {} } })),
        } as unknown as HttpClient;
        const transport = {
            http,
            send: jest.fn(),
            proxyUrl: 'http://192.168.1.20:4334/api',
            providerTargets: new ProviderTargetClient(async () => 'target-1'),
            logger: createLogger('test'),
            translate: { instant: jest.fn((key: string) => key) },
            snackBar,
            errorStatus: (error: unknown) =>
                (error as { status?: number }).status,
        };
        return { transport, snackBar, toast };
    };
    const request = (action: string) => ({
        url: 'http://provider.example',
        params: { username: 'user', password: 'pass', action },
    });

    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(console, 'debug').mockImplementation(() => undefined);
        jest.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    /** The toast opens after a few promises: let them all settle. */
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    it('closes the toast of the PC that did not answer at the next answer', async () => {
        const { transport, snackBar, toast } = setup(
            new HttpErrorResponse({ status: 0, url: pcAddress })
        );

        await forwardPwaXtreamRequest(transport, request('get_vod_info'));
        await settle();
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.REQUEST_ERRORS.PC_UNREACHABLE',
            'CLOSE',
            { duration: 5000 }
        );
        expect(toast.dismiss).not.toHaveBeenCalled();

        const result = await forwardPwaXtreamRequest(
            transport,
            request('get_vod_info')
        );

        expect(result).toEqual(
            expect.objectContaining({ payload: { info: {} } })
        );
        expect(toast.dismiss).toHaveBeenCalledTimes(1);
    });

    it("leaves a detailed failure's toast at the next answer", async () => {
        const { transport, snackBar, toast } = setup(
            new HttpErrorResponse({ status: 502, url: pcAddress })
        );

        await forwardPwaXtreamRequest(transport, request('get_vod_info'));
        await settle();
        await forwardPwaXtreamRequest(transport, request('get_vod_info'));

        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(toast.dismiss).not.toHaveBeenCalled();
    });
});
