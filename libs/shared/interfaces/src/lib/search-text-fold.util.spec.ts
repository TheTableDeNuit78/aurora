import {
    createSearchTitleMatcher,
    foldSearchCase,
    foldSearchIndexLetters,
    foldSearchLetters,
    foldSearchText,
    SEARCH_INDEX_LETTER_FOLDS,
    searchTextForms,
} from './search-text-fold.util';
import { normalizeSearchMatchText } from './title-search.util';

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
        expect(searchTextForms('Mission: l’Impossible')).toEqual({
            spaced: 'mission l impossible',
            glued: 'mission limpossible',
        });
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

    it('folds as the lists’ filters do; only foldSearchCase keeps accents', () => {
        expect(foldSearchText('Amélie')).toBe('amelie');
        expect(foldSearchCase('Amélie')).toBe('amélie');
    });
});

describe('foldSearchCase (IPTVnator’s fold, accents kept)', () => {
    it('folds the Turkish dotted capital I onto a plain lower-case i (issue #609)', () => {
        expect(foldSearchCase('İnşaat Kanalı')).toBe('inşaat kanalı');
        expect(
            foldSearchCase('İnşaat Kanalı').includes(foldSearchCase('inş'))
        ).toBe(true);
        expect(foldSearchCase('İnş')).toBe(foldSearchCase('inş'));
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
            expect(foldSearchCase(input)).toBe(expected);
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
            expect(foldSearchCase(decomposed)).toBe(
                foldSearchCase(precomposed)
            );
        }
    );

    it('stays accent-sensitive, unlike the diacritic-folding SQL index', () => {
        // IPTVnator's renderer filters were accent-sensitive with this fold,
        // which stays so (they now use foldSearchText, accents gone): only
        // marks that cannot compose are dropped. Accent-blind
        // matching is the FTS index's own behaviour, not this fold's.
        expect(foldSearchCase('Amélie')).not.toBe(foldSearchCase('Amelie'));
    });

    it('does not fold the dotless ı onto i', () => {
        // The Turkish I/ı pair is a separate letter, not a case form of i;
        // it is deliberately left alone (see the FTS index, which does not
        // fold it either).
        expect(foldSearchCase('Işık')).toBe('işık');
        expect(foldSearchCase('ışık')).toBe('ışık');
    });
});

// 3R-FILTRES-SANS-ACCENTS-F5 — Hugo, 9 Dec 2026 at 14:30: « quand on
// recherche un film ou serie ou autre si je mets pas d'accent ou de ' … il ne
// trouve pas ». The fold of every list's filter, on both sides of `includes`.
describe('foldSearchText (the lists’ filters)', () => {
    const finds = (title: string, typed: string): boolean =>
        foldSearchText(title).includes(foldSearchText(typed.trim()));

    it.each([
        ['Amélie', 'amelie'],
        ['Ünlü Şef', 'unlu sef'],
        ['ÇANAKKALE', 'canakkale'],
        ['İnşaat Kanalı', 'insaat kanali'],
        ['Ёжик', 'ежик'],
        ['Ελλάδα Σήμερα', 'ελλαδα σημερα'],
        ['ΟΔΥΣΣΕΑΣ', 'οδυσσεασ'],
        ['Le Cœur des hommes', 'le coeur des hommes'],
        ['Æon Flux', 'aeon flux'],
        ['L’Homme', 'lhomme'],
        ["Grey's  Anatomy", 'greys anatomy'],
        ['FR - TF1', 'fr tf1'],
        ['Spider‐Man', 'spiderman'],
        ['l´homme', 'lhomme'],
        ['TF1 ᴴᴰ', 'tf1 hd'],
        // 3R-RECHERCHE-PC-OE-I-SANS-POINT-F5: the letters no accent comes
        // off, typed as the keyboard writes them.
        ['Straße', 'strasse'],
        ['Białystok', 'bialystok'],
        ['ŁÓDŹ', 'lodz'],
        ['Lillestrøm', 'lillestrom'],
        ['ÞÓR', 'thor'],
        ['Đorđe', 'dorde'],
        ['Ðorðe', 'dorde'],
        ['Family Film', 'family film'],
        // 3R-FILTRES-DEUX-POINTS-F6: the signs of a title, typed without.
        ['FR - Mission : Impossible (1996)', 'fr mission impossible 1996'],
        ['Mission:Impossible', 'mission impossible'],
        ['|FR| M6, «Zone interdite»…', 'fr m6 zone interdite'],
        ['Vol.2_VOSTFR [24/7]!', 'vol 2 vostfr 24 7'],
        ['Mission： Impossible', 'mission impossible'],
        ['FR - CANAL+ #1 & A&E', 'fr canal+ #1 & a&e'],
    ])('folds %s to %s', (title, folded) => {
        expect(foldSearchText(title)).toBe(folded);
    });

    it('finds a title typed without its accents, apostrophe or hyphen', () => {
        expect(finds('Amélie', 'amelie')).toBe(true);
        expect(finds('Amelie', 'Amélie')).toBe(true);
        expect(finds('À L’HOMME QUI RIT', 'a lhomme')).toBe(true);
        expect(finds('À L’HOMME QUI RIT', "a l'homme")).toBe(true);
        expect(finds('FR - TF1 HD', 'fr tf1')).toBe(true);
        expect(finds('Spider-Man', 'spiderman')).toBe(true);
        expect(finds('İnşaat Kanalı', 'inş')).toBe(true);
        expect(finds('ΟΔΥΣΣΕΑΣ', 'ΟΔΥΣ')).toBe(true);
        expect(finds('Le Cœur des hommes', 'coeur')).toBe(true);
        expect(finds('UEFA | Białystok vs Lillestrøm', 'bialystok')).toBe(true);
        expect(finds('UEFA | Białystok vs Lillestrøm', 'lillestrom')).toBe(
            true
        );
        expect(finds('Mia und der weiße Löwe', 'weisse')).toBe(true);
        expect(finds('Mia und der weiße Löwe', 'weiße')).toBe(true);
        expect(finds('Amélie', 'alien')).toBe(false);
        // « j'oubliais 2 petits points » (Hugo, 23 Dec 2026 at 03:38), and a
        // title pasted with its own signs, or cut on one of them.
        const mission = 'FR - Mission : Impossible - Fallout (2018)';
        for (const typed of [
            'mission impossible',
            'mission: impossible',
            'Mission : Impossible - Fallout',
            'impossible fallout 2018',
            'mission :',
            '(2018)',
        ]) {
            expect([typed, finds(mission, typed)]).toEqual([typed, true]);
        }
        expect(finds('FR - CANAL HD', 'canal+')).toBe(false);
    });

    it('folds canonically equivalent spellings to one string', () => {
        for (const word of ['Amélie', 'İnşaat', 'Ёжик', 'Йога', 'Ünlü', 'Ά']) {
            expect(foldSearchText(word.normalize('NFD'))).toBe(
                foldSearchText(word.normalize('NFC'))
            );
        }
    });

    it('keeps what is a letter, not an accent', () => {
        // The vowel signs of Hindi and the Japanese voicing marks.
        expect(foldSearchText('हिन्दी')).toBe('हिन्दी');
        expect(foldSearchText('ガンダム')).not.toBe(foldSearchText('カンタム'));
    });

    it('meets the Turkish ı and its capital, the plain I', () => {
        // toLowerCase() makes « IŞIK » « işik »: without « ı » → « i »,
        // « ışık » typed would never meet a title in capitals.
        expect(foldSearchText('IŞIK')).toBe('isik');
        expect(foldSearchText('Işık')).toBe('isik');
        expect(foldSearchText('ışık')).toBe('isik');
        expect(finds('IŞIK TV', 'ışık')).toBe(true);
        expect(finds('Işık', 'isik')).toBe(true);
    });

    it('finds all that the accent-keeping fold found, and is stable', () => {
        const titles = [
            'À l’Homme qui rit',
            'FR - TF1  HD',
            "Grey's Anatomy",
            'İnşaat Kanalı',
            'ΟΔΥΣΣΕΑΣ',
            'Le Cœur des hommes',
            'Ёжик в тумане',
            'TF1 ᴴᴰ',
            'Ama' + String.fromCodePoint(0x301) + 'lie, décomposée',
            'Straße Białystok',
            'ÞÓR Lillestrøm',
            '|FR| Mission : Impossible (2018)…',
        ];
        for (const title of titles) {
            const points = Array.from(title);
            const folded = foldSearchText(title);
            expect(foldSearchText(folded)).toBe(folded);
            for (let start = 0; start < points.length; start += 1) {
                for (let end = start + 1; end <= points.length; end += 1) {
                    const typed = points.slice(start, end).join('').trim();
                    if (foldSearchCase(title).includes(foldSearchCase(typed))) {
                        expect([title, typed, finds(title, typed)]).toEqual([
                            title,
                            typed,
                            true,
                        ]);
                    }
                }
            }
        }
    });
});

// 3R-RECHERCHE-PC-OE-I-SANS-POINT-F5: the PC's title index holds its titles
// folded by this table (libs/shared/database content-title-fold), the search
// folds its words by it: both must give one string.
describe('foldSearchIndexLetters (the PC title index)', () => {
    it.each([
        ['cœur', 'coeur'],
        ['CŒUR', 'CoeUR'],
        ['białystok', 'bialystok'],
        ['Łowcy', 'lowcy'],
        ['weiße', 'weisse'],
        ['lillestrøm', 'lillestrom'],
        ['ışık', 'işik'],
        ['ΕΛΛΆΔΑ', 'ΕΛΛαΔΑ'],
        ['σήμερα', 'σημερα'],
        ['Ёжик', 'ежик'],
        ['TF1 ᴴᴰ', 'TF1 hd'],
        ['ᴿᴬᵂ', 'raw'],
        ['x²', 'x2'],
    ])('folds %s to %s', (typed, folded) => {
        expect(foldSearchIndexLetters(typed)).toBe(folded);
    });

    it('leaves the case and the Latin accents to the index', () => {
        // remove_diacritics folds « é », « ç », « ş »; the tokenizer the case.
        expect(foldSearchIndexLetters('Amélie')).toBe('Amélie');
        expect(foldSearchIndexLetters('Ünlü Şef')).toBe('Ünlü Şef');
        expect(foldSearchIndexLetters('Dragon Ball')).toBe('Dragon Ball');
    });

    it('lists one letter per entry, none typed for another, each capital beside its small letter', () => {
        const letters = SEARCH_INDEX_LETTER_FOLDS.map(([letter]) => letter);
        expect(new Set(letters).size).toBe(letters.length);
        for (const [letter, typed] of SEARCH_INDEX_LETTER_FOLDS) {
            expect([letter, Array.from(letter)]).toEqual([letter, [letter]]);
            // The SQL replaces one letter after another: a letter typed for
            // one must not be replaced again by the next.
            expect(
                [...typed].filter((point) => letters.includes(point))
            ).toEqual([]);
            const small = letter.toLowerCase();
            if (small !== letter && Array.from(small).length === 1) {
                expect([letter, letters.includes(small)]).toEqual([
                    letter,
                    true,
                ]);
            }
        }
    });

    it('types each small capital, modifier letter and superscript digit as its compatibility form', () => {
        const marks = SEARCH_INDEX_LETTER_FOLDS.filter(
            ([letter]) =>
                letter.normalize('NFKD').length === 1 &&
                /[a-z0-9]/i.test(letter.normalize('NFKD'))
        );
        expect(marks).toHaveLength(54);
        for (const [letter, typed] of marks) {
            expect([letter, typed]).toEqual([
                letter,
                letter.normalize('NFKD').toLowerCase(),
            ]);
        }
    });

    it('folds a word the same once or twice', () => {
        const all = SEARCH_INDEX_LETTER_FOLDS.map(([letter]) => letter).join(
            ''
        );
        const once = foldSearchIndexLetters(all);
        expect(foldSearchIndexLetters(once)).toBe(once);
    });
});

// 3R-RECHERCHE-PC-OE-I-SANS-POINT-F5 (window 5, 12 Dec 2026): the PC's search
// ranks the titles its index found through this fold — without it, « coeur »
// found « Le Cœur des hommes » in the index and the ranking threw it away.
describe('foldSearchLetters (the PC search’s words and ranking)', () => {
    it.each([
        ['le cœur des hommes', 'le coeur des hommes'],
        ['białystok vs lillestrøm', 'bialystok vs lillestrom'],
        ['weiße', 'weisse'],
        ['łowcy', 'lowcy'],
        ['karısık', 'karisik'],
        // the letters only: its accents are off before (normalizeSearchMatchText)
        ['þor', 'thor'],
        ['đakovo', 'dakovo'],
        ['οδυς', 'οδυσ'],
    ])('folds %s to %s', (value, folded) => {
        expect(foldSearchLetters(value)).toBe(folded);
    });

    it('returns a value of printable ASCII as it is', () => {
        const plain = 'coeur de pirate';
        expect(foldSearchLetters(plain)).toBe(plain);
    });

    it('meets the index: each letter of its table and what is typed for it read alike', () => {
        // As the PC's search reads a word (`normalizeSearchMatchText`,
        // content-search.util): its compatibility form, the accents off, in
        // lower case, then this fold.
        const accents = new RegExp(
            `[${String.fromCharCode(0x300)}-${String.fromCharCode(0x36f)}]`,
            'g'
        );
        const read = (value: string) =>
            foldSearchLetters(
                value.normalize('NFKD').replace(accents, '').toLowerCase()
            );
        for (const [letter, typed] of SEARCH_INDEX_LETTER_FOLDS) {
            expect([letter, read(letter)]).toEqual([letter, read(typed)]);
        }
    });

    // 5-TEL-1RE-RECHERCHE-PLIE-TOUS-LES-NOMS-F7: the phone folds its whole
    // catalog for its first search.
    it('reads each letter as the text folded whole, worked out once', () => {
        const whole = (value: string) =>
            foldSearchLetters(
                value
                    .normalize('NFKD')
                    .replace(/[\u0300-\u036f]/g, '')
                    .toLowerCase()
            )
                .replace(/[^\p{L}\p{N}]+/gu, ' ')
                .trim();
        const titles = [
            'ΟΔΥΣ ΟΔΥΣΣΕΑΣ',
            'Ame\u0301lie, le cœur',
            'İNŞAAT ışık',
            '한국 드라마',
            'ドラマ がぎぐ',
            '𝐒𝐩𝐨𝐫𝐭 Ⓢⓟ ᴴᴰ',
            '½ l´homme… №5',
            'हिन्दी ไทย',
            '  FR -  Up (2009) ',
            '',
        ];
        // The first two planes, and the ideographs kept for compatibility:
        // the letters beyond them read as they are.
        for (const [from, to] of [
            [0, 0x1ffff],
            [0x2f800, 0x2fa1f],
        ]) {
            for (let point = from; point <= to; point += 1)
                titles.push(`a${String.fromCodePoint(point)}b`);
        }
        expect(
            titles.filter(
                (title) => normalizeSearchMatchText(title) !== whole(title)
            )
        ).toEqual([]);

        const worked = jest.spyOn(String.prototype, 'normalize');
        for (const title of titles) normalizeSearchMatchText(title);
        expect(worked).not.toHaveBeenCalled();
        worked.mockRestore();
    });
});
