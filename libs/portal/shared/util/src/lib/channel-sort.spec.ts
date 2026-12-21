import { sortPortalChannelItems } from './channel-sort';

interface Row {
    readonly id: number;
    readonly name: string | null;
}

const rows: readonly Row[] = [
    { id: 1, name: 'Zulu' },
    { id: 2, name: 'arte' },
    { id: 3, name: 'Chaîne 10' },
    { id: 4, name: null },
    { id: 5, name: 'Chaîne 2' },
    { id: 6, name: 'ARTE' },
];
const ids = (list: readonly Row[]) => list.map((row) => row.id);

describe('sortPortalChannelItems', () => {
    it('keeps the provider order, the same list, in « server » mode', () => {
        expect(sortPortalChannelItems(rows, 'server', (row) => row.name)).toBe(
            rows
        );
    });

    it('sorts by name either way: case aside, numbers whole, equal names in the provider order', () => {
        expect(
            ids(sortPortalChannelItems(rows, 'name-asc', (row) => row.name))
        ).toEqual([4, 2, 6, 5, 3, 1]);
        expect(
            ids(sortPortalChannelItems(rows, 'name-desc', (row) => row.name))
        ).toEqual([1, 3, 5, 2, 6, 4]);
    });

    // Idea 7 (22 Nov 2026): Direct's names are read without their frames,
    // a cost paid once per channel, not at each comparison.
    it('reads each name once', () => {
        const many = Array.from({ length: 2_000 }, (_, index) => ({
            id: index,
            name: `Chaîne ${(index * 7919) % 2_000}`,
        }));
        const read = jest.fn((row: Row) => row.name);
        sortPortalChannelItems(many, 'name-asc', read);
        expect(read).toHaveBeenCalledTimes(many.length);
    });
});
