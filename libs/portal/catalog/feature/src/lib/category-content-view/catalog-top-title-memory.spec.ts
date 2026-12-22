import { CatalogTopTitleMemory } from './catalog-top-title-memory';

describe('CatalogTopTitleMemory (4-12-RETOUR-REGLAGES-F4)', () => {
    const title = (key: string, scrollTop: number) => ({
        key,
        layout: '4x190',
        fromLine: -42,
        scrollTop,
    });

    it('gives back the title noted at that offset, for that list only', () => {
        const memory = new CatalogTopTitleMemory();
        memory.note('p1|movie|7', title('42', 1200));
        expect(memory.at('p1|movie|7', 1200)).toEqual(title('42', 1200));
        expect(memory.at('p1|movie|7', 1201)).toEqual(title('42', 1200));
        expect(memory.at('p1|movie|8', 1200)).toBeNull();
        expect(memory.at('p2|movie|7', 1200)).toBeNull();
    });

    it('gives nothing for an offset saved after the note', () => {
        const memory = new CatalogTopTitleMemory();
        memory.note('p1|movie|7', title('42', 1200));
        expect(memory.at('p1|movie|7', 1500)).toBeNull();
    });

    it('forgets the list at the top of the page', () => {
        const memory = new CatalogTopTitleMemory();
        memory.note('p1|movie|7', title('42', 1200));
        memory.note('p1|movie|7', null);
        expect(memory.at('p1|movie|7', 1200)).toBeNull();
    });

    it('keeps the last 8 lists, the last noted counting as newest', () => {
        const memory = new CatalogTopTitleMemory();
        for (let list = 0; list < 8; list++) {
            memory.note(`list-${list}`, title(String(list), 100 + list));
        }
        // Noted again: list-0 is the newest now, list-1 the oldest.
        memory.note('list-0', title('0', 100));
        memory.note('list-8', title('8', 108));
        expect(memory.at('list-0', 100)).not.toBeNull();
        expect(memory.at('list-1', 101)).toBeNull();
        expect(memory.at('list-8', 108)).not.toBeNull();
    });
});
