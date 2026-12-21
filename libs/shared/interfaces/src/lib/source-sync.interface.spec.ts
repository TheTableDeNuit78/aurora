import { isTmdbApiKey } from './source-sync.interface';

describe('a TMDB key sent on', () => {
    it('accepts personal API keys and bounds untrusted payloads', () => {
        expect(isTmdbApiKey('0'.repeat(32))).toBe(true);
        expect(isTmdbApiKey('synthetic.header.signature')).toBe(true);
        expect(isTmdbApiKey('x'.repeat(2048))).toBe(true);
        for (const value of ['', 'x'.repeat(2049), 'key\n', 'key value', 32])
            expect(isTmdbApiKey(value)).toBe(false);
    });
});
