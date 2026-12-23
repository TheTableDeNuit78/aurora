import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    AccountCategoryNamesService,
    AccountTitleCountriesService,
} from '@iptvnator/portal/shared/util';
import { announceContentLanguageChange } from '@iptvnator/services';
import {
    injectDashboardCategoryNames,
    injectDashboardTitleCountries,
} from './dashboard-rail-countries';

// D798 (21 Nov 2026): a home card of an Xtream film or series compares its
// title with its own account's, in the app's language; any other card keeps
// its name as written.
describe('injectDashboardTitleCountries', () => {
    const keys = new Set(['FR|love island']);

    function setup(
        bridgeKeys: ReadonlySet<string> | null = keys,
        askWhen?: () => boolean
    ) {
        const apart = jest.fn<
            ReadonlySet<string> | null,
            [account: string, listing: string, type: string, ask: boolean]
        >(() => bridgeKeys);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                { provide: AccountTitleCountriesService, useValue: { apart } },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {});
        translate.setTranslation('en', {});
        translate.use('fr');
        const playlists = signal<
            ReadonlyArray<{
                _id: string;
                serverUrl?: string;
                macAddress?: string;
                updateDate?: number;
                importDate?: number;
            }>
        >([
            { _id: 'xt', serverUrl: 'http://x', importDate: 1, updateDate: 2 },
            { _id: 'stalker', macAddress: '00:1A', importDate: 1 },
            { _id: 'm3u', importDate: 1 },
        ]);
        const countries = TestBed.runInInjectionContext(() =>
            injectDashboardTitleCountries({ playlists }, askWhen)
        );
        return { apart, translate, playlists, countries };
    }

    it("gives an Xtream film or series its account's keys, in the app's language", () => {
        const { apart, translate, countries } = setup();

        expect(countries('xt', 'movie')).toEqual({
            apart: keys,
            language: 'fr',
        });
        // Without a hold (the Search's « À reprendre »), read at once.
        expect(apart).toHaveBeenLastCalledWith(
            'xt',
            expect.any(String),
            'movie',
            true
        );
        expect(countries('xt', 'series')?.apart).toBe(keys);

        translate.use('en');
        expect(countries('xt', 'movie')?.language).toBe('en');
    });

    // The French-only option is followed once the database worker applied it
    // (`announceContentLanguageChange`), never when the setting flips: read
    // earlier, the keys would come under the old value and stay.
    it('reads the account again after a refresh, or once the worker applied the language option', () => {
        const { apart, playlists, countries } = setup();
        const listing = () => apart.mock.lastCall?.[1];

        countries('xt', 'movie');
        const first = listing();
        playlists.set([{ _id: 'xt', serverUrl: 'http://x', importDate: 1 }]);
        countries('xt', 'movie');
        const refreshed = listing();
        expect(refreshed).not.toBe(first);

        announceContentLanguageChange();
        countries('xt', 'movie');
        expect(listing()).not.toBe(refreshed);
    });

    it('keeps every other name as written', () => {
        const { apart, countries } = setup();

        expect(countries('xt', 'live')).toBeNull();
        expect(countries(undefined, 'movie')).toBeNull();
        expect(countries('stalker', 'movie')).toBeNull();
        expect(countries('m3u', 'series')).toBeNull();
        expect(countries('gone', 'series')).toBeNull();
        expect(apart).not.toHaveBeenCalled();
    });

    it('keeps the name as written where there is no index to read', () => {
        const { countries } = setup(null);
        expect(countries('xt', 'movie')).toBeNull();
    });

    // 3R-DEMARRAGE-PAYS-APRES-ACCUEIL-F1: the home page asks the database
    // worker once its own rows are in; a card's `computed` reads the hold as
    // a signal, so it asks as soon as the rows are.
    it('holds the read until the home page lets it go, then reads it at once', () => {
        const ready = signal(false);
        const { apart, countries } = setup(keys, ready);
        const card = computed(() => countries('xt', 'movie'));

        expect(card()?.apart).toBe(keys);
        expect(apart).toHaveBeenLastCalledWith(
            'xt',
            expect.any(String),
            'movie',
            false
        );

        ready.set(true);
        card();
        expect(apart.mock.calls.map((call) => call[3])).toEqual([false, true]);
    });
});

// D1202 (21 Nov 2026): a home card of an Xtream film or series whose name
// tells no language wears the one its category names. The category's name is
// read only for such a title, as the old card asked for it
// (`MediaCard.tsx:72-74`, « c'est alors seulement que la carte demande les
// catégories de son compte »).
describe('injectDashboardCategoryNames', () => {
    const read = new Map([['48', 'FR - Policier']]);

    function setup(names: ReadonlyMap<string, string> | null = read) {
        const lookup = jest.fn<
            ReadonlyMap<string, string> | null,
            [account: string, listing: string, kind: string]
        >(() => names);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: AccountCategoryNamesService,
                    useValue: { names: lookup },
                },
            ],
        });
        const playlists = signal<
            ReadonlyArray<{
                _id: string;
                serverUrl?: string;
                macAddress?: string;
                updateDate?: number;
                importDate?: number;
            }>
        >([
            { _id: 'xt', serverUrl: 'http://x', importDate: 1, updateDate: 2 },
            { _id: 'stalker', macAddress: '00:1A', importDate: 1 },
            { _id: 'm3u', importDate: 1 },
        ]);
        const categoryName = TestBed.runInInjectionContext(() =>
            injectDashboardCategoryNames({ playlists })
        );
        return { lookup, playlists, categoryName };
    }

    const title = (
        overrides: Partial<{
            title: string;
            playlist_id: string;
            type: string;
            category_id: string | number | null;
        }> = {}
    ) => ({
        title: 'Le Samouraï',
        playlist_id: 'xt',
        type: 'movie',
        category_id: '48',
        ...overrides,
    });

    it('names the category of an Xtream film or series whose name tells no language', () => {
        const { lookup, categoryName } = setup();

        expect(categoryName(title())).toBe('FR - Policier');
        expect(lookup).toHaveBeenLastCalledWith(
            'xt',
            expect.any(String),
            'movie'
        );
        // A numeric id is the same category.
        expect(categoryName(title({ type: 'series', category_id: 48 }))).toBe(
            'FR - Policier'
        );
        expect(lookup).toHaveBeenLastCalledWith(
            'xt',
            expect.any(String),
            'series'
        );
    });

    it('reads no category for a title whose name tells its own language', () => {
        const { lookup, categoryName } = setup();

        expect(categoryName(title({ title: 'DE - Das Boot' }))).toBeNull();
        expect(lookup).not.toHaveBeenCalled();
    });

    it('reads the account again after a refresh', () => {
        const { lookup, playlists, categoryName } = setup();
        const listing = () => lookup.mock.lastCall?.[1];

        categoryName(title());
        const first = listing();
        playlists.set([{ _id: 'xt', serverUrl: 'http://x', importDate: 1 }]);
        categoryName(title());
        expect(listing()).not.toBe(first);
    });

    it('names nothing for any other title', () => {
        const { lookup, categoryName } = setup();

        expect(categoryName(title({ type: 'live' }))).toBeNull();
        expect(categoryName(title({ playlist_id: undefined }))).toBeNull();
        expect(categoryName(title({ playlist_id: 'stalker' }))).toBeNull();
        expect(categoryName(title({ playlist_id: 'm3u' }))).toBeNull();
        expect(categoryName(title({ playlist_id: 'gone' }))).toBeNull();
        expect(categoryName(title({ category_id: '' }))).toBeNull();
        expect(categoryName(title({ category_id: null }))).toBeNull();
        expect(lookup).not.toHaveBeenCalled();
    });

    it('names nothing before the category is read, nor where there is no database', () => {
        expect(setup(new Map()).categoryName(title())).toBeNull();
        TestBed.resetTestingModule();
        expect(setup(null).categoryName(title())).toBeNull();
    });
});
