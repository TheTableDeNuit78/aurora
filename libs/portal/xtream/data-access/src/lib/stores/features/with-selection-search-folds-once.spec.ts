import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { PlaybackPositionsState } from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';

/** How many times the films' titles were read, all films together. */
let titleReads = 0;
/** The same for their dates, which the sort by date reads. */
let dateReads = 0;

/** A film whose title counts its reads. */
const film = (xtream_id: number, category_id: string, title: string) => {
    const row = {
        xtream_id,
        category_id,
        rating: '7',
    };
    Object.defineProperty(row, 'added', {
        enumerable: true,
        get: () => {
            dateReads += 1;
            return String(xtream_id);
        },
    });
    Object.defineProperty(row, 'title', {
        enumerable: true,
        get: () => {
            titleReads += 1;
            return title;
        },
    });
    return row as typeof row & { title: string };
};

const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            vodStreams: [
                film(1, '1', 'Amélie'),
                film(2, '1', 'Alpha'),
                film(3, '2', 'Dune (2021)'),
                film(4, '2', 'L’Été meurtrier'),
                film(5, '3', 'Cœur de pirate'),
            ],
            vodCategories: [
                { id: 1, category_id: '1', name: 'Action' },
                { id: 2, category_id: '2', name: 'Drames' },
                { id: 3, category_id: '3', name: 'Aventure' },
            ],
            serialStreams: [film(6, '9', 'Dark'), film(7, '9', 'Borgen')],
            serialCategories: [{ id: 9, category_id: '9', name: 'Séries' }],
            contentLoadStateByType: {
                live: 'idle',
                vod: 'ready',
                series: 'ready',
            },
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

// 3R-FILTRES-PLI-LENTEUR-F5 — the search folds a list's titles once, not at
// each letter: folding every title at every letter made the filter of
// Hugo's 106 743 films 5.7 times slower than IPTVnator's (83.9 ms a letter
// against 14.7, banc-liste-1334). The lock of the cause: once the first
// letter is typed, the next letters read no title again — neither the
// category's nor, when it finds nothing, the whole type's (« elsewhere »).
describe('the category search folds the titles once', () => {
    let store: InstanceType<ReturnType<typeof createTestStore>>;

    beforeEach(() => {
        const TestStore = createTestStore();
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
        store.setSelectedContentType('vod');
        store.setSelectedCategory(1);
    });

    const type = (term: string) => {
        store.setCategorySearchTerm(term);
        return {
            found: store
                .selectItemsFromSelectedCategory()
                .map((item) => (item as { title: string }).title),
            elsewhere: store.searchElsewhere(),
        };
    };

    // Words no film has, so that nothing found is read for its card: only
    // the searches read titles — the category's, then « elsewhere », which
    // looks through all the films when the category finds nothing.
    it('reads no title again after the first letter, here or elsewhere', () => {
        expect(type('z')).toEqual({ found: [], elsewhere: [] });
        const afterFirstLetter = titleReads;
        expect(afterFirstLetter).toBeGreaterThan(0);

        expect(type('zq')).toEqual({ found: [], elsewhere: [] });
        expect(type('zqx')).toEqual({ found: [], elsewhere: [] });
        expect(type('zqxw')).toEqual({ found: [], elsewhere: [] });
        expect(titleReads).toBe(afterFirstLetter);
    });

    // The first letter does not pay for the folding either: while the page
    // is idle, the category's films and all the films (« elsewhere ») are
    // folded ahead (97 ms on Hugo's films, banc-chaine-1424).
    it('folds the category and all the films while idle: the first letter reads no title', () => {
        const idle: ((deadline: { timeRemaining(): number }) => void)[] = [];
        (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback =
            (callback: (deadline: { timeRemaining(): number }) => void) =>
                idle.push(callback);
        try {
            expect(type('').found.length).toBe(2);
            while (idle.length > 0) {
                idle.shift()?.({ timeRemaining: () => 50 });
            }
            const whileIdle = titleReads;
            expect(type('z')).toEqual({ found: [], elsewhere: [] });
            expect(titleReads).toBe(whileIdle);
        } finally {
            delete (globalThis as { requestIdleCallback?: unknown })
                .requestIdleCallback;
        }
    });

    // 3R-FILTRE-LISTE-ATTEND-FIN-DE-FRAPPE-F4: the list is sorted before the
    // search, once; each letter sorted again all it kept (nearly the 107,000
    // films for a first letter).
    it.each([1, null])(
        'sorts nothing again at a letter, in its order still (category %p)',
        (category) => {
            store.setSelectedCategory(category);
            const all = type('').found;
            const onceSorted = dateReads;
            expect(onceSorted).toBeGreaterThan(0);

            const kept = type('a').found;
            expect(kept.length).toBeGreaterThan(1);
            expect(kept).toEqual(all.filter((title) => kept.includes(title)));
            type('al');
            type('alp');
            expect(dateReads).toBe(onceSorted);
        }
    );

    // 5-FILMS-RETOUR-TRI-GARDE-F1: Films' list waits, as it was, while
    // Séries is on screen. One list for both screens sorted the 107,000
    // films again at each return, and folded all their titles again.
    it.each(['name-asc', 'date-desc'] as const)(
        'sorts and folds nothing again when Films comes back after Séries (%s)',
        (mode) => {
            store.setSelectedCategory(null);
            store.setContentSortMode(mode);
            const films = store.selectItemsFromSelectedCategory();
            expect(films.length).toBe(5);
            type('z');
            store.setSelectedContentType('series');
            expect(type('').found.length).toBe(2);
            const read = [titleReads, dateReads];

            store.setSelectedContentType('vod');
            expect(store.selectItemsFromSelectedCategory()).toBe(films);
            expect(type('z').found).toEqual([]);
            expect([titleReads, dateReads]).toEqual(read);
        }
    );

    it('still finds a title typed without its accents or apostrophe', () => {
        expect(type('amelie').found).toEqual(['Amélie']);
        expect(type('alpha').found).toEqual(['Alpha']);
        expect(type('lete').elsewhere).toEqual([{ name: 'Drames', count: 1 }]);
        expect(type('coeur').elsewhere).toEqual([
            { name: 'Aventure', count: 1 },
        ]);
    });
});
