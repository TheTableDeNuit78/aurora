import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { patchState, signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { AURORA_LIVE_VERSIONS_STORAGE_KEY } from '@iptvnator/shared/interfaces';
import { accountCountriesApart } from '@iptvnator/shared/m3u-utils';
import { XtreamLiveVersionsService } from '../../services/xtream-live-versions.service';
import { readChannelNamesAhead } from '../../streaming-platforms.util';
import { PlaybackPositionsState } from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';

// Idea 3 (Hugo, 22 Nov 2026 at 14:56; the old Direct's D303): a channel the
// provider sends twice under the same name shows once in Direct — its first
// row in the list's order —, and counts once in its category.
const channels = [
    { xtream_id: 1, category_id: '1', title: 'FR - FRANCE 2' },
    { xtream_id: 2, category_id: '2', title: 'FR - FRANCE 2' },
    { xtream_id: 3, category_id: '1', title: 'FR - TF1' },
    { xtream_id: 4, category_id: '1', title: 'fr - france  2' },
    { xtream_id: 5, category_id: '3', title: 'FR - TF1' },
    { xtream_id: 6, category_id: '1', title: '' },
    { xtream_id: 7, category_id: '1', title: '' },
    { xtream_id: 8, category_id: '1', title: 'FR - CANAL+ 4K' },
    { xtream_id: 9, category_id: '1', title: 'FR - CANAL+ HD' },
];
const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            liveStreams: channels,
            vodStreams: [
                { xtream_id: 20, category_id: '5', title: 'Dune (2021)' },
                { xtream_id: 21, category_id: '5', title: 'Dune (2021)' },
            ],
            liveCategories: [
                { category_id: '1', category_name: '|EU| FRANCE GÉNÉRAL' },
                { category_id: '2', category_name: '|EU| FRANCE CARRIBEAN' },
                { category_id: '3', category_name: 'Hidden one', hidden: true },
            ],
            vodCategories: [{ category_id: '5', category_name: 'Films' }],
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
        withSelection()
    );
let TestStore: ReturnType<typeof createTestStore>;
/** « Une seule ligne par chaîne » (idea 44). */
const oneLinePerChannel = signal(true);
const ids = (rows: readonly { xtream_id?: number }[]) =>
    rows.map((row) => row.xtream_id);

beforeEach(() => {
    localStorage.removeItem(AURORA_LIVE_VERSIONS_STORAGE_KEY);
    oneLinePerChannel.set(true);
    TestStore = createTestStore();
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
});

describe('Direct shows a channel sent twice under the same name once (idea 3)', () => {
    let store: InstanceType<typeof TestStore>;

    beforeEach(() => {
        // What it still does with the versions on their own lines.
        oneLinePerChannel.set(false);
        store = TestBed.inject(TestStore);
        store.setSelectedContentType('live');
    });

    it('keeps the first row of each channel in « Tout », its header and its grid', () => {
        // « FR - CANAL+ 4K » (8) last: « Tout » sinks the 4K channels (1-m,
        // Hugo, 27 Nov 2026 at 02:38: « tous les trucs 4K […] vont tout en bas »).
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([
            1, 3, 6, 7, 9, 8,
        ]);
        expect(ids(store.getPaginatedContent())).toEqual([1, 3, 6, 7, 9, 8]);
        expect(ids(store.liveRootContent())).toEqual([1, 3, 6, 7, 9, 8]);
    });

    it('groups within an open category, and leaves another category its own row', () => {
        store.setSelectedCategory(1);
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([
            1, 3, 6, 7, 8, 9,
        ]);
        store.setSelectedCategory(2);
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([2]);
    });

    it('groups what a search finds', () => {
        store.setCategorySearchTerm('france 2');
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([1]);
    });

    it('counts a channel once in its category', () => {
        const counts = store.getCategoryItemCounts();
        expect(counts.get(1)).toBe(6);
        expect(counts.get(2)).toBe(1);
        expect(counts.get(3)).toBe(1);
    });

    // The lock of 5-DIRECT-F5's second cause: 10 ms of Direct's first opening
    // went to the account's names, read for the counts, then for the countries.
    describe.each([
        ['a row per name', false],
        ['a line per channel (idea 44)', true],
    ])('its names, read in the idle moments (5-DIRECT-F5), %s', (_, one) => {
        type Idle = (idle: { timeRemaining(): number }) => void;
        const scope = globalThis as {
            requestIdleCallback?: (run: Idle) => number;
        };
        let idleQueue: Idle[];
        let reads: number;
        /** A category read again is its count made again. */
        const watched = () =>
            channels.map((row) => {
                const read = (key: 'title' | 'category_id') => ({
                    enumerable: true,
                    get: () => {
                        reads += 1;
                        return row[key];
                    },
                });
                return Object.defineProperties(
                    { ...row },
                    { title: read('title'), category_id: read('category_id') }
                );
            });
        const runIdle = () => {
            while (idleQueue.length)
                idleQueue.shift()?.({ timeRemaining: () => 50 });
        };
        /** What Direct asks of its whole list when it opens. */
        const open = () => {
            store.setSelectedContentType('live');
            const root = store.liveRootContent();
            return {
                root: ids(root),
                counts: [...store.getCategoryItemCounts()],
                apart: [...accountCountriesApart(root)],
            };
        };

        beforeEach(() => {
            reads = 0;
            idleQueue = [];
            oneLinePerChannel.set(one);
            scope.requestIdleCallback = (run) => idleQueue.push(run);
            store.setSelectedContentType('vod');
        });
        afterEach(() => delete scope.requestIdleCallback);

        it('opens without reading one, and shows the same', () => {
            patchState(store, { liveStreams: watched() });
            const cold = open();
            expect(reads).toBeGreaterThan(0);

            store.setSelectedContentType('vod');
            patchState(store, { liveStreams: watched() });
            readChannelNamesAhead(store.liveStreams());
            TestBed.tick();
            runIdle();
            // The names are read: the counts and the countries come next.
            TestBed.tick();
            expect(idleQueue).toHaveLength(2);
            runIdle();
            reads = 0;
            expect(open()).toEqual(cold);
            expect(reads).toBe(0);
        });

        // The lock of 5-DIRECT-OUVERT-EN-PREMIER-206-MS-F7: the home had
        // read its names, the store had no list yet.
        it('opened first of all pages, compares only the names the home picked, and shows the same', () => {
            const account = () =>
                [
                    'FR - M6 (FR)',
                    'FR - M6 (BE)',
                    'FR - W9',
                    'FR - W9 (CH)',
                    'FR - ARTE (FR)',
                    'FR - TMC',
                    // In a hidden category: tells nothing apart in Direct.
                    'FR - ARTE (DE)',
                ].map((title, index) => ({
                    xtream_id: 30 + index,
                    category_id: index === 6 ? '3' : '1',
                    title,
                }));
            patchState(store, { liveStreams: account() });
            const cold = open();
            expect(cold.apart.sort()).toEqual(['FR|m6', 'FR|w9']);

            store.setSelectedContentType('vod');
            const home = account();
            readChannelNamesAhead(home);
            runIdle();
            // Not one of them: a name changed since is not reread.
            home[5].title = 'FR - ARTE (BE)';
            patchState(store, { liveStreams: home });
            const first = open();
            expect({ ...first, apart: first.apart.sort() }).toEqual(cold);
        });

        it('leaves a newer list to its own reading', () => {
            patchState(store, { liveStreams: watched() });
            readChannelNamesAhead(store.liveStreams());
            runIdle();
            TestBed.tick();
            expect(idleQueue).toHaveLength(2);
            patchState(store, { liveStreams: watched() });
            reads = 0;
            runIdle();
            expect(reads).toBe(0);
        });
    });

    it('leaves Films as it was: two titles of one name show without « Sans doublons »', () => {
        store.setSelectedContentType('vod');
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([20, 21]);
        expect(store.getCategoryItemCounts().get(5)).toBe(2);
    });
});

// Idea 44 (IDEES-DEC-2026.md; Hugo, 23 Dec 2026 at 00:13: « les 62 idees »):
// one line per channel, and a small menu changes its version.
describe('Direct shows one line per channel, whatever its versions (idea 44)', () => {
    let store: InstanceType<typeof TestStore>;
    let versions: XtreamLiveVersionsService;
    const row = (id: number) =>
        store.liveStreams().find(({ xtream_id }) => xtream_id === id) as never;
    const shown = () => ids(store.selectItemsFromSelectedCategory());

    beforeEach(() => {
        store = TestBed.inject(TestStore);
        versions = TestBed.inject(XtreamLiveVersionsService);
        store.setSelectedContentType('live');
    });

    it('joins the 4K and the HD of a channel in « Tout », a category and its count', () => {
        // The HD (9): the first of the provider is the 4K (8).
        expect(shown()).toEqual([1, 3, 6, 7, 9]);
        expect(ids(store.getPaginatedContent())).toEqual([1, 3, 6, 7, 9]);
        expect(ids(store.liveRootContent())).toEqual([1, 3, 6, 7, 9]);
        expect(ids(store.liveVersionRows())).toContain(8);
        store.setSelectedCategory(1);
        expect(shown()).toEqual([1, 3, 6, 7, 9]);
        expect(store.getCategoryItemCounts().get(1)).toBe(5);

        oneLinePerChannel.set(false);
        expect(shown()).toEqual([1, 3, 6, 7, 8, 9]);
        expect(store.getCategoryItemCounts().get(1)).toBe(6);
    });

    it('shows the version open, else the one chosen, else the one with a star', () => {
        versions.setStarred(new Set([8]));
        expect(shown()).toEqual([1, 3, 6, 7, 8]);
        versions.choose(row(9));
        expect(shown()).toEqual([1, 3, 6, 7, 9]);
        store.setSelectedItem(row(8));
        expect(shown()).toEqual([1, 3, 6, 7, 8]);
        // Kept by its name, for the next start, and its date for his other
        // devices.
        expect(
            JSON.parse(
                localStorage.getItem(AURORA_LIVE_VERSIONS_STORAGE_KEY) ?? 'null'
            )
        ).toEqual([
            ['fr|canal+', 'fr - canal+ hd'],
            { channel: 'fr|canal+', at: expect.any(Number) },
        ]);
        // The same number open in Films is a film, not the channel.
        store.setSelectedContentType('vod');
        expect(store.liveLines().lineOf(row(9))).toBe(row(9));
    });

    // The lock of the cause: a channel opened does not paint the grid again.
    it('keeps the same list while its lines show the same versions', () => {
        const before = store.selectItemsFromSelectedCategory();
        store.setSelectedItem(row(1));
        versions.setStarred(new Set([3]));
        expect(store.selectItemsFromSelectedCategory()).toBe(before);
        // Direct opened again says the same stars: every line of the account
        // was made again (5-DIRECT-LIGNES-REFAITES-A-CHAQUE-OUVERTURE-F5).
        const stars = versions.starred();
        versions.setStarred(new Set([3]));
        expect(versions.starred()).toBe(stars);
    });

    it('shows the version chosen in another category, which a search there finds, never one it did not find', () => {
        const fhd = {
            xtream_id: 10,
            category_id: '2',
            title: 'FR - CANAL+ FHD',
        };
        patchState(store, { liveStreams: [...channels, fhd] });
        store.setSelectedCategory(1);
        expect(shown()).toEqual([1, 3, 6, 7, 9]);
        versions.choose(fhd);
        expect(shown()).toEqual([1, 3, 6, 7, 10]);
        // No word: the very rows, folded once for both.
        const all = store.liveVersionRows();
        expect(store.liveRowsBeforeSearch()).toBe(all);
        store.setCategorySearchTerm('canal+ 4k');
        expect(shown()).toEqual([8]);
        // What a word typed over the picture looks through.
        expect(ids(store.liveVersionRows())).toEqual([8]);
        expect(store.liveRowsBeforeSearch()).toBe(all);
        // The line said the FHD: a word that finds it leaves it there.
        store.setCategorySearchTerm('canal');
        expect(shown()).toEqual([10]);
        // That category has a single version of it, and shows the one chosen.
        store.setCategorySearchTerm('');
        store.setSelectedCategory(2);
        versions.choose(row(8));
        expect(shown()).toEqual([2, 8]);
        // « 4k » typed there finds it, at its line's place.
        const w9 = { xtream_id: 12, category_id: '2', title: 'FR - W9 4K' };
        patchState(store, { liveStreams: [...channels, fhd, w9] });
        store.setCategorySearchTerm('4k');
        expect(shown()).toEqual([8, 12]);
        // A line per version: the category's own, none lent.
        store.setCategorySearchTerm('');
        oneLinePerChannel.set(false);
        expect(shown()).toEqual([2, 10, 12]);
        oneLinePerChannel.set(true);

        // The name chosen is filed here too: this category's own row, unless
        // the other category's plays.
        const hd = { ...fhd, xtream_id: 11, title: 'FR - CANAL+ HD' };
        versions.choose(row(9));
        for (const here of [[hd], [fhd, hd]]) {
            patchState(store, { liveStreams: [...channels, ...here] });
            store.setSelectedItem(null);
            expect(shown()).toEqual([2, 11]);
            store.setSelectedItem(row(9));
            expect(shown()).toEqual([2, 9]);
        }
    });

    // DEFAUT-RECHERCHE-QUALITE-VERSION-CHOISIE (Hugo, 24 Dec 2026 at 22:49:
    // « les 3 que tu as vu corrige les »): « canal 4k » typed, the FHD chosen
    // on the line it found: that line said the 4K while the FHD played.
    it('shows the version chosen on a line the search found, until another word is typed', () => {
        const fhd = {
            xtream_id: 10,
            category_id: '2',
            title: 'FR - CANAL+ FHD',
        };
        patchState(store, { liveStreams: [...channels, fhd] });
        // The list on the left, and what ⏮ ⏭ follow: the FHD in the place of
        // the 4K, its neighbours kept.
        const beside = () =>
            ids(
                store
                    .liveLines()
                    .linesOf([row(1), row(8), row(3)], { searched: true })
            );
        store.setCategorySearchTerm('canal+ 4k');
        expect(shown()).toEqual([8]);
        versions.choose(fhd);
        expect(shown()).toEqual([10]);
        expect(beside()).toEqual([1, 10, 3]);

        // It plays: its line's category opens, which empties the store's word,
        // never the one typed.
        store.setSelectedItem(fhd);
        store.setSelectedCategory(1);
        expect(beside()).toEqual([1, 10, 3]);
        store.setCategorySearchTerm('canal+ 4k');
        expect(shown()).toEqual([10]);

        // He watches the FHD and types the word again to go to the 4K: the
        // line says what the search finds.
        store.setCategorySearchTerm('canal+');
        store.setCategorySearchTerm('canal+ 4k');
        expect(shown()).toEqual([8]);
        // The FHD, his choice already, chosen again.
        versions.choose(fhd);
        expect(shown()).toEqual([10]);

        // A word typed in Films is none of Direct's.
        store.setSelectedContentType('vod');
        store.setCategorySearchTerm('dune');
        store.setSelectedContentType('live');
        store.setCategorySearchTerm('canal+ 4k');
        expect(shown()).toEqual([10]);
    });

    it('gives the menu its versions, the star of any of them, and the guide of the one that has it', () => {
        const guided = channels.map((channel) =>
            channel.xtream_id === 8
                ? { ...channel, epg_channel_id: 'Canal.fr' }
                : channel
        );
        patchState(store, { liveStreams: guided });
        versions.setStarred(new Set([8]));
        const lines = store.liveLines();

        expect(
            lines
                .optionsOf(row(9))
                .map((option) => [option.row.xtream_id, option.quality])
        ).toEqual([
            [8, '4K'],
            [9, 'HD'],
        ]);
        expect(lines.qualityOf(row(9))).toBe('HD');
        // One name, sent three times: nothing to choose.
        expect(lines.qualityOf(row(1))).toBeNull();
        expect(lines.optionsOf(row(1))).toEqual([]);
        expect(lines.starredOf(row(9))).toBe(row(8));
        expect(lines.guideLenderOf(row(9))).toBe(row(8));
        expect(lines.guideLenderOf(row(8))).toBeNull();
        // The star of a name sent twice, on its second copy.
        versions.setStarred(new Set([2]));
        expect(lines.starredOf(row(1))).toBe(row(2));
        versions.setStarred(new Set([8]));

        oneLinePerChannel.set(false);
        expect(lines.qualityOf(row(9))).toBeNull();
        expect(lines.starredOf(row(9))).toBe(row(9));
        expect(lines.guideLenderOf(row(9))).toBeNull();
    });

    it('gives every row of a channel, twins too, and the one its line shows', () => {
        const lines = store.liveLines();
        const rowsOf = (id: number) => ids(lines.rowsOf(row(id))).sort();
        expect(rowsOf(9)).toEqual([8, 9]);
        expect(rowsOf(4)).toEqual([1, 2, 4]);
        // Without a name, it is alone.
        expect(rowsOf(7)).toEqual([7]);
        expect(lines.lineOf(row(8))).toBe(row(9));
        versions.setStarred(new Set([8]));
        expect(lines.lineOf(row(9))).toBe(row(8));

        // DEFAUT-VERSION-CHOISIE-ROUVRE-AUTRE-CATEGORIE (25 Dec 2026): the HD
        // chosen in the menu is at home where the line showed the FHD, filed
        // in another category; its second copy and the 4K stay at their own.
        const fhd = {
            xtream_id: 10,
            category_id: '2',
            title: 'FR - CANAL+ FHD',
        };
        const copy = { ...fhd, xtream_id: 11, title: 'FR - CANAL+ HD' };
        patchState(store, { liveStreams: [...channels, fhd, copy] });
        const homes = () =>
            ids([8, 9, 10, 11].map((id) => lines.homeOf(row(id))));
        expect(homes()).toEqual([8, 9, 10, 11]);
        versions.choose(row(9));
        expect(homes()).toEqual([8, 10, 10, 11]);
        // It plays, and he gives it the star.
        store.setSelectedItem(row(9));
        versions.setStarred(new Set([9]));
        expect(homes()).toEqual([8, 10, 10, 11]);

        oneLinePerChannel.set(false);
        expect(rowsOf(9)).toEqual([9]);
        expect(lines.lineOf(row(9))).toBe(row(9));
        expect(homes()).toEqual([8, 9, 10, 11]);
    });
});
