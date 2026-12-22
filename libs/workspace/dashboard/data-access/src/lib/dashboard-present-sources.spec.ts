import {
    isPresentSource,
    keepPresentSources,
    samePresentSources,
} from './dashboard-present-sources';

describe('dashboard-present-sources (3B-SUPPR-COMPTE-RAILS)', () => {
    const rows = [
        { id: 'a1', playlist_id: 'kept' },
        { id: 'b1', playlist_id: 'deleted' },
        { id: 'a2', playlist_id: 'kept' },
    ];

    it('keeps only the rows of the accounts the home page shows', () => {
        expect(
            keepPresentSources(rows, new Set(['kept'])).map((row) => row.id)
        ).toEqual(['a1', 'a2']);
        expect(keepPresentSources(rows, new Set())).toEqual([]);
    });

    it('holds nothing back before the accounts are known, nor a row naming none', () => {
        expect(keepPresentSources(rows, null)).toBe(rows);
        expect(isPresentSource(new Set(['kept']), undefined)).toBe(true);
        expect(isPresentSource(new Set(['kept']), '')).toBe(true);
        expect(isPresentSource(null, 'deleted')).toBe(true);
        expect(isPresentSource(new Set(['kept']), 'deleted')).toBe(false);
    });

    it('returns the same list when every account is shown', () => {
        expect(keepPresentSources(rows, new Set(['kept', 'deleted']))).toBe(
            rows
        );
    });

    it('tells the same accounts apart from other ones', () => {
        expect(samePresentSources(null, null)).toBe(true);
        expect(samePresentSources(new Set(['a']), null)).toBe(false);
        expect(samePresentSources(null, new Set(['a']))).toBe(false);
        expect(
            samePresentSources(new Set(['a', 'b']), new Set(['b', 'a']))
        ).toBe(true);
        expect(samePresentSources(new Set(['a', 'b']), new Set(['a']))).toBe(
            false
        );
        expect(
            samePresentSources(new Set(['a', 'b']), new Set(['a', 'c']))
        ).toBe(false);
    });
});
