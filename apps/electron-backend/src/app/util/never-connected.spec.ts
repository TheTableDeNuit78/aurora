import { isNeverConnected, NEVER_CONNECTED } from './never-connected';

const failure = (code: string) => Object.assign(new Error(code), { code });

describe('isNeverConnected', () => {
    it.each([...NEVER_CONNECTED])(
        '%s: the connection never existed',
        (code) => {
            expect(isNeverConnected(failure(code))).toBe(true);
        }
    );

    it.each(['ETIMEDOUT', 'ECONNABORTED', 'ECONNRESET', 'EPIPE'])(
        '%s: a server that let the connection in can give it',
        (code) => {
            expect(isNeverConnected(failure(code))).toBe(false);
        }
    );

    it('every address of the host refused: never connected', () => {
        const both = Object.assign(
            new AggregateError([
                failure('ECONNREFUSED'),
                failure('ECONNREFUSED'),
            ]),
            { code: 'ECONNREFUSED' }
        );
        expect(isNeverConnected(both)).toBe(true);
    });

    it('one address refused, the other timed out: not a dead server, whatever the first code says', () => {
        const mixed = Object.assign(
            new AggregateError([failure('ECONNREFUSED'), failure('ETIMEDOUT')]),
            { code: 'ECONNREFUSED' }
        );
        expect(isNeverConnected(mixed)).toBe(false);
    });

    it.each([
        ['nothing', undefined],
        ['null', null],
        ['an error without a code', new Error('boom')],
        ['a code that is not a string', { code: 111 }],
    ])('%s: not a refusal', (_what, error) => {
        expect(isNeverConnected(error)).toBe(false);
    });

    it('an empty list of attempts says nothing: the code alone decides', () => {
        expect(isNeverConnected({ errors: [], code: 'ECONNREFUSED' })).toBe(
            true
        );
        expect(isNeverConnected({ errors: [], code: 'ETIMEDOUT' })).toBe(false);
    });
});
