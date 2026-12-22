import {
    ALSO_IN_FRENCH_CATEGORY_IDS,
    ALSO_IN_FRENCH_CATEGORY_NAME,
} from '@iptvnator/shared/interfaces';
import {
    hiddenFrenchCategories,
    isFrenchCategory,
    type FrenchHiddenCategoryRow,
} from './french-hidden-categories';

const row = (
    id: number,
    name: string,
    hidden: boolean,
    xtream_id = 100 + id
): FrenchHiddenCategoryRow => ({ id, name, hidden, xtream_id });

/** Films' list of the acceptance: three French, one English, one untagged. */
const films = (dramaHidden = true): FrenchHiddenCategoryRow[] => [
    row(1, 'FR| Action', true),
    row(2, 'FR| Comédie', true),
    row(3, 'FR| Drame', dramaHidden),
    row(4, 'EN| Action', true),
    row(5, 'Nouveautés', false),
];

describe('hiddenFrenchCategories (3R-CATEGORIES-FR-CACHEES C)', () => {
    it('gives every French category when all of them are hidden', () => {
        expect(hiddenFrenchCategories(films(), true).map((c) => c.id)).toEqual([
            1, 2, 3,
        ]);
    });

    it('gives nothing once one French category is shown', () => {
        expect(hiddenFrenchCategories(films(false), true)).toEqual([]);
    });

    it('gives nothing with "Show French content only" off', () => {
        expect(hiddenFrenchCategories(films(), false)).toEqual([]);
    });

    it('gives nothing when the list has no French category', () => {
        expect(
            hiddenFrenchCategories(
                [
                    row(1, 'EN| Action', true),
                    row(2, 'Nouveautés', true),
                    row(3, '|4K| Nature', true),
                ],
                true
            )
        ).toEqual([]);
    });

    it('leaves out « Aussi en français », shown first by the app itself', () => {
        const list = [
            row(
                9,
                ALSO_IN_FRENCH_CATEGORY_NAME,
                false,
                ALSO_IN_FRENCH_CATEGORY_IDS.movies
            ),
            ...films(),
        ];
        expect(hiddenFrenchCategories(list, true).map((c) => c.id)).toEqual([
            1, 2, 3,
        ]);
        expect(
            hiddenFrenchCategories(
                [
                    row(
                        9,
                        'Aussi en français',
                        false,
                        ALSO_IN_FRENCH_CATEGORY_IDS.series
                    ),
                ],
                true
            )
        ).toEqual([]);
    });

    it('leaves out « Aussi en français » by any one of its three signs', () => {
        // 3R-CATEGORIES-FR-CACHEES-B-STRYKER: each sign alone, on a hidden
        // row the notice would count otherwise (a French name).
        expect(isFrenchCategory(ALSO_IN_FRENCH_CATEGORY_NAME)).toBe(true);
        const list = [
            ...films(),
            row(11, 'FR| Films', true, ALSO_IN_FRENCH_CATEGORY_IDS.movies),
            row(12, 'FR| Séries', true, ALSO_IN_FRENCH_CATEGORY_IDS.series),
            row(13, ALSO_IN_FRENCH_CATEGORY_NAME, true),
        ];
        expect(hiddenFrenchCategories(list, true).map((c) => c.id)).toEqual([
            1, 2, 3,
        ]);
        // Without those signs, the same rows are counted.
        const plain = [
            ...films(),
            row(11, 'FR| Films', true),
            row(12, 'FR| Séries', true),
        ];
        expect(hiddenFrenchCategories(plain, true).map((c) => c.id)).toEqual([
            1, 2, 3, 11, 12,
        ]);
    });

    it('reads a stored 1 as hidden, as the categories dialog does', () => {
        const stored = [
            { id: 1, name: 'FR| Action', hidden: 1 as unknown as boolean },
        ];
        expect(hiddenFrenchCategories(stored, true)).toEqual(stored);
    });

    it('counts the 5 « FR - » of the mock provider’s 16, not « Nouveautés » nor « 4K »', () => {
        // apps/xtream-mock-server/src/app/scenarios.ts, PREFIXED_CATEGORY_NAMES
        // (the `prefixes` account of the Electron e2e).
        const names = [
            'Nouveautés',
            'FR - Action',
            'VOD | Drame',
            '|4K| Aventure',
            'FR - Comédie',
            'CINÉ - Classiques',
            'VOD | Enfants',
            'FR - Drame',
            '|4K| Nature',
            'Documentaires',
            'VOD | Action',
            'FR - Enfants',
            'SPORT: Football',
            '|4K| Espace',
            'VOD | Science-fiction',
            'FR - Policier',
        ];
        const list = names.map((name, index) => row(index + 1, name, true));
        expect(hiddenFrenchCategories(list, true).map((c) => c.name)).toEqual([
            'FR - Action',
            'FR - Comédie',
            'FR - Drame',
            'FR - Enfants',
            'FR - Policier',
        ]);
    });
});

describe('isFrenchCategory', () => {
    it.each([
        ['FR| Action', true],
        ['FR - Comédie', true],
        ['VOD | VF', true],
        ['EU | FRANCE SPORT', true],
        ['BE | Films', true],
        ['EN| Action', false],
        ['VOD - DOCUMENTAIRE [NL]', false],
        ['Nouveautés', false],
        ['4K', false],
        ['|4K| Aventure', false],
        ['VOD | Action', false],
        ['', false],
        [null, false],
    ])('%s → %s', (name, french) => {
        expect(isFrenchCategory(name)).toBe(french);
    });
});
