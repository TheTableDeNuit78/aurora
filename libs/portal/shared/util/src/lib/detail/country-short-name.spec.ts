import {
    placeInLanguage,
    shortCountryList,
    shortCountryName,
} from './country-short-name';

describe('shortCountryName', () => {
    it('shortens by ISO code first', () => {
        expect(shortCountryName('United States of America', 'US')).toBe('USA');
        expect(shortCountryName('United Kingdom', 'gb')).toBe('UK');
    });

    it('shortens known full names without a code', () => {
        expect(shortCountryName('United States')).toBe('USA');
        expect(shortCountryName('Russian Federation')).toBe('Russia');
        expect(shortCountryName('Korea, Republic of')).toBe('South Korea');
    });

    it('keeps unknown names and falls back to the code', () => {
        expect(shortCountryName('Fictionland')).toBe('Fictionland');
        expect(shortCountryName('', 'xx')).toBe('XX');
    });

    it('keeps a comma-bearing country name whole inside a list', () => {
        expect(shortCountryList('Korea, Republic of, Japan')).toEqual([
            'South Korea',
            'Japan',
        ]);
        expect(shortCountryList('France, Taiwan, Province of China')).toEqual([
            'France',
            'Taiwan',
        ]);
        expect(
            shortCountryList(
                'Iran, Islamic Republic of, Moldova, Republic of; Bolivia, Plurinational State of'
            )
        ).toEqual(['Iran', 'Moldova', 'Bolivia']);
    });

    it('splits provider lists', () => {
        expect(shortCountryList('United States, Canada / France')).toEqual([
            'USA',
            'Canada',
            'France',
        ]);
        expect(shortCountryList(undefined)).toEqual([]);
    });
});

// #16, seen in the exe on 20 Nov 2026: « Italy » on an Italian series'
// sheet in the French app — TMDB names its countries in English whatever
// the language asked. The old Aurora said the code in French (D611).
describe('shortCountryName in the app language', () => {
    it('names a TMDB country in French, not in English', () => {
        expect(shortCountryName('Italy', 'IT', 'fr')).toBe('Italie');
        expect(shortCountryName('United States of America', 'US', 'fr')).toBe(
            'États-Unis'
        );
        expect(shortCountryName('United Kingdom', 'GB', 'fr')).toBe(
            'Royaume-Uni'
        );
        expect(shortCountryName('Italy', 'it', 'fr-FR')).toBe('Italie');
    });

    it("takes Unicode's short form only when it is a word", () => {
        // « R.A.S. chinoise de Hong Kong » / « É.-U. » are not chips.
        expect(shortCountryName('Hong Kong', 'HK', 'fr')).toBe('Hong Kong');
        expect(shortCountryName('Palestinian Territory', 'PS', 'fr')).toBe(
            'Palestine'
        );
        expect(shortCountryName('United States of America', 'US', 'de')).toBe(
            'USA'
        );
    });

    it("keeps TMDB's name for a country that is gone, or unknown", () => {
        // Unicode would answer « Russie » and « Serbie ».
        expect(shortCountryName('Soviet Union', 'SU', 'fr')).toBe(
            'Soviet Union'
        );
        expect(shortCountryName('Yugoslavia', 'YU', 'fr')).toBe('Yugoslavia');
        expect(shortCountryName('Meridian Union', 'XY', 'fr')).toBe(
            'Meridian Union'
        );
    });

    it('changes nothing in English, without a language, or in a refused one', () => {
        expect(shortCountryName('United States of America', 'US', 'en')).toBe(
            'USA'
        );
        expect(shortCountryName('Italy', 'IT', 'en-US')).toBe('Italy');
        expect(shortCountryName('United Kingdom', 'GB')).toBe('UK');
        expect(shortCountryName('Italy', 'IT', 'not a language!')).toBe(
            'Italy'
        );
    });

    it("finds the code of a provider's English name, and keeps the others", () => {
        expect(
            shortCountryList(
                'Italy, United States of America / Korea, Republic of',
                'fr'
            )
        ).toEqual(['Italie', 'États-Unis', 'Corée du Sud']);
        expect(shortCountryList('St. Kitts & Nevis', 'fr')).toEqual([
            'Saint-Christophe-et-Niévès',
        ]);
        expect(
            shortCountryList('Italie, Allemagne, Fictionland', 'fr')
        ).toEqual(['Italie', 'Allemagne', 'Fictionland']);
    });
});

// #28 of window 5 (seen in the app on 21 Nov 2026 at 01:54): an actor's
// sheet wrote « Sydney, New South Wales, Australia » in a French app — TMDB
// writes places in English whatever the language asked. The country is named
// in the app's language; the town and the region stay as TMDB wrote them.
describe('placeInLanguage', () => {
    it('names the country, its last part, in French', () => {
        expect(
            placeInLanguage('Sydney, New South Wales, Australia', 'fr')
        ).toBe('Sydney, New South Wales, Australie');
        expect(placeInLanguage('Brooklyn, New York, USA', 'fr')).toBe(
            'Brooklyn, New York, États-Unis'
        );
        expect(placeInLanguage('London, England, UK', 'fr-FR')).toBe(
            'London, England, Royaume-Uni'
        );
        expect(placeInLanguage('Australia', 'fr')).toBe('Australie');
        expect(placeInLanguage('Lyon, France', 'fr')).toBe('Lyon, France');
    });

    it('reads a country whose name carries a comma, its last two parts', () => {
        expect(placeInLanguage('Seoul, Korea, Republic of', 'fr')).toBe(
            'Seoul, Corée du Sud'
        );
    });

    it('never makes a US state a country: « Georgia » alone only', () => {
        expect(placeInLanguage('Atlanta, Georgia, USA', 'fr')).toBe(
            'Atlanta, Georgia, États-Unis'
        );
        expect(placeInLanguage('Atlanta, Georgia', 'fr')).toBe(
            'Atlanta, Georgia'
        );
        expect(placeInLanguage('Georgia', 'fr')).toBe('Géorgie');
    });

    it('keeps the place whole in English, unknown, gone, or empty', () => {
        expect(
            placeInLanguage('Sydney, New South Wales, Australia', 'en')
        ).toBe('Sydney, New South Wales, Australia');
        expect(placeInLanguage(' Lyon, France ')).toBe('Lyon, France');
        expect(placeInLanguage('Leningrad, USSR', 'fr')).toBe(
            'Leningrad, USSR'
        );
        expect(placeInLanguage('Leningrad, Soviet Union', 'fr')).toBe(
            'Leningrad, Soviet Union'
        );
        expect(placeInLanguage('Belfast, Northern Ireland', 'fr')).toBe(
            'Belfast, Northern Ireland'
        );
        expect(placeInLanguage('  ', 'fr')).toBe('');
        expect(placeInLanguage(null, 'fr')).toBe('');
    });
});
