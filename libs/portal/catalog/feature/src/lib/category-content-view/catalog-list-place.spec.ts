import { CatalogUnplacedLists } from './catalog-list-place';

describe('CatalogUnplacedLists', () => {
    it('tells a list left unplaced once, each by its own name', () => {
        const lists = new CatalogUnplacedLists();
        lists.leave('films|5204');
        lists.leave('films|5201');

        expect(lists.take('films|5202')).toBe(false);
        expect(lists.take('films|5204')).toBe(true);
        expect(lists.take('films|5204')).toBe(false);
        expect(lists.take('films|5201')).toBe(true);
    });

    it('keeps the last 8, as many as the facades keep offsets for', () => {
        const lists = new CatalogUnplacedLists();
        for (let i = 0; i < 9; i += 1) lists.leave(String(i));

        expect(lists.take('0')).toBe(false);
        expect(lists.take('1')).toBe(true);
        expect(lists.take('8')).toBe(true);
    });
});
