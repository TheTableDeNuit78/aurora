import { sourceHealthError } from '@iptvnator/shared/interfaces';
import {
    isProviderHttpErrorMessage,
    PROVIDER_HTTP_ERROR_MESSAGE,
} from '@iptvnator/shared/interfaces/provider-http-error';
import {
    normalizeProviderError,
    xtreamProviderErrorBody,
} from './provider-error';
import { ProviderRequestError } from './provider-request-error';
import { ProviderResponseTooLargeError } from './provider-response';

/**
 * 3R-TEL-XTREAM-ERREUR-FOURNISSEUR-MUETTE-F5 (the 5th window, 11 Dec 2026):
 * the `/xtream` route's error body. A panel that answered with an error
 * status said its reason phrase (« Service Unavailable »), which the phone
 * read as no failure worth a toast; it now says the desktop's words, its
 * status kept.
 */
describe('xtreamProviderErrorBody', () => {
    /** An axios error of a panel that answered `status`, as the PC wraps it. */
    const answered = (status: number, statusText = 'Provider failure') =>
        new ProviderRequestError(
            true,
            Object.assign(
                new Error(`Request failed with status code ${status}`),
                {
                    code:
                        status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
                    response: { status, statusText },
                }
            )
        );

    it.each([502, 503, 500, 404, 400, 429])(
        'says the provider answered with an error (%s), its status kept',
        (status) => {
            const body = xtreamProviderErrorBody(answered(status));

            expect(body).toEqual({
                message: `${PROVIDER_HTTP_ERROR_MESSAGE} (${status})`,
                status,
            });
            expect(isProviderHttpErrorMessage(body.message)).toBe(true);
        }
    );

    it('says it for a bare axios error too (no wrapper)', () => {
        const body = xtreamProviderErrorBody(
            Object.assign(new Error('Request failed with status code 503'), {
                response: { status: 503, statusText: 'Service Unavailable' },
            })
        );

        expect(body).toEqual({
            message: `${PROVIDER_HTTP_ERROR_MESSAGE} (503)`,
            status: 503,
        });
    });

    // The account: the desktop resolves them apart (xtream.events.ts), the
    // phone's callers read them as they were.
    it.each([
        [401, 'Unauthorized'],
        [403, 'Forbidden'],
    ])('keeps a %s as it was', (status, statusText) => {
        const failure = answered(status, statusText);

        expect(xtreamProviderErrorBody(failure)).toEqual(
            normalizeProviderError(failure)
        );
        expect(xtreamProviderErrorBody(failure)).toEqual({
            message: statusText,
            status,
        });
    });

    it.each([
        [
            'a network failure with its code',
            () =>
                new ProviderRequestError(
                    false,
                    Object.assign(new Error('connect ECONNREFUSED'), {
                        code: 'ECONNREFUSED',
                    })
                ),
        ],
        [
            'a network failure without a code',
            () => new ProviderRequestError(false, new Error('socket hang up')),
        ],
        [
            'the PC refusing the address',
            () =>
                new ProviderRequestError(false, undefined, {
                    message: 'Provider URL is not a valid URL',
                    status: 400,
                }),
        ],
        [
            'a redirect the PC refuses',
            () =>
                new ProviderRequestError(true, undefined, {
                    message: 'Redirect cycle detected',
                    status: 502,
                }),
        ],
        // The PC's refusal goes first, as in normalizeProviderError — even
        // with a cause that holds an answer.
        [
            'the PC refusing an address, whatever its cause',
            () =>
                new ProviderRequestError(true, answered(503).cause, {
                    message: 'Provider URL is not a valid URL',
                    status: 400,
                }),
        ],
        ['a body too large', () => new ProviderResponseTooLargeError()],
        [
            'a broken body after a 200',
            () =>
                new ProviderRequestError(
                    true,
                    Object.assign(new Error('Provider response body failed'), {
                        response: { status: 200, statusText: 'OK' },
                    })
                ),
        ],
        ['nothing at all', () => undefined],
    ])('keeps %s as it was', (_label, make) => {
        const failure = make();
        const body = xtreamProviderErrorBody(failure);

        expect(body).toEqual(normalizeProviderError(failure));
        expect(isProviderHttpErrorMessage(body.message)).toBe(false);
    });

    // The sources' health reads the message: still a network failure, never
    // the account nor an `http` one (the desktop's contract).
    it('keeps the sources’ health reading it as before', () => {
        const before = sourceHealthError(new Error('Service Unavailable'));
        const after = sourceHealthError(
            new Error(xtreamProviderErrorBody(answered(503)).message)
        );

        expect(after).toEqual(before);
    });
});
