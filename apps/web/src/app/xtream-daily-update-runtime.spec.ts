import {
    EnvironmentInjector,
    signal,
    type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { TranslateService } from '@ngx-translate/core';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util/tokens';
import { LazySnackBar } from '@iptvnator/services';
import { XtreamDailyRefreshService } from '@iptvnator/services/xtream-daily-refresh';
import type {
    ExternalPlayerSession,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import {
    runXtreamDailyUpdate,
    startXtreamDailyUpdate,
    XTREAM_UPDATE_CHECK_MS,
    XTREAM_UPDATE_IDLE_SETTLE_MS,
} from './xtream-daily-update-runtime';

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

describe('runXtreamDailyUpdate (R5, C207 b)', () => {
    let store: MockStore;
    let refresh: { isDue: jest.Mock; updateAccount: jest.Mock };
    let snackBar: { open: jest.Mock };
    let warn: jest.SpyInstance;
    /** What this app's players, the TV and the phone read. */
    let playing: { playingNow: WritableSignal<readonly string[]> };
    /** MPV or VLC outside the app. */
    let external: {
        activeSession: WritableSignal<ExternalPlayerSession | null>;
    };
    /** Loaded as the runtime loads it: in its own chunk, never statically. */
    let playingToken: unknown;

    beforeAll(async () => {
        ({ PlayingAnywhereService: playingToken } =
            await import('@iptvnator/ui/playback/playing-streams'));
    });

    function setUp(loaded: boolean) {
        refresh = {
            isDue: jest.fn(
                (playlist: PlaylistMeta) => playlist._id !== 'fresh'
            ),
            updateAccount: jest.fn(),
        };
        snackBar = { open: jest.fn().mockResolvedValue(null) };
        playing = { playingNow: signal<readonly string[]>([]) };
        external = {
            activeSession: signal<ExternalPlayerSession | null>(null),
        };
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
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string, params: { name: string }) =>
                            `${key}|${params.name}`,
                    },
                },
                { provide: playingToken, useValue: playing },
                { provide: PORTAL_EXTERNAL_PLAYBACK, useValue: external },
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

            it('nor while MPV or VLC reads outside the app; its closed session, kept by the app, no longer counts', async () => {
                setUp(true);
                refresh.updateAccount.mockResolvedValue(done(5));
                const session = {
                    id: 'outside',
                    status: 'playing',
                    title: 'Film',
                    streamUrl: film,
                } as ExternalPlayerSession;
                external.activeSession.set(session);

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                tick();
                await pass(10 * 60 * 1000);
                expect(refresh.updateAccount).not.toHaveBeenCalled();

                // The app's service never sets it back to null.
                external.activeSession.set({ ...session, status: 'closed' });
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS - 1);
                expect(refresh.updateAccount).not.toHaveBeenCalled();
                await pass(1);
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
        });
    });
});
