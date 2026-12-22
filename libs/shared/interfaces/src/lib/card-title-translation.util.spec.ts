import {
    cardTitleTranslation,
    sameTitleLetters,
    sameTitleWords,
    setCardTitleTranslator,
    titleReadableBeside,
} from './card-title-translation.util';
import {
    providerTitleDisplay,
    titleDisplay,
} from './content-title-display.util';

// C144 a (Hugo, 25 Nov 2026 at 16:22): TMDB's French name on every card, the
// provider's language label and year kept; nothing changes without it.
const FRENCH: Record<string, string> = {
    'FR - The Odyssey (2026)': "L'Odyssée",
    'FR - Dune 4K (2021)': 'Dune : Première partie',
    'FR - Blank (2020)': '   ',
};

afterEach(() => setCardTitleTranslator(null));

describe('the cards in TMDB’s words', () => {
    it('keeps the provider’s words while nothing is installed', () => {
        expect(cardTitleTranslation('FR - The Odyssey (2026)')).toBeNull();
        expect(titleDisplay('FR - The Odyssey (2026)')).toEqual({
            name: 'The Odyssey',
            cardName: 'The Odyssey (2026)',
            language: 'FR',
            year: 2026,
        });
    });

    it('writes TMDB’s name in the provider’s place, its label and year kept', () => {
        setCardTitleTranslator((raw) => FRENCH[raw]);
        expect(titleDisplay('FR - The Odyssey (2026)')).toEqual({
            name: "L'Odyssée",
            cardName: "L'Odyssée (2026)",
            language: 'FR',
            year: 2026,
        });
        // A provider's tag under the poster stays where it was.
        expect(titleDisplay('FR - Dune 4K (2021)').cardName).toBe(
            'Dune : Première partie 4K (2021)'
        );
        expect(providerTitleDisplay('FR - The Odyssey (2026)').cardName).toBe(
            'The Odyssey (2026)'
        );
    });

    it('leaves a title TMDB did not name, or named blank, as it was', () => {
        setCardTitleTranslator((raw) => FRENCH[raw]);
        expect(titleDisplay('FR - Wonka (2023)').cardName).toBe('Wonka (2023)');
        expect(titleDisplay('FR - Blank (2020)').cardName).toBe('Blank (2020)');
        expect(titleDisplay(null).cardName).toBe('');
    });

    it('asks again at every call, and answers a card with the same object', () => {
        let named = false;
        setCardTitleTranslator((raw) => (named ? FRENCH[raw] : null));
        const before = titleDisplay('FR - The Odyssey (2026)');
        named = true;
        const after = titleDisplay('FR - The Odyssey (2026)');
        expect(before.cardName).toBe('The Odyssey (2026)');
        expect(after.cardName).toBe("L'Odyssée (2026)");
        expect(titleDisplay('FR - The Odyssey (2026)')).toBe(after);
    });
});

describe('the two checks the sheet and the cards share', () => {
    it('refuses a title in a script the provider’s name does not use', () => {
        expect(titleReadableBeside('오징어 게임', 'FR - Squid Game')).toBe(
            false
        );
        expect(titleReadableBeside('Le Jeu du calmar', 'FR - Squid Game')).toBe(
            true
        );
        expect(titleReadableBeside('Брат', 'RU - Брат (1997)')).toBe(true);
    });

    it('reads case and accents aside', () => {
        expect(sameTitleWords('Amélie', 'AMELIE')).toBe(true);
        expect(sameTitleWords("L'Odyssée", 'The Odyssey')).toBe(false);
    });

    // The trial on 200 real titles (25 Nov 2026 at 19:13): 6 of its 22 names
    // only changed the punctuation, or dropped the provider's tag.
    it('sameTitleLetters: punctuation, spaces and a leading tag are no French name', () => {
        for (const [tmdb, provider] of [
            ["Le Testament d'Ann Lee", 'Le Testament d’Ann Lee'],
            ['Star Trek : Section 31', 'Star Trek: Section 31'],
            ['The Post Truth World', 'The Post-Truth World'],
            ['Moulin Rouge !', 'Moulin Rouge!'],
            [
                'Le Seigneur des anneaux : Les Anneaux de pouvoir',
                'Le Seigneur des anneaux - Les Anneaux de pouvoir',
            ],
            [
                'Watch the Sound with Mark Ronson',
                'A+ - Watch the Sound with Mark Ronson',
            ],
            ['AMÉLIE', 'Amelie'],
        ])
            expect(sameTitleLetters(tmdb, provider)).toBe(true);
        for (const [tmdb, provider] of [
            ['Malavita', 'The Family'],
            ['La Vengeance dans la peau', 'The Bourne Ultimatum'],
            [
                "De feu et d'eau : la création d'Avatar",
                'D+ - Fire and Water: Making the Avatar Films',
            ],
            ['Le Cercle : Rings', 'Rings'],
            ['Sound', 'A+ - Watch the Sound'],
        ])
            expect(sameTitleLetters(tmdb, provider)).toBe(false);
    });
});
