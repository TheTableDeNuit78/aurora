import {
    duplicateTitleKey,
    mergeDuplicateTitles,
} from './duplicate-title-key.util';

const same = (a: string, b: string) =>
    expect(duplicateTitleKey(a)).toBe(duplicateTitleKey(b));
const apart = (a: string, b: string) =>
    expect(duplicateTitleKey(a)).not.toBe(duplicateTitleKey(b));

describe('duplicateTitleKey', () => {
    it('meets the copies of one title listed in other qualities and tracks', () => {
        same('Dune (2021) 4K', 'Dune (2021) FHD');
        same('Dune (2021)', 'Dune [2021] VOSTFR');
        same('FR - The Prosecutor (2024) vostfr', 'FR - The Prosecutor (2024)');
        same('|FR| Inception (2010) MULTI', 'FR - Inception (2010) HEVC');
        same('The Matrix 1999', 'The Matrix (1999)');
        same('Amélie (2001)', 'Amelie (2001) 1080p');
        same('Dune 4K', 'Dune FHD');
    });

    it('keeps apart what the old key wrongly merged', () => {
        // Two films of one name: the release year stays in the key.
        apart('Dune (1984)', 'Dune (2021)');
        // A row without a year never joins one with a year.
        apart('Dune 4K', 'Dune (2021)');
        apart('Blade Runner (1982)', 'Blade Runner 2049 (2017)');
        apart('Blade Runner 4K', 'Blade Runner 2049');
        // Before a bracketed tag, a trailing number is the name's own.
        apart('Wonder Woman 1984 (2020)', 'Wonder Woman (2020)');
        // Seasons list other episodes; prefixes are other dubs.
        apart('The Boys s04', 'The Boys s05');
        apart('FR - Dune (2021)', 'PL - Dune (2021)');
    });

    it('gives no key to a title too bare to merge', () => {
        expect(duplicateTitleKey('')).toBe('');
        expect(duplicateTitleKey(null)).toBe('');
        expect(duplicateTitleKey('Up')).toBe('');
        expect(duplicateTitleKey('FR - It 4K')).toBe('');
        expect(duplicateTitleKey('Her (2013)')).not.toBe('');
    });
});

describe('mergeDuplicateTitles', () => {
    const rows = [
        { id: 1, name: 'Dune (2021) 4K' },
        { id: 2, name: 'Up' },
        { id: 3, name: 'Dune (2021) FHD' },
        { id: 4, name: 'Up' },
        { id: 5, name: 'Dune (1984)' },
    ];
    const keyOf = (row: { name: string }) => duplicateTitleKey(row.name);

    it('keeps the first copy of each title, in the list order, and every keyless row', () => {
        expect(mergeDuplicateTitles(rows, keyOf).map((row) => row.id)).toEqual([
            1, 2, 4, 5,
        ]);
    });

    it('returns the same array when nothing merges', () => {
        const unique = [rows[0], rows[4]];
        expect(mergeDuplicateTitles(unique, keyOf)).toBe(unique);
    });
});
