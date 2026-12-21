import type { XtreamDetailAnswerWrite } from '@iptvnator/shared/interfaces';
import { createXtreamDetailsAnswerCache } from './xtream-details-request-guard';
import {
    keptOnDisk,
    parseXtreamDetailsAnswerKey,
    restoreKeptValues,
} from './xtream-kept-sheets-disk';

// C145 d1 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »): the session's sheets are kept on disk too, and read back after a
// restart.
describe('kept sheets on disk', () => {
    it('reads a sheet key back, and refuses what is not one', () => {
        expect(parseXtreamDetailsAnswerKey('vod:pl-1:42')).toEqual({
            kind: 'vod',
            playlistId: 'pl-1',
            itemId: '42',
        });
        expect(parseXtreamDetailsAnswerKey('series:a:b:7')).toEqual({
            kind: 'series',
            playlistId: 'a:b',
            itemId: '7',
        });
        for (const key of ['live:p:1', 'vod::1', 'vod:p:', 'vod:1', ''])
            expect(parseXtreamDetailsAnswerKey(key)).toBeNull();
    });

    it('writes each new answer and each opening, never the same answer twice', () => {
        const writes: XtreamDetailAnswerWrite[] = [];
        const cache = keptOnDisk(
            createXtreamDetailsAnswerCache(),
            (entry) => writes.push(entry),
            'answer'
        );
        expect(cache.get('vod:p:1')).toBeUndefined();
        cache.set('vod:p:1', '{"a":1}');
        cache.set('vod:p:1', '{"a":1}');
        expect(cache.get('vod:p:1')).toBe('{"a":1}');
        expect(cache.peek('vod:p:1')).toBe('{"a":1}');
        cache.set('vod:p:1', '{"a":2}');
        expect(writes).toEqual([
            { kind: 'vod', playlistId: 'p', itemId: '1', answer: '{"a":1}' },
            { kind: 'vod', playlistId: 'p', itemId: '1' },
            { kind: 'vod', playlistId: 'p', itemId: '1', answer: '{"a":2}' },
        ]);
    });

    it('writes each new merge, and no opening for it', () => {
        const writes: XtreamDetailAnswerWrite[] = [];
        const cache = keptOnDisk(
            createXtreamDetailsAnswerCache(),
            (entry) => writes.push(entry),
            'merge'
        );
        cache.set('series:p:9', 'm1');
        cache.get('series:p:9');
        cache.set('series:p:9', 'm1');
        expect(writes).toEqual([
            { kind: 'series', playlistId: 'p', itemId: '9', merge: 'm1' },
        ]);
    });

    it('is the cache itself without a disk', () => {
        const cache = createXtreamDetailsAnswerCache();
        expect(keptOnDisk(cache, undefined, 'answer')).toBe(cache);
    });

    it("restores the disk's sheets as opened before the session's, never over one", () => {
        const cache = createXtreamDetailsAnswerCache(4);
        cache.set('vod:p:8', 'session-1');
        cache.set('vod:p:2', 'session-2');
        restoreKeptValues(
            cache,
            [
                { kind: 'vod', itemId: '1', answer: 'newest', merge: null },
                { kind: 'vod', itemId: '2', answer: 'disk', merge: null },
                { kind: 'vod', itemId: '3', answer: 'no-merge', merge: null },
                { kind: 'vod', itemId: '5', answer: 'oldest', merge: null },
            ],
            (row) => `vod:p:${row.itemId}`,
            (row) => (row.itemId === '3' ? null : row.answer)
        );
        expect(cache.peek('vod:p:2')).toBe('session-2');
        expect(cache.peek('vod:p:3')).toBeUndefined();
        expect(cache.keys()).toEqual([
            'vod:p:5',
            'vod:p:1',
            'vod:p:8',
            'vod:p:2',
        ]);
    });
});
