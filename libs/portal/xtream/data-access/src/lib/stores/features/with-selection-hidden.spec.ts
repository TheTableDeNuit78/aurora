import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    type HiddenTitle,
    XtreamHiddenTitlesService,
} from '../../services/xtream-hidden-titles.service';
import {
    hiddenTitleKeysOf,
    hiddenTitleNameOf,
    withHiddenTitles,
    withoutHiddenTitles,
    withoutTitlesHiddenByHand,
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
const channels = [
    { xtream_id: 1, category_id: '1', title: 'FR - FRANCE 2 HD' },
    {
        xtream_id: 2,
        category_id: '2',
        title: 'FR - FRANCE 2 HEVC ◉',
        epg_channel_id: 'france2.fr',
    },
    { xtream_id: 3, category_id: '1', title: 'BE - FRANCE 2 HD' },
    { xtream_id: 4, category_id: '1', title: 'FR - FRANCE 2 +1' },
    { xtream_id: 5, category_id: '1', title: 'TF1 FHD' },
    { xtream_id: 6, category_id: '2', title: 'TF1' },
    { xtream_id: 7, category_id: '1', title: '' },
];
/** « Une seule ligne par chaîne » (idea 44). */
const oneLinePerChannel = signal(true);
const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            vodStreams: movies,
            vodCategories: [{ category_id: '1' }],
            serialStreams: series,
            serialCategories: [{ category_id: '1' }],
            liveStreams: channels,
            liveCategories: [{ category_id: '1' }, { category_id: '2' }],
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
        oneLinePerChannel.set(true);
        TestBed.configureTestingModule({
            providers: [
                TestStore,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: true },
                },
                { provide: SettingsStore, useValue: { oneLinePerChannel } },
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

    it('keeps Films, Series and Direct apart', () => {
        hidden.hide('series', 'Film 1 (2020) 4K');
        expect(ids()).toHaveLength(122);

        store.setSelectedContentType('series');
        expect(ids()).toEqual([900]);

        const rows = [{ title: 'Dark' }];
        expect(
            withoutHiddenTitles(
                {
                    selectedContentType: signal<'live'>('live'),
                    hiddenTitleKeys: signal({
                        vod: new Set(['dark']),
                        series: new Set(['dark']),
                    }),
                },
                rows
            )
        ).toBe(rows);
    });

    it('hides a channel from Direct with all its versions (C704 A)', () => {
        store.setSelectedContentType('live');
        const header = () =>
            store.liveRootContent().map((row) => row.xtream_id);
        const everything = [ids(), header()];
        expect(everything).toEqual([
            [1, 3, 4, 5, 6, 7],
            [1, 3, 4, 5, 6, 7],
        ]);
        expect([...store.getCategoryItemCounts()]).toEqual([
            [1, 5],
            [2, 2],
        ]);

        // From its HD tile: the HEVC one, filed elsewhere, leaves with it.
        const france2 = hidden.hide('live', 'FR - FRANCE 2 HD');
        expect([ids(), header()]).toEqual([
            [3, 4, 5, 6, 7],
            [3, 4, 5, 6, 7],
        ]);
        expect([...store.getCategoryItemCounts()]).toEqual([
            [1, 4],
            [2, 1],
        ]);
        store.setSelectedCategory(2);
        expect(ids()).toEqual([6]);
        store.setSelectedCategory(null);
        store.setCategorySearchTerm('france 2');
        expect(ids()).toEqual([3, 4]);
        store.setCategorySearchTerm('');

        // The versions on their own lines: they leave together all the same.
        oneLinePerChannel.set(false);
        expect(ids()).toEqual([3, 4, 5, 6, 7]);
        oneLinePerChannel.set(true);

        hidden.unhide(france2 as HiddenTitle);
        expect([ids(), header()]).toEqual(everything);
    });

    it('leaves the hidden channel that plays its versions and its sister’s guide (C704 A)', () => {
        store.setSelectedContentType('live');
        const [hd, hevc] = channels;
        const lines = store.liveLines();
        const said = () => [
            lines.optionsOf(hd).map(({ quality }) => quality),
            lines.qualityOf(hd),
            lines.rowsOf(hd),
            lines.guideLenderOf(hd),
        ];
        const before = said();
        expect(before).toEqual([['HD', 'HEVC'], 'HD', [hd, hevc], hevc]);
        hidden.hide('live', 'FR - FRANCE 2 HD');
        expect(said()).toEqual(before);
        expect(ids()).not.toContain(1);
    });

    it('does not filter the channels again when a film is hidden (C704 A)', () => {
        hidden.hide('live', 'FR - FRANCE 2 HD');
        const live = store.getVisibleContentByType()('live');
        hidden.hide('vod', 'Amélie');
        expect(store.getVisibleContentByType()('live')).toBe(live);
        expect(ids()).toHaveLength(120);
    });

    it('takes them out of a mixed list, the search’s own (C637, C704 A)', () => {
        const rows = [
            { type: 'live', title: 'FR - FRANCE 2 FHD' },
            { type: 'live', title: 'BE - FRANCE 2 FHD' },
            // A film of that name, a title over a block of channels.
            { type: 'movie', title: 'FR - FRANCE 2' },
            { type: 'live', title: '##### SPORT #####' },
        ];
        const shown = (...names: string[]) =>
            withoutTitlesHiddenByHand(
                rows,
                hiddenTitleKeysOf(names.map((name) => ({ type: 'live', name })))
            );
        expect(shown()).toBe(rows);
        expect(shown('FR - M6')).toBe(rows);
        expect(shown('FR - FRANCE 2', 'SPORT')).toEqual(rows.slice(1));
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
