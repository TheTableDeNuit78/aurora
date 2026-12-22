import {
    categoryLanguageCode,
    classifyTitleLanguage,
    isForeignLanguageCategory,
    isForeignLanguageItem,
    isCountryCode,
    isForeignLanguageTitle,
    titleLanguageLabel,
    titleLanguageTags,
} from './content-language.util';
import { withoutForeignLanguageTitles } from './content-language-list.util';

const titleLanguageOrCategory = (
    title: string | null | undefined,
    categoryName: string | null | undefined
) => titleLanguageLabel(title).language ?? categoryLanguageCode(categoryName);

// Choice C56 B (Hugo, 18 Nov 2026 at 01:07): his favorites and what he
// started follow "Show French content only" too, hidden from view only.
describe('withoutForeignLanguageTitles', () => {
    const rows = [
        { title: 'FR - Le Prénom' },
        { title: 'AR - Ohh My Dog (2026)' },
        { title: 'Matrix' },
        { title: 'DE - Das Boot' },
        { title: null },
    ];
    const titleOf = (row: { title: string | null }) => row.title;

    it('hides the titles of another language while the option is ticked', () => {
        expect(
            withoutForeignLanguageTitles(rows, true, titleOf).map(titleOf)
        ).toEqual(['FR - Le Prénom', 'Matrix', null]);
    });

    it('gives every row back, the same array, while unticked', () => {
        expect(withoutForeignLanguageTitles(rows, false, titleOf)).toBe(rows);
    });

    it('gives the same array when nothing is hidden', () => {
        const french = [rows[0], rows[2]];
        expect(withoutForeignLanguageTitles(french, true, titleOf)).toBe(
            french
        );
    });

    // C142 a (Hugo, 25 Nov 2026 at 16:15: « je ne veux pas cacher un film en
    // fr »): a title the listening heard in French stays, as in the catalog.
    it('keeps a foreign title heard in French, asking of foreign titles only', () => {
        const heard = jest.fn(
            (row: { title: string | null }) => row.title === 'DE - Das Boot'
        );
        expect(
            withoutForeignLanguageTitles(rows, true, titleOf, heard).map(
                titleOf
            )
        ).toEqual(['FR - Le Prénom', 'Matrix', 'DE - Das Boot', null]);
        expect(heard.mock.calls.map(([row]) => row.title)).toEqual([
            'AR - Ohh My Dog (2026)',
            'DE - Das Boot',
        ]);
        expect(withoutForeignLanguageTitles(rows, false, titleOf, heard)).toBe(
            rows
        );
        expect(heard).toHaveBeenCalledTimes(2);
    });
});

// A series' closing "(US)" is its country of origin (the old Aurora's D796):
// only codes Unicode knows as a country, never those providers use for
// something else.
describe('isCountryCode', () => {
    it.each(['ES', 'US', 'GB', 'FR', 'DE', 'KR'])('%s is a country', (code) => {
        expect(isCountryCode(code)).toBe(true);
    });

    it.each(['TV', 'NF', 'AD', 'EU', 'ZZ', 'EN', '4K', 'es', 'USA', ''])(
        '%p is not',
        (code) => {
            expect(isCountryCode(code)).toBe(false);
        }
    );
});

// The old Aurora's display (Hugo's capture 125142.png: "Trance" under a
// framed "FR", "AR" on the posters' corner): the language tag becomes a label
// and leaves the name; any other head stays part of the title.
describe('titleLanguageLabel', () => {
    it.each([
        ['FR - Trance', 'Trance', 'FR'],
        [
            'AR - Resident Evil: Degeneration (2008)',
            'Resident Evil: Degeneration (2008)',
            'AR',
        ],
        ['|FR| TF1', 'TF1', 'FR'],
        ['[EN] Hope Floats (1998)', 'Hope Floats (1998)', 'EN'],
        ['FR|Le dernier empereur', 'Le dernier empereur', 'FR'],
        ['DE-[4K] - Dark', 'Dark', 'DE'],
        ['4K-DE - Dark', 'Dark', 'DE'],
        ['QC - Les Boys', 'Les Boys', 'QC'],
        ['IT: La vita è bella', 'La vita è bella', 'IT'],
    ])('%s → « %s » under « %s »', (title, name, language) => {
        expect(titleLanguageLabel(title)).toEqual({ name, language });
    });

    // The bouquet tags the old Aurora set apart too, its closed list
    // (src/shared/text.ts:146-168): 11,277 of Hugo's films and series kept
    // theirs in the name (23 Nov 2026, notes/fenetre-5-travail/mesure-nf.mjs).
    it.each([
        ['NF - Synthetic film (2019)', 'Synthetic film (2019)', 'NF'],
        ['NF-[4K] - Synthetic film', 'Synthetic film', 'NF'],
        ['TOP - Synthetic film  (2012)', 'Synthetic film  (2012)', 'TOP'],
        ['EX - Synthetic film (2025)', 'Synthetic film (2025)', 'EX'],
        ['STH - Synthetic film', 'Synthetic film', 'STH'],
        ['KD - Synthetic film', 'Synthetic film', 'KD'],
        ['PB | Synthetic film', 'Synthetic film', 'PB'],
        ['SPT - Synthetic night: A vs. B', 'Synthetic night: A vs. B', 'SPT'],
        ['EM - Synthetic series (2024)', 'Synthetic series (2024)', 'EM'],
        ['|NF| Synthetic film', 'Synthetic film', 'NF'],
        ['[NF] Synthetic film', 'Synthetic film', 'NF'],
        // A language beside it comes first, as before.
        ['DE-TOP - Synthetic film', 'Synthetic film', 'DE'],
    ])('%s → « %s » under « %s »: a bouquet', (title, name, language) => {
        expect(titleLanguageLabel(title)).toEqual({ name, language });
    });

    it.each([
        'DUNE - Part Two',
        'NCIS: LA',
        'TOP: Synthetic title',
        'TOP -Synthetic title',
        'TOP Synthetic - title',
        'NF - ',
        'VIP - Synthetic title',
        '4K - Avatar',
        'Up - La Haut',
        '1917 - Le film',
        'Akira | 1988',
        'Trance',
        'FR - ',
    ])('keeps « %s » whole, without a label', (title) => {
        expect(titleLanguageLabel(title)).toEqual({
            name: title,
            language: null,
        });
    });

    // Heads the provider wrote badly, seen on Hugo's catalog (window 4, 22 Nov
    // 2026 at 14:21; 13 of his 153,344 titles): an invisible format mark
    // before the tag (U+200E, U+202B…), or the code followed by two spaces
    // instead of a dash. Hugo, 14:45: « pareil pour les defauts rencontre ».
    it.each([
        ['\u200EFR - Synthetic title (2026)', 'Synthetic title (2026)', 'FR'],
        [
            '\u202BAR - Synthetic series (2026) (US)',
            'Synthetic series (2026) (US)',
            'AR',
        ],
        ['\uFEFF\u200B|FR| Synthetic channel', 'Synthetic channel', 'FR'],
        ['FR  Synthetic title (2025)', 'Synthetic title (2025)', 'FR'],
        ['EN   Synthetic title (2020)', 'Synthetic title (2020)', 'EN'],
        ['\u200E PL  Synthetic title', 'Synthetic title', 'PL'],
    ])('%j → « %s » under « %s »', (title, name, language) => {
        expect(titleLanguageLabel(title)).toEqual({ name, language });
    });

    it.each([
        // Two spaces after a code that says no language: still a title.
        'TV  Synthetic channel',
        'NF  Synthetic title',
        // One space is too ambiguous: 1,399 of Hugo's titles, "FR (2000) …".
        'FR Synthetic title',
        'FR  ',
        '\u200EDUNE - Synthetic part two',
    ])('keeps %j whole, without a label', (title) => {
        expect(titleLanguageLabel(title)).toEqual({
            name: title,
            language: null,
        });
    });

    it('reads nothing from a missing title', () => {
        expect(titleLanguageLabel(null)).toEqual({ name: '', language: null });
        expect(titleLanguageLabel(undefined)).toEqual({
            name: '',
            language: null,
        });
    });

    it('agrees with the tags the language rule reads', () => {
        for (const title of ['FR - Trance', '|DE| ARD', 'DE-[4K] - Dark']) {
            expect(titleLanguageTags(title)).toContain(
                titleLanguageLabel(title).language
            );
        }
    });
});

// The lists the renderer filters itself (M3U channels, Stalker items).
describe('isForeignLanguageItem', () => {
    it.each([
        ['FR | Info', 'Synthetic One', false],
        ['Info', 'Synthetic Two', false],
        [undefined, undefined, false],
        ['DE | Sport', 'Synthetic Three', true],
        ['Info', 'IT - Synthetic Four', true],
        ['FR | Info', 'EN - Synthetic Five', true],
        [null, 'DUNE - Synthetic Six', false],
    ])('group %p and name %p: foreign %p', (group, title, foreign) => {
        expect(isForeignLanguageItem(group, title)).toBe(foreign);
    });
});

// "Show French content only" (Hugo, 17 Nov 2026 at 03:51). Synthetic names,
// in the provider forms the old Aurora met on Hugo's catalog and those
// IPTVnator's stripCountryPrefix reads; only what is explicitly of another
// language is hidden.
describe('content language rule', () => {
    describe('titleLanguageTags', () => {
        it.each([
            ['FR - Synthetic title', 'FR'],
            ['EN - Synthetic title', 'EN'],
            ['|FR| Synthetic channel', 'FR'],
            ['| ar | Synthetic channel', 'AR'],
            ['|FR HD| Synthetic channel', 'FR HD'],
            ['FR|Synthetic channel', 'FR'],
            ['[ES] Synthetic title', 'ES'],
            ['DE-[4K] - Synthetic title', 'DE 4K'],
            ['DE-TOP - Synthetic title', 'DE TOP'],
            ['4K-DE - Synthetic title', '4K DE'],
            ['ES -Synthetic title', 'ES'],
            ['  IT: Synthetic title', 'IT'],
            ['DUNE - Synthetic part two', 'DUNE'],
            ['\u200E\u200FDE - Synthetic title', 'DE'],
            ['\u202B[ES] Synthetic title', 'ES'],
            ['LAT  Synthetic title', 'LAT'],
        ])('reads the head tag of %j', (title, tags) => {
            expect(titleLanguageTags(title).join(' ')).toBe(tags);
        });

        it.each([
            'Synthetic title',
            'Up - Synthetic sequel',
            'Synthetic title (KR)',
            'MULTI Synthetic title',
            '',
        ])('reads no tag in %s', (title) => {
            expect(titleLanguageTags(title).length).toBe(0);
        });
    });

    describe('classifyTitleLanguage', () => {
        it.each([
            ['FR - Synthetic title', 'french-tagged'],
            ['VF - Synthetic title', 'french-tagged'],
            ['|VOSTFR| Synthetic title', 'french-tagged'],
            ['|BE| Synthetic channel', 'french-tagged'],
            ['|QC| Synthetic channel', 'french-tagged'],
            ['CAFR - Synthetic channel', 'french-tagged'],
            ['Synthetic title', 'untagged'],
            ['Synthétique, été', 'untagged'],
            ['|4K| Synthetic title', 'untagged'],
            ['|VIP| Synthetic channel', 'untagged'],
            ['Up - Synthetic sequel', 'untagged'],
            // IPTVnator's lesson: a real word before the dash is a title, not
            // a section.
            ['DUNE - Synthetic part two', 'untagged'],
            ['NCIS: Synthetic city', 'untagged'],
            ['1917 - Synthetic war', 'untagged'],
            ['24 - Synthetic hours', 'untagged'],
            // Codes that say no language: Netflix, 4K, television.
            ['NF - Synthetic title', 'untagged'],
            ['TV - Synthetic channel', 'untagged'],
            ['FR|Synthetic channel', 'french-tagged'],
            ['|FR HD| Synthetic channel', 'french-tagged'],
            ['EN - Synthetic title', 'foreign'],
            ['US - Synthetic channel', 'foreign'],
            ['4K-DE - Synthetic title', 'foreign'],
            ['|ARABIC| Synthetic channel', 'foreign'],
            ['DE-[4K] - Synthetic title', 'foreign'],
            ['|AR| Synthetic channel', 'foreign'],
            ['[ES] Synthetic title', 'foreign'],
            ['فيلم اصطناعي', 'foreign'],
            ['Синтетический фильм', 'foreign'],
            ['合成电影 (2026)', 'foreign'],
            // Badly written heads (22 Nov 2026): read like the others.
            ['\u200EFR - Synthetic title', 'french-tagged'],
            ['\u202BAR - Synthetic series', 'foreign'],
            ['FR  Synthetic title', 'french-tagged'],
            ['PL  Synthetic title', 'foreign'],
            ['TV  Synthetic channel', 'untagged'],
            ['EN Synthetic title', 'untagged'],
        ])('classifies %j as %s', (title, verdict) => {
            expect(classifyTitleLanguage(title)).toBe(verdict);
        });

        it('keeps a missing title', () => {
            expect(classifyTitleLanguage(null)).toBe('untagged');
            expect(classifyTitleLanguage(undefined)).toBe('untagged');
            expect(isForeignLanguageTitle(null)).toBe(false);
        });

        it('hides exactly the foreign verdict', () => {
            expect(isForeignLanguageTitle('EN - Synthetic title')).toBe(true);
            expect(isForeignLanguageTitle('FR - Synthetic title')).toBe(false);
            expect(isForeignLanguageTitle('Synthetic title')).toBe(false);
        });
    });

    describe('isForeignLanguageCategory', () => {
        it.each([
            'FR | Synthetic movies',
            'EU | FRANCE SPORT',
            'VOD | VF',
            'QC | Synthétiques',
            'BE | Synthetic channels',
            'VOD | Action',
            'VOD | LA CASA DE PAPEL',
            'SRS | Synthetic series',
            '24 | News',
            '4K | Synthetic movies',
            'Synthetic movies (KR)',
            'VOD - Synthetic collection [FR] [MULTISUB]',
            'SRS - Synthetic collection [VOSTFR]',
            'Breton | Synthetic channels',
            'Synthetic Jordan collection',
            '',
        ])('keeps %s', (name) => {
            expect(isForeignLanguageCategory(name)).toBe(false);
        });

        it.each([
            'EN | Synthetic movies',
            'VOD | AR | Synthetic drama',
            'VOD - APPLE TV [DE]',
            'VOD - Synthetic collection [DE] [MULTISUB]',
            // C386 A (Hugo, 7 Dec 2026 at 16:44): subtitles only, heard in
            // their own language — « SRS - NETFLIX [MULTISUB] » on his provider.
            'VOD - Synthetic collection [MULTISUB]',
            'SRS - Synthetic collection [MULTISUBS]',
            'VOD - Synthetic collection (MULTI-SUBS)',
            'SRS - Synthetic collection [multi sub]',
            'EU | GERMANY SPORT',
            'Arabic | Sports',
            'Deutsch | Synthetic',
            'TUR | Synthetic series',
            'EXYU | Synthetic channels',
            'أفلام اصطناعية',
            // Own forms Unicode does not give, without a tag (Hugo's provider,
            // 7 Dec 2026: shown with « Français seul », their [PL] and [HU]
            // twins hidden).
            'SRS - POLSKIE Synthetic / PROGRAMY',
            'SRS - HUNGARIA Synthetic',
        ])('hides %s', (name) => {
            expect(isForeignLanguageCategory(name)).toBe(true);
        });

        it('never throws on a two-character tag that is not a code (D1156)', () => {
            for (const name of [
                '12 | Synthetic',
                '4K | Synthetic',
                'A1 | Synthetic',
                '[3D] Synthetic',
            ]) {
                expect(() => isForeignLanguageCategory(name)).not.toThrow();
            }
        });

        it('keeps a missing category', () => {
            expect(isForeignLanguageCategory(null)).toBe(false);
            expect(isForeignLanguageCategory(undefined)).toBe(false);
        });

        it('gives the same verdict on every read of a name', () => {
            for (let read = 0; read < 3; read++) {
                expect(isForeignLanguageCategory('EU | GERMANY SPORT')).toBe(
                    true
                );
                expect(isForeignLanguageCategory('EU | FRANCE SPORT')).toBe(
                    false
                );
            }
        });
    });
});

// The old Aurora's D1202 (`langueDeCategorie`, `langueDuTitre`): a title
// without a language tag wears its category's, in a code.
describe('categoryLanguageCode', () => {
    it('reads the head tag, then the bracketed tags at the end', () => {
        expect(categoryLanguageCode('VOD | AR | ACTION')).toBe('AR');
        expect(categoryLanguageCode('FR | Films')).toBe('FR');
        expect(categoryLanguageCode('VOD | QC | Films')).toBe('QC');
        expect(categoryLanguageCode('VOD - COLLECTION [DE]')).toBe('DE');
        expect(categoryLanguageCode('VOD - APPLE TV [DE] [MULTISUB]')).toBe(
            'DE'
        );
    });

    it('gives a French word its code, a version as written', () => {
        expect(categoryLanguageCode('EU | FRANCE SPORT')).toBe('FR');
        expect(categoryLanguageCode('Films Québec')).toBe('QC');
        expect(categoryLanguageCode('SÉRIES BELGIQUE')).toBe('BE');
        expect(categoryLanguageCode('VOD | VOSTFR')).toBe('VOSTFR');
    });

    it('reads a country or language name anywhere, in English, French or its own', () => {
        expect(categoryLanguageCode('VOD - ENGLISH 4K')).toBe('EN');
        expect(categoryLanguageCode('EU | GERMANY SPORT')).toBe('DE');
        expect(categoryLanguageCode('Films Allemagne')).toBe('DE');
        expect(categoryLanguageCode('DEUTSCHLAND FILME')).toBe('DE');
        expect(categoryLanguageCode('EX YU FILMS')).toBe('EXYU');
        expect(categoryLanguageCode('SRS - POLSKIE SERIALE')).toBe('PL');
        expect(categoryLanguageCode('SRS - HUNGARIA SOROZAT')).toBe('HU');
    });

    it("gives a name today's code, not an old one Unicode still names", () => {
        // "Germany" is also "DD", "Serbia" "CS", "Romanian" "MO", "Yiddish"
        // "JI": each comes before today's code in the alphabet.
        expect(categoryLanguageCode('GERMANY | FILMS')).toBe('DE');
        expect(categoryLanguageCode('SERBIA MOVIES')).toBe('RS');
        expect(categoryLanguageCode('ROMANIAN MOVIES')).toBe('RO');
        expect(categoryLanguageCode('YIDDISH MOVIES')).toBe('YI');
    });

    it('says nothing it cannot tell', () => {
        expect(categoryLanguageCode('VOD | Action')).toBeNull();
        expect(categoryLanguageCode('4K | NETFLIX')).toBeNull();
        // Another script with no name it knows: which language, it cannot say.
        expect(categoryLanguageCode('VOD - أفلام أجنبية')).toBeNull();
        expect(categoryLanguageCode('')).toBeNull();
        expect(categoryLanguageCode(null)).toBeNull();
        expect(categoryLanguageCode(undefined)).toBeNull();
    });

    it('agrees with the category rule on what is foreign', () => {
        for (const name of [
            'VOD | AR | ACTION',
            'VOD - COLLECTION [DE]',
            'EU | GERMANY SPORT',
            'VOD - ENGLISH 4K',
        ]) {
            expect(isForeignLanguageCategory(name)).toBe(true);
            expect(categoryLanguageCode(name)).not.toBeNull();
        }
    });
});

describe('titleLanguageOrCategory', () => {
    it('takes the title tag first, then the category', () => {
        expect(titleLanguageOrCategory('FR - Dune', 'EN | Movies')).toBe('FR');
        expect(titleLanguageOrCategory('Dune', 'VOD - COLLECTION [DE]')).toBe(
            'DE'
        );
        // A head that is no language leaves the category to tell.
        expect(
            titleLanguageOrCategory('DUNE - Part Two', 'EU | GERMANY SPORT')
        ).toBe('DE');
    });

    it('says nothing when neither tells', () => {
        expect(titleLanguageOrCategory('Dune', 'VOD | Action')).toBeNull();
        expect(titleLanguageOrCategory('Dune', null)).toBeNull();
        expect(titleLanguageOrCategory(undefined, undefined)).toBeNull();
    });
});
