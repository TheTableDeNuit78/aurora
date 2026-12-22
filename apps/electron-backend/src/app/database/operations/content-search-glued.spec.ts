import {
    buildFoldedWordFtsMatchQuery,
    buildGluedCompoundFtsMatchQuery,
    buildLabelledTitleFtsMatchQuery,
    getGluedWordSpellings,
    hasWordJoiner,
    normalizeGluedSearchText,
    scoreSearchTextMatch,
} from './content-search.util';

// 3R-RECHERCHE-SANS-ACCENTS-F5 — Hugo, 9 Dec 2026 at 14:30: « quand on
// recherche un film ou serie ou autre si je mets pas d'accent ou de ' par
// exemple a l'homme ect il ne trouve pas le film ou serie je trouve ca
// dommage ». The pure side: the glued form, the spellings the index is asked
// for, and the ranking that keeps what they find.
describe('content-search.util — a title typed without its accents, apostrophe or hyphen', () => {
    it('glues the apostrophes and hyphens between two letters, folding accents and case', () => {
        expect(normalizeGluedSearchText('À l’Homme')).toBe('a lhomme');
        expect(normalizeGluedSearchText("L'Étranger")).toBe('letranger');
        expect(normalizeGluedSearchText('Spider-Man: No Way Home')).toBe(
            'spiderman no way home'
        );
        expect(normalizeGluedSearchText("Grey's Anatomy")).toBe(
            'greys anatomy'
        );
        // A label's separator is no joiner: it stays a space.
        expect(normalizeGluedSearchText('FR - Up')).toBe('fr up');
        // A decomposed « é » before the joiner, and « ´ » as an apostrophe.
        expect(normalizeGluedSearchText('Né-e')).toBe('nee');
        expect(normalizeGluedSearchText('l´homme')).toBe('lhomme');
        expect(normalizeGluedSearchText(undefined)).toBe('');
    });

    it('says when the glued form can differ', () => {
        expect(hasWordJoiner('L’homme')).toBe(true);
        expect(hasWordJoiner('Spider-Man')).toBe(true);
        expect(hasWordJoiner('Lhomme')).toBe(false);
        expect(hasWordJoiner(undefined)).toBe(false);
    });

    it('asks the index for the word with an apostrophe or a hyphen put back anywhere', () => {
        const spellings = getGluedWordSpellings('lhomme');
        expect(spellings[0]).toBe('lhomme');
        expect(spellings).toEqual(
            expect.arrayContaining(["l'homme", 'l’homme', 'l-homme'])
        );
        // 5 places between 6 letters, 3 joiners each, and the word itself.
        expect(spellings).toHaveLength(16);
        expect(getGluedWordSpellings('greys')).toContain("grey's");
        expect(getGluedWordSpellings('spiderman')).toContain('spider-man');
        // Typed with its accent or its apostrophe: the same folded spellings.
        expect(getGluedWordSpellings("L'Étranger")).toEqual(
            getGluedWordSpellings('letranger')
        );
        // Too short for the index, or not one plain word once glued.
        expect(getGluedWordSpellings('up')).toEqual([]);
        expect(getGluedWordSpellings('a&e')).toEqual([]);
        // A very long word keeps its own spelling only.
        expect(getGluedWordSpellings('a'.repeat(21))).toEqual(['a'.repeat(21)]);
    });

    it('builds the folded pass’s match query of a word and of a joined word', () => {
        const word = buildFoldedWordFtsMatchQuery(['café', 'cafe']);
        expect(word.startsWith('("café" OR "cafe" OR ')).toBe(true);
        expect(word).toContain('"caf\'e"');
        expect(word).toContain('"c’afe"');
        // A word too short for the index has none, as before.
        expect(buildFoldedWordFtsMatchQuery(['up'])).toBe('');
        const joined = buildGluedCompoundFtsMatchQuery("l'homme");
        expect(joined).toContain('"l’homme"');
        expect(joined).toContain('"l\'homme"');
        expect(buildGluedCompoundFtsMatchQuery('a&e')).toBe('');
    });

    it('finds a short first word typed without its accent at the start of a name, in the folded pass only', () => {
        const typed = buildLabelledTitleFtsMatchQuery("a l'homme");
        const folded = buildLabelledTitleFtsMatchQuery("a l'homme", 'folded');
        expect(typed).toBe('("- a" OR ": a" OR "| a" OR "  a") AND "homme"');
        expect(folded).toBe(
            '("- a" OR ": a" OR "| a" OR "  a" OR "a l") AND "homme"'
        );
        // A glued next word: its spellings with the apostrophe put back.
        const glued = buildLabelledTitleFtsMatchQuery('a lhomme', 'folded');
        expect(glued).toContain('"a l"');
        expect(glued).toContain('"l’homme"');
        // Without another word of 3 letters or more, no start phrase:
        // « a l » alone would be a large part of the catalogue.
        expect(buildLabelledTitleFtsMatchQuery('a la', 'folded')).toBe(
            buildLabelledTitleFtsMatchQuery('a la')
        );
        expect(buildLabelledTitleFtsMatchQuery('up', 'folded')).toBe(
            buildLabelledTitleFtsMatchQuery('up')
        );
    });

    it('ranks a title found only glued, and nothing it did not rank before changes', () => {
        expect(scoreSearchTextMatch('À l’homme qui rit', 'a lhomme')).toBe(10);
        expect(scoreSearchTextMatch('L’Homme qui rit', 'lhomme qui rit')).toBe(
            0
        );
        expect(scoreSearchTextMatch('Le fils de l’homme', 'lhomme')).toBe(20);
        expect(scoreSearchTextMatch("Grey's Anatomy", 'greys anatomy')).toBe(0);
        expect(scoreSearchTextMatch('Spider-Man', 'spiderman')).toBe(0);
        expect(
            scoreSearchTextMatch('FR - L’Étranger (1967)', 'letranger')
        ).toBe(20);
        // Already found as written: the same score as before.
        expect(scoreSearchTextMatch('Lhomme', "l'homme")).toBe(50);
        expect(scoreSearchTextMatch('À l’homme qui rit', 'a l homme')).toBe(10);
        expect(scoreSearchTextMatch('À l’homme qui rit', "a l'homme")).toBe(10);
        // A short first word stays anchored to the start of the name, or to
        // the whole phrase typed (« Voyage à l’homme » holds « a lhomme »).
        expect(
            scoreSearchTextMatch('Le Fils de l’Homme', 'a lhomme')
        ).toBeNull();
        expect(scoreSearchTextMatch('Voyage à l’homme', 'a lhomme')).toBe(40);
        // Neither side has a joiner: nothing more is tried.
        expect(scoreSearchTextMatch('Homme', 'lhomme')).toBeNull();
    });
});
