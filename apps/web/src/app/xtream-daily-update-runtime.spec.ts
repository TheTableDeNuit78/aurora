import {
    EnvironmentInjector,
    signal,
    type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { TranslateService } from '@ngx-translate/core';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { WAITED_SEARCHES_STORAGE_KEY } from '@iptvnator/portal/shared/data-access';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import {
    LazySnackBar,
    readXtreamNewTitlesList,
    XtreamNewTitlesLanguage,
} from '@iptvnator/services';
import {
    XTREAM_DAILY_UPDATE_MS,
    XtreamDailyRefreshService,
} from '@iptvnator/services/xtream-daily-refresh';
import type {
    PlaylistMeta,
    XtreamCatalogSyncResult,
    XtreamCatalogUpdateOutcome,
} from '@iptvnator/shared/interfaces';
import {
    countXtreamNewTitles,
    runXtreamDailyUpdate,
    startXtreamDailyUpdate,
    XTREAM_NEW_TITLES_URL,
    XTREAM_TOAST_RETURN_SETTLE_MS,
    XTREAM_UPDATE_CHECK_MS,
    XTREAM_UPDATE_IDLE_SETTLE_MS,
    XtreamPassMemory,
    xtreamNewTitlesText,
    type XtreamNewTitles,
} from './xtream-daily-update-runtime';
import { newTitlesBar, toastRef } from './xtream-new-titles-bar.stub';
import type { NewTitlesOnScreen } from './xtream-new-titles-notice';

const accounts = [
    { _id: 'a', title: 'Compte A' },
    { _id: 'fresh', title: 'Compte du jour' },
    { _id: 'b', title: 'Compte B' },
] as PlaylistMeta[];

function done(updateDate: number | undefined, shrunk: string[] = []) {
    return {
        status: 'done' as const,
        outcome: { types: [] },
        ...(updateDate === undefined ? {} : { updateDate }),
        shrunk,
        changed: false,
    };
}

/** One catalog applied, with this many rows added. */
function synced(added: number): XtreamCatalogSyncResult {
    return {
        success: true,
        applied: true,
        added,
        updated: 0,
        removed: 0,
        categoriesAdded: 0,
        categoriesRenamed: 0,
        categoriesRemoved: 0,
    };
}

/** Read in full: these films, series and channels added. */
function adding(movies: number, series: number, live = 0) {
    const outcome: XtreamCatalogUpdateOutcome = {
        types: [
            { type: 'movie', downloaded: true, ...synced(movies) },
            { type: 'series', downloaded: true, ...synced(series) },
            { type: 'live', downloaded: true, ...synced(live) },
        ],
    };
    return {
        ...done(5),
        outcome,
        changed: movies + series + live > 0,
    };
}

const NEW = 'HOME.PLAYLISTS.XTREAM_NEW_TITLES';

/** As {@link adding}, the titles themselves given (3R-NOUVEAUTES-ECRAN). */
function addingTitles(movies: number[], series: number[]) {
    const update = adding(movies.length, series.length);
    Object.assign(update.outcome.types[0], { addedIds: movies });
    Object.assign(update.outcome.types[1], { addedIds: series });
    return update;
}

describe('runXtreamDailyUpdate (R5, C207 b)', () => {
    let store: MockStore;
    let refresh: { isDue: jest.Mock; updateAccount: jest.Mock };
    let snackBar: { open: jest.Mock; resolve: jest.Mock };
    /** The new titles' toasts (C369 2 B). */
    let newTitles: ReturnType<typeof newTitlesBar>;
    let router: { navigateByUrl: jest.Mock };
    let warn: jest.SpyInstance;
    /** What this app's players, the TV and the phone read. */
    let playing: { playingNow: WritableSignal<readonly string[]> };
    /** Loaded as the runtime loads it: in its own chunk, never statically. */
    let playingToken: unknown;
    /** What the message counts (C372). */
    let language: Pick<XtreamNewTitlesLanguage, 'count'> & {
        count: jest.Mock;
    };
    /** The account's search, for the searches he waits for (idea 15). */
    let dataSource: { searchContent: jest.Mock };

    beforeAll(async () => {
        ({ PlayingAnywhereService: playingToken } =
            await import('@iptvnator/ui/playback/playing-anywhere'));
        // Loaded once here: the runtime's own import() then resolves at once.
        await import('./xtream-new-titles-toast.component');
    });

    function setUp(loaded: boolean) {
        // « Français seul » off unless a test says otherwise (C372).
        language = {
            count: jest.fn(
                async (_id: string, outcome: XtreamCatalogUpdateOutcome) =>
                    countXtreamNewTitles(outcome)
            ),
        };
        refresh = {
            isDue: jest.fn(
                (playlist: PlaylistMeta) => playlist._id !== 'fresh'
            ),
            updateAccount: jest.fn(),
        };
        newTitles = newTitlesBar();
        snackBar = {
            open: jest.fn().mockResolvedValue(null),
            resolve: jest.fn().mockResolvedValue(newTitles.bar),
        };
        router = { navigateByUrl: jest.fn().mockResolvedValue(true) };
        playing = { playingNow: signal<readonly string[]>([]) };
        dataSource = { searchContent: jest.fn().mockResolvedValue([]) };
        TestBed.configureTestingModule({
            providers: [
                provideMockStore({
                    selectors: [
                        { selector: selectPlaylistsLoadingFlag, value: loaded },
                        { selector: selectAllPlaylistsMeta, value: accounts },
                    ],
                }),
                { provide: XtreamDailyRefreshService, useValue: refresh },
                { provide: LazySnackBar, useValue: snackBar },
                { provide: Router, useValue: router },
                {
                    provide: TranslateService,
                    useValue: {
                        // The key, then each value: « KEY|Compte B ».
                        instant: (
                            key: string,
                            params?: Record<string, unknown>
                        ) =>
                            params === undefined
                                ? key
                                : [key, ...Object.values(params)].join('|'),
                    },
                },
                { provide: playingToken, useValue: playing },
                { provide: XtreamNewTitlesLanguage, useValue: language },
                { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
            ],
        });
        store = TestBed.inject(MockStore);
        jest.spyOn(store, 'dispatch');
    }

    beforeEach(() => {
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        warn.mockRestore();
        TestBed.resetTestingModule();
    });

    it('updates the accounts due, one at a time; the store follows the day without writing it again', async () => {
        setUp(true);
        let finishA: (value: unknown) => void = () => undefined;
        refresh.updateAccount
            .mockReturnValueOnce(
                new Promise((resolve) => {
                    finishA = resolve;
                })
            )
            .mockResolvedValueOnce(done(undefined, ['movie']));

        const running = TestBed.runInInjectionContext(runXtreamDailyUpdate);
        await new Promise((resolve) => setTimeout(resolve, 0));
        // B waits for A.
        expect(refresh.updateAccount).toHaveBeenCalledTimes(1);
        finishA(done(1234));
        await running;

        expect(
            refresh.updateAccount.mock.calls.map(([playlist]) => playlist._id)
        ).toEqual(['a', 'b']);
        expect(store.dispatch).toHaveBeenCalledTimes(1);
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.updatePlaylistMeta({
                playlist: { _id: 'a', updateDate: 1234 } as PlaylistMeta,
                persist: false,
            })
        );
        // B's list was much shorter: kept, and said.
        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open.mock.calls[0][0]).toBe(
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.SHRUNK|Compte B'
        );
        // C221 c: the day's update stays prudent — no « Appliquer quand même ».
        expect(snackBar.open.mock.calls[0][1]).toBeUndefined();
        expect(
            refresh.updateAccount.mock.calls.every((call) => call.length === 1)
        ).toBe(true);
    });

    it('an account that fails does not stop the next, and its error message is never logged', async () => {
        setUp(true);
        refresh.updateAccount
            .mockRejectedValueOnce(
                new TypeError('http://user:secret@host/player_api.php')
            )
            .mockResolvedValueOnce(done(99));

        await TestBed.runInInjectionContext(runXtreamDailyUpdate);

        expect(refresh.updateAccount).toHaveBeenCalledTimes(2);
        expect(store.dispatch).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
        expect(warn.mock.calls[0]).toContain('TypeError');
    });

    it('waits for the sources to be loaded', async () => {
        setUp(false);
        refresh.updateAccount.mockResolvedValue(done(5));
        const running = TestBed.runInInjectionContext(runXtreamDailyUpdate);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(refresh.updateAccount).not.toHaveBeenCalled();

        store.overrideSelector(selectPlaylistsLoadingFlag, true);
        store.refreshState();
        await running;
        expect(refresh.updateAccount).toHaveBeenCalledTimes(2);
    });

    describe('the new films and series, said in one toast (3R-NOUVEAUTES-NOTIF, choice 2 b)', () => {
        const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

        it('an update that adds 3 films and 1 series: exactly one toast, without a duration (C369 2 B), and its « Voir » opens the « Nouveautés » page', async () => {
            setUp(true);
            refresh.isDue.mockImplementation(
                (playlist: PlaylistMeta) => playlist._id === 'a'
            );
            // Twelve channels as well: they never count.
            refresh.updateAccount.mockResolvedValue(adding(3, 1, 12));

            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();

            expect(snackBar.open).not.toHaveBeenCalled();
            expect(newTitles.texts()).toEqual([
                `${NEW}.BOTH|${NEW}.MOVIES_MANY|3|${NEW}.SERIES_ONE|1`,
            ]);
            const { data, duration, toast } = newTitles.toasts[0];
            expect(data.viewLabel).toBe(`${NEW}.VIEW`);
            expect(data.closeLabel).toBe('CLOSE');
            // No duration: Material never closes it by itself.
            expect(duration).toBe(0);
            expect(router.navigateByUrl).not.toHaveBeenCalled();

            toast.action.next();
            expect(router.navigateByUrl).toHaveBeenCalledTimes(1);
            expect(router.navigateByUrl).toHaveBeenCalledWith(
                '/workspace/new-titles'
            );
            expect(XTREAM_NEW_TITLES_URL).toBe('/workspace/new-titles');
        });

        it('keeps the titles its toast says for the « Nouveautés » page: a pass that joins the toast adds its own, one after Hugo closed it starts the list again (3R-NOUVEAUTES-ECRAN, C371 2 b)', async () => {
            setUp(true);
            localStorage.clear();
            refresh.isDue.mockImplementation(
                (playlist: PlaylistMeta) => playlist._id === 'a'
            );
            const memory = new XtreamPassMemory();
            const pass = async (movies: number[], series: number[]) => {
                refresh.updateAccount.mockResolvedValueOnce(
                    addingTitles(movies, series)
                );
                await TestBed.runInInjectionContext(() =>
                    runXtreamDailyUpdate({ memory })
                );
                await settle();
            };
            const kept = () => readXtreamNewTitlesList(localStorage)?.accounts;

            await pass([11, 12], [21]);
            expect(kept()).toEqual([
                { playlistId: 'a', movies: [11, 12], series: [21] },
            ]);
            expect(newTitles.toasts).toHaveLength(1);

            // The toast still there: the pass's film joins it, and its list.
            await pass([13], []);
            expect(newTitles.toasts).toHaveLength(1);
            expect(kept()).toEqual([
                { playlistId: 'a', movies: [13, 11, 12], series: [21] },
            ]);

            // Closed by Hugo (its cross), the list stays for « Voir » later…
            newTitles.last().data.close();
            await settle();
            expect(kept()).toEqual([
                { playlistId: 'a', movies: [13, 11, 12], series: [21] },
            ]);

            // …until an update brings new titles again: a new list.
            await pass([14], []);
            expect(newTitles.toasts).toHaveLength(2);
            expect(kept()).toEqual([
                { playlistId: 'a', movies: [14], series: [] },
            ]);
        });

        it('« Français seul » on: says only the titles Films shows, keeps them all for the page; none left, no toast and the list kept before (C372)', async () => {
            setUp(true);
            localStorage.clear();
            refresh.isDue.mockImplementation(
                (playlist: PlaylistMeta) => playlist._id === 'a'
            );
            const kept = () => readXtreamNewTitlesList(localStorage)?.accounts;
            // Of 3 films and 1 series, one French film.
            language.count.mockResolvedValueOnce({ movies: 1, series: 0 });
            refresh.updateAccount.mockResolvedValueOnce(
                addingTitles([31, 32, 33], [41])
            );
            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();

            expect(language.count).toHaveBeenCalledWith(
                'a',
                expect.objectContaining({ types: expect.any(Array) })
            );
            expect(newTitles.texts()).toEqual([`${NEW}.MOVIES_ONE|1`]);
            // Unticked later, the page shows them all: the list keeps them.
            expect(kept()).toEqual([
                { playlistId: 'a', movies: [31, 32, 33], series: [41] },
            ]);

            // Five English wrestling shows: nothing said, the list stays.
            newTitles.last().data.close();
            await settle();
            language.count.mockResolvedValueOnce({ movies: 0, series: 0 });
            refresh.updateAccount.mockResolvedValueOnce(
                addingTitles([51, 52, 53, 54, 55], [])
            );
            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();
            expect(newTitles.toasts).toHaveLength(1);
            expect(kept()).toEqual([
                { playlistId: 'a', movies: [31, 32, 33], series: [41] },
            ]);
        });

        it('counts each title once: one the provider files in two categories wrote two rows', async () => {
            setUp(true);
            refresh.isDue.mockImplementation(
                (playlist: PlaylistMeta) => playlist._id === 'a'
            );
            const update = adding(2, 0);
            Object.assign(update.outcome.types[0], { addedIds: [7] });
            refresh.updateAccount.mockResolvedValue(update);

            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();

            expect(newTitles.texts()).toEqual([`${NEW}.MOVIES_ONE|1`]);
        });

        it('says only what is not 0, in the singular or the plural; the channels never count', () => {
            const translate = {
                instant: (key: string, params?: Record<string, unknown>) =>
                    params === undefined
                        ? key
                        : [key, ...Object.values(params)].join('|'),
            };
            const text = (movies: number, series: number) =>
                xtreamNewTitlesText(translate, { movies, series });

            expect(text(1, 0)).toBe(`${NEW}.MOVIES_ONE|1`);
            expect(text(2, 0)).toBe(`${NEW}.MOVIES_MANY|2`);
            expect(text(0, 1)).toBe(`${NEW}.SERIES_ONE|1`);
            expect(text(0, 3)).toBe(`${NEW}.SERIES_MANY|3`);
            expect(text(1, 1)).toBe(
                `${NEW}.BOTH|${NEW}.MOVIES_ONE|1|${NEW}.SERIES_ONE|1`
            );
            expect(text(0, 0)).toBe('');
            expect(countXtreamNewTitles(adding(4, 2, 40).outcome)).toEqual({
                movies: 4,
                series: 2,
            });
            expect(countXtreamNewTitles(adding(0, 0, 40).outcome)).toEqual({
                movies: 0,
                series: 0,
            });
        });

        it('two accounts in one pass: one toast, their films and series summed up', async () => {
            setUp(true);
            refresh.updateAccount
                .mockResolvedValueOnce(adding(2, 1))
                .mockResolvedValueOnce(adding(1, 0, 3));

            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();

            expect(refresh.updateAccount).toHaveBeenCalledTimes(2);
            expect(newTitles.texts()).toEqual([
                `${NEW}.BOTH|${NEW}.MOVIES_MANY|3|${NEW}.SERIES_ONE|1`,
            ]);
        });

        it('no film and no series added — channels only, a restore, a first import, a catalog kept by a guard —: no toast', async () => {
            setUp(true);
            refresh.updateAccount
                // Channels only.
                .mockResolvedValueOnce(adding(0, 0, 7))
                // A restore applied: the lists changed, the provider added
                // nothing (`added` is counted before the restore).
                .mockResolvedValueOnce({ ...adding(0, 0), changed: true });
            await TestBed.runInInjectionContext(runXtreamDailyUpdate);

            refresh.updateAccount
                .mockResolvedValueOnce({
                    ...done(undefined),
                    outcome: {
                        types: [
                            // Its first import not over: the worker kept it.
                            {
                                type: 'movie',
                                downloaded: true,
                                ...synced(9),
                                applied: false,
                                skipped: 'not-imported',
                            },
                            // A list much shorter than its catalog, kept.
                            {
                                type: 'series',
                                downloaded: true,
                                ...synced(4),
                                applied: false,
                                skipped: 'shrunk',
                            },
                            { type: 'live', downloaded: false },
                        ],
                    },
                })
                .mockResolvedValueOnce(done(5));
            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();

            expect(refresh.updateAccount).toHaveBeenCalledTimes(4);
            expect(snackBar.open).not.toHaveBeenCalled();
            expect(newTitles.toasts).toEqual([]);
        });

        it('« Actualiser » goes through the service alone: the pass after it finds its account read in full, and says nothing', async () => {
            setUp(true);
            // Read in full by « Actualiser » a moment before: not due.
            refresh.isDue.mockReturnValue(false);

            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();

            expect(refresh.updateAccount).not.toHaveBeenCalled();
            expect(snackBar.open).not.toHaveBeenCalled();
            expect(newTitles.toasts).toEqual([]);
        });

        it('after the pass’s « liste raccourcie », never over it: the new titles open once it is gone', async () => {
            setUp(true);
            const shrunk = toastRef();
            snackBar.open
                .mockResolvedValueOnce(shrunk.ref)
                .mockResolvedValue(null);
            refresh.updateAccount
                .mockResolvedValueOnce({
                    ...done(undefined, ['movie']),
                    outcome: adding(0, 2).outcome,
                })
                .mockResolvedValueOnce(done(5));

            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();
            // « Liste raccourcie » as before: its text, no button, 10 s.
            expect(snackBar.open).toHaveBeenCalledTimes(1);
            expect(snackBar.open).toHaveBeenCalledWith(
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.SHRUNK|Compte A',
                undefined,
                { duration: 10_000 }
            );
            expect(newTitles.toasts).toEqual([]);

            shrunk.dismissed.next();
            await settle();
            expect(snackBar.open).toHaveBeenCalledTimes(1);
            expect(newTitles.texts()).toEqual([`${NEW}.SERIES_MANY|2`]);
        });

        it('while its toast waits, the titles of the next pass join it; on screen, its words count them — never a second toast (C369 2 B)', async () => {
            const memory = new XtreamPassMemory();
            let ready: () => void = () => undefined;
            let goneNow: (byHim: boolean) => void = () => undefined;
            const shown: XtreamNewTitles[] = [];
            const said: XtreamNewTitles[] = [];
            const show = jest.fn(
                async (titles: XtreamNewTitles): Promise<NewTitlesOnScreen> => {
                    shown.push(titles);
                    return {
                        say: (all) => said.push(all),
                        gone: new Promise<boolean>((resolve) => {
                            goneNow = resolve;
                        }),
                    };
                }
            );
            const waitForReady = () =>
                new Promise<void>((resolve) => {
                    ready = resolve;
                });

            memory.announce({ movies: 1, series: 0 }, waitForReady, show);
            memory.announce(
                { movies: 2, series: 1 },
                () => Promise.resolve(),
                show
            );
            await settle();
            expect(show).not.toHaveBeenCalled();

            ready();
            await settle();
            expect(shown).toEqual([{ movies: 3, series: 1 }]);

            // On screen: the next pass's titles join its words.
            memory.announce(
                { movies: 0, series: 4 },
                () => Promise.resolve(),
                show
            );
            await settle();
            expect(said).toEqual([{ movies: 3, series: 5 }]);
            expect(show).toHaveBeenCalledTimes(1);

            // Closed by a playback or another toast: back with all of them,
            // once ready again.
            goneNow(false);
            await settle();
            expect(show).toHaveBeenCalledTimes(1);
            ready();
            await settle();
            expect(shown).toEqual([
                { movies: 3, series: 1 },
                { movies: 3, series: 5 },
            ]);

            // Closed by Hugo: never back; a later pass, a toast of its own.
            goneNow(true);
            await settle();
            memory.announce(
                { movies: 1, series: 0 },
                () => Promise.resolve(),
                show
            );
            await settle();
            expect(shown).toEqual([
                { movies: 3, series: 1 },
                { movies: 3, series: 5 },
                { movies: 1, series: 0 },
            ]);
        });
    });

    describe('the searches he waits for (4-15, idea 15 « Me prévenir quand il arrive »)', () => {
        const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
        const WAIT = 'PORTALS.SEARCH_VIEW.WAIT';

        function waiting(term: string, playlistId = 'a') {
            localStorage.setItem(
                WAITED_SEARCHES_STORAGE_KEY,
                JSON.stringify([
                    {
                        term,
                        playlistId,
                        types: ['movie'],
                        excludeHidden: true,
                        since: 1,
                    },
                ])
            );
        }

        function stored(): { seen?: boolean; arrived?: unknown }[] {
            return JSON.parse(
                localStorage.getItem(WAITED_SEARCHES_STORAGE_KEY) ?? '[]'
            );
        }

        /** Account « a » is due and waits for `term`; its update and its search answer so. */
        function dueWaiting(
            term: string,
            update: ReturnType<typeof adding>,
            found: { title: string; type: string }[]
        ) {
            waiting(term);
            setUp(true);
            refresh.isDue.mockImplementation(
                (playlist: PlaylistMeta) => playlist._id === 'a'
            );
            refresh.updateAccount.mockResolvedValue(update);
            dataSource.searchContent.mockResolvedValue(found);
        }

        beforeEach(() => localStorage.removeItem(WAITED_SEARCHES_STORAGE_KEY));
        afterEach(() => localStorage.removeItem(WAITED_SEARCHES_STORAGE_KEY));

        it('the update brings a waited title: its search runs as it was made, « Arrivé » comes before the new titles, and « Voir » opens the search on the term', async () => {
            dueWaiting('dune', adding(1, 0), [
                { title: 'Dune', type: 'movie' },
            ]);

            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();

            expect(dataSource.searchContent).toHaveBeenCalledWith(
                'a',
                'dune',
                ['movie'],
                true
            );
            expect(newTitles.texts()).toEqual([
                `${WAIT}.ARRIVED_ONE|Dune|dune`,
            ]);
            const arrival = newTitles.toasts[0];
            expect(arrival.duration).toBe(0);
            expect(arrival.data.viewLabel).toBe(`${WAIT}.VIEW`);
            expect(stored()[0].arrived).toEqual(
                expect.objectContaining({ title: 'Dune', count: 1 })
            );

            arrival.toast.action.next();
            expect(router.navigateByUrl).toHaveBeenCalledWith(
                '/workspace/xtreams/a/search?q=dune'
            );
            expect(stored()[0].seen).toBe(true);

            // The new titles once it is gone: one toast at a time.
            arrival.toast.dismissed.next();
            await settle();
            expect(newTitles.texts()).toEqual([
                `${WAIT}.ARRIVED_ONE|Dune|dune`,
                `${NEW}.MOVIES_ONE|1`,
            ]);
        });

        it('an arrival not seen is said once per launch, without a new title, and the update adding nothing runs no search', async () => {
            dueWaiting('dune', adding(1, 0), [
                { title: 'Dune', type: 'movie' },
            ]);
            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();
            // Closed by its cross: not seen.
            newTitles.toasts[0].toast.dismissed.next();
            await settle();
            expect(stored()[0].seen).toBe(false);

            // The next pass of the same launch: nothing said again.
            refresh.updateAccount.mockResolvedValue(adding(0, 0));
            const before = newTitles.toasts.length;
            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();
            expect(newTitles.toasts).toHaveLength(before);
            expect(dataSource.searchContent).toHaveBeenCalledTimes(1);

            // The next launch: said again, though nothing new arrived.
            TestBed.resetTestingModule();
            setUp(true);
            refresh.isDue.mockReturnValue(false);
            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();
            expect(newTitles.texts()).toEqual([
                `${WAIT}.ARRIVED_ONE|Dune|dune`,
            ]);
            expect(dataSource.searchContent).not.toHaveBeenCalled();
        });

        it('a search still finding nothing, or only Direct’s section titles, says nothing', async () => {
            dueWaiting('sport', adding(0, 0, 3), [
                { title: '##### SPORT #####', type: 'live' },
            ]);

            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();

            expect(dataSource.searchContent).toHaveBeenCalledTimes(1);
            expect(newTitles.toasts).toEqual([]);
            expect(stored()[0].arrived).toBeUndefined();
        });
    });

    describe('startXtreamDailyUpdate, once the chunk is loaded (R-octets-initiaux)', () => {
        type Bridge = Record<string, unknown> | undefined;
        const host = window as unknown as {
            electron?: Bridge;
            requestIdleCallback?: unknown;
        };
        const original = host.electron;
        const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

        afterEach(() => {
            host.electron = original;
            delete host.requestIdleCallback;
        });

        it("waits for the renderer's idle moment, at most 10 s, then updates in the app's injection context", async () => {
            setUp(true);
            refresh.updateAccount.mockResolvedValue(done(5));
            host.electron = { xtreamUpdateCatalog: jest.fn() };
            let idleRun: (() => void) | undefined;
            const idle = jest.fn((run: () => void) => {
                idleRun = run;
                return 1;
            });
            host.requestIdleCallback = idle;

            startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
            expect(idle).toHaveBeenCalledWith(expect.any(Function), {
                timeout: 10_000,
            });
            await settle();
            expect(refresh.updateAccount).not.toHaveBeenCalled();

            idleRun?.();
            await settle();
            expect(
                refresh.updateAccount.mock.calls.map(([p]) => p._id)
            ).toEqual(['a', 'b']);
        });

        it('without requestIdleCallback, on the next turn', async () => {
            setUp(true);
            refresh.updateAccount.mockResolvedValue(done(5));
            host.electron = { xtreamUpdateCatalog: jest.fn() };

            startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
            expect(refresh.isDue).not.toHaveBeenCalled();
            await settle();
            expect(refresh.updateAccount).toHaveBeenCalledTimes(2);
        });

        it('an older preload, without the update: nothing runs', async () => {
            setUp(true);
            host.electron = { xtreamDailyUpdateStartMs: 0 };
            startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
            host.electron = undefined;
            startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
            await settle();
            expect(refresh.isDue).not.toHaveBeenCalled();
            expect(refresh.updateAccount).not.toHaveBeenCalled();
        });

        it('an update that fails at its start is said, never its message', async () => {
            setUp(true);
            host.electron = { xtreamUpdateCatalog: jest.fn() };
            jest.spyOn(store, 'select').mockImplementation(() => {
                throw new TypeError('http://user:secret@host');
            });

            startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
            await settle();
            expect(warn).toHaveBeenCalledWith(
                '[Xtream daily update] Not started:',
                'TypeError'
            );
            expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
        });

        describe('while the app stays open (3R-NOUVEAUTES-AUTO, C251 b)', () => {
            const film = 'http://provider.test/movie/u/p/1.mp4';
            let online: jest.SpyInstance | undefined;
            const ids = () =>
                refresh.updateAccount.mock.calls.map(
                    ([playlist]) => playlist._id
                );
            /** Lets the fake time run, and every promise it wakes. */
            const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
            /** A signal set: the effects see it at the next tick. */
            const tick = () => TestBed.tick();

            beforeEach(() => {
                jest.useFakeTimers();
                host.electron = { xtreamUpdateCatalog: jest.fn() };
            });

            afterEach(() => {
                // The injector first, while its timers are still the fake ones.
                TestBed.resetTestingModule();
                jest.useRealTimers();
                online?.mockRestore();
                online = undefined;
            });

            it('an account that becomes due while the app stays open is updated at the next pass, 30 min later, without a new launch', async () => {
                setUp(true);
                const due = new Set<string>();
                refresh.isDue.mockImplementation((playlist: PlaylistMeta) =>
                    due.has(playlist._id)
                );
                refresh.updateAccount.mockResolvedValue(done(5));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                // The launch's pass: nothing due.
                expect(refresh.isDue).toHaveBeenCalled();
                expect(refresh.updateAccount).not.toHaveBeenCalled();

                due.add('b');
                await pass(XTREAM_UPDATE_CHECK_MS - 1);
                expect(refresh.updateAccount).not.toHaveBeenCalled();
                await pass(1);
                expect(ids()).toEqual(['b']);
                // C221 c: never « Appliquer quand même »; the lists reload
                // once nothing plays.
                expect(refresh.updateAccount.mock.calls[0][1]).toEqual({
                    waitBeforeReload: expect.any(Function),
                });
                expect(store.dispatch).toHaveBeenCalledWith(
                    PlaylistActions.updatePlaylistMeta({
                        playlist: { _id: 'b', updateDate: 5 } as PlaylistMeta,
                        persist: false,
                    })
                );
            });

            it('never two passes at once: a pass still running lets the next checks go by', async () => {
                setUp(true);
                let finishA: (value: unknown) => void = () => undefined;
                refresh.updateAccount
                    .mockReturnValueOnce(
                        new Promise((resolve) => {
                            finishA = resolve;
                        })
                    )
                    .mockResolvedValue(done(5));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(ids()).toEqual(['a']);
                const checked = refresh.isDue.mock.calls.length;

                // Two checks go by while A still downloads: no second pass.
                await pass(2 * XTREAM_UPDATE_CHECK_MS);
                expect(ids()).toEqual(['a']);
                expect(refresh.isDue).toHaveBeenCalledTimes(checked);

                finishA(done(1));
                await pass(0);
                expect(ids()).toEqual(['a', 'b']);
                // The next check after it: a pass again.
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(ids()).toEqual(['a', 'b', 'a', 'b']);
            });

            it('nothing starts while something plays; it starts a minute after the playback ends, and a playback that comes back starts the minute again', async () => {
                setUp(true);
                refresh.updateAccount.mockResolvedValue(done(5));
                playing.playingNow.set([film]);

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                tick();
                await pass(10 * 60 * 1000);
                expect(refresh.updateAccount).not.toHaveBeenCalled();

                // The film ends; the next episode starts 30 s later.
                playing.playingNow.set([]);
                tick();
                await pass(30_000);
                playing.playingNow.set([
                    'http://provider.test/series/u/p/2.mp4',
                ]);
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS);
                expect(refresh.updateAccount).not.toHaveBeenCalled();

                playing.playingNow.set([]);
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS - 1);
                expect(refresh.updateAccount).not.toHaveBeenCalled();
                await pass(1);
                expect(ids()).toEqual(['a', 'b']);
            });

            it('nothing starts during a game (idea 148), nor over the film that plays at its end', async () => {
                setUp(true);
                refresh.updateAccount.mockResolvedValue(done(5));
                let over: (waited: boolean) => void = () => undefined;
                const whenGameOver = jest.fn(
                    () => new Promise<boolean>((resolve) => (over = resolve))
                );
                host.electron = {
                    xtreamUpdateCatalog: jest.fn(),
                    whenGameOver,
                };

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(10 * 60 * 1000);
                expect(refresh.updateAccount).not.toHaveBeenCalled();

                playing.playingNow.set([film]);
                tick();
                whenGameOver.mockResolvedValue(false);
                over(true);
                await pass(10 * 60 * 1000);
                expect(refresh.updateAccount).not.toHaveBeenCalled();

                playing.playingNow.set([]);
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS);
                expect(ids()).toEqual(['a', 'b']);
            });

            it('a channel started during an update: the day follows at once, the lists and the toast wait for its end', async () => {
                setUp(true);
                let finishA: (value: unknown) => void = () => undefined;
                refresh.updateAccount
                    .mockReturnValueOnce(
                        new Promise((resolve) => {
                            finishA = resolve;
                        })
                    )
                    .mockResolvedValue(done(5));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(ids()).toEqual(['a']);
                const { waitBeforeReload } = refresh.updateAccount.mock
                    .calls[0][1] as { waitBeforeReload: () => Promise<void> };

                playing.playingNow.set(['http://provider.test/live/u/p/3.ts']);
                tick();
                let reloaded = false;
                void waitBeforeReload().then(() => {
                    reloaded = true;
                });
                finishA(done(1234, ['movie']));
                await pass(10 * 60 * 1000);
                // The store follows the database at once.
                expect(store.dispatch).toHaveBeenCalledWith(
                    PlaylistActions.updatePlaylistMeta({
                        playlist: {
                            _id: 'a',
                            updateDate: 1234,
                        } as PlaylistMeta,
                        persist: false,
                    })
                );
                // Nothing over the channel: no reload, no toast, B waits.
                expect(reloaded).toBe(false);
                expect(snackBar.open).not.toHaveBeenCalled();
                expect(ids()).toEqual(['a']);

                playing.playingNow.set([]);
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS - 1);
                expect(reloaded).toBe(false);
                expect(snackBar.open).not.toHaveBeenCalled();
                await pass(1);
                expect(reloaded).toBe(true);
                expect(snackBar.open).toHaveBeenCalledTimes(1);
                expect(snackBar.open.mock.calls[0][0]).toBe(
                    'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.SHRUNK|Compte A'
                );
                expect(ids()).toEqual(['a', 'b']);
            });

            it('offline, a pass does nothing and the next one tries again', async () => {
                setUp(true);
                const due = new Set<string>();
                refresh.isDue.mockImplementation((playlist: PlaylistMeta) =>
                    due.has(playlist._id)
                );
                refresh.updateAccount.mockResolvedValue(done(5));
                online = jest
                    .spyOn(window.navigator, 'onLine', 'get')
                    .mockReturnValue(false);

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                due.add('a');
                const checked = refresh.isDue.mock.calls.length;
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(refresh.isDue).toHaveBeenCalledTimes(checked);
                expect(refresh.updateAccount).not.toHaveBeenCalled();

                online.mockReturnValue(true);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(ids()).toEqual(['a']);
            });

            // 4-26 (idea 6: « le catalogue se recharge seul quand internet
            // revient »).
            it('the network back, the pass skipped offline runs at once, not at the next check', async () => {
                setUp(true);
                const due = new Set<string>();
                refresh.isDue.mockImplementation((playlist: PlaylistMeta) =>
                    due.has(playlist._id)
                );
                refresh.updateAccount.mockResolvedValue(done(5));
                online = jest
                    .spyOn(window.navigator, 'onLine', 'get')
                    .mockReturnValue(false);

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                due.add('a');

                online.mockReturnValue(true);
                window.dispatchEvent(new Event('online'));
                // Short of the first 30-min check: only the event can run it.
                await pass(XTREAM_UPDATE_CHECK_MS - 1000);
                expect(ids()).toEqual(['a']);
            });

            it('once the injector is destroyed, no pass any more — not even the one that waited for a film', async () => {
                setUp(true);
                refresh.updateAccount.mockResolvedValue(done(5));
                playing.playingNow.set([film]);

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                tick();
                await pass(0);
                const checked = refresh.isDue.mock.calls.length;
                expect(checked).toBeGreaterThan(0);

                // The 30-min check is armed…
                expect(jest.getTimerCount()).toBeGreaterThan(0);
                TestBed.resetTestingModule();
                // …and goes with the app: no timer left behind.
                expect(jest.getTimerCount()).toBe(0);
                playing.playingNow.set([]);
                await pass(3 * XTREAM_UPDATE_CHECK_MS);
                expect(refresh.updateAccount).not.toHaveBeenCalled();
                expect(refresh.isDue).toHaveBeenCalledTimes(checked);
            });

            it('a list it could not read in full is tried again at the next pass, then 1 h and 2 h later, its « liste raccourcie » said once; read in full, all starts again', async () => {
                setUp(true);
                refresh.isDue.mockImplementation(
                    (playlist: PlaylistMeta) => playlist._id === 'a'
                );
                // A list much shorter than its catalog: the day not written.
                refresh.updateAccount.mockResolvedValue(
                    done(undefined, ['movie'])
                );
                const tries = () => refresh.updateAccount.mock.calls.length;

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(tries()).toBe(1);
                expect(snackBar.open).toHaveBeenCalledTimes(1);

                // The next pass tries again; then one pass sits out (1 h).
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(2);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(2);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(3);
                // Then three (2 h).
                await pass(3 * XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(3);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(4);
                // The same short list, told once while the app stays open.
                expect(snackBar.open).toHaveBeenCalledTimes(1);

                // Read in full at last (seven passes sat out: 4 h).
                refresh.updateAccount.mockResolvedValue(done(5));
                await pass(7 * XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(4);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(5);

                // A new failure starts from the next pass again, and says so.
                refresh.updateAccount.mockResolvedValue(
                    done(undefined, ['movie'])
                );
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(6);
                expect(snackBar.open).toHaveBeenCalledTimes(2);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(7);
            });

            it('an account that throws sits out its passes as well, and the others go on', async () => {
                setUp(true);
                refresh.updateAccount.mockImplementation(
                    async (playlist: PlaylistMeta) => {
                        if (playlist._id === 'a') throw new TypeError('down');
                        return done(undefined);
                    }
                );
                const tried = (id: string) =>
                    ids().filter((x) => x === id).length;

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect([tried('a'), tried('b')]).toEqual([1, 1]);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect([tried('a'), tried('b')]).toEqual([2, 2]);
                // Both failed twice: both sit out one pass.
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect([tried('a'), tried('b')]).toEqual([2, 2]);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect([tried('a'), tried('b')]).toEqual([3, 3]);
            });

            it('an account that keeps failing is tried again as before — 30 min, 1 h, 2 h, 4 h — then every 6 h, never later (3R-NOUVEAUTES-6H)', async () => {
                setUp(true);
                refresh.isDue.mockImplementation(
                    (playlist: PlaylistMeta) => playlist._id === 'a'
                );
                // Its provider down: its day is never written.
                refresh.updateAccount.mockResolvedValue(done(undefined));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(ids()).toEqual(['a']);
                const triedAt = [0];
                for (let check = 1; check <= 40; check += 1) {
                    const before = refresh.updateAccount.mock.calls.length;
                    await pass(XTREAM_UPDATE_CHECK_MS);
                    if (refresh.updateAccount.mock.calls.length > before)
                        triedAt.push(check);
                }

                // 1, 2, 4, 8 passes as before; then 12 (6 h), never 16, 32
                // or 48 (a day).
                expect(triedAt).toEqual([0, 1, 3, 7, 15, 27, 39]);
                const gaps = triedAt
                    .slice(1)
                    .map(
                        (at, index) =>
                            (at - triedAt[index]) * XTREAM_UPDATE_CHECK_MS
                    );
                expect(Math.max(...gaps)).toBe(XTREAM_DAILY_UPDATE_MS);
            });

            it('the new titles wait for the end of a playback, then 2 s — the next episode closes them, back 2 s after its end (C388 A) —, then are said once (3R-NOUVEAUTES-NOTIF)', async () => {
                setUp(true);
                refresh.isDue.mockImplementation(
                    (playlist: PlaylistMeta) => playlist._id === 'a'
                );
                let finishA: (value: unknown) => void = () => undefined;
                refresh.updateAccount
                    .mockReturnValueOnce(
                        new Promise((resolve) => {
                            finishA = resolve;
                        })
                    )
                    .mockResolvedValue(done(5));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(ids()).toEqual(['a']);
                // A film starts while the account downloads.
                playing.playingNow.set([film]);
                tick();
                finishA(adding(2, 0));
                await pass(10 * 60 * 1000);
                expect(newTitles.toasts).toEqual([]);

                // The film ends: said 2 s later (C388 A).
                playing.playingNow.set([]);
                tick();
                await pass(XTREAM_TOAST_RETURN_SETTLE_MS);
                expect(newTitles.texts()).toEqual([`${NEW}.MOVIES_MANY|2`]);

                // The next episode starts 30 s after the film's end: it
                // closes the toast, never back while it plays.
                await pass(30_000 - XTREAM_TOAST_RETURN_SETTLE_MS);
                playing.playingNow.set([
                    'http://provider.test/series/u/p/2.mp4',
                ]);
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS);
                expect(newTitles.toasts[0].gone).toBe(true);
                expect(newTitles.toasts).toHaveLength(1);

                // Its end: back 2 s later.
                playing.playingNow.set([]);
                tick();
                await pass(XTREAM_TOAST_RETURN_SETTLE_MS - 1);
                expect(newTitles.toasts).toHaveLength(1);
                await pass(1);
                expect(newTitles.texts()).toEqual([
                    `${NEW}.MOVIES_MANY|2`,
                    `${NEW}.MOVIES_MANY|2`,
                ]);

                // The passes after it bring nothing new: nothing more said,
                // and it is still there (C369 2 B).
                await pass(2 * XTREAM_UPDATE_CHECK_MS);
                expect(ids()).toEqual(['a', 'a', 'a']);
                expect(newTitles.texts()).toEqual([
                    `${NEW}.MOVIES_MANY|2`,
                    `${NEW}.MOVIES_MANY|2`,
                ]);
                expect(newTitles.last().gone).toBe(false);
                expect(snackBar.open).not.toHaveBeenCalled();
            });

            it('C369 2 B: a playback closes the toast, never over a film; 2 s after it (C388 A), back with the titles of the passes between; the cross closes it for good', async () => {
                setUp(true);
                refresh.isDue.mockImplementation(
                    (playlist: PlaylistMeta) => playlist._id === 'a'
                );
                refresh.updateAccount
                    .mockResolvedValueOnce(adding(2, 0))
                    .mockResolvedValueOnce(adding(0, 3))
                    .mockResolvedValue(done(5));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(newTitles.texts()).toEqual([`${NEW}.MOVIES_MANY|2`]);

                // The next pass brings 3 series: the same toast says them.
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(newTitles.texts()).toEqual([
                    `${NEW}.BOTH|${NEW}.MOVIES_MANY|2|${NEW}.SERIES_MANY|3`,
                ]);

                // A film starts: the toast goes at once.
                playing.playingNow.set([film]);
                tick();
                await pass(0);
                expect(newTitles.toasts[0].gone).toBe(true);
                await pass(20 * 60 * 1000);
                expect(newTitles.toasts).toHaveLength(1);

                // The player closes: back 2 s later, with all its titles (C388 A).
                playing.playingNow.set([]);
                tick();
                await pass(XTREAM_TOAST_RETURN_SETTLE_MS - 1);
                expect(newTitles.toasts).toHaveLength(1);
                await pass(1);
                expect(newTitles.texts()).toEqual([
                    `${NEW}.BOTH|${NEW}.MOVIES_MANY|2|${NEW}.SERIES_MANY|3`,
                    `${NEW}.BOTH|${NEW}.MOVIES_MANY|2|${NEW}.SERIES_MANY|3`,
                ]);

                // The cross: gone for good, even after a playback.
                newTitles.last().data.close();
                expect(newTitles.last().gone).toBe(true);
                playing.playingNow.set([film]);
                tick();
                await pass(60_000);
                playing.playingNow.set([]);
                tick();
                await pass(2 * XTREAM_UPDATE_CHECK_MS);
                expect(newTitles.toasts).toHaveLength(2);
                expect(router.navigateByUrl).not.toHaveBeenCalled();
            });

            it('C388 A: an episode that follows within 2 s — the toast never comes back between the two, then 2 s after the last', async () => {
                setUp(true);
                refresh.isDue.mockImplementation(
                    (playlist: PlaylistMeta) => playlist._id === 'a'
                );
                refresh.updateAccount
                    .mockResolvedValueOnce(adding(2, 0))
                    .mockResolvedValue(done(5));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(newTitles.texts()).toEqual([`${NEW}.MOVIES_MANY|2`]);

                // An episode starts: the toast goes at once.
                playing.playingNow.set([
                    'http://provider.test/series/u/p/1.mp4',
                ]);
                tick();
                await pass(0);
                expect(newTitles.toasts[0].gone).toBe(true);

                // An episode that follows within 2 s: nothing between the two.
                playing.playingNow.set([]);
                tick();
                await pass(XTREAM_TOAST_RETURN_SETTLE_MS - 1);
                playing.playingNow.set([
                    'http://provider.test/series/u/p/2.mp4',
                ]);
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS);
                expect(newTitles.toasts).toHaveLength(1);
                // Its end: back 2 s later.
                playing.playingNow.set([]);
                tick();
                await pass(XTREAM_TOAST_RETURN_SETTLE_MS);
                expect(newTitles.toasts).toHaveLength(2);
            });

            it('C369 2 B: another toast of the app over it — it comes back once that one is gone; « Voir » then closes it for good', async () => {
                setUp(true);
                refresh.isDue.mockImplementation(
                    (playlist: PlaylistMeta) => playlist._id === 'a'
                );
                refresh.updateAccount
                    .mockResolvedValueOnce(adding(1, 0))
                    .mockResolvedValue(done(5));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(newTitles.texts()).toEqual([`${NEW}.MOVIES_ONE|1`]);

                // « Retiré de l'Accueil » opens: Material closes this one.
                const other = toastRef();
                newTitles.bar._openedSnackBarRef = other.ref;
                newTitles.toasts[0].toast.dismissed.next();
                await pass(60_000);
                expect(newTitles.toasts).toHaveLength(1);

                newTitles.bar._openedSnackBarRef = null;
                other.dismissed.next();
                await pass(0);
                expect(newTitles.texts()).toEqual([
                    `${NEW}.MOVIES_ONE|1`,
                    `${NEW}.MOVIES_ONE|1`,
                ]);

                // « Voir »: the dashboard, and never back.
                const { toast } = newTitles.last();
                toast.action.next();
                toast.dismissed.next();
                expect(router.navigateByUrl).toHaveBeenCalledWith(
                    XTREAM_NEW_TITLES_URL
                );
                await pass(2 * XTREAM_UPDATE_CHECK_MS);
                expect(newTitles.toasts).toHaveLength(2);
            });

            it('once the injector is destroyed, the new titles that waited for a film are never said', async () => {
                setUp(true);
                refresh.isDue.mockImplementation(
                    (playlist: PlaylistMeta) => playlist._id === 'a'
                );
                let finishA: (value: unknown) => void = () => undefined;
                refresh.updateAccount.mockReturnValueOnce(
                    new Promise((resolve) => {
                        finishA = resolve;
                    })
                );

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                playing.playingNow.set([film]);
                tick();
                finishA(adding(1, 1));
                await pass(60_000);
                expect(newTitles.toasts).toEqual([]);

                TestBed.resetTestingModule();
                // Nothing left behind: no timer.
                expect(jest.getTimerCount()).toBe(0);
                playing.playingNow.set([]);
                await pass(3 * XTREAM_UPDATE_CHECK_MS);
                expect(newTitles.toasts).toEqual([]);
                expect(snackBar.open).not.toHaveBeenCalled();
            });
        });
    });
});
