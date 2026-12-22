import * as evidence from './xtream-connection-test';

const { describeXtreamConnectionFailure } = evidence;

describe('Xtream connection transport evidence', () => {
    // 3R-ENLEVER-TESTER-HTTPS-HTTP-F4: the http twin of an https address was
    // built here for « Tester HTTPS et HTTP ». Nothing builds one any more.
    it('builds no http alternative of an address', () => {
        expect(Object.keys(evidence)).toEqual([
            'describeXtreamConnectionFailure',
        ]);
    });

    it.each([
        'ECONNREFUSED',
        'ECONNRESET',
        'ETIMEDOUT',
        'ENOTFOUND',
        'ERR_CANCELED',
    ])('says a connection failure for %s, and nothing about http', (code) => {
        expect(describeXtreamConnectionFailure({ code })).toEqual({
            kind: 'connection',
        });
    });

    it.each([
        'EPROTO',
        'ERR_SSL_WRONG_VERSION_NUMBER',
        'CERT_HAS_EXPIRED',
        'DEPTH_ZERO_SELF_SIGNED_CERT',
        'ERR_TLS_CERT_ALTNAME_INVALID',
        'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
        'INVALID_CA',
        'HOSTNAME_MISMATCH',
        'PATH_LENGTH_EXCEEDED',
        'INVALID_PURPOSE',
        'UNABLE_TO_GET_CRL',
    ])('recognizes the TLS failure %s', (code) => {
        expect(describeXtreamConnectionFailure({ code })).toEqual({
            kind: 'tls',
        });
    });

    it.each([undefined, null, 'ECONNREFUSED', {}, { code: 42 }])(
        'knows nothing of %p',
        (error) => {
            expect(describeXtreamConnectionFailure(error)).toEqual({
                kind: 'unknown',
            });
        }
    );

    it.each([undefined, 'ECONNREFUSED'])(
        'keeps the clearest evidence of every address (aggregate code=%s)',
        (code) => {
            const refused = { code: 'ECONNREFUSED' };
            const aggregate = (other: unknown) =>
                describeXtreamConnectionFailure({
                    code,
                    errors: [refused, other],
                });
            expect(aggregate(refused)).toEqual({ kind: 'connection' });
            expect(aggregate({})).toEqual({ kind: 'connection' });
            expect(aggregate(null)).toEqual({ kind: 'connection' });
            expect(
                aggregate({ code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' })
            ).toEqual({ kind: 'tls' });
            expect(aggregate({ status: 502 })).toEqual({
                kind: 'http',
                status: 502,
            });
        }
    );

    it('traverses wrappers and shared aggregate causes without losing TLS or HTTP evidence', () => {
        const errors = [{ code: 'ECONNREFUSED' }, { code: 'ECONNREFUSED' }];
        const aggregate = { errors };
        expect(
            describeXtreamConnectionFailure({ errors, cause: aggregate })
        ).toEqual({ kind: 'connection' });
        expect(
            describeXtreamConnectionFailure({
                code: 'ECONNREFUSED',
                cause: { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' },
            })
        ).toEqual({ kind: 'tls' });
        expect(
            describeXtreamConnectionFailure({
                cause: { response: { status: 403 }, cause: aggregate },
            })
        ).toEqual({ kind: 'http', status: 403 });
    });

    it('ends on empty aggregates, cycles and oversized cause trees', () => {
        expect(describeXtreamConnectionFailure({ errors: [] })).toEqual({
            kind: 'unknown',
        });
        const cycle: { code: string; cause?: unknown } = {
            code: 'ECONNREFUSED',
        };
        cycle.cause = cycle;
        expect(describeXtreamConnectionFailure(cycle)).toEqual({
            kind: 'connection',
        });
        let deep: unknown = { code: 'ECONNREFUSED' };
        for (let index = 0; index < 100; index++) deep = { cause: deep };
        expect(describeXtreamConnectionFailure(deep)).toEqual({
            kind: 'unknown',
        });
        expect(
            describeXtreamConnectionFailure({
                errors: Array.from({ length: 100 }, () => ({
                    code: 'ECONNREFUSED',
                })),
            })
        ).toEqual({ kind: 'connection' });
    });

    it('keeps HTTP status without provider text or credentials', () => {
        expect(
            describeXtreamConnectionFailure({
                response: { status: 403 },
                message: 'secret',
                code: 'ECONNREFUSED',
            })
        ).toEqual({ kind: 'http', status: 403 });
    });
});
