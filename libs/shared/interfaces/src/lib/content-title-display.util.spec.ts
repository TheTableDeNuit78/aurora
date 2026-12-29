import {
    NEW_TITLE_DAYS,
    accountTitlesToldApart,
    prepareAccountTitlesToldApart,
    categoryLanguageShown,
    isNewTitle,
    titleCountryEntry,
    titleDisplay,
    titlesToldApartByCountry,
    titleQualityTags,
} from './content-title-display.util';
import { normalizeStalkerDate } from './stalker-item.normalizer';

// The rule the home page and the Films grid share (T7a F5): its full cases
// stay beside the home page (`dashboard-title-display.util.spec.ts`,
// `dashboard-new-title.utils.spec.ts`), which now read it from here.
describe('titleDisplay (shared)', () => {
    it('frames the language apart, cleans the showcase name, keeps the card name', () => {
        expect(titleDisplay('FR - Dune (2021) [4K]')).toEqual({
            name: 'Dune',
            cardName: 'Dune (2021) [4K]',
            language: 'FR',
            year: 2021,
        });
        expect(titleDisplay('CAFR - Les Boys').language).toBe('Québec');
        expect(titleDisplay(null).cardName).toBe('');
    });

    it('lists one definition, HDR, then the audio', () => {
        expect(titleQualityTags('Dune 2160p HDR MULTI')).toEqual([
            '4K',
            'HDR',
            'VF',
        ]);
        expect(titleQualityTags('The French Dispatch')).toEqual([]);
    });

    // D1 (18 Nov 2026, 14:06): "FR - The Prosecutor (2024) vostfr" had no
    // tag. The tags that are never words read in any case; the ones that are
    // (HD, SD, VF, FRENCH, MULTI) stay capitals only.
    it('reads the tags that are never words in any case, the others in capitals only', () => {
        expect(titleQualityTags('FR - The Prosecutor (2024) vostfr')).toEqual([
            'VOSTFR',
        ]);
        expect(titleQualityTags('Dune 4k hdr')).toEqual(['4K', 'HDR']);
        expect(titleQualityTags('Avatar Uhd')).toEqual(['4K']);
        expect(titleQualityTags('Heat fhd vost')).toEqual(['FHD', 'VOSTFR']);
        expect(titleQualityTags('Heat 1080p')).toEqual(['FHD']);
        expect(titleQualityTags('Heat 720p')).toEqual(['HD']);
        expect(titleQualityTags('The french connection hd multi')).toEqual([]);
        expect(titleQualityTags('Vf sd')).toEqual([]);
    });

    it('cleans those tags off the showcase name in any case, and reads the year behind them', () => {
        expect(titleDisplay('FR - The Prosecutor (2024) vostfr')).toEqual({
            name: 'The Prosecutor',
            cardName: 'The Prosecutor (2024) vostfr',
            language: 'FR',
            year: 2024,
        });
        // One of the 10 titles of Hugo's catalogue that gain their tag.
        expect(
            titleDisplay('FR - Sheriff Country (2025) (US) vostfr')
        ).toMatchObject({ name: 'Sheriff Country', year: 2025 });
        expect(titleDisplay('Dune [4k]').name).toBe('Dune');
        expect(titleDisplay('Dune (2021) Fhd').name).toBe('Dune');
        expect(titleDisplay('uhd - Avatar').name).toBe('Avatar');
        expect(titleDisplay('Avatar VOST').name).toBe('Avatar');
        // Words stay: a small "hd" or "multi" is part of the name.
        expect(titleDisplay('Sd gundam multi').name).toBe('Sd gundam multi');
    });

    it('keeps a title new for two weeks', () => {
        const now = Date.UTC(2026, 10, 18);
        const ago = (days: number) =>
            String(Math.floor(now / 1000) - days * 24 * 60 * 60);
        expect(NEW_TITLE_DAYS).toBe(14);
        expect(isNewTitle(ago(13), now)).toBe(true);
        expect(isNewTitle(ago(14), now)).toBe(false);
        expect(isNewTitle(null, now)).toBe(false);
    });

    // (l), 23 Nov 2026: the home rows carry the date written out
    // (`normalizeStalkerDate`, an ISO string), which `Number` made NaN — so
    // no « NOUVEAU » ever showed there, while Films had it.
    it('reads the date written out, as the home rows carry it', () => {
        const now = Date.UTC(2026, 10, 18);
        const iso = (days: number) =>
            new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
        expect(isNewTitle(iso(13), now)).toBe(true);
        expect(isNewTitle(iso(14), now)).toBe(false);
        expect(isNewTitle(normalizeStalkerDate(String(now / 1000)), now)).toBe(
            true
        );
        expect(isNewTitle('2026-11-17', now)).toBe(true);
        expect(isNewTitle('2026-11-17 04:00:00', now)).toBe(true);
        expect(isNewTitle('2026-10-01', now)).toBe(false);
        // Not a date: `Date.parse` alone reads « x 2030 » as the year 2030.
        for (const value of ['x 2030', 'Title 1', '2026-1-1x', 'abc']) {
            expect(isNewTitle(value, now)).toBe(false);
        }
    });
});

// D820 (the old `titreSansPays`, langue.ts:546-550 and 615-624): Quebec
// closing a title — « QC », « (QC) », « [QC] », « VFQ », its year after it at
// most — is written out even with no account to compare with (Stalker, M3U,
// a sheet with nothing read yet), and not a second time when its tag already
// says Quebec. Hugo, 21 Nov 2026 at 18:08: « vous terminez à 100% l'accueil,
// film, série et direct ».
describe('titleDisplay without the account: Quebec (D820)', () => {
    it('writes Quebec closing a title out, its year still read', () => {
        expect(titleDisplay('FR - Les Boys VFQ (2001)')).toEqual({
            name: 'Les Boys (Québec)',
            cardName: 'Les Boys (Québec) (2001)',
            language: 'FR',
            year: 2001,
        });
        expect(titleDisplay('FR - TVA QC').name).toBe('TVA (Québec)');
        expect(titleDisplay('Les Boys [QC]').name).toBe('Les Boys (Québec)');
        expect(titleDisplay('Les Boys (QC) (2001)')).toMatchObject({
            name: 'Les Boys (Québec)',
            year: 2001,
        });
    });

    it('says it once when the tag already says Quebec', () => {
        expect(titleDisplay('CAFR - Les Boys VFQ')).toEqual({
            name: 'Les Boys',
            cardName: 'Les Boys',
            language: 'Québec',
            year: null,
        });
        expect(titleDisplay('QC - TVA QC')).toMatchObject({
            name: 'TVA',
            language: 'Québec',
        });
    });

    it('reads the same title the same way, once worked out', () => {
        const first = titleDisplay('FR - Les Boys VFQ (2001)');
        expect(titleDisplay('FR - Les Boys VFQ (2001)')).toBe(first);
        // A word that only ends in those letters is no Quebec.
        expect(titleDisplay('FR - Ma vie au CEGEPQC').name).toBe(
            'Ma vie au CEGEPQC'
        );
    });
});

// D798 (the old Aurora, `titreSansPays`, langue.ts:606-628; FEATURES.md:51):
// the country closing a title shows only where it tells two titles of the
// account apart, then in full — « Love Island (États-Unis) » beside
// « Love Island (Royaume-Uni) », « Squid Game » alone. Hugo, 21 Nov 2026 at
// 18:08: « vous terminez à 100% l'accueil, film, série et direct ».
describe('titleDisplay with the account (D798)', () => {
    const titles = [
        'FR - Love Island (US) (2019)',
        'FR - Love Island (GB) (2019)',
        // Their years tell them apart already (the old key kept the year).
        'FR - The Office (US) (2005)',
        'FR - The Office (GB) (2001)',
        'FR - Squid Game (KR) (2021)',
        'EN - Shameless (US)',
        'EN - Shameless',
        'FR - Shameless (US)',
        'FR - Kaamelott (AD)',
        'Furia (2025) (ES)',
    ];
    let countries: NonNullable<Parameters<typeof titleDisplay>[1]>;
    beforeEach(() => {
        countries = {
            apart: titlesToldApartByCountry(titles),
            language: 'fr',
        };
    });

    it('splits a title into its language tag and the rest', () => {
        expect(titleCountryEntry('FR - Love Island (US) (2019)')).toEqual({
            prefix: 'FR',
            name: 'Love Island (US) (2019)',
        });
        expect(titleCountryEntry('Furia (2025) (ES)')).toEqual({
            prefix: null,
            name: 'Furia (2025) (ES)',
        });
    });

    it('writes the country in full where it tells two titles apart', () => {
        const us = titleDisplay('FR - Love Island (US) (2019)', countries);
        expect(us.cardName).toBe('Love Island (États-Unis) (2019)');
        expect(us.name).toBe('Love Island (États-Unis)');
        expect(us.language).toBe('FR');
        expect(us.year).toBe(2019);
        expect(
            titleDisplay('FR - Love Island (GB) (2019)', countries).cardName
        ).toBe('Love Island (Royaume-Uni) (2019)');
        // A country and none: « Shameless » and « Shameless (US) ».
        expect(titleDisplay('EN - Shameless (US)', countries).cardName).toBe(
            'Shameless (États-Unis)'
        );
    });

    it('drops a country that tells nothing apart', () => {
        const squid = titleDisplay('FR - Squid Game (KR) (2021)', countries);
        expect(squid.cardName).toBe('Squid Game (2021)');
        expect(squid.name).toBe('Squid Game');
        expect(squid.year).toBe(2021);
        // Two years already tell the two « The Office » apart.
        expect(
            titleDisplay('FR - The Office (US) (2005)', countries).cardName
        ).toBe('The Office (2005)');
        // The language tag counts: the only « FR » Shameless stands alone.
        expect(titleDisplay('FR - Shameless (US)', countries).cardName).toBe(
            'Shameless'
        );
    });

    it('keeps what names no country, and every name without an account', () => {
        expect(titleDisplay('FR - Kaamelott (AD)', countries).cardName).toBe(
            'Kaamelott (AD)'
        );
        expect(titleDisplay('FR - Squid Game (KR) (2021)').cardName).toBe(
            'Squid Game (KR) (2021)'
        );
        expect(titleDisplay('FR - Squid Game (KR) (2021)', null).cardName).toBe(
            'Squid Game (KR) (2021)'
        );
        // Asked again with the account, after without it: no stale cache.
        expect(
            titleDisplay('FR - Squid Game (KR) (2021)', countries).cardName
        ).toBe('Squid Game (2021)');
    });
});

// The store's films and series as they are (`vodStreams`, `serialStreams`):
// the base's rows carry `title`, the provider's `name`; the cards and the
// sheets of one account read one set.
describe('accountTitlesToldApart (D798, the account as the store holds it)', () => {
    const shown = (title: string, apart: ReadonlySet<string>) =>
        titleDisplay(title, { apart, language: 'fr' }).cardName;

    it('reads a title as its card does: `title`, else `o_name`, else `name`', () => {
        const apart = accountTitlesToldApart([
            { title: 'FR - Love Island (US) (2019)', name: 'FR - Other' },
            { o_name: 'FR - Love Island (GB) (2019)', name: 'FR - Other 2' },
            // An empty title stays empty, as on its card: no second Dune.
            { title: '', name: 'FR - Dune (US) (2021)' },
            { name: 'FR - Dune (GB) (2021)' },
            { xtream_id: 4 },
        ]);
        expect(shown('FR - Love Island (US) (2019)', apart)).toBe(
            'Love Island (États-Unis) (2019)'
        );
        expect(shown('FR - Dune (GB) (2021)', apart)).toBe('Dune (2021)');
        expect(apart.size).toBe(1);
    });

    it('works a list out once, and a new list again', () => {
        const account = [
            { name: 'EN - Shameless (US)' },
            { name: 'EN - Shameless' },
        ];
        const first = accountTitlesToldApart(account);
        expect(first.size).toBe(1);
        expect(accountTitlesToldApart(account)).toBe(first);

        const next = [{ name: 'EN - Shameless (US)' }];
        expect(accountTitlesToldApart(next)).not.toBe(first);
        expect(accountTitlesToldApart(next).size).toBe(0);
        expect(accountTitlesToldApart([]).size).toBe(0);
    });

    it('is the same set made ahead by slices, or by the page that comes first', () => {
        const account = () => [
            { name: 'EN - Shameless' },
            ...Array.from({ length: 200 }, (_, at) => ({
                name: `Film ${at}`,
            })),
            { name: 'EN - Shameless (US)' },
        ];
        const whole = accountTitlesToldApart(account());
        const sliced = account();
        const step = prepareAccountTitlesToldApart(sliced);
        const oneLook = () => {
            let looks = 1;
            return step(() => (looks-- > 0 ? 40 : 0));
        };
        expect(step(() => 0)).toBe(false);
        expect([oneLook(), oneLook(), oneLook()]).toEqual([
            false,
            false,
            false,
        ]);
        expect(oneLook()).toBe(true);
        expect(whole.size).toBe(1);
        expect(accountTitlesToldApart(sliced)).toEqual(whole);

        const opened = account();
        const late = prepareAccountTitlesToldApart(opened);
        const shownFirst = accountTitlesToldApart(opened);
        expect(late(() => 40)).toBe(true);
        expect(accountTitlesToldApart(opened)).toBe(shownFirst);
    });
});

// D1202: a title without a tag wears its category's language, written as a
// title's own tag is (`titleDisplay`).
describe('categoryLanguageShown', () => {
    it('writes the code as a title tag is written', () => {
        expect(categoryLanguageShown('VOD | QC | Films')).toBe('Québec');
        expect(categoryLanguageShown('Films Québec')).toBe('Québec');
        expect(categoryLanguageShown('EU | GERMANY SPORT')).toBe('DE');
        expect(categoryLanguageShown('FR | Films')).toBe('FR');
        expect(categoryLanguageShown('FR | Films')).toBe(
            titleDisplay('FR - Dune').language
        );
    });

    it('says nothing when the category tells none', () => {
        expect(categoryLanguageShown('VOD | Action')).toBeNull();
        expect(categoryLanguageShown(null)).toBeNull();
        expect(categoryLanguageShown(undefined)).toBeNull();
    });
});
