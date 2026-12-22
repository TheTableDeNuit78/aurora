import {
    categoryPrefix,
    groupCategoriesByPrefix,
    stripCategoryPrefix,
} from './category-prefix-groups';

const names = (list: readonly { name: string }[]) => list.map((c) => c.name);
const group = (list: string[]) =>
    groupCategoriesByPrefix(
        list.map((name) => ({ name })),
        (c) => c.name
    );

describe('category prefix groups (C69 A, the old column, films.md § 1, § 2.4)', () => {
    it('reads the prefixes providers write: "FR - ", "EN | ", "|EU| ", "UK: "', () => {
        expect(categoryPrefix('FR - Action')).toBe('FR');
        expect(categoryPrefix('en | Drama')).toBe('EN');
        expect(categoryPrefix('|EU| DAZN Sport')).toBe('EU');
        expect(categoryPrefix(' | AR | Kids')).toBe('AR');
        expect(categoryPrefix('UK: News')).toBe('UK');
        expect(categoryPrefix('4K • Nature')).toBe('4K');
    });

    it('sees no prefix in a plain name, nor in a dash inside a word', () => {
        expect(categoryPrefix('Action')).toBeNull();
        expect(categoryPrefix('Sci-Fi')).toBeNull();
        expect(categoryPrefix('Action & Mystery')).toBeNull();
        expect(categoryPrefix('A very long label - Drama')).toBeNull();
        expect(categoryPrefix('')).toBeNull();
    });

    it('drops only the prefix that groups the name, never the whole name', () => {
        expect(stripCategoryPrefix('FR - Action')).toBe('Action');
        expect(stripCategoryPrefix('|EU| DAZN Sport')).toBe('DAZN Sport');
        // The group is "FR": "VOD - Kids" says more than "Kids".
        expect(stripCategoryPrefix('|FR| VOD - Kids')).toBe('VOD - Kids');
        expect(stripCategoryPrefix('FR - ')).toBe('FR - ');
        expect(stripCategoryPrefix('Action')).toBe('Action');
    });

    it('keeps a list of 12 or fewer flat', () => {
        const twelve = Array.from(
            { length: 12 },
            (_, i) => `${i % 2 ? 'FR' : 'EN'} - ${i}`
        );
        expect(group(twelve)).toBeNull();
    });

    it('keeps a long list flat when fewer than two prefixes are shared', () => {
        const list = [
            ...Array.from({ length: 10 }, (_, i) => `FR - ${i}`),
            'DE - Solo',
            'Action',
            'Drama',
        ];
        expect(group(list)).toBeNull();
    });

    it('groups a long list A to Z, the names without a shared prefix first, in their order', () => {
        const result = group([
            'Zeta',
            'FR - Action',
            'EN | Drama',
            'DE - Solo',
            'FR - Comedy',
            '|EU| Sport',
            'EN | News',
            'Alpha',
            '|EU| Kids',
            'FR - Kids',
            'Sci-Fi',
            'EN | Music',
            'Omega',
        ]);
        expect(result).not.toBeNull();
        expect(names(result!.loose)).toEqual([
            'Zeta',
            'DE - Solo',
            'Alpha',
            'Sci-Fi',
            'Omega',
        ]);
        expect(result!.groups.map((g) => g.prefix)).toEqual(['EN', 'EU', 'FR']);
        expect(names(result!.groups[2].items)).toEqual([
            'FR - Action',
            'FR - Comedy',
            'FR - Kids',
        ]);
    });

    it('puts what sinks after the groups: the loose ones, then the groups made of them alone (1-m)', () => {
        const list = [
            'Nouveautés',
            'FR - Action',
            '4K UHD',
            '|4K| Nature',
            'EN | Drama',
            'FR - Comédie',
            '|4K| Espace',
            'EN | News',
            'Documentaires',
            'FR - Kids',
            '|EU| Sport',
            '|EU| FRANCE 4K',
            'Alpha',
        ];
        const sinks = (c: { name: string }) => /4K/.test(c.name);
        const result = groupCategoriesByPrefix(
            list.map((name) => ({ name })),
            (c) => c.name,
            sinks
        );
        expect(names(result!.loose)).toEqual([
            'Nouveautés',
            'Documentaires',
            'Alpha',
        ]);
        // A group with one 4K category stays a group; that one closes it.
        expect(result!.groups.map((g) => g.prefix)).toEqual(['EN', 'EU', 'FR']);
        expect(names(result!.groups[1].items)).toEqual([
            '|EU| Sport',
            '|EU| FRANCE 4K',
        ]);
        expect(names(result!.sunkLoose)).toEqual(['4K UHD']);
        expect(result!.sunkGroups.map((g) => g.prefix)).toEqual(['4K']);
        // Without `sinks`, the column is the one of before.
        const before = group(list);
        expect(before!.groups.map((g) => g.prefix)).toEqual([
            '4K',
            'EN',
            'EU',
            'FR',
        ]);
        expect(names(before!.loose)).toEqual([
            'Nouveautés',
            '4K UHD',
            'Documentaires',
            'Alpha',
        ]);
        expect(before!.sunkLoose).toEqual([]);
        expect(before!.sunkGroups).toEqual([]);
    });

    it('treats "fr - " and "FR - " as one group', () => {
        const result = group([
            ...Array.from({ length: 6 }, (_, i) => `fr - ${i}`),
            ...Array.from({ length: 6 }, (_, i) => `FR - x${i}`),
            'EN - a',
            'EN - b',
        ]);
        expect(result!.groups.map((g) => [g.prefix, g.items.length])).toEqual([
            ['EN', 2],
            ['FR', 12],
        ]);
    });
});
