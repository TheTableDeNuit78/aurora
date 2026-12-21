import {
    setCardTitleTranslator,
    titlesToldApartByCountry,
} from '@iptvnator/shared/interfaces';
import { sheetHeading, sheetName, titleBesideYear } from './sheet-title';

// The old Aurora's sheet wrote the name without the provider's language tag
// and framed that language in the first chip (MovieDetailPage.tsx:448-458,
// notes/ecrans-ancien/fiche-serie.md:17-21). Seen in the app on 21 Nov 2026
// at 18:57: « FR - Un bon avocat (2026) », « FR - Wild Cards (CA) (2024) ».
describe('sheetHeading', () => {
    it('takes the language tag out of the title and keeps it apart', () => {
        expect(
            sheetHeading('FR - Wild Cards (CA) (2024)', '2024-03-27')
        ).toEqual({ title: 'Wild Cards (CA)', language: 'FR' });
        expect(sheetHeading('EN - Hope Floats (1998)', '1998-05-29')).toEqual({
            title: 'Hope Floats',
            language: 'EN',
        });
        // Quebec's codes are written out, as on the cards.
        expect(sheetHeading('QC - Les Boys', undefined)).toEqual({
            title: 'Les Boys',
            language: 'Québec',
        });
    });

    it('leaves a name without a language tag as it was', () => {
        expect(sheetHeading('Black Harbor (2026)', '2026-01-09')).toEqual({
            title: 'Black Harbor',
            language: null,
        });
        // A head that is a word, not a language: the name stays whole.
        expect(sheetHeading('DUNE - Part Two', '2024')).toEqual({
            title: 'DUNE - Part Two',
            language: null,
        });
        expect(sheetHeading(undefined, '2024')).toEqual({
            title: undefined,
            language: null,
        });
    });

    // D798 (21 Nov 2026): the sheet writes the closing country as its card
    // does — only where it tells two titles of the account apart, in full.
    it("keeps the closing country only where the account's titles need it", () => {
        const countries = {
            apart: titlesToldApartByCountry([
                'FR - Love Island (US) (2019)',
                'FR - Love Island (GB) (2019)',
                'FR - Wild Cards (CA) (2024)',
                'Melania Rea (2026) (IT)',
                'Melania Rea (2026) (BA)',
            ]),
            language: 'fr',
        };
        expect(
            sheetHeading(
                'FR - Love Island (US) (2019)',
                '2019-06-03',
                countries
            )
        ).toEqual({ title: 'Love Island (États-Unis)', language: 'FR' });
        expect(
            sheetHeading('FR - Wild Cards (CA) (2024)', '2024-03-27', countries)
        ).toEqual({ title: 'Wild Cards', language: 'FR' });
        // A long name after the year: the year still shows once.
        expect(
            sheetHeading('Melania Rea (2026) (BA)', '2026-01-09', countries)
        ).toEqual({
            title: 'Melania Rea (Bosnie-Herzégovine)',
            language: null,
        });
        // No account to compare with: the name as before.
        expect(
            sheetHeading('FR - Wild Cards (CA) (2024)', '2024-03-27', null)
        ).toEqual({ title: 'Wild Cards (CA)', language: 'FR' });
    });

    // D1202, the old sheet's `langueDuTitre(nom, catégorie)`
    // (MovieDetailPage.tsx:277): a title without a tag wears its category's.
    it("gives a title without a tag its category's language", () => {
        expect(
            sheetHeading(
                'Les Boys (1997)',
                '1997-12-05',
                null,
                'VOD | QC | Films'
            )
        ).toEqual({ title: 'Les Boys', language: 'Québec' });
        expect(
            sheetHeading('Dark', undefined, null, 'EU | GERMANY SERIES')
        ).toEqual({ title: 'Dark', language: 'DE' });
        // The title's own tag first.
        expect(
            sheetHeading('FR - Dark', undefined, null, 'EU | GERMANY SERIES')
        ).toEqual({ title: 'Dark', language: 'FR' });
        // A category that names no language: nothing, as before.
        expect(
            sheetHeading('DUNE - Part Two', '2024', null, 'VOD | Action')
        ).toEqual({ title: 'DUNE - Part Two', language: null });
        expect(sheetHeading(undefined, '2024', null, 'FR | Films')).toEqual({
            title: undefined,
            language: null,
        });
    });

    // H26 4-1 (Hugo's provider, read in his profile on 27 Nov 2026 at 00:02):
    // a film's detail names it without the list's tag (« Un bon avocat »),
    // its `movie_data` keeps it (« FR - Un bon avocat (2026) »). The language
    // came from the category alone, which the home page had not read: the
    // « FR » chip landed 357 ms after the sheet. The list's tag comes before
    // the category, as on the card (`cardLanguage`).
    it("reads the list's tag when the shown name has none, before the category", () => {
        expect(
            sheetHeading(
                'Un bon avocat',
                '2026-01-14',
                null,
                null,
                null,
                'FR - Un bon avocat (2026)'
            )
        ).toEqual({ title: 'Un bon avocat', language: 'FR' });
        // The list's tag wins over its category's language, as on the card.
        expect(
            sheetHeading(
                'Les Boys (1997)',
                '1997-12-05',
                null,
                'VOD | QC | Films',
                null,
                'FR - Les Boys (1997)'
            )
        ).toEqual({ title: 'Les Boys', language: 'FR' });
        // The shown name's own tag first.
        expect(
            sheetHeading(
                'EN - Hope Floats (1998)',
                '1998-05-29',
                null,
                null,
                null,
                'FR - Hope Floats (1998)'
            ).language
        ).toBe('EN');
        // A list name without a tag: the category, as before.
        expect(
            sheetHeading(
                'Les Boys (1997)',
                '1997-12-05',
                null,
                'VOD | QC | Films',
                null,
                'Les Boys (1997)'
            ).language
        ).toBe('Québec');
    });

    // The old sheet's title was TMDB's, the provider's name only without one
    // (MovieDetailPage.tsx:275 and 450, SeriesDetailPage.tsx:729). Hugo, 21 Nov
    // 2026 at 23:00 (« fait les 2 »). IPTVnator only enriches after a match it
    // is sure of (`pickConfidentMatch`, `assessProviderId`), so the title comes
    // with the poster and the plot already shown.
    describe("with TMDB's title", () => {
        it("shows TMDB's title and keeps the provider's name for the hint", () => {
            expect(
                sheetHeading(
                    'FR - THE GODFATHER (1972)',
                    '1972-03-14',
                    null,
                    null,
                    'Le Parrain'
                )
            ).toEqual({
                title: 'Le Parrain',
                language: 'FR',
                providerTitle: 'THE GODFATHER',
            });
            // The language still comes from the name, else the category.
            expect(
                sheetHeading(
                    'Les Boys (1997)',
                    '1997-12-05',
                    null,
                    'VOD | QC | Films',
                    'Les Boys'
                )
            ).toEqual({ title: 'Les Boys', language: 'Québec' });
        });

        it('gives no hint when both say the same thing', () => {
            expect(
                sheetHeading(
                    'EN - Hope Floats (1998)',
                    '1998-05-29',
                    null,
                    null,
                    'Hope Floats'
                )
            ).toEqual({ title: 'Hope Floats', language: 'EN' });
        });

        it('keeps the name when TMDB has nothing to say', () => {
            for (const tmdb of [undefined, null, '', '   ']) {
                expect(
                    sheetHeading(
                        'FR - Wild Cards (CA) (2024)',
                        '2024-03-27',
                        null,
                        null,
                        tmdb
                    )
                ).toEqual({ title: 'Wild Cards (CA)', language: 'FR' });
            }
        });

        // Without a French translation TMDB answers with the original title,
        // in its own script: « 오징어 게임 » would replace « Squid Game ».
        it("keeps the name when TMDB's title is in a script the name does not use", () => {
            expect(
                sheetHeading(
                    'KR - Squid Game (2021)',
                    '2021-09-17',
                    null,
                    null,
                    '오징어 게임'
                )
            ).toEqual({ title: 'Squid Game', language: 'KR' });
            expect(
                sheetHeading(
                    'RU - Brat (1997)',
                    '1997-05-17',
                    null,
                    null,
                    'Брат'
                )
            ).toEqual({ title: 'Brat', language: 'RU' });
            // A script the name already uses is no surprise.
            expect(
                sheetHeading(
                    'AR - باب الحارة',
                    undefined,
                    null,
                    null,
                    'باب الحارة 2'
                )
            ).toEqual({
                title: 'باب الحارة 2',
                language: 'AR',
                providerTitle: 'باب الحارة',
            });
            // A Latin title for a name in another script reads better here.
            expect(
                sheetHeading(
                    'AR - باب الحارة',
                    undefined,
                    null,
                    null,
                    'Bab Al-Hara'
                )
            ).toEqual({
                title: 'Bab Al-Hara',
                language: 'AR',
                providerTitle: 'باب الحارة',
            });
        });

        // Better than the old sheet, which wrote TMDB's title alone: two
        // titles the account tells apart by their country stay apart.
        it("keeps the country group the account's rules wrote", () => {
            const countries = {
                apart: titlesToldApartByCountry([
                    'FR - The Office (US) (2005)',
                    // The same year: only the country tells them apart.
                    'FR - The Office (GB) (2005)',
                    'FR - Wild Cards (CA) (2024)',
                ]),
                language: 'fr',
            };
            expect(
                sheetHeading(
                    'FR - The Office (US) (2005)',
                    '2005-03-24',
                    countries,
                    null,
                    'The Office'
                )
            ).toEqual({ title: 'The Office (États-Unis)', language: 'FR' });
            expect(
                sheetHeading(
                    'FR - The Office (US) (2005)',
                    '2005-03-24',
                    countries,
                    null,
                    'Le Bureau'
                )
            ).toEqual({
                title: 'Le Bureau (États-Unis)',
                language: 'FR',
                providerTitle: 'The Office (États-Unis)',
            });
            // Nothing told apart: no country, as on the card.
            expect(
                sheetHeading(
                    'FR - Wild Cards (CA) (2024)',
                    '2024-03-27',
                    countries,
                    null,
                    'Wild Cards : Duo de choc'
                )
            ).toEqual({
                title: 'Wild Cards : Duo de choc',
                language: 'FR',
                providerTitle: 'Wild Cards',
            });
            // The provider's own short group goes with its name.
            expect(
                sheetHeading(
                    'FR - Wild Cards (CA) (2024)',
                    '2024-03-27',
                    null,
                    null,
                    'Wild Cards : Duo de choc'
                )
            ).toEqual({
                title: 'Wild Cards : Duo de choc',
                language: 'FR',
                providerTitle: 'Wild Cards (CA)',
            });
            // D820: the Quebec version stays named.
            expect(
                sheetHeading(
                    'Les Boys QC (1997)',
                    '1997-12-05',
                    null,
                    null,
                    'Les Boys'
                )
            ).toEqual({
                title: 'Les Boys (Québec)',
                language: null,
            });
            // A TMDB title that already closes on its own group keeps it alone.
            expect(
                sheetHeading(
                    'FR - The Office (US) (2005)',
                    '2005-03-24',
                    countries,
                    null,
                    'The Office (US)'
                )
            ).toEqual({
                title: 'The Office (US)',
                language: 'FR',
                providerTitle: 'The Office (États-Unis)',
            });
        });

        it('takes a year closing the TMDB title off, as for the name', () => {
            expect(
                sheetHeading(
                    'FR - Dune (2021)',
                    '2021-09-15',
                    null,
                    null,
                    'Dune (2021)'
                )
            ).toEqual({ title: 'Dune', language: 'FR' });
        });
    });

    // C144 a (Hugo, 25 Nov 2026 at 16:22): the cards wear TMDB's French name
    // from the background pass; the sheet opens under it, before its own
    // TMDB title arrives, and the hint stays the provider's name.
    describe("with the card's French name", () => {
        afterEach(() => setCardTitleTranslator(null));

        it("opens under the card's name, the provider's as the hint", () => {
            setCardTitleTranslator((raw) =>
                raw === 'FR - The Odyssey (2026)' ? "L'Odyssée" : null
            );
            expect(
                sheetHeading('FR - The Odyssey (2026)', '2026-07-17')
            ).toEqual({
                title: "L'Odyssée",
                language: 'FR',
                providerTitle: 'The Odyssey',
            });
            // TMDB's own title, once the sheet has it, comes first.
            expect(
                sheetHeading(
                    'FR - The Odyssey (2026)',
                    '2026-07-17',
                    null,
                    null,
                    'L’Odyssée d’Ulysse'
                ).title
            ).toBe('L’Odyssée d’Ulysse');
            // A title the pass did not name keeps the provider's name.
            expect(sheetHeading('FR - Wonka (2023)', '2023-12-13')).toEqual({
                title: 'Wonka',
                language: 'FR',
            });
        });
    });
});

// The old Aurora's sheet: the name without its year, then « (2015) » beside
// it (notes/ecrans-ancien/fiche-film.md:400). The provider's own release tag
// must not show the year twice: « City of McFarland (2015) (2015) ».
describe('titleBesideYear', () => {
    it('drops a trailing bracketed tag that states the release year', () => {
        expect(titleBesideYear('City of McFarland (2015)', '2015-02-20')).toBe(
            'City of McFarland'
        );
        expect(titleBesideYear('Dune [2021] ', '2021')).toBe('Dune');
        expect(titleBesideYear('Heat {1995}', '1995-12-15')).toBe('Heat');
    });

    // Seen while checking TESTS.md (20 Nov 2026 at 12:09): the series sheet
    // read « FR - Melania Rea (2026) (IT) (2026) ». The year tag is followed
    // by the provider's short country tag; it still goes, the « (IT) » stays.
    it('drops the year tag when only short bracketed tags follow it', () => {
        expect(
            titleBesideYear('FR - Melania Rea (2026) (IT)', '2026-03-02')
        ).toBe('FR - Melania Rea (IT)');
        expect(titleBesideYear('Dune (2021) [MULTI]', '2021')).toBe(
            'Dune [MULTI]'
        );
        expect(titleBesideYear('Heat {1995} (4K) (VOSTFR)', '1995')).toBe(
            'Heat (4K) (VOSTFR)'
        );
        // Another year in the tag, or words after it: the name stays whole.
        expect(titleBesideYear('Dune (2020) (FR)', '2021')).toBe(
            'Dune (2020) (FR)'
        );
        expect(titleBesideYear('Dune (2021) Part One (FR)', '2021')).toBe(
            'Dune (2021) Part One (FR)'
        );
    });

    it('keeps a year that belongs to the name', () => {
        expect(titleBesideYear('Blade Runner 2049', '2017-10-04')).toBe(
            'Blade Runner 2049'
        );
        expect(titleBesideYear('2001: A Space Odyssey', '1968-04-02')).toBe(
            '2001: A Space Odyssey'
        );
        // The whole name is a year: never an empty title.
        expect(titleBesideYear('(2012)', '2012')).toBe('(2012)');
    });

    it('keeps a tag that states another year, or any tag without a year shown', () => {
        expect(titleBesideYear('Dune (2020)', '2021-10-22')).toBe(
            'Dune (2020)'
        );
        expect(titleBesideYear('Dune (2021)', undefined)).toBe('Dune (2021)');
        expect(titleBesideYear('Dune (2021)', '')).toBe('Dune (2021)');
        // Not trailing: a tag in the middle stays.
        expect(titleBesideYear('Dune (2021) Part One', '2021')).toBe(
            'Dune (2021) Part One'
        );
    });

    it('passes an empty title through', () => {
        expect(titleBesideYear(undefined, '2021')).toBeUndefined();
        expect(titleBesideYear('', '2021')).toBe('');
    });
});

// Seen in the exe on 23 Nov 2026: the card read « Avengers Endgame Encore
// (2026) », its sheet « Avengers Endgame Encore 2026 (1970) » — the detail's
// name carried the provider's empty date. The sheet says what its card said.
describe('sheetName', () => {
    // S1-11, seen in the exe on 25 Nov 2026 at 20:26: the card « FR -
    // Malfaisante (2026) », its sheet « Other Mommy » once the detail came
    // (235 ms), then « Malfaisante » again with TMDB (937 ms).
    it("takes the list's name when the detail's names another title", () => {
        expect(sheetName('Other Mommy (2026)', 'FR - Malfaisante (2026)')).toBe(
            'FR - Malfaisante (2026)'
        );
        expect(
            sheetName(
                'Dune: Part Two (2024)',
                'FR - Dune : Deuxième partie (2024)'
            )
        ).toBe('FR - Dune : Deuxième partie (2024)');
        expect(sheetName('Other Mommy', 'FR - Malfaisante')).toBe(
            'FR - Malfaisante'
        );
    });

    it("keeps the detail's name when one name holds all the other's words", () => {
        expect(sheetName('Amélie (2001)', 'FR - AMELIE (2001)')).toBe(
            'Amélie (2001)'
        );
        expect(sheetName('Alien: Romulus (2024)', 'FR - Alien (2024)')).toBe(
            'Alien: Romulus (2024)'
        );
        expect(
            sheetName(
                'Dunston, panique au palace (1996)',
                'FR - Dunston, panique au palace (1996)'
            )
        ).toBe('Dunston, panique au palace (1996)');
        expect(sheetName('Movie [MULTI]', 'FR - Movie (2015)')).toBe(
            'Movie [MULTI]'
        );
    });

    it("takes the list's name when the detail's states another year", () => {
        expect(
            sheetName(
                'Avengers Endgame Encore 2026 (1970)',
                'FR - Avengers Endgame Encore (2026)'
            )
        ).toBe('FR - Avengers Endgame Encore (2026)');
        expect(sheetName('Dune [2020]', 'Dune (2021) (FR)')).toBe(
            'Dune (2021) (FR)'
        );
    });

    it("keeps the detail's name when both agree, or one has no year tag", () => {
        expect(
            sheetName('City of McFarland (2015)', 'City of McFarland (2015) DE')
        ).toBe('City of McFarland (2015)');
        expect(sheetName('Movie (2015)', 'FR - Movie (2015)')).toBe(
            'Movie (2015)'
        );
        expect(sheetName('Movie', 'FR - Movie (2015)')).toBe('Movie');
        expect(sheetName('Movie (2015)', 'FR - Movie')).toBe('Movie (2015)');
        expect(sheetName('Blade Runner 2049', 'Blade Runner 2049 (2017)')).toBe(
            'Blade Runner 2049'
        );
    });

    it('falls back on whichever name there is', () => {
        expect(sheetName(undefined, 'FR - Movie (2015)')).toBe(
            'FR - Movie (2015)'
        );
        expect(sheetName('', 'FR - Movie (2015)')).toBe('FR - Movie (2015)');
        expect(sheetName('Movie (1970)', null)).toBe('Movie (1970)');
        expect(sheetName(null, undefined)).toBeUndefined();
    });
});
