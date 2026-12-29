import {
    duplicateTitleKey,
    mergeDuplicateTitles,
} from './duplicate-title-key.util';
import { filmCopyOf } from './film-copy.util';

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
        // A marked copy keeps its own line, the poor one above all.
        apart('Dune (2021) HQ', 'Dune (2021)');
        apart('Dune (2021) HQ', 'Dune (2021) LQ');
    });

    it('gives no key to a title too bare to merge', () => {
        expect(duplicateTitleKey('')).toBe('');
        expect(duplicateTitleKey(null)).toBe('');
        expect(duplicateTitleKey('Up')).toBe('');
        expect(duplicateTitleKey('FR - It 4K')).toBe('');
        expect(duplicateTitleKey('Her (2013)')).not.toBe('');
    });
});

// Idea 118: the search's own rule, which nobody asks for.
describe('filmCopyOf', () => {
    const VOD = 'VOD | Action';
    const key = (title: string, category = VOD) =>
        filmCopyOf(title, category)?.key;

    it('meets copies that only the quality of the picture tells apart', () => {
        const dune = key('Dune (2021)');
        expect(dune).toBeTruthy();
        expect(key('Dune (2021) 4K')).toBe(dune);
        expect(key('DUNE [2021] FHD HEVC')).toBe(dune);
        expect(key('Dune 2021 1080p')).toBe(dune);
        expect(key('FR| Amélie (2001) HDR')).toBe(key('FR - Amelie (2001)'));
        // The category's language, for a title that says none.
        expect(key('Dune (2021)', 'FR | Films')).toBe(
            key('Dune (2021) 4K', 'FR | Action')
        );
    });

    it('keeps apart another year, language, sound or cut', () => {
        for (const [a, b] of [
            ['Dune (1984)', 'Dune (2021)'],
            ['Dune', 'Dune (2021)'],
            ['FR - Dune (2021)', 'EN - Dune (2021)'],
            ['Dune (2021)', 'Dune (2021) VOSTFR'],
            ['Dune (2021) VF', 'Dune (2021) VOSTFR'],
            ['Dune (2021)', 'Dune (2021) MULTI'],
            ['Dune (2021)', 'Dune (2021) HQ'],
            ['Dune (2021) (ES)', 'Dune (2021) (IT)'],
            ['Dune (2021)', "Dune (2021) (Director's Cut)"],
        ]) {
            expect(key(a)).not.toBe(key(b));
        }
        expect(key('Dune (2021)', 'FR | Films')).not.toBe(
            key('Dune (2021)', 'EN | Films')
        );
    });

    it('never merges a name the title index cannot find again', () => {
        for (const title of ['', 'Up (2009)', 'I Am (2010)', 'FR - It 4K']) {
            expect(filmCopyOf(title, VOD)).toBeNull();
        }
        expect(filmCopyOf(null, null)).toBeNull();
        expect(filmCopyOf('FR - Her (2013) 4K', null)).toMatchObject({
            words: 'her',
            year: '2013',
        });
        // The words the index holds whole: a cut one finds nothing.
        const words = (title: string) => filmCopyOf(title, VOD)?.words;
        expect(words('AR - فيلم العائلة الكريمة (1964)')).toBe('فيلم الكريمة');
        expect(words('ガンダム 閃光のハサウェイ (2021)')).toBe(
            '閃光のハサウェイ'
        );
        expect(words('킹덤: 아신전 (2021)')).toBe('킹덤 아신전');
        expect(words('FR - Amélie à Pigalle')).toBe('amelie a pigalle');
        expect(words('AR - العائلة (1964)')).toBeUndefined();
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
