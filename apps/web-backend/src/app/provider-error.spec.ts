import { classifyHostRequestFailure } from '@iptvnator/shared/host-health';
import { isProxyHostUnreachable } from '@iptvnator/shared/interfaces/host-unreachable';
import {
    collectProviderErrorCodes,
    logProviderRequestFailure,
    normalizeProviderError,
} from './provider-error';
import { ProviderRequestError } from './provider-request-error';
import {
    providerUrlErrorBody,
    validateProviderUrl,
    type ProviderUrlError,
} from './provider-url-policy';

function errorWithCode(message: string, code: string): Error {
    return Object.assign(new Error(message), { code });
}

describe('collectProviderErrorCodes', () => {
    it('collects the aggregate code and the per-address member codes', () => {
        const aggregate = Object.assign(
            new AggregateError([
                errorWithCode('connect ETIMEDOUT 104.21.0.1:80', 'ETIMEDOUT'),
                errorWithCode(
                    'connect ENETUNREACH 2606:4700::1:80',
                    'ENETUNREACH'
                ),
            ]),
            { code: 'ETIMEDOUT' }
        );

        expect(collectProviderErrorCodes(aggregate)).toEqual([
            'ETIMEDOUT',
            'ENETUNREACH',
        ]);
    });

    it('walks the cause chain', () => {
        const wrapped = new Error('request failed', {
            cause: errorWithCode('getaddrinfo ENOTFOUND host', 'ENOTFOUND'),
        });

        expect(collectProviderErrorCodes(wrapped)).toEqual(['ENOTFOUND']);
    });

    it('survives cyclic error graphs', () => {
        const first = errorWithCode('first', 'ECONNRESET') as Error & {
            cause?: unknown;
        };
        const second = new Error('second', { cause: first });
        first.cause = second;

        expect(collectProviderErrorCodes(second)).toEqual(['ECONNRESET']);
    });

    it('ignores non-string and empty codes', () => {
        expect(
            collectProviderErrorCodes(
                Object.assign(new Error('numeric'), { code: 502 })
            )
        ).toEqual([]);
        expect(
            collectProviderErrorCodes(
                Object.assign(new Error('empty'), { code: '' })
            )
        ).toEqual([]);
        expect(collectProviderErrorCodes(undefined)).toEqual([]);
        expect(collectProviderErrorCodes('ETIMEDOUT')).toEqual([]);
    });
});

describe('normalizeProviderError', () => {
    it('keeps the HTTP response status and statusText untouched', () => {
        const httpError = Object.assign(new Error('Forbidden'), {
            code: 'ERR_BAD_REQUEST',
            response: { status: 403, statusText: 'Forbidden' },
        });

        expect(normalizeProviderError(httpError)).toEqual({
            message: 'Forbidden',
            status: 403,
        });
    });

    it('keeps a statusText-only response on the HTTP branch', () => {
        const partial = Object.assign(new Error('partial'), {
            response: { statusText: 'Gateway Timeout' },
        });

        expect(normalizeProviderError(partial)).toEqual({
            message: 'Gateway Timeout',
            status: 502,
        });
    });

    it('names the network code in message and body for non-HTTP failures', () => {
        expect(
            normalizeProviderError(errorWithCode('timeout', 'ETIMEDOUT'))
        ).toEqual({
            message: 'Bad Gateway (ETIMEDOUT)',
            status: 502,
            code: 'ETIMEDOUT',
        });
    });

    it('falls back to a bare bad gateway when no code exists', () => {
        expect(normalizeProviderError(new Error('boom'))).toEqual({
            message: 'Bad Gateway',
            status: 502,
        });
    });

    // 3R-TEL-BANDEAU-STALKER-F4 (the 4th window, 10 Dec 2026): the phone
    // says « your provider is not answering » in plain words when this body
    // says the portal let no connection in — the very failures the
    // connectivity guard counts against the host, timeouts aside (a slow
    // portal keeps its own wording). A code added to the guard, or a body
    // worded otherwise, fails here rather than on the phone.
    it.each([
        'ECONNABORTED',
        'ECONNREFUSED',
        'EAI_AGAIN',
        'EHOSTUNREACH',
        'ENETUNREACH',
        'ENOTFOUND',
        'ETIMEDOUT',
        'ECONNRESET',
        'EPIPE',
        'EPROTO',
        'ERR_BAD_RESPONSE',
        'ERR_CANCELED',
        'CERT_HAS_EXPIRED',
        'DEPTH_ZERO_SELF_SIGNED_CERT',
    ])(
        'tells the phone a portal let no connection in exactly when the guard counts it (%s)',
        (code) => {
            const failure = errorWithCode(`failed ${code}`, code);
            const { message } = normalizeProviderError(failure);
            const noConnection =
                classifyHostRequestFailure(failure) === 'host-level' &&
                code !== 'ECONNABORTED' &&
                code !== 'ETIMEDOUT';

            expect(isProxyHostUnreachable(message)).toBe(noConnection);
            // As the phone throws it (pwa.service.ts).
            expect(isProxyHostUnreachable(`HTTP Error 502: ${message}`)).toBe(
                noConnection
            );
        }
    );

    it('never tells the phone so for a portal that answered', () => {
        const answered = Object.assign(new Error('Bad Gateway'), {
            code: 'ENOTFOUND',
            response: { status: 502, statusText: 'Bad Gateway' },
        });

        expect(
            isProxyHostUnreachable(normalizeProviderError(answered).message)
        ).toBe(false);
    });

    /**
     * A portal whose name the PC cannot resolve (its Internet down, or the
     * domain gone) never reaches the transport: the URL policy stops it
     * first, on a /stalker request and on the phone's registration of the
     * address alike (`POST /provider-targets`).
     */
    describe('a portal name the PC cannot resolve', () => {
        async function refusal(
            resolveHostname: () => Promise<readonly string[]>,
            url = 'http://portal.example/portal.php'
        ): Promise<ProviderUrlError> {
            const target = await validateProviderUrl(url, {
                allowPrivateNetworkTargets: false,
                resolveHostname,
            });
            if (!('message' in target)) throw new Error('expected a refusal');
            return target;
        }
        const notFound = () =>
            Promise.reject(
                errorWithCode(
                    'getaddrinfo ENOTFOUND portal.example',
                    'ENOTFOUND'
                )
            );

        it.each([
            ['the lookup failing', notFound],
            ['no usable address', () => Promise.resolve(['not-an-ip'])],
        ])(
            'tells the phone the portal let no connection in (%s)',
            async (_label, resolveHostname) => {
                const policyError = await refusal(resolveHostname);
                // On /stalker, as the phone throws it (pwa.service.ts).
                const body = normalizeProviderError(
                    new ProviderRequestError(false, undefined, policyError)
                );
                expect(
                    isProxyHostUnreachable(
                        new Error(`HTTP Error ${body.status}: ${body.message}`)
                    )
                ).toBe(true);
                // The registration, as Angular rejects it: its own message,
                // the PC's body in `error`.
                expect(
                    isProxyHostUnreachable({
                        message:
                            'Http failure response for http://pc.local:3000/provider-targets: 400 Bad Request',
                        status: policyError.status,
                        error: providerUrlErrorBody(policyError),
                    })
                ).toBe(true);
            }
        );

        it.each([
            ['a private address', 'http://192.168.1.10/portal.php'],
            ['a local name', 'http://localhost/portal.php'],
            ['no URL at all', 'not a url'],
            ['another scheme', 'ftp://portal.example/portal.php'],
        ])('says nothing of the kind for %s', async (_label, url) => {
            const policyError = await refusal(notFound, url);

            expect(
                isProxyHostUnreachable({
                    message: `HTTP Error ${policyError.status}: ${policyError.message}`,
                    error: providerUrlErrorBody(policyError),
                })
            ).toBe(false);
        });
    });
});

describe('logProviderRequestFailure', () => {
    it('logs hostname and codes but never the URL query string', () => {
        const logger = jest.fn();

        logProviderRequestFailure({
            error: errorWithCode('timeout', 'ETIMEDOUT'),
            route: '/xtream',
            url: 'http://provider.example/player_api.php?username=user&password=pass',
            logger,
        });

        expect(logger).toHaveBeenCalledTimes(1);
        const line = logger.mock.calls[0][0] as string;
        expect(line).toContain('/xtream');
        expect(line).toContain('provider.example');
        expect(line).toContain('ETIMEDOUT');
        expect(line).not.toContain('username');
        expect(line).not.toContain('password');
        expect(line).not.toContain('player_api.php');
    });

    it('describes HTTP failures by numeric status only — the reason phrase is provider-controlled', () => {
        const logger = jest.fn();

        logProviderRequestFailure({
            error: Object.assign(new Error('Unauthorized'), {
                response: {
                    status: 401,
                    statusText:
                        'Unauthorized username=alice&password=secret-pass',
                },
            }),
            route: '/stalker',
            url: new URL('http://portal.example/portal.php'),
            logger,
        });

        const line = logger.mock.calls[0][0] as string;
        expect(line).toContain('HTTP 401');
        expect(line).not.toContain('alice');
        expect(line).not.toContain('secret-pass');
    });

    it('logs a generic HTTP error for a statusText-only response', () => {
        const logger = jest.fn();

        logProviderRequestFailure({
            error: Object.assign(new Error('partial'), {
                response: { statusText: 'Gateway Timeout' },
            }),
            route: '/stalker',
            url: new URL('http://portal.example/portal.php'),
            logger,
        });

        const line = logger.mock.calls[0][0] as string;
        expect(line).toContain('HTTP error');
        expect(line).not.toContain('Gateway Timeout');
    });

    it('tolerates unparseable URLs and codeless errors', () => {
        const logger = jest.fn();

        logProviderRequestFailure({
            error: new Error('boom'),
            route: '/parse',
            url: 'not a url',
            logger,
        });

        const line = logger.mock.calls[0][0] as string;
        expect(line).toContain('<invalid url>');
        expect(line).toContain('unknown network error');
    });
});
