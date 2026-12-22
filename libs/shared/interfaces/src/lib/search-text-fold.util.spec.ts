import {
    createSearchTitleMatcher,
    foldSearchText,
    searchTextForms,
} from './search-text-fold.util';

// 3R-RECHERCHE-SANS-ACCENTS-F5 — Hugo, 9 Dec 2026 at 14:30: « si je mets pas
// d'accent ou de ' par exemple a l'homme … il ne trouve pas le film ».
describe('searchTextForms / createSearchTitleMatcher', () => {
    it('folds accents and case, and reads each joiner as a space and as nothing', () => {
        expect(searchTextForms('À l’Homme')).toEqual({
            spaced: 'a l homme',
            glued: 'a lhomme',
        });
        expect(searchTextForms("  Grey's   Anatomy ")).toEqual({
            spaced: 'grey s anatomy',
            glued: 'greys anatomy',
        });
        expect(searchTextForms('Spider-Man')).toEqual({
            spaced: 'spider man',
            glued: 'spiderman',
        });
        // « ´ » taken out before NFKD, which would make it a space and a mark.
        expect(searchTextForms('l´homme').glued).toBe('lhomme');
        expect(searchTextForms('İnşaat').spaced).toBe('insaat');
    });

    it('matches what is typed in either form, the term folded once', () => {
        const matches = createSearchTitleMatcher('a lhomme');
        expect(matches('À l’homme qui rit')).toBe(true);
        expect(matches("A L'HOMME")).toBe(true);
        expect(matches('Homme de fer')).toBe(false);
        expect(createSearchTitleMatcher("a l'homme")('À l’homme')).toBe(true);
        expect(createSearchTitleMatcher('amelie')('Amélie')).toBe(true);
        expect(createSearchTitleMatcher('Amélie')('Amelie')).toBe(true);
        expect(createSearchTitleMatcher('spiderman')('Spider-Man')).toBe(true);
        // The plain path: an ASCII title without joiners is only lower-cased.
        expect(createSearchTitleMatcher('family')('Family film')).toBe(true);
        expect(createSearchTitleMatcher('family')('Fam ily')).toBe(false);
        // A blank term matches nothing.
        expect(createSearchTitleMatcher('  ')('Anything')).toBe(false);
    });

    it('leaves foldSearchText as the lists’ filters use it, accents kept', () => {
        expect(foldSearchText('Amélie')).toBe('amélie');
    });
});

describe('foldSearchText', () => {
    it('folds the Turkish dotted capital I onto a plain lower-case i (issue #609)', () => {
        expect(foldSearchText('İnşaat Kanalı')).toBe('inşaat kanalı');
        expect(
            foldSearchText('İnşaat Kanalı').includes(foldSearchText('inş'))
        ).toBe(true);
        expect(foldSearchText('İnş')).toBe(foldSearchText('inş'));
    });

    it.each([
        ['Ünlü Şef', 'ünlü şef'],
        ['ÇANAKKALE', 'çanakkale'],
        ['Первый канал HD', 'первый канал hd'],
        ['Ёжик', 'ёжик'],
        ['Йога для всех', 'йога для всех'],
        ['Ελλάδα Σήμερα', 'ελλάδα σήμερα'],
        ['Amélie', 'amélie'],
        ['Straße', 'straße'],
    ])(
        'keeps precomposed letters of other scripts intact: %s',
        (input, expected) => {
            expect(foldSearchText(input)).toBe(expected);
        }
    );

    it.each([
        ['Amélie', 'Amélie'],
        ['İnşaat', 'İnşaat'],
        ['Ёжик', 'Ёжик'],
        ['Йога', 'Йога'],
        ['Ünlü', 'Ünlü'],
        ['Ά', 'Ά'],
    ])(
        'folds canonically equivalent spellings of %s to one string',
        (precomposed, decomposed) => {
            expect(foldSearchText(decomposed)).toBe(
                foldSearchText(precomposed)
            );
        }
    );

    it('stays accent-sensitive, unlike the diacritic-folding SQL index', () => {
        // The renderer filters were accent-sensitive before this helper and
        // stay so: only marks that cannot compose are dropped. Accent-blind
        // matching is the FTS index's own behaviour, not this fold's.
        expect(foldSearchText('Amélie')).not.toBe(foldSearchText('Amelie'));
    });

    it('does not fold the dotless ı onto i', () => {
        // The Turkish I/ı pair is a separate letter, not a case form of i;
        // it is deliberately left alone (see the FTS index, which does not
        // fold it either).
        expect(foldSearchText('Işık')).toBe('işık');
        expect(foldSearchText('ışık')).toBe('ışık');
    });
});
