import {
    createXtreamDetailsAnswerCache,
    xtreamDetailsAnswerKey,
} from './xtream-details-request-guard';

// C141 a (Hugo, 25 Nov 2026): the provider's answers are kept for the
// session, bounded in count and in size.
describe('createXtreamDetailsAnswerCache', () => {
    it('lets the least recently opened answer go first', () => {
        const cache = createXtreamDetailsAnswerCache(2);
        cache.set('a', '"A"');
        cache.set('b', '"B"');
        expect(cache.get('a')).toBe('"A"');
        cache.set('c', '"C"');

        expect(cache.get('b')).toBeUndefined();
        expect(cache.get('a')).toBe('"A"');
        expect(cache.get('c')).toBe('"C"');
    });

    it('stays under its size, dropping the oldest answers', () => {
        const cache = createXtreamDetailsAnswerCache(10, 10);
        cache.set('a', '1234');
        cache.set('b', '5678');
        cache.set('c', '9012');

        expect(cache.get('a')).toBeUndefined();
        expect(cache.get('b')).toBe('5678');
        expect(cache.get('c')).toBe('9012');
    });

    it('keeps no answer bigger than the whole cache, nor its older copy', () => {
        const cache = createXtreamDetailsAnswerCache(10, 4);
        cache.set('a', '12');
        cache.set('a', '12345');

        expect(cache.get('a')).toBeUndefined();
    });

    it('replaces an answer without counting it twice', () => {
        const cache = createXtreamDetailsAnswerCache(10, 8);
        cache.set('a', '1234');
        cache.set('a', '5678');
        cache.set('b', '9012');

        expect(cache.get('a')).toBe('5678');
        expect(cache.get('b')).toBe('9012');
    });

    it('forgets an answer on demand', () => {
        const cache = createXtreamDetailsAnswerCache();
        cache.set('a', '"A"');
        cache.delete('a');

        expect(cache.get('a')).toBeUndefined();
    });

    it('keys an answer by its kind, playlist and id', () => {
        expect(xtreamDetailsAnswerKey('series', 'p1', 42)).toBe('series:p1:42');
        expect(xtreamDetailsAnswerKey('vod', 'p1', '42')).not.toBe(
            xtreamDetailsAnswerKey('series', 'p1', '42')
        );
    });
});
