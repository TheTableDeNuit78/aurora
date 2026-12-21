import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    AccountTitleCountriesService,
    titleCountriesListing,
} from '@iptvnator/portal/shared/util';
import {
    announceContentLanguageChange,
    contentLanguageRevision,
} from '@iptvnator/services';
import { accountTitlesToldApart } from '@iptvnator/shared/interfaces';
import { injectXtreamSheetCountries } from './xtream-sheet-countries';

// D798 (21 Nov 2026): a sheet compares its title with the account's, as its
// card does, in the app's language.
describe('injectXtreamSheetCountries', () => {
    const films = [
        { name: 'FR - Love Island (US) (2019)' },
        { name: 'FR - Love Island (GB) (2019)' },
    ];
    const series = [
        { name: 'EN - Shameless (US)' },
        { name: 'EN - Shameless' },
    ];
    const account = { _id: 'p1', serverUrl: 'http://x', importDate: 1 };
    const readKeys = new Set(['FR|love island']);

    function setup(
        type: 'vod' | 'series',
        keys: ReadonlySet<string> | null = null
    ) {
        const apart = jest.fn<
            ReadonlySet<string> | null,
            [account: string, listing: string, type: string]
        >(() => keys);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: [account] },
                    ],
                }),
                { provide: AccountTitleCountriesService, useValue: { apart } },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {});
        translate.setTranslation('en', {});
        translate.use('fr');
        const store = {
            currentPlaylist: signal<{ id?: string } | null>({ id: 'p1' }),
            vodStreams: signal<readonly object[]>(films),
            vodStreamsPlaylistId: signal<string | null>('p1'),
            serialStreams: signal<readonly object[]>(series),
        };
        const countries = TestBed.runInInjectionContext(() =>
            injectXtreamSheetCountries(type, store)
        );
        return { apart, translate, store, countries };
    }

    it("gives a movie sheet its account's films, in the app's language", () => {
        const { apart, translate, countries } = setup('vod', readKeys);
        expect(countries()).toEqual({
            apart: accountTitlesToldApart(films),
            language: 'fr',
        });
        expect(countries()?.apart).toBe(accountTitlesToldApart(films));

        translate.use('en');
        expect(countries()?.language).toBe('en');
        // The lists in memory are the cards' own: nothing more is read.
        expect(apart).not.toHaveBeenCalled();
    });

    it("gives a series sheet its account's series", () => {
        const { countries } = setup('series');
        expect(countries()?.apart).toBe(accountTitlesToldApart(series));
    });

    // Opened from the home page before Films or Series, the store holds no
    // list of the account: the sheet reads the keys the home page's cards
    // read, under the same listing, so it writes the title as its card did.
    it.each([
        ['vod', 'movie'],
        ['series', 'series'],
    ] as const)(
        'gives a %s sheet opened before its grid the keys its home card read',
        (type, kind) => {
            const { apart, store, countries } = setup(type, readKeys);
            store.vodStreams.set([]);
            store.serialStreams.set([]);

            expect(countries()).toEqual({ apart: readKeys, language: 'fr' });
            expect(apart).toHaveBeenLastCalledWith(
                'p1',
                titleCountriesListing(account, contentLanguageRevision()),
                kind
            );

            announceContentLanguageChange();
            countries();
            expect(apart).toHaveBeenLastCalledWith(
                'p1',
                titleCountriesListing(account, contentLanguageRevision()),
                kind
            );
        }
    );

    // The old app: « Tant que la liste n'est pas lue, le pays part »
    // (pays-qui-distinguent.ts:10-11): no title told apart, in the app's
    // language — never another account's films.
    it("tells no film apart while the store holds another account's films", () => {
        const { store, countries } = setup('vod');
        store.vodStreamsPlaylistId.set('p0');
        expect(countries()?.apart.size).toBe(0);
        expect(countries()?.language).toBe('fr');
    });

    it('tells no series apart before the series are read', () => {
        const { store, countries } = setup('series');
        store.serialStreams.set([]);
        expect(countries()?.apart.size).toBe(0);
    });

    it('tells nothing apart for an account the app does not list', () => {
        const { apart, store, countries } = setup('vod', readKeys);
        store.vodStreams.set([]);
        store.currentPlaylist.set({ id: 'gone' });
        expect(countries()?.apart.size).toBe(0);
        expect(apart).not.toHaveBeenCalled();
    });
});
