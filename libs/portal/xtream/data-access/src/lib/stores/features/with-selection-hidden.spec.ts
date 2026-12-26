import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    type HiddenTitle,
    XtreamHiddenTitlesService,
} from '../../services/xtream-hidden-titles.service';
import {
    hiddenTitleNameOf,
    withHiddenTitles,
    withoutHiddenTitles,
} from './with-hidden-titles.feature';
import { PlaybackPositionsState } from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';

// 60 films listed twice (4K first, then FHD); « Amélie » twice, same name.
const movies = [
    ...Array.from({ length: 60 }, (_, i) => [
        {
            xtream_id: 2 * i + 1,
            category_id: '1',
            title: `Film ${i + 1} (2020) 4K`,
            added: String(1000 - 2 * i),
        },
        {
            xtream_id: 2 * i + 2,
            category_id: '1',
            title: `Film ${i + 1} (2020) FHD`,
            added: String(999 - 2 * i),
        },
    ]).flat(),
    { xtream_id: 500, category_id: '1', title: 'Amélie', added: '2' },
    { xtream_id: 501, category_id: '1', title: 'Amélie', added: '1' },
];
const series = [
    { xtream_id: 1, category_id: '1', title: 'Film 1 (2020) 4K', added: '2' },
    { xtream_id: 900, category_id: '1', title: 'Dark', added: '1' },
];
const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            vodStreams: movies,
            vodCategories: [{ category_id: '1' }],
            serialStreams: series,
            serialCategories: [{ category_id: '1' }],
        }),
        withState<
            PlaybackPositionsState & { currentPlaylist: { id: string } | null }
        >({
            currentPlaylist: { id: 'a' },
            playbackPositions: new Map(),
            seriesPositions: new Map(),
            positionsPlaylistId: 'a',
            positionsLoadState: 'ready',
        }),
        withHiddenTitles(),
        withSelection()
    );
let TestStore: ReturnType<typeof createTestStore>;
beforeEach(() => {
    TestStore = createTestStore();
});

describe('catalog « Masquer ce titre » (C73 B)', () => {
    let store: InstanceType<typeof TestStore>;
    let hidden: XtreamHiddenTitlesService;
    const ids = () =>
        store.selectItemsFromSelectedCategory().map((row) => row.xtream_id);

    beforeEach(() => {
        localStorage.clear();
        TestBed.configureTestingModule({
            providers: [
                TestStore,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: true },
                },
            ],
        });
        store = TestBed.inject(TestStore);
        hidden = TestBed.inject(XtreamHiddenTitlesService);
    });

    it('reads a row by its title, then its name', () => {
        expect(hiddenTitleNameOf({ title: ' Dune ', name: 'x' })).toBe('Dune');
        expect(hiddenTitleNameOf({ name: 'Dune' })).toBe('Dune');
        expect(hiddenTitleNameOf({})).toBe('');
    });

    it('hides a film by its exact name, every copy of that name, and nothing else', () => {
        expect(ids()).toHaveLength(122);
        hidden.hide('vod', 'film 1 (2020) 4k');
        const amelie = hidden.hide('vod', 'AMELIE');

        // Its FHD copy has another name: it stays.
        expect(ids()).toHaveLength(119);
        expect(ids().slice(0, 2)).toEqual([2, 3]);
        expect(ids()).not.toContain(500);
        expect(ids()).not.toContain(501);
        expect(store.getPaginatedContent()).toHaveLength(50);

        hidden.unhide(amelie as HiddenTitle);
        expect(ids()).toHaveLength(121);
        hidden.unhideAll('vod');
        expect(ids()).toHaveLength(122);
    });

    it('keeps Films and Series apart, and never filters Live', () => {
        hidden.hide('series', 'Film 1 (2020) 4K');
        expect(ids()).toHaveLength(122);

        store.setSelectedContentType('series');
        expect(ids()).toEqual([900]);

        const channels = [{ title: 'Dark' }];
        expect(
            withoutHiddenTitles(
                {
                    selectedContentType: signal<'live'>('live'),
                    hiddenTitleKeys: signal({
                        vod: new Set(['dark']),
                        series: new Set(['dark']),
                    }),
                },
                channels
            )
        ).toBe(channels);
    });

    it('reads the name of a row once, whatever is hidden next (5-FILMS-F3)', () => {
        let reads = 0;
        const row = {
            get title() {
                reads++;
                return 'Dune';
            },
        };
        const keys = signal({
            vod: new Set(['dark']),
            series: new Set<string>(),
        });
        const list = {
            selectedContentType: signal<'vod'>('vod'),
            hiddenTitleKeys: keys,
        };
        expect(withoutHiddenTitles(list, [row])).toHaveLength(1);
        const once = reads;
        expect(once).toBeGreaterThan(0);

        // A sort or a category hands the same rows in, in a new array.
        expect(withoutHiddenTitles(list, [row])).toHaveLength(1);
        keys.set({ vod: new Set(['dune']), series: new Set<string>() });
        expect(withoutHiddenTitles(list, [row])).toHaveLength(0);
        expect(reads).toBe(once);
    });

    it('hides before « Sans doublons », so a hidden copy leaves its sibling', () => {
        store.setMergeDuplicates('vod', true);
        hidden.hide('vod', 'Film 1 (2020) 4K');

        // Film 1's 4K copy is hidden: its FHD copy (2) stands for it.
        expect(ids().slice(0, 2)).toEqual([2, 3]);
        expect(ids()).toHaveLength(61);
    });

    it('keeps the scroll spot of the list when a title is hidden', () => {
        store.loadMoreContent();
        store.saveCatalogScrollState(900);
        hidden.hide('vod', 'Film 2 (2020) 4K');
        expect(store.consumeCatalogScrollState()).toBe(900);
    });
});
