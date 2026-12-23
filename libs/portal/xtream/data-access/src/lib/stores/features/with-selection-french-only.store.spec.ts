import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { patchState, signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    ALSO_IN_FRENCH_CATEGORY_IDS,
    ALSO_IN_FRENCH_CATEGORY_NAME,
} from '@iptvnator/shared/interfaces';
import { markShownByHand } from '../../data-sources/french-only-rows';
import type { PlaybackPositionsState } from './with-playback-positions.feature';
import { visibleStreamsOfType } from './with-selection-content.util';
import { withSelection } from './with-selection.feature';

// 3R-TEL-LANGUE-CONTENU-F5 (8 Dec 2026): on the phone and in a browser — no
// desktop database — Films, Séries and Direct, their counts and their
// categories follow "Show French content only", ticked or unticked while the
// page is open. On the PC the database already applies it: nothing changes.

const films = [
    { xtream_id: 1, category_id: '1', title: 'FR - Le film' },
    { xtream_id: 2, category_id: '1', title: 'EN - The movie' },
    { xtream_id: 3, category_id: '2', title: 'Inception' },
    { xtream_id: 4, category_id: '3', title: 'Dans une catégorie anglaise' },
];
const filmCategories = [
    { category_id: '1', category_name: 'FR - Action' },
    { category_id: '2', category_name: '4K' },
    { category_id: '3', category_name: 'EN - Action' },
];
const series = [
    { xtream_id: 11, category_id: '4', title: '|DE| Dark' },
    { xtream_id: 12, category_id: '4', title: 'Le Bureau des légendes' },
];
const seriesCategories = [{ category_id: '4', category_name: 'Séries' }];
const channels = [
    { xtream_id: 21, category_id: '5', title: 'TF1' },
    { xtream_id: 22, category_id: '6', title: 'BBC One' },
];
const liveCategories = [
    { category_id: '5', category_name: 'FR - Généralistes' },
    { category_id: '6', category_name: 'EN - General' },
];

const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            liveStreams: channels,
            vodStreams: films,
            serialStreams: series,
            liveCategories,
            vodCategories: filmCategories,
            serialCategories: seriesCategories,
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
beforeEach(() => {
    TestStore = createTestStore();
});

const titles = (rows: readonly { title?: unknown }[]) =>
    rows.map((row) => String(row.title)).sort();
const english = (rows: readonly { title?: unknown }[]) =>
    rows.some((row) => /^EN\s*-/.test(String(row.title)));

describe('"Show French content only" in the selection off the desktop database', () => {
    let store: InstanceType<typeof TestStore>;
    const frenchOnly = signal<boolean | undefined>(undefined);

    const setUp = (desktop: boolean) => {
        frenchOnly.set(undefined);
        TestBed.configureTestingModule({
            providers: [
                TestStore,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: desktop },
                },
                {
                    provide: SettingsStore,
                    useValue: { showFrenchContentOnly: frenchOnly },
                },
            ],
        });
        store = TestBed.inject(TestStore);
        store.setSelectedContentType('vod');
    };

    describe('on the phone', () => {
        beforeEach(() => setUp(false));

        it('shows Films without « EN - … » ticked, with it unticked, on the same store', () => {
            const shown = () => store.getVisibleContentByType()('vod');
            // On by default.
            expect(english(shown())).toBe(false);
            expect(titles(shown())).toEqual(['FR - Le film', 'Inception']);
            expect(english(store.selectItemsFromSelectedCategory())).toBe(
                false
            );

            frenchOnly.set(false);
            expect(english(shown())).toBe(true);
            expect(titles(shown())).toEqual(titles(films));
            expect(english(store.selectItemsFromSelectedCategory())).toBe(true);

            frenchOnly.set(true);
            expect(english(shown())).toBe(false);
            expect(titles(shown())).toEqual(['FR - Le film', 'Inception']);
        });

        it('gives the very rows of the store unticked', () => {
            frenchOnly.set(false);
            expect(store.getVisibleContentByType()('vod')).toBe(
                store.vodStreams()
            );
        });

        it('keeps a film heard in French on the PC, filed under « Aussi en français »', () => {
            const also = String(ALSO_IN_FRENCH_CATEGORY_IDS.movies);
            patchState(store, {
                vodStreams: [
                    ...films,
                    { xtream_id: 5, category_id: also, title: 'EN - Dune' },
                ],
                vodCategories: [
                    ...filmCategories,
                    {
                        category_id: also,
                        category_name: ALSO_IN_FRENCH_CATEGORY_NAME,
                    },
                ],
            });
            expect(titles(store.getVisibleContentByType()('vod'))).toEqual([
                'EN - Dune',
                'FR - Le film',
                'Inception',
            ]);
        });

        it('keeps the category and the films he shows by hand on this phone (4.5)', () => {
            const category = {
                category_id: '7',
                category_name: 'EN - Comedy',
            };
            const byHand = {
                xtream_id: 6,
                category_id: '7',
                title: 'EN - Airplane',
            };
            markShownByHand(category);
            markShownByHand(byHand);
            patchState(store, {
                vodStreams: [...films, byHand],
                vodCategories: [...filmCategories, category],
            });
            expect(titles(store.getVisibleContentByType()('vod'))).toEqual([
                'EN - Airplane',
                'FR - Le film',
                'Inception',
            ]);
            expect(
                store
                    .getCategoriesBySelectedType()
                    .map((c) => c['category_name'])
            ).toEqual(['FR - Action', '4K', 'EN - Comedy']);
            expect(store.getCategoryItemCounts().get(7)).toBe(1);
        });

        it('lists no category of another language, and counts what is shown', () => {
            expect(
                store
                    .getCategoriesBySelectedType()
                    .map((c) => c['category_name'])
            ).toEqual(['FR - Action', '4K']);
            expect([...store.getCategoryItemCounts()]).toEqual([
                [1, 1],
                [2, 1],
            ]);

            frenchOnly.set(false);
            expect(store.getCategoriesBySelectedType()).toBe(
                store.vodCategories()
            );
            expect([...store.getCategoryItemCounts()]).toEqual([
                [1, 2],
                [2, 1],
                [3, 1],
            ]);
        });

        it('hides a series and a channel of another language too', () => {
            store.setSelectedContentType('series');
            expect(titles(store.getVisibleContentByType()('series'))).toEqual([
                'Le Bureau des légendes',
            ]);
            store.setSelectedContentType('live');
            expect(titles(store.getVisibleContentByType()('live'))).toEqual([
                'TF1',
            ]);
            expect(
                store
                    .getCategoriesBySelectedType()
                    .map((c) => c['category_name'])
            ).toEqual(['FR - Généralistes']);
        });
    });

    describe('on the PC', () => {
        beforeEach(() => setUp(true));

        it('leaves the database’s rows and categories as they are, ticked or not', () => {
            const before = visibleStreamsOfType(store, 'vod', true);
            expect(store.getVisibleContentByType()('vod')).toEqual(before);
            expect(english(store.getVisibleContentByType()('vod'))).toBe(true);
            expect(store.getCategoriesBySelectedType()).toBe(
                store.vodCategories()
            );
            expect(store.getCategoryItemCounts().get(3)).toBe(1);

            frenchOnly.set(false);
            expect(store.getVisibleContentByType()('vod')).toEqual(before);
            frenchOnly.set(true);
            expect(store.getVisibleContentByType()('vod')).toEqual(before);
            expect(store.getCategoriesBySelectedType()).toBe(
                store.vodCategories()
            );
        });
    });
});
