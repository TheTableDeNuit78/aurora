import {
    EnvironmentInjector,
    signal,
    type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router, type Event } from '@angular/router';
import { provideStore, Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { PlaylistActions, playlistReducer } from '@iptvnator/m3u-state';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util/tokens';
import {
    DatabaseService,
    LazySnackBar,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import {
    type XtreamAccountUpdate,
    XtreamDailyRefreshService,
} from '@iptvnator/services/xtream-daily-refresh';
import type {
    ExternalPlayerSession,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';
import { isNewTitlesScreen } from './xtream-daily-update-in-use';
import {
    startXtreamDailyUpdate,
    XTREAM_UPDATE_CHECK_MS,
} from './xtream-daily-update-runtime';

/*
 * 3R-NOUVEAUTES-1H-USAGE (C369 c; Hugo, 5 Dec 2026 at 19:51: « fait C »):
 * the new titles every hour while Hugo uses the app — it opened, he clicked
 * or typed, or he opened the dashboard, the films or the series —, every
 * 6 h when it is left alone. Joined end to end as the 6 h spec does: the
 * runtime's passes, the service's real rule (`isDue`), a real store; only
 * the provider's download (`updateAccount`) is a fake.
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const START = Date.UTC(2026, 11, 5, 8, 0, 0);

function account(updateDate: number): PlaylistMeta {
    return {
        _id: 'xtream',
        title: 'Compte Xtream',
        serverUrl: 'http://provider.test',
        username: 'u',
        password: 'p',
        updateDate,
    } as PlaylistMeta;
}

/** Read in full now, nothing new. */
function readInFull(): XtreamAccountUpdate {
    const none = {
        downloaded: true,
        success: true,
        applied: true,
        added: 0,
        updated: 0,
        removed: 0,
        categoriesAdded: 0,
        categoriesRenamed: 0,
        categoriesRemoved: 0,
    };
    return {
        status: 'done',
        outcome: {
            types: [
                { type: 'movie', ...none },
                { type: 'series', ...none },
                { type: 'live', ...none },
            ],
        },
        updateDate: Date.now(),
        shrunk: [],
        changed: false,
    };
}

describe('the new titles every hour while Hugo uses the app (3R-NOUVEAUTES-1H-USAGE)', () => {
    type Bridge = Record<string, unknown> | undefined;
    const host = window as unknown as { electron?: Bridge };
    const original = host.electron;
    let playingToken: unknown;
    let playing: { playingNow: WritableSignal<readonly string[]> };
    let navigation: Subject<Event>;
    let warn: jest.SpyInstance;
    let updateAccount: jest.SpyInstance;
    let ids: number;

    const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
    const until = (at: number) => pass(at - Date.now());
    /** A screen opened, as the router says it once there. */
    const open = async (url: string) => {
        ids += 1;
        navigation.next(new NavigationEnd(ids, url, url));
        await pass(0);
    };

    beforeAll(async () => {
        ({ PlayingAnywhereService: playingToken } =
            await import('@iptvnator/ui/playback/playing-streams'));
    });

    /** The app, its account read in full at `updateDate`. */
    function setUp(updateDate: number): void {
        TestBed.configureTestingModule({
            providers: [
                provideStore({ playlistState: playlistReducer }),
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
                {
                    provide: LazySnackBar,
                    useValue: { open: jest.fn().mockResolvedValue(null) },
                },
                {
                    provide: Router,
                    useValue: {
                        navigateByUrl: jest.fn().mockResolvedValue(true),
                        events: navigation.asObservable(),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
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
                playlists: [account(updateDate)],
                authoritative: true,
            })
        );
        updateAccount = jest
            .spyOn(TestBed.inject(XtreamDailyRefreshService), 'updateAccount')
            .mockImplementation(async () => readInFull());
    }

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(START);
        host.electron = { xtreamUpdateCatalog: jest.fn() };
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        playing = { playingNow: signal<readonly string[]>([]) };
        navigation = new Subject<Event>();
        ids = 0;
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        jest.useRealTimers();
        warn.mockRestore();
        host.electron = original;
    });

    it('the screens that count: the dashboard, the films and the series lists, the « Nouveautés » page — never a film, a series or the player', () => {
        expect(isNewTitlesScreen('/workspace/dashboard')).toBe(true);
        expect(isNewTitlesScreen('/workspace/new-titles')).toBe(true);
        expect(isNewTitlesScreen('/workspace/new-titles/x')).toBe(false);
        expect(isNewTitlesScreen('/workspace/dashboard?x=1')).toBe(true);
        expect(isNewTitlesScreen('/workspace/xtreams/abc/vod')).toBe(true);
        expect(isNewTitlesScreen('/workspace/xtreams/abc/vod/12')).toBe(true);
        expect(isNewTitlesScreen('/workspace/xtreams/abc/series')).toBe(true);
        expect(isNewTitlesScreen('/workspace/xtreams/abc/series/7/')).toBe(
            true
        );
        expect(isNewTitlesScreen('/workspace/xtreams/abc/vod/12/345')).toBe(
            false
        );
        expect(isNewTitlesScreen('/workspace/xtreams/abc/series/7/9')).toBe(
            false
        );
        expect(isNewTitlesScreen('/workspace/xtreams/abc/live')).toBe(false);
        expect(isNewTitlesScreen('/workspace/settings')).toBe(false);
    });

    it('a screen opened updates an account read more than an hour ago, at once; at 59 min or on a film page, nothing', async () => {
        // Read 20 min before the launch: due neither at the launch nor at
        // the pass of +30 min (50 min).
        setUp(START - 20 * MINUTE);
        startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
        await pass(0);
        await until(START + 39 * MINUTE);
        expect(updateAccount).not.toHaveBeenCalled();

        // 59 min: the dashboard opened, not due yet.
        await open('/workspace/dashboard');
        expect(updateAccount).not.toHaveBeenCalled();

        // 61 min: a film's page is not a new titles' screen.
        await until(START + 41 * MINUTE);
        await open('/workspace/xtreams/xtream/vod/12/345');
        expect(updateAccount).not.toHaveBeenCalled();

        // The films: updated now, not at the next pass.
        await open('/workspace/xtreams/xtream/vod/12');
        expect(updateAccount).toHaveBeenCalledTimes(1);
        expect(Date.now()).toBe(START + 41 * MINUTE);

        // Read again: the series, then the passes of the next hour, nothing.
        await open('/workspace/xtreams/xtream/series');
        await until(START + 100 * MINUTE);
        expect(updateAccount).toHaveBeenCalledTimes(1);
        expect(warn).not.toHaveBeenCalled();
    });

    it('left alone, the passes keep 6 h; a key or a click makes the next pass hourly again', async () => {
        setUp(START - 10 * MINUTE);
        startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
        await pass(0);
        // 5 h untouched: the account, 5 h 10 old, is not due (6 h).
        await until(START + 5 * HOUR);
        expect(updateAccount).not.toHaveBeenCalled();

        // A key in the app: the pass of 5 h 30 reads the hour — due.
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
        await until(START + 5 * HOUR + XTREAM_UPDATE_CHECK_MS - 1);
        expect(updateAccount).not.toHaveBeenCalled();
        await pass(1);
        expect(updateAccount).toHaveBeenCalledTimes(1);

        // Then alone again: its passes keep 6 h, 4 h 30 later nothing.
        await until(START + 10 * HOUR);
        expect(updateAccount).toHaveBeenCalledTimes(1);

        // A click counts as well: read 5 h before at the next pass, due
        // only hourly.
        document.dispatchEvent(new MouseEvent('pointerdown'));
        await pass(XTREAM_UPDATE_CHECK_MS);
        expect(updateAccount).toHaveBeenCalledTimes(2);
        expect(Date.now()).toBe(START + 10 * HOUR + 30 * MINUTE);
    }, 30_000);

    it('a failing account: a screen opened never shortens its wait', async () => {
        // Read 7 h before: due; its provider fails every time.
        setUp(START - 7 * HOUR);
        const tries: number[] = [];
        updateAccount.mockImplementation(async () => {
            tries.push(Date.now());
            throw new Error('down');
        });
        startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
        await pass(0);
        // The launch, then the pass of +30 min: two failures, so the
        // next 30 min pass sits out.
        await until(START + 30 * MINUTE);
        expect(tries).toHaveLength(2);

        // Screens opened meanwhile: the wait is read, never counted down.
        await until(START + 35 * MINUTE);
        await open('/workspace/dashboard');
        await until(START + 40 * MINUTE);
        await open('/workspace/xtreams/xtream/vod');
        expect(tries).toHaveLength(2);

        // The pass of +60 min sits out (its wait over after it) ...
        await until(START + 60 * MINUTE);
        expect(tries).toHaveLength(2);
        // ... then a screen opened tries again.
        await until(START + 65 * MINUTE);
        await open('/workspace/dashboard');
        expect(tries).toHaveLength(3);
    });

    it('the runtime gone, nothing it followed lingers: no pass on a screen opened after', async () => {
        setUp(START - 7 * HOUR);
        startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
        await pass(0);
        expect(updateAccount).toHaveBeenCalledTimes(1);
        const remove = jest.spyOn(document, 'removeEventListener');
        TestBed.resetTestingModule();
        expect(remove).toHaveBeenCalledWith(
            'keydown',
            expect.any(Function),
            expect.objectContaining({ capture: true })
        );
        expect(remove).toHaveBeenCalledWith(
            'pointerdown',
            expect.any(Function),
            expect.objectContaining({ capture: true })
        );
        expect(navigation.observed).toBe(false);
        remove.mockRestore();
        // An hour later, a screen opened: nothing runs any more.
        await pass(HOUR);
        await open('/workspace/dashboard');
        expect(updateAccount).toHaveBeenCalledTimes(1);
    });
});
