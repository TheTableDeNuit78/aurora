import {
    cardTitleTranslation,
    sameTitleLetters,
    sameTitleWords,
    setCardTitleTranslator,
    titleReadableBeside,
    withoutDirectionMarks,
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

// 3B-TITRES-TMDB-INVISIBLE (Hugo, 3 Dec 2026 at 13:57: « Je te donne mon go
// pour coder ta question 5 »): 2 of the 3 193 French names of his real base
// began with an invisible U+200E; no card's name wears a direction mark.
describe('a card’s name without its invisible direction marks', () => {
    it('drops the direction marks, wherever they are, and keeps the joiners', () => {
        expect(withoutDirectionMarks('\u200ELa Bataille d’Oslo')).toBe(
            'La Bataille d’Oslo'
        );
        expect(
            withoutDirectionMarks(
                "\u200F\u202ALes Justiciers\u2069 de l'Ombre\uFEFF"
            )
        ).toBe("Les Justiciers de l'Ombre");
        expect(withoutDirectionMarks('a\u200Cb\u200Dc')).toBe(
            'a\u200Cb\u200Dc'
        );
        expect(withoutDirectionMarks('\u200B\u200E')).toBe('');
        expect(withoutDirectionMarks('Ronin')).toBe('Ronin');
    });

    it('drops each mark of the list, and only them, the same result twice', () => {
        for (const mark of [
            '\u200B',
            '\u200E',
            '\u200F',
            '\u202A',
            '\u202B',
            '\u202C',
            '\u202D',
            '\u202E',
            '\u2066',
            '\u2067',
            '\u2068',
            '\u2069',
            '\uFEFF',
        ])
            expect(
                withoutDirectionMarks(`${mark}La${mark} Bataille${mark}`)
            ).toBe('La Bataille');
        // Their neighbours stay: French spacing (U+202F before « ! »), the
        // no-break space, the word joiner.
        for (const kept of ['Moulin Rouge\u202F!', 'Le\u00A0Mans', 'a\u2060b'])
            expect(withoutDirectionMarks(kept)).toBe(kept);
        const once = withoutDirectionMarks('\u200E La Bataille d’Oslo \u200F');
        expect(once).toBe('La Bataille d’Oslo');
        expect(withoutDirectionMarks(once)).toBe(once);
    });

    it('the cards wear the name without its marks, at L in an A→Z sort; marks alone are no name', () => {
        const marked: Record<string, string> = {
            'FR - Battle of Oslo (2025)': '\u200ELa Bataille d’Oslo',
            'FR - Marks (2024)': '\u200B\u200E',
        };
        setCardTitleTranslator((raw) => marked[raw]);
        expect(cardTitleTranslation('FR - Battle of Oslo (2025)')).toBe(
            'La Bataille d’Oslo'
        );
        expect(titleDisplay('FR - Battle of Oslo (2025)').cardName).toBe(
            'La Bataille d’Oslo (2025)'
        );
        expect(
            [
                'Zodiac',
                titleDisplay('FR - Battle of Oslo (2025)').name,
                'Avatar',
            ].sort()
        ).toEqual(['Avatar', 'La Bataille d’Oslo', 'Zodiac']);
        expect(cardTitleTranslation('FR - Marks (2024)')).toBeNull();
        expect(titleDisplay('FR - Marks (2024)').cardName).toBe('Marks (2024)');
    });
});
