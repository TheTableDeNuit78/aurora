import {
    EnvironmentInjector,
    signal,
    type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { provideStore, Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import {
    PlaylistActions,
    playlistReducer,
    selectAllPlaylistsMeta,
} from '@iptvnator/m3u-state';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util/tokens';
import {
    DatabaseService,
    LazySnackBar,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import {
    XTREAM_DAILY_UPDATE_MS,
    type XtreamAccountUpdate,
    XtreamDailyRefreshService,
} from '@iptvnator/services/xtream-daily-refresh';
import type {
    ExternalPlayerSession,
    PlaylistMeta,
    XtreamCatalogSyncResult,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom, Subject } from 'rxjs';
import {
    startXtreamDailyUpdate,
    XTREAM_NEW_TITLES_URL,
    XTREAM_UPDATE_CHECK_MS,
    XTREAM_UPDATE_IDLE_SETTLE_MS,
} from './xtream-daily-update-runtime';
import type { XtreamNewTitlesToastData } from './xtream-new-titles-toast.component';

/*
 * 3R-NOUVEAUTES-6H-VERIF (Hugo, 3 Dec 2026 at 19:25: « pas envie de la
 * laisser ouverte […] pas pendant 6H »): the app left open more than 6 h,
 * joined end to end on a clock moved forward — the runtime's passes every
 * 30 min, the service's real rule (`isDue`, 6 h after an update read in
 * full) and a real store that follows the date the runtime writes. Only
 * the provider's download (`updateAccount`) is a fake.
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** A fixed day: nothing hangs on the machine's clock. */
const START = Date.UTC(2026, 11, 4, 8, 0, 0);

/** An Xtream account last read in full 7 h before the launch. */
const account = {
    _id: 'xtream',
    title: 'Compte Xtream',
    serverUrl: 'http://provider.test',
    username: 'u',
    password: 'p',
    updateDate: START - 7 * HOUR,
} as PlaylistMeta;

const NEW = 'HOME.PLAYLISTS.XTREAM_NEW_TITLES';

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

/** Read in full now (its day: the call's hour), with these films added. */
function readInFull(movies: number): XtreamAccountUpdate {
    return {
        status: 'done',
        outcome: {
            types: [
                { type: 'movie', downloaded: true, ...synced(movies) },
                { type: 'series', downloaded: true, ...synced(0) },
                { type: 'live', downloaded: true, ...synced(0) },
            ],
        },
        updateDate: Date.now(),
        shrunk: [],
        changed: movies > 0,
    };
}

/** A toast's ref, as Material hands it: its button, its end. */
function toastRef() {
    const action = new Subject<void>();
    const dismissed = new Subject<void>();
    return {
        action,
        dismissed,
        ref: {
            onAction: () => action.asObservable(),
            afterDismissed: () => dismissed.asObservable(),
            dismiss: () => dismissed.next(),
        },
    };
}

/** The new titles' toast as the runtime opens it (C369 2 B): its words. */
function newTitlesData(bar: { openFromComponent: jest.Mock }, index = 0) {
    return (
        bar.openFromComponent.mock.calls[index][1] as {
            data: XtreamNewTitlesToastData;
        }
    ).data;
}

describe('the app left open more than 6 h (3R-NOUVEAUTES-6H-VERIF)', () => {
    type Bridge = Record<string, unknown> | undefined;
    const host = window as unknown as { electron?: Bridge };
    const original = host.electron;
    /** Loaded as the runtime loads it: in its own chunk, never statically. */
    let playingToken: unknown;
    /** What this app's players, the TV and the phone read. */
    let playing: { playingNow: WritableSignal<readonly string[]> };
    let snackBar: { open: jest.Mock; resolve: jest.Mock };
    /** Material, as the new titles' toast meets it. */
    let bar: { _openedSnackBarRef: unknown; openFromComponent: jest.Mock };
    let router: { navigateByUrl: jest.Mock };
    let toast: ReturnType<typeof toastRef>;
    let warn: jest.SpyInstance;
    let updateAccount: jest.SpyInstance;
    /** `Date.now()` at each update, in order. */
    let updatedAt: number[];
    /** The films each update finds: none at the launch, 3 next, then none. */
    const found = [0, 3, 0];

    const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
    const tick = () => TestBed.tick();
    /** Between the update `n` and the one before. */
    const gap = (n: number) => updatedAt[n] - updatedAt[n - 1];
    /** The account's day, as the runtime's next pass reads it. */
    const listedDay = async () =>
        (
            await firstValueFrom(
                TestBed.inject(Store).select(selectAllPlaylistsMeta)
            )
        ).find((item) => item._id === account._id)?.updateDate;

    beforeAll(async () => {
        ({ PlayingAnywhereService: playingToken } =
            await import('@iptvnator/ui/playback/playing-streams'));
        // Loaded once here: the runtime's own import() then resolves at once.
        await import('./xtream-new-titles-toast.component');
    });

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(START);
        host.electron = { xtreamUpdateCatalog: jest.fn() };
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        toast = toastRef();
        bar = {
            _openedSnackBarRef: null,
            openFromComponent: jest.fn(() => toast.ref),
        };
        snackBar = {
            open: jest.fn().mockResolvedValue(null),
            resolve: jest.fn().mockResolvedValue(bar),
        };
        router = { navigateByUrl: jest.fn().mockResolvedValue(true) };
        playing = { playingNow: signal<readonly string[]>([]) };
        TestBed.configureTestingModule({
            providers: [
                // The app's own reducer: what the runtime writes, it reads.
                provideStore({ playlistState: playlistReducer }),
                // As the service's own spec builds it.
                {
                    provide: DatabaseService,
                    useValue: {
                        getXtreamImportStatus: jest
                            .fn()
                            .mockResolvedValue('completed'),
                        updateXtreamPlaylistDetails: jest
                            .fn()
                            .mockResolvedValue(true),
                    },
                },
                {
                    provide: XtreamPendingRestoreService,
                    useValue: { getOrThrow: jest.fn().mockReturnValue(null) },
                },
                { provide: LazySnackBar, useValue: snackBar },
                { provide: Router, useValue: router },
                {
                    provide: TranslateService,
                    useValue: {
                        // The key, then each value: « KEY|3 ».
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
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: {
                        activeSession: signal<ExternalPlayerSession | null>(
                            null
                        ),
                    },
                },
            ],
        });
        TestBed.inject(Store).dispatch(
            PlaylistActions.loadPlaylistsSuccess({
                playlists: [account],
                authoritative: true,
            })
        );
        updatedAt = [];
        // The real service, its real `isDue`: only the download is a fake.
        updateAccount = jest
            .spyOn(TestBed.inject(XtreamDailyRefreshService), 'updateAccount')
            .mockImplementation(async () => {
                const movies = found[updatedAt.length] ?? 0;
                updatedAt.push(Date.now());
                return readInFull(movies);
            });
    });

    afterEach(() => {
        // The injector first, while its timers are still the fake ones.
        TestBed.resetTestingModule();
        jest.useRealTimers();
        warn.mockRestore();
        host.electron = original;
    });

    it('updated at the launch, then by itself 6 h and 12 h later, never more; its new films said once, « Voir » to the dashboard', async () => {
        startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));

        // 1. The launch: read in full 7 h before, so due at once.
        await pass(0);
        expect(updateAccount).toHaveBeenCalledTimes(1);
        const t0 = updatedAt[0];
        expect(t0).toBe(START);
        // The store follows the day written: the next passes read it.
        expect(await listedDay()).toBe(t0);
        expect(bar.openFromComponent).not.toHaveBeenCalled();

        // 2. A pass every 30 min, up to 1 ms before the 6 h: never due.
        while (
            Date.now() + XTREAM_UPDATE_CHECK_MS <
            t0 + XTREAM_DAILY_UPDATE_MS
        ) {
            await pass(XTREAM_UPDATE_CHECK_MS);
        }
        await pass(t0 + XTREAM_DAILY_UPDATE_MS - 1 - Date.now());
        expect(Date.now()).toBe(t0 + XTREAM_DAILY_UPDATE_MS - 1);
        expect(updateAccount).toHaveBeenCalledTimes(1);

        // 3. The pass that follows the 6 h: updated by itself.
        await pass(XTREAM_UPDATE_CHECK_MS);
        expect(updateAccount).toHaveBeenCalledTimes(2);
        expect(gap(1)).toBeGreaterThanOrEqual(XTREAM_DAILY_UPDATE_MS);
        expect(gap(1)).toBeLessThanOrEqual(
            XTREAM_DAILY_UPDATE_MS + XTREAM_UPDATE_CHECK_MS
        );
        expect(await listedDay()).toBe(updatedAt[1]);

        // 4. Its 3 new films, said once — nothing plays: no wait —, and
        // « Voir » opens the dashboard.
        expect(bar.openFromComponent).toHaveBeenCalledTimes(1);
        const { text, viewLabel } = newTitlesData(bar);
        expect(text()).toContain(`${NEW}.MOVIES_MANY|3`);
        // Films only: their text alone.
        expect(text()).toBe(`${NEW}.MOVIES_MANY|3`);
        expect(viewLabel).toBe(`${NEW}.VIEW`);
        expect(router.navigateByUrl).not.toHaveBeenCalled();
        toast.action.next();
        expect(router.navigateByUrl).toHaveBeenCalledTimes(1);
        expect(router.navigateByUrl).toHaveBeenCalledWith(
            XTREAM_NEW_TITLES_URL
        );
        toast.dismissed.next();

        // 5. 12 h open in all: a third update, 6 h after the second.
        await pass(START + 12 * HOUR - Date.now());
        expect(updateAccount).toHaveBeenCalledTimes(3);
        expect(gap(2)).toBeGreaterThanOrEqual(XTREAM_DAILY_UPDATE_MS);
        expect(gap(2)).toBeLessThanOrEqual(
            XTREAM_DAILY_UPDATE_MS + XTREAM_UPDATE_CHECK_MS
        );
        // Then 5 h 59 more: not due yet, nothing.
        await pass(5 * HOUR + 59 * MINUTE);
        expect(updateAccount).toHaveBeenCalledTimes(3);
        // The third found nothing new: nothing more said; nothing failed.
        expect(bar.openFromComponent).toHaveBeenCalledTimes(1);
        expect(snackBar.open).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
        // ~40 passes, each handing back to a real timer between two fake
        // ones: a cold run on a loaded machine went over the 5 s default.
    }, 30_000);

    it('a film that plays when the account becomes due: the update and its toast wait for its end, then a minute', async () => {
        const film = 'http://provider.test/movie/u/p/1.mp4';
        startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
        await pass(0);
        expect(updateAccount).toHaveBeenCalledTimes(1);

        // A film from 5 h 30 to 7 h: due at 6 h, nothing moves.
        await pass(5 * HOUR + 30 * MINUTE);
        playing.playingNow.set([film]);
        tick();
        await pass(90 * MINUTE);
        expect(updateAccount).toHaveBeenCalledTimes(1);
        expect(bar.openFromComponent).not.toHaveBeenCalled();

        playing.playingNow.set([]);
        tick();
        await pass(XTREAM_UPDATE_IDLE_SETTLE_MS - 1);
        expect(updateAccount).toHaveBeenCalledTimes(1);
        await pass(1);
        expect(updateAccount).toHaveBeenCalledTimes(2);
        expect(updatedAt[1]).toBe(START + 7 * HOUR + MINUTE);
        expect(bar.openFromComponent).toHaveBeenCalledTimes(1);
        expect(newTitlesData(bar).text()).toContain(`${NEW}.MOVIES_MANY|3`);
    });
});
