import { newestAddedIds } from './xtream-catalog-sync-result';

/**
 * 3R-NOUVEAUTES-ECRAN (C369 3 B, C371 1 A): the titles an update added, as
 * the « Nouveautés » page reads them.
 */
describe('newestAddedIds', () => {
    it('lists a title the provider files in two categories once', () => {
        expect(
            newestAddedIds([
                { xtreamId: 7, added: '1764950000' },
                { xtreamId: 7, added: '1764950000' },
                { xtreamId: 8, added: '1764950000' },
            ])
        ).toEqual([7, 8]);
    });

    it("puts the provider's newest first, its order kept for one date", () => {
        expect(
            newestAddedIds([
                { xtreamId: 1, added: '1700000000' },
                { xtreamId: 2, added: '1764950000' },
                { xtreamId: 3, added: null },
                { xtreamId: 4, added: '1764950000' },
                { xtreamId: 5, added: 'not a date' },
            ])
        ).toEqual([2, 4, 1, 3, 5]);
    });

    it('keeps the newest date of a title listed twice', () => {
        expect(
            newestAddedIds([
                { xtreamId: 1, added: '1700000000' },
                { xtreamId: 2, added: '1750000000' },
                { xtreamId: 1, added: '1764950000' },
            ])
        ).toEqual([1, 2]);
    });

    it('is empty when nothing was added', () => {
        expect(newestAddedIds([])).toEqual([]);
    });
});
