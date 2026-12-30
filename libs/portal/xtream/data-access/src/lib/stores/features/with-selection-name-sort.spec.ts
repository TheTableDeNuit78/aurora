import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import {
    RuntimeCapabilitiesService,
    TmdbCardNamesTick,
} from '@iptvnator/services';
import { setCardTitleTranslator } from '@iptvnator/shared/interfaces';
import type { PlaybackPositionsState } from './with-playback-positions.feature';
import { sortByMode } from './with-selection-content.util';
import { withSelection } from './with-selection.feature';
import type { XtreamSelectionItem } from './with-selection.models';

// C337 a (Hugo, 4 Dec 2026 at 00:21: « Code, puis nom montré »): « A → Z »
// ranks a film by the name its card shows — TMDB's French one —, behind the
// provider's language code; C338 a (00:47: « Fin de passe »): the grid sorts
// again only when `TmdbCardNamesTick` moves, never at each packet of names.
const items = (...names: string[]): XtreamSelectionItem[] =>
    names.map((title, index) => ({ xtream_id: index + 1, title }));
const titles = (list: readonly XtreamSelectionItem[]): unknown[] =>
    list.map((item) => item.title);
const translateWith =
    (names: Record<string, string>) =>
    (title: string): string | null =>
        names[title] ?? null;

describe('sortByMode — the name the card shows (C337 a)', () => {
    const SIX = [
        'FR - Mad Max (2015)',
        'FR - Battle of Oslo (2025)',
        'AR - Zorro',
        'FR - Lucy (2014)',
        'FR - Avatar (2009)',
        'FR - Kill Bill (2003)',
    ];
    const OSLO = { 'FR - Battle of Oslo (2025)': "La Bataille d'Oslo" };

    afterEach(() => setCardTitleTranslator(null));

    it('ranks « La Bataille d’Oslo » with the L, behind its code', () => {
        setCardTitleTranslator(translateWith(OSLO));
        const list = items(...SIX);
        const ranked = [
            'AR - Zorro',
            'FR - Avatar (2009)',
            'FR - Kill Bill (2003)',
            'FR - Battle of Oslo (2025)',
            'FR - Lucy (2014)',
            'FR - Mad Max (2015)',
        ];
        expect(titles(sortByMode(list, 'name-asc', 'vod'))).toEqual(ranked);
        expect(titles(sortByMode(list, 'name-desc', 'vod'))).toEqual(
            [...ranked].reverse()
        );
        // The list given is left as it was.
        expect(titles(list)).toEqual(SIX);
    });

    it('keeps the provider’s titles without a translator (the web)', () => {
        const list = items(...SIX);
        expect(titles(sortByMode(list, 'name-asc', 'vod'))).toEqual([
            'AR - Zorro',
            'FR - Avatar (2009)',
            'FR - Battle of Oslo (2025)',
            'FR - Kill Bill (2003)',
            'FR - Lucy (2014)',
            'FR - Mad Max (2015)',
        ]);
    });

    it('ranks a title without a code by its TMDB name alone', () => {
        setCardTitleTranslator(
            translateWith({ 'Collateral Damage (2002)': 'Dommage collatéral' })
        );
        const list = items(
            'Collateral Damage (2002)',
            'Django (2012)',
            'Casino (1995)'
        );
        expect(titles(sortByMode(list, 'name-asc', 'series'))).toEqual([
            'Casino (1995)',
            'Django (2012)',
            'Collateral Damage (2002)',
        ]);
    });

    it('breaks two equal names by the provider’s title, whatever their order', () => {
        setCardTitleTranslator(
            translateWith({
                ...OSLO,
                'FR - Battle of Oslo (2025) 4K': "La Bataille d'Oslo",
            })
        );
        for (const order of [
            ['FR - Battle of Oslo (2025)', 'FR - Battle of Oslo (2025) 4K'],
            ['FR - Battle of Oslo (2025) 4K', 'FR - Battle of Oslo (2025)'],
        ]) {
            const sorted = sortByMode(items(...order), 'name-asc', 'vod');
            expect(titles(sorted)).toEqual([
                'FR - Battle of Oslo (2025)',
                'FR - Battle of Oslo (2025) 4K',
            ]);
            expect(
                titles(sortByMode(items(...order), 'name-desc', 'vod'))
            ).toEqual([
                'FR - Battle of Oslo (2025) 4K',
                'FR - Battle of Oslo (2025)',
            ]);
        }
    });

    it('breaks equal ratings by the name the card shows', () => {
        setCardTitleTranslator(translateWith(OSLO));
        const list: XtreamSelectionItem[] = [
            { xtream_id: 1, title: 'FR - Battle of Oslo (2025)', rating: '7' },
            { xtream_id: 2, title: 'FR - Kill Bill (2003)', rating: '7' },
            { xtream_id: 3, title: 'FR - Avatar (2009)', rating: '8' },
        ];
        expect(titles(sortByMode(list, 'rating-desc', 'vod'))).toEqual([
            'FR - Avatar (2009)',
            'FR - Kill Bill (2003)',
            'FR - Battle of Oslo (2025)',
        ]);
        expect(titles(sortByMode(list, 'rating-asc', 'vod'))).toEqual([
            'FR - Kill Bill (2003)',
            'FR - Battle of Oslo (2025)',
            'FR - Avatar (2009)',
        ]);
    });

    it('keeps the code as the provider writes it: « |FR| »', () => {
        setCardTitleTranslator(
            translateWith({ '|FR| Battle of Oslo': "La Bataille d'Oslo" })
        );
        expect(
            titles(
                sortByMode(
                    items('|FR| Lucy', '|FR| Battle of Oslo', '|FR| Kill Bill'),
                    'name-asc',
                    'vod'
                )
            )
        ).toEqual(['|FR| Kill Bill', '|FR| Battle of Oslo', '|FR| Lucy']);
    });

    it('asks no name for a sort by date', () => {
        const asked = jest.fn(() => "La Bataille d'Oslo");
        setCardTitleTranslator(asked);
        const list: XtreamSelectionItem[] = [
            { xtream_id: 1, title: 'FR - Lucy (2014)', added: '1' },
            { xtream_id: 2, title: 'FR - Battle of Oslo (2025)', added: '2' },
        ];
        expect(titles(sortByMode(list, 'date-desc', 'vod'))).toEqual([
            'FR - Battle of Oslo (2025)',
            'FR - Lucy (2014)',
        ]);
        expect(asked).not.toHaveBeenCalled();
    });
});

const createNameSortStore = () =>
    signalStore(
        withState({
            contentLoadStateByType: {
                live: 'ready',
                vod: 'ready',
                series: 'ready',
            },
            liveCategories: [],
            liveStreams: [],
            vodCategories: [
                {
                    id: 10,
                    category_id: '10',
                    category_name: 'Films',
                    type: 'vod',
                },
            ],
            vodStreams: [
                { xtream_id: 1, category_id: '10', title: '|FR| Lucy' },
                {
                    xtream_id: 2,
                    category_id: '10',
                    title: '|FR| Battle of Oslo',
                },
                { xtream_id: 3, category_id: '10', title: '|FR| Kill Bill' },
            ],
            serialCategories: [],
            serialStreams: [],
        }),
        withState<
            PlaybackPositionsState & { currentPlaylist: { id: string } | null }
        >({
            playbackPositions: new Map(),
            seriesPositions: new Map(),
            positionsPlaylistId: 'a',
            positionsLoadState: 'ready',
            currentPlaylist: { id: 'a' },
        }),
        withSelection()
    );
let NameSortStore: ReturnType<typeof createNameSortStore>;
beforeEach(() => {
    NameSortStore = createNameSortStore();
});

describe('withSelection — the grid sorts again at the tick only (C338 a)', () => {
    let store: InstanceType<typeof NameSortStore>;
    const names = signal<ReadonlyMap<string, string>>(new Map());

    beforeEach(() => {
        names.set(new Map());
        // As the TMDB pass's translator: it reads a signal.
        setCardTitleTranslator((title) => names().get(title) ?? null);
        TestBed.configureTestingModule({
            providers: [
                NameSortStore,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        isElectron: true,
                        supportsXtreamSqliteDataSource: true,
                    },
                },
            ],
        });
        store = TestBed.inject(NameSortStore);
        store.setSelectedContentType('vod');
    });

    afterEach(() => {
        setCardTitleTranslator(null);
        TestBed.resetTestingModule();
    });

    for (const category of [null, 10]) {
        it(`moves the cards at the tick, not at each name (category ${category})`, () => {
            store.setSelectedCategory(category);
            store.setContentSortMode('name-asc');
            const before = store.selectItemsFromSelectedCategory();
            expect(titles(before)).toEqual([
                '|FR| Battle of Oslo',
                '|FR| Kill Bill',
                '|FR| Lucy',
            ]);

            names.set(new Map([['|FR| Battle of Oslo', "La Bataille d'Oslo"]]));
            expect(store.selectItemsFromSelectedCategory()).toBe(before);

            TestBed.inject(TmdbCardNamesTick).bump();
            expect(titles(store.selectItemsFromSelectedCategory())).toEqual([
                '|FR| Kill Bill',
                '|FR| Battle of Oslo',
                '|FR| Lucy',
            ]);
        });

        it(`never sorts a grid by date again at the tick (category ${category})`, () => {
            store.setSelectedCategory(category);
            store.setContentSortMode('date-desc');
            const before = store.selectItemsFromSelectedCategory();
            names.set(new Map([['|FR| Battle of Oslo', "La Bataille d'Oslo"]]));
            TestBed.inject(TmdbCardNamesTick).bump();
            expect(store.selectItemsFromSelectedCategory()).toBe(before);
        });

        // 3R-LISTE-CHERCHE-TITRE-MONTRE-F1: sorted by date, the list keeps
        // the same array, whose folded titles would keep the old names.
        it(`finds a film by its card's name from the tick on (category ${category})`, () => {
            store.setSelectedCategory(category);
            store.setContentSortMode('date-desc');
            store.setCategorySearchTerm('bataille');
            const before = store.selectItemsFromSelectedCategory();
            expect(before).toEqual([]);

            names.set(new Map([['|FR| Battle of Oslo', "La Bataille d'Oslo"]]));
            expect(store.selectItemsFromSelectedCategory()).toBe(before);

            TestBed.inject(TmdbCardNamesTick).bump();
            expect(titles(store.selectItemsFromSelectedCategory())).toEqual([
                '|FR| Battle of Oslo',
            ]);
        });
    }

    // 5-FILMS-RETOUR-TRI-GARDE-F1: the list kept for the return is not
    // kept against the names learnt, or a sort chosen, on the other screen.
    it('comes back from Séries in the order of the names and the sort of now', () => {
        store.setContentSortMode('name-asc');
        const before = store.selectItemsFromSelectedCategory();
        store.setSelectedContentType('series');
        expect(store.selectItemsFromSelectedCategory()).toEqual([]);
        store.setSelectedContentType('vod');
        expect(store.selectItemsFromSelectedCategory()).toBe(before);

        store.setSelectedContentType('series');
        names.set(new Map([['|FR| Battle of Oslo', "La Bataille d'Oslo"]]));
        TestBed.inject(TmdbCardNamesTick).bump();
        store.setSelectedContentType('vod');
        const learnt = ['|FR| Kill Bill', '|FR| Battle of Oslo', '|FR| Lucy'];
        expect(titles(store.selectItemsFromSelectedCategory())).toEqual(learnt);

        store.setSelectedContentType('series');
        store.setContentSortMode('name-desc');
        store.setSelectedContentType('vod');
        expect(titles(store.selectItemsFromSelectedCategory())).toEqual(
            [...learnt].reverse()
        );
    });

    it('counts elsewhere a film found by its card’s name, from the tick on', () => {
        store.setSelectedCategory(99);
        store.setCategorySearchTerm('bataille');
        expect(store.searchElsewhere()).toEqual([]);

        names.set(new Map([['|FR| Battle of Oslo', "La Bataille d'Oslo"]]));
        TestBed.inject(TmdbCardNamesTick).bump();
        expect(store.searchElsewhere()).toEqual([{ name: 'Films', count: 1 }]);
    });
});
