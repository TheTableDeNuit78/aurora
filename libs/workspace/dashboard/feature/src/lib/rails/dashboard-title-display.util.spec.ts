import {
    dashboardTitleDisplay,
    dashboardTitleQualities,
} from './dashboard-title-display.util';

// The old Aurora's home page (Hugo's capture 125142.png): "Trance" under a
// framed "FR", never the provider's "FR - Trance".
describe('dashboardTitleDisplay', () => {
    it.each([
        ['FR - Trance', 'Trance', 'FR', null],
        [
            'AR - Resident Evil: Degeneration (2008)',
            'Resident Evil: Degeneration',
            'AR',
            2008,
        ],
        ['FR - Dune (2021) [4K]', 'Dune', 'FR', 2021],
        ['|FR| Dune 4K MULTI', 'Dune', 'FR', null],
        ['DE-[4K] - Dark', 'Dark', 'DE', null],
        ['CAFR - Les Boys', 'Les Boys', 'Québec', null],
        ['QC - Les Boys (1997)', 'Les Boys', 'Québec', 1997],
        ['Avatar (2009) VOSTFR', 'Avatar', null, 2009],
        ['Inception - 4K', 'Inception', null, null],
        ['4K - Avatar', 'Avatar', null, null],
        ['Dune 4K (2021)', 'Dune', null, 2021],
        ['FR - Dune [4K] (2021) MULTI', 'Dune', 'FR', 2021],
        // Hugo's showcase, 17 Nov 2026 at 22:53: the country of origin
        // closing the name leaves with the year, on either side of it.
        ['Furia (2025) (ES)', 'Furia', null, 2025],
        ['VisionQuest (2026) (US)', 'VisionQuest', null, 2026],
        ["FR - Where's Wanda? (2024) (DE)", "Where's Wanda?", 'FR', 2024],
        ['Love Island (US) (2005)', 'Love Island', null, 2005],
        ['EN - The Office (GB)', 'The Office', 'EN', null],
        ['Furia (2025) (ES) 4K', 'Furia', null, 2025],
        // A bouquet is a label too, as on the old showcase (`heroLangue`).
        ['NF - Synthetic Game (2021)', 'Synthetic Game', 'NF', 2021],
    ])('%s → « %s », label %p, year %p', (title, name, language, year) => {
        expect(dashboardTitleDisplay(title)).toMatchObject({
            name,
            language,
            year,
        });
    });

    // Under the posters of 125142.png: "Hope Floats (1998)" on an "EN"
    // poster — only the language head leaves the card's name.
    it.each([
        [
            'AR - Resident Evil: Degeneration (2008)',
            'Resident Evil: Degeneration (2008)',
        ],
        ['[EN] Hope Floats (1998)', 'Hope Floats (1998)'],
        ['FR - Dune (2021) [4K]', 'Dune (2021) [4K]'],
        ['Avatar (2009) VOSTFR', 'Avatar (2009) VOSTFR'],
        ['DUNE - Part Two', 'DUNE - Part Two'],
    ])('writes %s under its poster as « %s »', (title, cardName) => {
        expect(dashboardTitleDisplay(title).cardName).toBe(cardName);
    });

    it.each([
        'Blade Runner 2049',
        'DUNE - Part Two',
        'SD Gundam Force',
        'Up (2009)',
        "I Can Dream, Can't I?: valeo complectus",
        'Synthetic Film Gamma (2 сезон)',
        // Codes that say no country: audio description, Netflix, a language.
        'Synthetic Film Delta (AD)',
        'Synthetic Film Epsilon (TV)',
        'Synthetic Film Zeta (EN)',
    ])('keeps what is the name itself: %s', (title) => {
        const display = dashboardTitleDisplay(title);
        expect(display.language).toBeNull();
        expect(display.name).toBe(title === 'Up (2009)' ? 'Up' : title);
    });

    it('never empties a name made of tags only', () => {
        expect(dashboardTitleDisplay('4K').name).toBe('4K');
        expect(dashboardTitleDisplay('(2008)').name).toBe('(2008)');
        expect(dashboardTitleDisplay('FR - (2008)')).toEqual({
            name: '(2008)',
            cardName: '(2008)',
            language: 'FR',
            year: null,
        });
    });

    it('reads nothing from a missing title', () => {
        expect(dashboardTitleDisplay(undefined)).toEqual({
            name: '',
            cardName: '',
            language: null,
            year: null,
        });
    });

    it('answers a name read before from its cache, unchanged', () => {
        const first = dashboardTitleDisplay('FR - Cached Synthetic (2001)');
        expect(dashboardTitleDisplay('FR - Cached Synthetic (2001)')).toBe(
            first
        );
    });
});

// The old showcase's technical line before the running time (`qualityTags`,
// lib.ts:280): one definition, HDR, then the audio.
describe('dashboardTitleQualities', () => {
    it.each([
        ['FR - Dune (2021) [4K] MULTI', ['4K', 'VF']],
        ['Avatar (2009) VOSTFR', ['VOSTFR']],
        ['Oppenheimer 2160p HDR TRUEFRENCH', ['4K', 'HDR', 'VF']],
        ['Heat 1080p VFF', ['FHD', 'VF']],
        ['Heat [FHD] [UHD]', ['4K']],
        ['Alien 720p', ['HD']],
        // Inside a word or in lower case it is part of the title.
        ['The French Dispatch', []],
        ['HDTV Memories', []],
        ['4KIDS Show', []],
        ['Hd Tales', []],
        ['', []],
    ])('%s → %j', (title, expected) => {
        expect(dashboardTitleQualities(title)).toEqual(expected);
    });

    it('reads nothing from a missing title', () => {
        expect(dashboardTitleQualities(null)).toEqual([]);
        expect(dashboardTitleQualities(undefined)).toEqual([]);
    });
});
