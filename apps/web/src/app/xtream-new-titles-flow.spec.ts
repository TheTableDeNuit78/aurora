import {
    EnvironmentInjector,
    Injector,
    signal,
    type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
    MatSnackBar,
    MatSnackBarDismiss,
    MatSnackBarRef,
} from '@angular/material/snack-bar';
import {
    NavigationCancel,
    NavigationEnd,
    NavigationError,
    NavigationStart,
    RouteConfigLoadEnd,
    Router,
    UrlTree,
    type Event as RouterEvent,
    type Navigation,
} from '@angular/router';
import { provideStore, Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { PlaylistActions, playlistReducer } from '@iptvnator/m3u-state';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util/tokens';
import {
    countXtreamNewTitles,
    DatabaseService,
    LazySnackBar,
    readXtreamNewTitlesList,
    SettingsStore,
    XtreamNewTitlesLanguage,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import { XtreamDailyRefreshService } from '@iptvnator/services/xtream-daily-refresh';
import type {
    ExternalPlayerSession,
    PlaylistMeta,
    XtreamCatalogUpdateOutcome,
    XtreamCatalogUpdateRequest,
    XtreamUpdatePeriod,
} from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';
import { followUse } from './xtream-daily-update-in-use';
import { startXtreamDailyUpdate } from './xtream-daily-update-runtime';
import type { XtreamNewTitlesToastData } from './xtream-new-titles-toast.component';

/*
 * 3R-NOUVEAUTES-NOTIF-PAS-VENUE (Hugo, 7 Dec 2026 at 02:59: « l'application
 * est ouverte depuis plus de 2 heures. J'ai toujours pas eu la notif »): the
 * whole chain, one step after the other — his use counted, the pass started
 * by opening the dashboard, the films, the series or « Nouveautés » (or by
 * his click or key there, 3 s later if no navigation started, once a minute
 * at most), its new titles, the announcer, the message on screen. Real: the
 * runtime's passes, the service's update (`isDue`, `updateAccount` and its
 * refusals), the store and the code that opens the toast. Fakes: the main
 * process's download (`window.electron.xtreamUpdateCatalog`, two minutes),
 * the database (`DatabaseService`: the import status the download leaves,
 * the update date the service writes, the app state), the snack-bar
 * (`LazySnackBar` and Material's `openFromComponent`, here `show`),
 * « Français seul » (every new title counted), the router (its events
 * driven by hand), the translations, the settings (only the update
 * period), the pending restore, and what plays.
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const START = Date.UTC(2026, 11, 7, 1, 0, 0);
/** A whole catalog downloaded. */
const DOWNLOAD_MS = 2 * MINUTE;
const NEW = 'HOME.PLAYLISTS.XTREAM_NEW_TITLES';
/** A film playing. */
const STREAM = 'http://provider.test/movie/u/p/7.mp4';
/** A film's page: not one of the new titles' screens. */
const FILM = '/workspace/xtreams/xtream/vod/1/101';
/** The network down: the main process read no list. */
const DOWN = 'down';

type OpenFromComponent = MatSnackBar['openFromComponent'];

function account(updateDate: number): PlaylistMeta {
    return {
        _id: 'xtream',
        title: 'Compte Xtream',
        count: 0,
        importDate: new Date(START - 30 * 24 * HOUR).toISOString(),
        autoRefresh: false,
        serverUrl: 'http://provider.test',
        username: 'u',
        password: 'p',
        updateDate,
    };
}

/** The provider's lists read in full, these films new. */
function catalog(movies: readonly number[]): XtreamCatalogUpdateOutcome {
    const none = {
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
        types: [
            {
                type: 'movie',
                downloaded: true,
                ...none,
                added: movies.length,
                addedIds: [...movies],
            },
            { type: 'series', downloaded: true, ...none },
            { type: 'live', downloaded: true, ...none },
        ],
    };
}

/** No list read, as the main process says it when the network is down. */
function unread(): XtreamCatalogUpdateOutcome {
    return {
        types: [
            { type: 'movie', downloaded: false },
            { type: 'series', downloaded: false },
            { type: 'live', downloaded: false },
        ],
    };
}

/**
 * Material's ref of the toast: never « Voir » (onAction stays silent and
 * ends with the toast), no timer (duration 0); only the app's own
 * dismiss() — the cross, a stream that starts — closes it.
 */
function toastRef(): Pick<
    MatSnackBarRef<unknown>,
    'onAction' | 'afterDismissed' | 'dismiss'
> {
    const action = new Subject<void>();
    const dismissed = new Subject<MatSnackBarDismiss>();
    let gone = false;
    return {
        onAction: () => action.asObservable(),
        afterDismissed: () => dismissed.asObservable(),
        dismiss: () => {
            if (gone) return;
            gone = true;
            action.complete();
            dismissed.next({ dismissedByAction: false });
            dismissed.complete();
        },
    };
}

describe('the new titles, from his use to the message (3R-NOUVEAUTES-NOTIF-PAS-VENUE)', () => {
    type Bridge = Partial<Window['electron']>;
    // typings.d.ts types window.electron whole and required; the tests set
    // a partial bridge, or none: it can only be cast.
    const host = window as unknown as { electron?: Bridge };
    const original = host.electron;
    type PlayingAnywhere =
        import('@iptvnator/ui/playback/playing-streams').PlayingAnywhereService;
    let playingToken: typeof import('@iptvnator/ui/playback/playing-streams').PlayingAnywhereService;
    let playing: Pick<PlayingAnywhere, 'playingNow'> & {
        playingNow: WritableSignal<readonly string[]>;
    };
    let period: WritableSignal<XtreamUpdatePeriod>;
    let navigation: Subject<RouterEvent>;
    let warn: jest.SpyInstance;
    /** Every warning the test expects, in order: none unless it says so. */
    let expectedWarns: unknown[][];
    /** When each update reached the main process. */
    let tries: number[];
    /** What each update finds in turn: films, nothing read, an error. */
    let finds: (readonly number[] | typeof DOWN | Error)[];
    /** The snack-bar's `openFromComponent`: the message on screen. */
    let show: jest.Mock<
        ReturnType<OpenFromComponent>,
        Parameters<OpenFromComponent>
    >;
    let ids: number;

    const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
    const until = (at: number) => pass(at - Date.now());
    /**
     * A screen opened, as the router says it: the start, then the end once
     * there.
     */
    const open = async (url: string) => {
        ids += 1;
        navigation.next(new NavigationStart(ids, url));
        navigation.next(new NavigationEnd(ids, url, url));
        await pass(0);
    };
    /** A click on the screen shown. */
    const click = async () => {
        document.dispatchEvent(new MouseEvent('pointerdown'));
        await pass(0);
    };
    /** A key on the screen shown. */
    const press = async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
        await pass(0);
    };
    /**
     * What each message opened says now. Its data is cast: the generic
     * openFromComponent, through Parameters<…>, leaves it unknown.
     */
    const said = () =>
        show.mock.calls.map(([, config]) =>
            (config?.data as XtreamNewTitlesToastData).text()
        );

    beforeAll(async () => {
        ({ PlayingAnywhereService: playingToken } =
            await import('@iptvnator/ui/playback/playing-streams'));
        // Loaded once here: the notice's own import() of the message then
        // resolves at once.
        await import('./xtream-new-titles-toast.component');
    });

    /** The app opened on the dashboard, its account read at `updateDate`. */
    function setUp(updateDate: number): void {
        // The language rule is out of this test (its own spec): every new
        // title counts.
        const language: Pick<XtreamNewTitlesLanguage, 'count'> = {
            count: async (_id, outcome) => countXtreamNewTitles(outcome),
        };
        // What the real update reads and writes: every list imported, no
        // history journal waiting.
        const db: Pick<
            DatabaseService,
            | 'getXtreamImportStatus'
            | 'updateXtreamPlaylistDetails'
            | 'readAppState'
        > = {
            getXtreamImportStatus: async () => 'completed',
            updateXtreamPlaylistDetails: async () => true,
            readAppState: async () => ({ value: null }),
        };
        const pending: Pick<XtreamPendingRestoreService, 'getOrThrow'> = {
            getOrThrow: () => null,
        };
        const router: Pick<Router, 'navigateByUrl' | 'events' | 'url'> = {
            navigateByUrl: async () => true,
            events: navigation.asObservable(),
            url: '/workspace/dashboard',
        };
        const translate: Pick<TranslateService, 'instant'> = {
            // Its parameters are typed by TranslateService.instant (key:
            // string | string[], interpolateParams?: InterpolationParameters);
            // its return, Translation | TranslationObject, is any (Translation
            // includes any): tsc cannot check it.
            instant: (key, params) =>
                params === undefined
                    ? key
                    : [key, ...Object.values(params)].join('|'),
        };
        // SettingsStore is a signalStore, a value: its type is its instance.
        const settings: Pick<
            InstanceType<typeof SettingsStore>,
            'xtreamUpdatePeriod'
        > = { xtreamUpdatePeriod: period };
        const snackBar: Pick<LazySnackBar, 'open' | 'resolve'> = {
            open: async () => null,
            // resolve() gives Material's MatSnackBar, a class with private
            // members and a generic openFromComponent: a fake of the two
            // members the notice reads (_openedSnackBarRef,
            // openFromComponent) can only be cast.
            resolve: async () =>
                ({
                    _openedSnackBarRef: null,
                    openFromComponent: show,
                }) as unknown as MatSnackBar,
        };
        TestBed.configureTestingModule({
            providers: [
                provideStore({ playlistState: playlistReducer }),
                { provide: DatabaseService, useValue: db },
                { provide: XtreamPendingRestoreService, useValue: pending },
                { provide: LazySnackBar, useValue: snackBar },
                { provide: Router, useValue: router },
                { provide: TranslateService, useValue: translate },
                { provide: SettingsStore, useValue: settings },
                { provide: XtreamNewTitlesLanguage, useValue: language },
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
        startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
    }

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(START);
        // The main process's update, called by the real service.
        const update = jest.fn<
            Promise<XtreamCatalogUpdateOutcome>,
            [XtreamCatalogUpdateRequest]
        >(async () => {
            tries.push(Date.now());
            const found = finds.shift() ?? [];
            await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_MS));
            if (found instanceof Error) throw found;
            return found === DOWN ? unread() : catalog(found);
        });
        host.electron = { xtreamUpdateCatalog: update };
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        expectedWarns = [];
        playing = { playingNow: signal<readonly string[]>([]) };
        period = signal<XtreamUpdatePeriod>('1h');
        navigation = new Subject<RouterEvent>();
        tries = [];
        // The launch's update finds nothing new: no message before the pass
        // each test tries.
        finds = [[]];
        // openFromComponent gives Material's MatSnackBarRef, a class with
        // private members; the notice uses only onAction, afterDismissed
        // and dismiss: the fake's Pick can only be cast.
        show = jest.fn<
            ReturnType<OpenFromComponent>,
            Parameters<OpenFromComponent>
        >(() => toastRef() as MatSnackBarRef<unknown>);
        ids = 0;
        localStorage.clear();
    });

    afterEach(() => {
        try {
            TestBed.resetTestingModule();
            // console.warn is muted by the spy: an error caught after the
            // download, and only warned, would leave « no message » green.
            // So every warning of the chain, its end included, is counted.
            expect(warn.mock.calls).toEqual(expectedWarns);
        } finally {
            jest.useRealTimers();
            warn.mockRestore();
            host.electron = original;
            localStorage.clear();
        }
    });

    it('open for 1 h 05 without a click, the dashboard opened: the pass finds 3 films, the message opens once with them', async () => {
        // Read 7 h before: the launch's pass reads it, done at +2 min.
        setUp(START - 7 * HOUR);
        finds.push([101, 102, 103]);
        await until(START + 65 * MINUTE);
        expect(tries).toEqual([START]);
        expect(show).not.toHaveBeenCalled();

        // 1 h 05: back on the dashboard from a film's page.
        await open('/workspace/xtreams/xtream/vod/12/345');
        expect(tries).toEqual([START]);
        await open('/workspace/dashboard');
        expect(tries).toEqual([START, START + 65 * MINUTE]);
        await pass(DOWNLOAD_MS);
        expect(show).toHaveBeenCalledTimes(1);
        expect(said()).toEqual([`${NEW}.MOVIES_MANY|3`]);
        // « Voir » finds these 3 films.
        expect(readXtreamNewTitlesList(localStorage)?.accounts).toEqual([
            { playlistId: 'xtream', movies: [101, 102, 103], series: [] },
        ]);

        // The passes after: none due — 1 h holds only within the hour after
        // his last opening (the dashboard, 1 h 05); past it, 6 h after the
        // read — so nothing downloaded and never a second message.
        await until(START + 3 * HOUR);
        expect(tries).toEqual([START, START + 65 * MINUTE]);
        expect(show).toHaveBeenCalledTimes(1);
    });

    it('A1 — 2 h on the dashboard without changing page: back, his click on it starts the pass 3 s later (opening it starts one at once)', async () => {
        setUp(START - 7 * HOUR);
        finds.push([101, 102, 103]);
        // Left alone on the dashboard: from the pass of 1 h on, 6 h read.
        await until(START + 125 * MINUTE);
        expect(tries).toEqual([START]);

        // Back: a click on the dashboard, the page kept.
        await click();
        await pass(2_999);
        expect(tries).toEqual([START]);
        await pass(1);
        expect(tries).toEqual([START, START + 125 * MINUTE + 3_000]);
        await pass(DOWNLOAD_MS);
        expect(show).toHaveBeenCalledTimes(1);
        expect(said()).toEqual([`${NEW}.MOVIES_MANY|3`]);
    });

    it('a click a minute for 7 h, « Nouveautés » at 6 h: updated at the launch, then only once 6 h old', async () => {
        setUp(START - 7 * HOUR);
        period.set('6h');
        for (let minute = 1; minute <= 7 * 60; minute += 1) {
            await until(START + minute * MINUTE);
            await click();
        }
        // Read at +2 min, due at 6 h 02: the click then, 3 s later, never
        // before.
        expect(tries).toEqual([START, START + 6 * HOUR + 2 * MINUTE + 3_000]);
    }, 30_000);

    it('nothing new: no message', async () => {
        setUp(START - 7 * HOUR);
        await until(START + 65 * MINUTE);
        await open('/workspace/dashboard');
        await pass(DOWNLOAD_MS);
        expect(tries).toEqual([START, START + 65 * MINUTE]);
        expect(show).not.toHaveBeenCalled();
    });

    it('a film started during the pass: no message while it plays; 2 s after it ends, the message (C388 A)', async () => {
        setUp(START - 7 * HOUR);
        finds.push([101, 102, 103]);
        await until(START + 65 * MINUTE);
        await open('/workspace/dashboard');
        // A film opened from the dashboard while the catalog downloads.
        await pass(MINUTE);
        playing.playingNow.set([STREAM]);
        TestBed.tick();
        await until(START + 2 * HOUR);
        expect(tries).toEqual([START, START + 65 * MINUTE]);
        expect(show).not.toHaveBeenCalled();

        // The film ends: 2 s later, the message (C388 A, Hugo: « elle
        // revient dès que je ferme le lecteur »).
        playing.playingNow.set([]);
        TestBed.tick();
        await pass(1_999);
        expect(show).not.toHaveBeenCalled();
        await pass(1);
        expect(show).toHaveBeenCalledTimes(1);
        expect(said()).toEqual([`${NEW}.MOVIES_MANY|3`]);
    });

    it('two passes in a row: the second has nothing to download; a later one with 2 more films joins the same message', async () => {
        setUp(START - 7 * HOUR);
        finds.push([101, 102, 103], [104, 105]);
        await until(START + 65 * MINUTE);
        await open('/workspace/dashboard');
        await pass(DOWNLOAD_MS);
        expect(show).toHaveBeenCalledTimes(1);
        expect(said()).toEqual([`${NEW}.MOVIES_MANY|3`]);
        // The films opened just after, then the pass of 1 h 30.
        const passes = jest.spyOn(
            TestBed.inject(XtreamDailyRefreshService),
            'isDue'
        );
        await open('/workspace/xtreams/xtream/vod');
        await until(START + 90 * MINUTE);
        expect(tries).toEqual([START, START + 65 * MINUTE]);
        // Two passes, each reading the one account once (`isDue`) and
        // finding it read under 1 h ago: neither downloads.
        expect(passes).toHaveBeenCalledTimes(2);

        // 2 h 10, the series: due again, 2 more films — one message, 5.
        await until(START + 130 * MINUTE);
        await open('/workspace/xtreams/xtream/series');
        await pass(DOWNLOAD_MS);
        expect(tries).toEqual([
            START,
            START + 65 * MINUTE,
            START + 130 * MINUTE,
        ]);
        expect(show).toHaveBeenCalledTimes(1);
        expect(said()).toEqual([`${NEW}.MOVIES_MANY|5`]);
    });

    it('a pass whose network fails, then the next: no message for the failure, then one with the next pass’s films', async () => {
        expectedWarns = [
            ['[Xtream daily update] Account not updated:', 'Error'],
        ];
        setUp(START - 7 * HOUR);
        finds.push(new Error('network'), [101, 102, 103]);
        await until(START + 65 * MINUTE);
        await open('/workspace/dashboard');
        await pass(DOWNLOAD_MS);
        expect(show).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(
            '[Xtream daily update] Account not updated:',
            'Error'
        );

        // The films opened: still due, tried again.
        await open('/workspace/xtreams/xtream/vod');
        await pass(DOWNLOAD_MS);
        expect(tries).toEqual([
            START,
            START + 65 * MINUTE,
            START + 67 * MINUTE,
        ]);
        expect(show).toHaveBeenCalledTimes(1);
        expect(said()).toEqual([`${NEW}.MOVIES_MANY|3`]);
    });

    it('A2 — his click on the dashboard opens a film: its page starts within 3 s, no pass', async () => {
        setUp(START - 7 * HOUR);
        finds.push([101, 102, 103]);
        await until(START + 125 * MINUTE);
        expect(tries).toEqual([START]);

        // The click on a poster, then the router's way to the film's page.
        await click();
        await pass(500);
        ids += 1;
        navigation.next(new NavigationStart(ids, FILM));
        navigation.next(new NavigationEnd(ids, FILM, FILM));
        await pass(10_000);
        expect(tries).toEqual([START]);
    });

    it('A2b — his click opens a film whose page takes 4 s to come: its navigation started, no pass', async () => {
        setUp(START - 7 * HOUR);
        finds.push([101, 102, 103]);
        await until(START + 125 * MINUTE);
        await click();
        await pass(500);
        ids += 1;
        navigation.next(new NavigationStart(ids, FILM));
        // At 3 s the dashboard is still shown: its film's page comes at 4 s.
        await pass(3_500);
        navigation.next(new NavigationEnd(ids, FILM, FILM));
        await pass(10_000);
        expect(tries).toEqual([START]);
    });

    it('A3 — eleven keys within a minute on the dashboard (the last at 59.999 s): one pass; a click a minute after the first: one more', async () => {
        // Read at the launch: not due, each pass only reads it.
        setUp(START - 7 * HOUR);
        const T = START + 10 * MINUTE;
        await until(T);
        const passes = jest.spyOn(
            TestBed.inject(XtreamDailyRefreshService),
            'isDue'
        );
        for (let key = 0; key < 10; key += 1) {
            await until(T + key * 5_000);
            await press();
        }
        await until(T + 50_000);
        expect(passes).toHaveBeenCalledTimes(1);
        // 59.999 s after the key that opened: still within its minute.
        await until(T + 59_999);
        await press();
        await pass(3_000);
        expect(passes).toHaveBeenCalledTimes(1);

        await until(T + 63_000);
        await click();
        await pass(3_000);
        expect(passes).toHaveBeenCalledTimes(2);
    });

    it('A3b — three gestures within 3 s of the first on the dashboard: one pass, 3 s after the first, not three', async () => {
        // Read at the launch: not due, each pass only reads it.
        setUp(START - 7 * HOUR);
        const T = START + 10 * MINUTE;
        await until(T);
        const passes = jest.spyOn(
            TestBed.inject(XtreamDailyRefreshService),
            'isDue'
        );
        await press();
        // The 30-min check and the first gesture's 3 s: the gestures
        // after it arm nothing more.
        const timers = jest.getTimerCount();
        expect(timers).toBe(2);
        await until(T + 1_000);
        await press();
        await until(T + 2_000);
        await click();
        expect(jest.getTimerCount()).toBe(timers);
        // The pass comes 3 s after the first gesture, not after the last.
        await until(T + 3_000);
        expect(passes).toHaveBeenCalledTimes(1);
        await until(T + 10_000);
        expect(passes).toHaveBeenCalledTimes(1);
    });

    it('A3c — the minute counts from the key that opened, not from its pass 3 s later: a click 62.999 s after that key opens again', async () => {
        // Read at the launch: not due, each pass only reads it.
        setUp(START - 7 * HOUR);
        const T = START + 10 * MINUTE;
        await until(T);
        const passes = jest.spyOn(
            TestBed.inject(XtreamDailyRefreshService),
            'isDue'
        );
        await press();
        await pass(3_000);
        expect(passes).toHaveBeenCalledTimes(1);
        // 62.999 s after the key that opened, 59.999 s after its pass 3 s
        // later: the minute counts from the key, his click opens.
        await until(T + 62_999);
        await click();
        await pass(3_000);
        expect(passes).toHaveBeenCalledTimes(2);
    });

    it('A4 — the films left alone 2 h: back, a key on them starts the pass 3 s later', async () => {
        setUp(START - 7 * HOUR);
        // The films opened: read at the launch, nothing to update.
        await until(START + 5 * MINUTE);
        await open('/workspace/xtreams/xtream/vod');
        await until(START + 125 * MINUTE);
        await press();
        await pass(3_000);
        expect(tries).toEqual([START, START + 125 * MINUTE + 3_000]);
    });

    it('A5 — a film’s page left alone 2 h: his click there starts nothing', async () => {
        setUp(START - 7 * HOUR);
        await until(START + 5 * MINUTE);
        await open(FILM);
        await until(START + 125 * MINUTE);
        await click();
        await pass(10_000);
        expect(tries).toEqual([START]);
    });

    it('A6 — the network down at his click’s pass (no list read): no message, no warning; his click after it: the message', async () => {
        setUp(START - 7 * HOUR);
        finds.push(DOWN, [101, 102, 103]);
        await until(START + 125 * MINUTE);
        await click();
        // 3 s, then the 2 min the main process takes to read nothing.
        await pass(3_000 + DOWNLOAD_MS);
        expect(show).not.toHaveBeenCalled();
        expect(tries).toEqual([START, START + 125 * MINUTE + 3_000]);

        // A minute later (more than REOPEN_MS even counted from this pass's
        // end): still due, its first failure earned no wait — tried again.
        await pass(61_000);
        await click();
        await pass(3_000 + DOWNLOAD_MS);
        expect(tries).toHaveLength(3);
        // Tried again by his click, 3 s after it — not by a timer of its own.
        expect(tries).toEqual([
            START,
            START + 125 * MINUTE + 3_000,
            START + 125 * MINUTE + 3_000 + DOWNLOAD_MS + 61_000 + 3_000,
        ]);
        expect(show).toHaveBeenCalledTimes(1);
        expect(said()).toEqual([`${NEW}.MOVIES_MANY|3`]);
    });

    it('A8 — stopped (the app gone) while his click waits its 3 s: no opening, no timer left', async () => {
        const opened = jest.fn<void, []>();
        const router: Pick<Router, 'url'> = { url: '/workspace/dashboard' };
        const injector = Injector.create({
            providers: [{ provide: Router, useValue: router }],
        });
        const use = followUse(injector, Date.now());
        use.onScreen(opened);
        await click();
        await pass(1_000);
        // His click armed its 3 s — one timer, nothing else.
        const armed = jest.getTimerCount();
        use.stop();
        expect(armed).toBe(1);
        // …and it goes with the stop: no timer left behind.
        expect(jest.getTimerCount()).toBe(0);
        // A timer left behind would open it within these 10 s.
        await pass(10_000);
        expect(opened).not.toHaveBeenCalled();

        // Stopped for good: a click after it arms nothing.
        await click();
        expect(jest.getTimerCount()).toBe(0);
        await pass(10_000);
        expect(opened).not.toHaveBeenCalled();
    });

    it('A8b — the app destroyed while his click waits its 3 s: no pass, no timer left', async () => {
        setUp(START - 7 * HOUR);
        finds.push([101, 102, 103]);
        await until(START + 125 * MINUTE);
        await click();
        await pass(1_000);
        // The 30-min check and his click's 3 s, both armed…
        const armed = jest.getTimerCount();
        TestBed.resetTestingModule();
        expect(armed).toBe(2);
        // …go with the app.
        expect(jest.getTimerCount()).toBe(0);
        await pass(10_000);
        expect(tries).toEqual([START]);
        expect(show).not.toHaveBeenCalled();
    });

    it('a click while a navigation between two of these screens is under way: one opening, at its end; the minute counts from it', async () => {
        const opened = jest.fn<void, []>();
        const router: Pick<Router, 'url' | 'events'> = {
            url: '/workspace/dashboard',
            events: navigation.asObservable(),
        };
        const injector = Injector.create({
            providers: [{ provide: Router, useValue: router }],
        });
        const use = followUse(injector, Date.now());
        use.onScreen(opened);
        const T = Date.now();
        try {
            // A navigation already under way (not his click's), then his click.
            ids += 1;
            navigation.next(new NavigationStart(ids, '/workspace/new-titles'));
            await click();
            await until(T + 1_000);
            // Nothing yet: the navigation has not ended.
            expect(opened).not.toHaveBeenCalled();
            navigation.next(
                new NavigationEnd(
                    ids,
                    '/workspace/new-titles',
                    '/workspace/new-titles'
                )
            );
            expect(opened).toHaveBeenCalledTimes(1);
            await until(T + 3_000);
            expect(opened).toHaveBeenCalledTimes(1);
            // 59 s after that opening: still within its minute.
            await until(T + 60_000);
            await click();
            await until(T + 63_000);
            expect(opened).toHaveBeenCalledTimes(1);
            // 62 s after that opening, its minute is over: his click
            // opens it again, 3 s later.
            await click();
            await until(T + 65_999);
            expect(opened).toHaveBeenCalledTimes(1);
            await until(T + 66_000);
            expect(opened).toHaveBeenCalledTimes(2);
        } finally {
            use.stop();
        }
    });

    it('a click while a slow navigation to one of these screens is under way (its end 4 s later): one opening, at its end', async () => {
        const opened = jest.fn<void, []>();
        const router: Pick<Router, 'url' | 'events'> = {
            url: '/workspace/dashboard',
            events: navigation.asObservable(),
        };
        const injector = Injector.create({
            providers: [{ provide: Router, useValue: router }],
        });
        const use = followUse(injector, Date.now());
        use.onScreen(opened);
        const T = Date.now();
        try {
            // A navigation already under way (not his click's), then his
            // click; the page takes 4 s to come.
            ids += 1;
            navigation.next(new NavigationStart(ids, '/workspace/new-titles'));
            await click();
            // 3 s later it still goes on: nothing opens yet.
            await until(T + 3_000);
            expect(opened).not.toHaveBeenCalled();
            await until(T + 4_000);
            navigation.next(
                new NavigationEnd(
                    ids,
                    '/workspace/new-titles',
                    '/workspace/new-titles'
                )
            );
            expect(opened).toHaveBeenCalledTimes(1);
            await pass(10_000);
            expect(opened).toHaveBeenCalledTimes(1);
        } finally {
            use.stop();
        }
    });

    it('a click while a slow navigation to a film is under way (its end 4 s later): no opening', async () => {
        const opened = jest.fn<void, []>();
        const router: Pick<Router, 'url' | 'events'> = {
            url: '/workspace/dashboard',
            events: navigation.asObservable(),
        };
        const injector = Injector.create({
            providers: [{ provide: Router, useValue: router }],
        });
        const use = followUse(injector, Date.now());
        use.onScreen(opened);
        const T = Date.now();
        try {
            // A navigation to a film already under way, then his click.
            ids += 1;
            navigation.next(new NavigationStart(ids, FILM));
            // Its page's code loads (a lazy route): still under way.
            navigation.next(new RouteConfigLoadEnd({ path: 'film' }));
            await click();
            await until(T + 3_000);
            expect(opened).not.toHaveBeenCalled();
            await until(T + 4_000);
            navigation.next(new NavigationEnd(ids, FILM, FILM));
            await pass(10_000);
            expect(opened).not.toHaveBeenCalled();
        } finally {
            use.stop();
        }
    });

    it('a navigation cancelled before his click: the click opens the screen 3 s later', async () => {
        const opened = jest.fn<void, []>();
        const router: Pick<Router, 'url' | 'events'> = {
            url: '/workspace/dashboard',
            events: navigation.asObservable(),
        };
        const injector = Injector.create({
            providers: [{ provide: Router, useValue: router }],
        });
        const use = followUse(injector, Date.now());
        use.onScreen(opened);
        const T = Date.now();
        try {
            // A navigation to a film started, then cancelled (a guard
            // said no): the dashboard stays, his click opens it.
            ids += 1;
            navigation.next(new NavigationStart(ids, FILM));
            navigation.next(new NavigationCancel(ids, FILM, ''));
            await click();
            await until(T + 2_999);
            expect(opened).not.toHaveBeenCalled();
            await until(T + 3_000);
            expect(opened).toHaveBeenCalledTimes(1);
        } finally {
            use.stop();
        }
    });

    it('a navigation that failed before his click: the click opens the screen 3 s later', async () => {
        const opened = jest.fn<void, []>();
        const router: Pick<Router, 'url' | 'events'> = {
            url: '/workspace/dashboard',
            events: navigation.asObservable(),
        };
        const injector = Injector.create({
            providers: [{ provide: Router, useValue: router }],
        });
        const use = followUse(injector, Date.now());
        use.onScreen(opened);
        const T = Date.now();
        try {
            // A navigation to a film started, then failed (its page could
            // not load): the dashboard stays, his click opens it.
            ids += 1;
            navigation.next(new NavigationStart(ids, FILM));
            navigation.next(new NavigationError(ids, FILM, new Error('chunk')));
            await click();
            await until(T + 2_999);
            expect(opened).not.toHaveBeenCalled();
            await until(T + 3_000);
            expect(opened).toHaveBeenCalledTimes(1);
        } finally {
            use.stop();
        }
    });

    it('a navigation under way at his click, cancelled within its 3 s: that click opens nothing, the next one opens 3 s later', async () => {
        const opened = jest.fn<void, []>();
        const router: Pick<Router, 'url' | 'events'> = {
            url: '/workspace/dashboard',
            events: navigation.asObservable(),
        };
        const injector = Injector.create({
            providers: [{ provide: Router, useValue: router }],
        });
        const use = followUse(injector, Date.now());
        use.onScreen(opened);
        const T = Date.now();
        try {
            // A navigation to a film under way at his click, then
            // cancelled (a guard said no) within its 3 s.
            ids += 1;
            navigation.next(new NavigationStart(ids, FILM));
            await click();
            await until(T + 1_000);
            navigation.next(new NavigationCancel(ids, FILM, ''));
            await until(T + 3_000);
            expect(opened).not.toHaveBeenCalled();
            // The next click re-arms: nothing under way any more.
            await click();
            await until(T + 5_999);
            expect(opened).not.toHaveBeenCalled();
            await until(T + 6_000);
            expect(opened).toHaveBeenCalledTimes(1);
        } finally {
            use.stop();
        }
    });

    it('a navigation under way at his click, failed within its 3 s: that click opens nothing, the next one opens 3 s later', async () => {
        const opened = jest.fn<void, []>();
        const router: Pick<Router, 'url' | 'events'> = {
            url: '/workspace/dashboard',
            events: navigation.asObservable(),
        };
        const injector = Injector.create({
            providers: [{ provide: Router, useValue: router }],
        });
        const use = followUse(injector, Date.now());
        use.onScreen(opened);
        const T = Date.now();
        try {
            // A navigation to a film under way at his click, then failed
            // (its page could not load) within its 3 s.
            ids += 1;
            navigation.next(new NavigationStart(ids, FILM));
            await click();
            await until(T + 1_000);
            navigation.next(new NavigationError(ids, FILM, new Error('chunk')));
            await until(T + 3_000);
            expect(opened).not.toHaveBeenCalled();
            // The next click re-arms: nothing under way any more.
            await click();
            await until(T + 5_999);
            expect(opened).not.toHaveBeenCalled();
            await until(T + 6_000);
            expect(opened).toHaveBeenCalledTimes(1);
        } finally {
            use.stop();
        }
    });

    it('a navigation already under way when his use starts being followed: his click during it opens nothing; once cancelled, the next click opens 3 s later', async () => {
        const opened = jest.fn<void, []>();
        ids += 1;
        // The router's own navigation, started before followUse: no
        // NavigationStart comes for it, only its end.
        const underWay: Navigation = {
            id: ids,
            initialUrl: new UrlTree(),
            extractedUrl: new UrlTree(),
            trigger: 'imperative',
            extras: {},
            previousNavigation: null,
            abort: () => undefined,
        };
        const current = signal<Navigation | null>(underWay);
        const router: Pick<Router, 'url' | 'events' | 'currentNavigation'> = {
            url: '/workspace/dashboard',
            events: navigation.asObservable(),
            currentNavigation: current,
        };
        const injector = Injector.create({
            providers: [{ provide: Router, useValue: router }],
        });
        const use = followUse(injector, Date.now());
        use.onScreen(opened);
        const T = Date.now();
        try {
            await click();
            await until(T + 3_000);
            expect(opened).not.toHaveBeenCalled();
            // Cancelled (a guard said no): the router says so, then
            // clears its navigation; the dashboard stays.
            navigation.next(new NavigationCancel(ids, FILM, ''));
            current.set(null);
            // The next click re-arms: nothing under way any more.
            await click();
            await until(T + 5_999);
            expect(opened).not.toHaveBeenCalled();
            await until(T + 6_000);
            expect(opened).toHaveBeenCalledTimes(1);
        } finally {
            use.stop();
        }
    });
});
