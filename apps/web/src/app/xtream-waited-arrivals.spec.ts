import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EnvironmentInjector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateService } from '@ngx-translate/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    type FollowedSeries,
    NEW_EPISODES_STORAGE_KEY,
    NewEpisodesService,
    WAITED_SEARCHES_STORAGE_KEY,
    WaitedSearchesService,
    type WaitedSearch,
} from '@iptvnator/portal/shared/data-access';
import {
    type HiddenTitle,
    type PhoneNews,
    PWA_CATALOG_RELOAD_GATE,
    XTREAM_DATA_SOURCE,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { LazySnackBar } from '@iptvnator/services';
import type {
    PlaylistMeta,
    WaitedArrivalNotice,
    XtreamCatalogUpdateOutcome,
} from '@iptvnator/shared/interfaces';
import { of, Subject } from 'rxjs';
import {
    phoneArrivals,
    waitedSearchesAfterUpdate,
} from './xtream-daily-update';
import {
    newEpisodesText,
    openNewEpisodesToast,
    queueNewEpisodes,
} from './xtream-new-episodes';
import { updateArrivals } from './xtream-update-arrivals';
import {
    checkAfterUpdate,
    openWaitedArrivalsToast,
    sayArrivalsAfterPrepare,
    updateAddedAny,
    waitedArrivalNotice,
    waitedArrivalNotices,
    waitedArrivalsText,
    waitedSearchRun,
    waitedSearchUrl,
} from './xtream-waited-arrivals';
import type { XtreamNewTitlesToastData } from './xtream-new-titles-toast.component';

const WAIT = 'PORTALS.SEARCH_VIEW.WAIT';
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The titles hidden by hand, as their service gives them. */
const hiddenByHand = (...titles: HiddenTitle[]) => ({
    titles: signal<readonly HiddenTitle[]>(titles).asReadonly(),
});

/** « KEY|value|value »: the key, then each value. */
const translate = {
    instant: (key: string, params?: Record<string, unknown>) =>
        params === undefined ? key : [key, ...Object.values(params)].join('|'),
    get: (key: string) => of(key),
};

function outcome(movies: number, live = 0): XtreamCatalogUpdateOutcome {
    const synced = (added: number) => ({
        success: true,
        applied: true,
        added,
        updated: 0,
        removed: 0,
        categoriesAdded: 0,
        categoriesRenamed: 0,
        categoriesRemoved: 0,
    });
    return {
        types: [
            { type: 'movie', downloaded: true, ...synced(movies) },
            { type: 'live', downloaded: true, ...synced(live) },
        ],
    };
}

function arrived(term: string, title: string, playlistId = 'a'): WaitedSearch {
    return {
        term,
        playlistId,
        types: ['movie'],
        excludeHidden: false,
        since: 1,
        arrived: { at: 2, title, count: 1 },
        seen: false,
    };
}

/** Material as the toast meets it: each toast, its data, its ref. */
function toastBar() {
    const toasts: {
        data: XtreamNewTitlesToastData;
        duration?: number;
        action: Subject<void>;
        dismissed: Subject<void>;
    }[] = [];
    const bar = {
        /** Another message on screen: what a test puts there. */
        _openedSnackBarRef: null as unknown,
        openFromComponent: jest.fn(
            (
                _component: unknown,
                config: { data: XtreamNewTitlesToastData; duration?: number }
            ) => {
                const action = new Subject<void>();
                const dismissed = new Subject<void>();
                toasts.push({ ...config, action, dismissed });
                let answered = false;
                return {
                    onAction: () => action.asObservable(),
                    afterDismissed: () => dismissed.asObservable(),
                    dismiss: () => dismissed.next(),
                    // Material's: the action once, then the toast's end.
                    dismissWithAction: () => {
                        if (answered) return;
                        answered = true;
                        action.next();
                        dismissed.next();
                    },
                };
            }
        ),
    };
    return { bar, toasts };
}

/**
 * Windows' notification as the page meets it on the PC (4-15-B): what it
 * was asked, in order, and its click.
 */
function noticesFake() {
    const calls: string[] = [];
    let clicked: (() => void) | undefined;
    const stop = jest.fn(() => {
        calls.push('stop');
    });
    const notices = {
        show: jest.fn<Promise<boolean>, [WaitedArrivalNotice]>(async () => {
            calls.push('show');
            return true;
        }),
        close: jest.fn(async () => {
            calls.push('close');
        }),
        onClicked: jest.fn((callback: () => void) => {
            calls.push('listen');
            clicked = callback;
            return stop;
        }),
    };
    return { notices, calls, stop, click: () => clicked?.() };
}

/** The PC's bridge for one test (`window.electron`); gives its undoing. */
function onThePc(pc: ReturnType<typeof noticesFake>): () => void {
    const host = window as unknown as { electron?: unknown };
    const original = host.electron;
    host.electron = {
        showWaitedArrivalNotice: pc.notices.show,
        closeWaitedArrivalNotice: pc.notices.close,
        onWaitedArrivalNoticeClicked: pc.notices.onClicked,
    };
    return () => {
        host.electron = original;
    };
}

/** The app's texts in a language, as the web tests find them (ES modules). */
function i18n(language: 'fr' | 'en'): {
    PORTALS: { SEARCH_VIEW: { WAIT: Record<string, string> } };
    WORKSPACE: { NEW_EPISODES: Record<string, string> };
} {
    const roots = [process.cwd(), resolve(process.cwd(), '../..')];
    const root =
        roots.find((candidate) =>
            existsSync(join(candidate, 'apps/web/src/assets/i18n/fr.json'))
        ) ?? roots[0];
    return JSON.parse(
        readFileSync(
            join(root, `apps/web/src/assets/i18n/${language}.json`),
            'utf8'
        )
    );
}

/** 4-15 (idea 15, « Me prévenir quand il arrive »). */
describe('xtream-waited-arrivals', () => {
    beforeAll(async () => {
        // Loaded once here: the toast's own import() then resolves at once.
        await import('./xtream-new-titles-toast.component');
    });

    beforeEach(() => localStorage.removeItem(WAITED_SEARCHES_STORAGE_KEY));
    afterEach(() => {
        localStorage.removeItem(WAITED_SEARCHES_STORAGE_KEY);
        TestBed.resetTestingModule();
    });

    it('runs a waited search as the search page does, without Direct’s section titles nor, its box ticked, what he hid', async () => {
        const source = {
            searchContent: jest.fn().mockResolvedValue([
                { title: '##### SPORT #####', type: 'live' },
                { title: 'Sport 1', type: 'live', epg_channel_id: 's1' },
                { title: 'Sport, le film', type: 'movie' },
            ]),
        };
        const titles = async (
            excludeHidden: boolean,
            ...hidden: HiddenTitle[]
        ) =>
            (
                await waitedSearchRun(
                    source,
                    hiddenByHand(...hidden)
                )({
                    playlistId: 'a',
                    term: 'sport',
                    types: ['live', 'movie'],
                    excludeHidden,
                })
            ).map((hit) => hit.title);

        expect(await titles(true)).toEqual(['Sport 1', 'Sport, le film']);
        expect(source.searchContent).toHaveBeenCalledWith(
            'a',
            'sport',
            ['live', 'movie'],
            true
        );
        // C637: hidden by hand, it is there already, not arriving.
        const film: HiddenTitle = { type: 'vod', name: 'sport, le film' };
        expect(await titles(true, film)).toEqual(['Sport 1']);
        expect(await titles(false, film)).toEqual([
            'Sport 1',
            'Sport, le film',
        ]);
    });

    it('an update counts when it added a film, a series or a channel it applied', () => {
        expect(updateAddedAny(outcome(1))).toBe(true);
        expect(updateAddedAny(outcome(0, 2))).toBe(true);
        expect(updateAddedAny(outcome(0))).toBe(false);
        const kept = outcome(3);
        Object.assign(kept.types[0], { applied: false });
        expect(updateAddedAny(kept)).toBe(false);
    });

    it('after an update: no search without a source, without anything added, or without a wait on that account', async () => {
        const waited = TestBed.inject(WaitedSearchesService);
        const source = { searchContent: jest.fn().mockResolvedValue([]) };
        waited.wait({
            term: 'dune',
            playlistId: 'b',
            types: ['movie'],
            excludeHidden: false,
        });

        expect(
            await checkAfterUpdate(
                waited,
                null,
                'b',
                outcome(1),
                hiddenByHand()
            )
        ).toEqual([]);
        expect(
            await checkAfterUpdate(
                waited,
                source,
                'b',
                outcome(0),
                hiddenByHand()
            )
        ).toEqual([]);
        expect(
            await checkAfterUpdate(
                waited,
                source,
                'a',
                outcome(1),
                hiddenByHand()
            )
        ).toEqual([]);
        expect(source.searchContent).not.toHaveBeenCalled();

        source.searchContent.mockResolvedValue([
            { title: 'Dune', type: 'movie' },
        ]);
        const found = await checkAfterUpdate(
            waited,
            source,
            'b',
            outcome(1),
            hiddenByHand()
        );
        expect(found.map((search) => search.arrived?.title)).toEqual(['Dune']);
    });

    it('« Voir » leads to the account’s search on the term, encoded; several, to the search page', () => {
        expect(waitedSearchUrl({ playlistId: 'a b', term: 'l’été & co' })).toBe(
            '/workspace/xtreams/a%20b/search?q=l%E2%80%99%C3%A9t%C3%A9%20%26%20co'
        );
        expect(waitedSearchUrl({ playlistId: 'a', term: 'x' }, false)).toBe(
            '/workspace/xtreams/a/search'
        );
    });

    it('says one arrival by its title and term; several by their count and the first three names', () => {
        expect(waitedArrivalsText(translate, [arrived('dune', 'Dune')])).toBe(
            `${WAIT}.ARRIVED_ONE|Dune|dune`
        );
        expect(
            waitedArrivalsText(translate, [
                arrived('a', 'A'),
                arrived('b', 'B'),
            ])
        ).toBe(`${WAIT}.ARRIVED_MANY|2|A, B`);
        expect(
            waitedArrivalsText(translate, [
                arrived('a', 'A'),
                arrived('b', 'B'),
                arrived('c', 'C'),
                arrived('d', 'D'),
            ])
        ).toBe(`${WAIT}.ARRIVED_MANY|4|A, B, C…`);
    });

    it('its toast stays; « Voir » marks them seen and opens the search; several, the first account’s search page', async () => {
        const { bar, toasts } = toastBar();
        const router = { navigateByUrl: jest.fn().mockResolvedValue(true) };
        const waited = { markSeen: jest.fn() };
        const arrivals = [arrived('dune', 'Dune'), arrived('orbite', 'Orbite')];

        const gone = openWaitedArrivalsToast(
            {
                snackBar: { resolve: async () => bar as never },
                translate,
                router,
                waited,
            },
            arrivals
        );
        await settle();

        expect(toasts).toHaveLength(1);
        expect(toasts[0].duration).toBe(0);
        expect(toasts[0].data.text()).toBe(
            `${WAIT}.ARRIVED_MANY|2|Dune, Orbite`
        );
        expect(toasts[0].data.viewLabel).toBe(`${WAIT}.VIEW`);
        expect(toasts[0].data.closeLabel).toBe('CLOSE');

        toasts[0].action.next();
        expect(waited.markSeen).toHaveBeenCalledWith(arrivals);
        expect(router.navigateByUrl).toHaveBeenCalledWith(
            '/workspace/xtreams/a/search'
        );

        let over = false;
        void gone.then(() => (over = true));
        await settle();
        expect(over).toBe(false);
        toasts[0].dismissed.next();
        await settle();
        expect(over).toBe(true);
    });

    it('none arrived: no toast; a toast that cannot load says its error’s name only', async () => {
        const { bar } = toastBar();
        const deps = {
            snackBar: { resolve: async () => bar as never },
            translate,
            router: { navigateByUrl: jest.fn() },
            waited: { markSeen: jest.fn() },
        };
        await openWaitedArrivalsToast(deps, []);
        expect(bar.openFromComponent).not.toHaveBeenCalled();

        const error = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        await openWaitedArrivalsToast(
            {
                ...deps,
                snackBar: {
                    resolve: () =>
                        Promise.reject(
                            new TypeError('http://user:secret@host')
                        ),
                },
            },
            [arrived('dune', 'Dune')]
        );
        expect(JSON.stringify(error.mock.calls)).not.toContain('secret');
        expect(error.mock.calls[0]).toContain('TypeError');
        error.mockRestore();
    });

    describe('Windows’ notification, on the PC (4-15-B)', () => {
        function open(
            arrivals: readonly WaitedSearch[],
            pc: ReturnType<typeof noticesFake>['notices'] | null
        ) {
            const { bar, toasts } = toastBar();
            const router = { navigateByUrl: jest.fn().mockResolvedValue(true) };
            const waited = { markSeen: jest.fn() };
            const gone = openWaitedArrivalsToast(
                {
                    snackBar: { resolve: async () => bar as never },
                    translate,
                    router,
                    waited,
                    notices: pc,
                },
                arrivals
            );
            return { gone, toasts, router, waited };
        }

        it('says one arrival by its title over its term; several by their count over the first three names', () => {
            expect(
                waitedArrivalNotice(translate, [arrived('dune', 'Dune')])
            ).toEqual({
                title: `${WAIT}.NOTICE_ONE_TITLE|Dune`,
                body: `${WAIT}.NOTICE_ONE_BODY|dune`,
            });
            expect(
                waitedArrivalNotice(translate, [
                    arrived('a', 'A'),
                    arrived('b', 'B'),
                ])
            ).toEqual({
                title: `${WAIT}.NOTICE_MANY_TITLE|2`,
                body: `${WAIT}.NOTICE_MANY_BODY|A, B`,
            });
            expect(
                waitedArrivalNotice(translate, [
                    arrived('a', 'A'),
                    arrived('b', 'B'),
                    arrived('c', 'C'),
                    arrived('d', 'D'),
                ]).body
            ).toBe(`${WAIT}.NOTICE_MANY_BODY|A, B, C…`);
            // An arrival kept without its title says its term.
            expect(
                waitedArrivalNotice(translate, [
                    { ...arrived('dune', 'Dune'), arrived: undefined },
                ]).title
            ).toBe(`${WAIT}.NOTICE_ONE_TITLE|dune`);
        });

        it('its four texts are in French and in English, with their values; French keeps its signs on their line', () => {
            for (const language of ['fr', 'en'] as const) {
                const wait = i18n(language).PORTALS.SEARCH_VIEW.WAIT;
                expect(wait['NOTICE_ONE_TITLE']).toContain('{{title}}');
                expect(wait['NOTICE_ONE_BODY']).toContain('{{term}}');
                expect(wait['NOTICE_MANY_TITLE']).toContain('{{count}}');
                expect(wait['NOTICE_MANY_BODY']).toContain('{{names}}');
                expect(wait['NIGHT_ONE_BODY']).toMatch(/{{term}}\W+$/);
            }
            const fr = i18n('fr').PORTALS.SEARCH_VIEW.WAIT;
            expect(fr['NOTICE_ONE_TITLE']).toBe('Arrivé\u00a0: {{title}}');
            expect(fr['NOTICE_ONE_BODY']).toBe(
                'Tu l’attendais\u00a0: «\u00a0{{term}}\u00a0». Clique pour le voir.'
            );
        });

        it('the PC’s commands, or none without all three (the browser, the phone, an older preload)', async () => {
            expect(waitedArrivalNotices(null)).toBeNull();
            // jsdom has no window.electron.
            expect(waitedArrivalNotices()).toBeNull();
            const show = jest.fn().mockResolvedValue(true);
            const close = jest.fn().mockResolvedValue(undefined);
            const stop = jest.fn();
            const onClicked = jest.fn().mockReturnValue(stop);
            expect(
                waitedArrivalNotices({
                    showWaitedArrivalNotice: show,
                    closeWaitedArrivalNotice: close,
                })
            ).toBeNull();

            const notices = waitedArrivalNotices({
                showWaitedArrivalNotice: show,
                closeWaitedArrivalNotice: close,
                onWaitedArrivalNoticeClicked: onClicked,
            });
            const notice = { title: 't', body: 'b' };
            await expect(notices?.show(notice)).resolves.toBe(true);
            expect(show).toHaveBeenCalledWith(notice);
            await notices?.close();
            expect(close).toHaveBeenCalledTimes(1);
            const callback = () => undefined;
            expect(notices?.onClicked(callback)).toBe(stop);
            expect(onClicked).toHaveBeenCalledWith(callback);
        });

        it('listens before it shows, in the toast’s words; its click answers as « Voir » does, then the notification goes', async () => {
            const pc = noticesFake();
            const arrivals = [arrived('dune', 'Dune')];
            const { gone, toasts, router, waited } = open(arrivals, pc.notices);
            await settle();

            expect(toasts).toHaveLength(1);
            expect(pc.calls).toEqual(['listen', 'show']);
            expect(pc.notices.show).toHaveBeenCalledWith({
                title: `${WAIT}.NOTICE_ONE_TITLE|Dune`,
                body: `${WAIT}.NOTICE_ONE_BODY|dune`,
            });

            pc.click();
            expect(waited.markSeen).toHaveBeenCalledWith(arrivals);
            expect(router.navigateByUrl).toHaveBeenCalledWith(
                '/workspace/xtreams/a/search?q=dune'
            );
            await gone;
            expect(pc.calls).toEqual(['listen', 'show', 'stop', 'close']);
        });

        it('the toast answered in the app — its cross or « Voir » — takes the notification away', async () => {
            const crossed = noticesFake();
            const first = open([arrived('dune', 'Dune')], crossed.notices);
            await settle();
            first.toasts[0].dismissed.next();
            await first.gone;
            expect(crossed.calls).toEqual(['listen', 'show', 'stop', 'close']);
            // The cross leaves it unseen, as without the notification.
            expect(first.waited.markSeen).not.toHaveBeenCalled();

            const viewed = noticesFake();
            const second = open([arrived('dune', 'Dune')], viewed.notices);
            await settle();
            second.toasts[0].action.next();
            second.toasts[0].dismissed.next();
            await second.gone;
            expect(second.waited.markSeen).toHaveBeenCalledTimes(1);
            expect(viewed.calls).toEqual(['listen', 'show', 'stop', 'close']);
        });

        it('a notification that fails changes nothing in the toast; without one, the toast alone', async () => {
            const pc = noticesFake();
            pc.notices.show.mockRejectedValue(new Error('no notification'));
            pc.notices.close.mockRejectedValue(new Error('no notification'));
            const failing = open([arrived('dune', 'Dune')], pc.notices);
            await settle();
            failing.toasts[0].action.next();
            failing.toasts[0].dismissed.next();
            await expect(failing.gone).resolves.toBeUndefined();
            expect(failing.waited.markSeen).toHaveBeenCalledTimes(1);

            const alone = open([arrived('dune', 'Dune')], null);
            await settle();
            expect(alone.toasts).toHaveLength(1);
            alone.toasts[0].dismissed.next();
            await expect(alone.gone).resolves.toBeUndefined();
        });

        it('given none, it takes the PC’s own — as the day’s update calls it; null keeps it off', async () => {
            const pc = noticesFake();
            const undo = onThePc(pc);
            try {
                const { bar, toasts } = toastBar();
                const deps = {
                    snackBar: { resolve: async () => bar as never },
                    translate,
                    router: {
                        navigateByUrl: jest.fn().mockResolvedValue(true),
                    },
                    waited: { markSeen: jest.fn() },
                };
                const gone = openWaitedArrivalsToast(deps, [
                    arrived('dune', 'Dune'),
                ]);
                await settle();
                expect(pc.calls).toEqual(['listen', 'show']);
                toasts[0].dismissed.next();
                await gone;
                expect(pc.calls).toEqual(['listen', 'show', 'stop', 'close']);

                const off = openWaitedArrivalsToast(
                    { ...deps, notices: null },
                    [arrived('dune', 'Dune')]
                );
                await settle();
                toasts[1].dismissed.next();
                await off;
                expect(pc.calls).toHaveLength(4);
            } finally {
                undo();
            }
        });
    });

    describe('after « Préparer » (WAITED_SEARCHES_AFTER_UPDATE)', () => {
        let bar: ReturnType<typeof toastBar>;
        let source: { searchContent: jest.Mock };
        let router: { navigateByUrl: jest.Mock };

        function setUp(): void {
            bar = toastBar();
            source = {
                searchContent: jest
                    .fn()
                    .mockResolvedValue([{ title: 'Dune', type: 'movie' }]),
            };
            router = { navigateByUrl: jest.fn().mockResolvedValue(true) };
            TestBed.configureTestingModule({
                providers: [
                    { provide: XTREAM_DATA_SOURCE, useValue: source },
                    {
                        provide: LazySnackBar,
                        useValue: { resolve: async () => bar.bar },
                    },
                    { provide: TranslateService, useValue: translate },
                    { provide: Router, useValue: router },
                ],
            });
            TestBed.inject(WaitedSearchesService).wait({
                term: 'dune',
                playlistId: 'a',
                types: ['movie'],
                excludeHidden: false,
            });
        }

        it('runs the account’s waited searches at once, and says « Arrivé » once its « à jour » toast is gone', async () => {
            setUp();
            let shownOver: () => void = () => undefined;
            const shown = new Promise<void>((resolve) => (shownOver = resolve));

            const said = sayArrivalsAfterPrepare(
                TestBed.inject(EnvironmentInjector),
                'a',
                outcome(1),
                shown
            );
            await settle();
            expect(source.searchContent).toHaveBeenCalledTimes(1);
            expect(
                TestBed.inject(WaitedSearchesService).find('a', 'dune')?.arrived
                    ?.title
            ).toBe('Dune');
            // « à jour » still on screen: nothing over it.
            expect(bar.toasts).toEqual([]);

            shownOver();
            await settle();
            expect(bar.toasts.map((toast) => toast.data.text())).toEqual([
                `${WAIT}.ARRIVED_ONE|Dune|dune`,
            ]);
            bar.toasts[0].dismissed.next();
            await said;
        });

        it('on the PC, Windows says it too; its click opens the search (4-15-B)', async () => {
            setUp();
            const pc = noticesFake();
            const undo = onThePc(pc);
            try {
                const said = sayArrivalsAfterPrepare(
                    TestBed.inject(EnvironmentInjector),
                    'a',
                    outcome(1),
                    Promise.resolve()
                );
                for (let i = 0; i < 5 && bar.toasts.length === 0; i++)
                    await settle();

                expect(pc.notices.show).toHaveBeenCalledWith({
                    title: `${WAIT}.NOTICE_ONE_TITLE|Dune`,
                    body: `${WAIT}.NOTICE_ONE_BODY|dune`,
                });
                pc.click();
                await said;
                expect(router.navigateByUrl).toHaveBeenCalledWith(
                    '/workspace/xtreams/a/search?q=dune'
                );
                expect(pc.calls).toEqual(['listen', 'show', 'stop', 'close']);
            } finally {
                undo();
            }
        });

        it('nothing arrived: no toast, never an error', async () => {
            setUp();
            source.searchContent.mockRejectedValue(new Error('busy'));
            await sayArrivalsAfterPrepare(
                TestBed.inject(EnvironmentInjector),
                'a',
                outcome(1),
                Promise.resolve()
            );
            expect(bar.toasts).toEqual([]);
            expect(
                TestBed.inject(WaitedSearchesService).find('a', 'dune')?.arrived
            ).toBeUndefined();
        });

        it('the app’s token loads it with the update by hand, from its chunk', async () => {
            setUp();
            const after = TestBed.runInInjectionContext(
                waitedSearchesAfterUpdate
            );

            after('a', outcome(1), Promise.resolve());
            for (let i = 0; i < 5 && bar.toasts.length === 0; i++)
                await settle();

            expect(source.searchContent).toHaveBeenCalledWith(
                'a',
                'dune',
                ['movie'],
                false
            );
            expect(bar.toasts).toHaveLength(1);
        });
    });

    /**
     * Idea 76: what an update brings, for the day's (`updateArrivals`) and
     * « Préparer » — the searches he waits for, then the new episodes.
     */
    describe('« Nouvel épisode » (idea 76)', () => {
        const NEW = 'WORKSPACE.NEW_EPISODES';
        const ACCOUNT = {
            _id: 'a',
            serverUrl: 'http://host',
            username: 'user',
            password: 'secret',
            userAgent: ' VLC ',
        } as PlaylistMeta;
        let bar: ReturnType<typeof toastBar>;
        let source: Record<
            | 'searchContent'
            | 'getAllPlaybackPositions'
            | 'getContentByXtreamId'
            | 'getPlaylist',
            jest.Mock
        >;
        /** In the phone app: the film that plays, until its end. */
        let film: Promise<void>;
        let api: { getSeriesInfo: jest.Mock };
        let router: { navigateByUrl: jest.Mock; navigate: jest.Mock };
        let followed: NewEpisodesService;

        /** The update read the account's series list too. */
        function withSeries(): XtreamCatalogUpdateOutcome {
            const { types } = outcome(1);
            return { types: [...types, { ...types[0], type: 'series' }] };
        }

        const row = (seriesId: number, title: string): FollowedSeries => ({
            playlistId: 'a',
            seriesId,
            changed: 100,
            arrived: { season: 1, number: 3, at: 2, title, count: 1 },
            said: false,
        });

        beforeEach(() => {
            localStorage.removeItem(NEW_EPISODES_STORAGE_KEY);
            bar = toastBar();
            film = Promise.resolve();
            // « Dark », its first episode played, its date moved since.
            source = {
                getPlaylist: jest.fn().mockResolvedValue(ACCOUNT),
                searchContent: jest
                    .fn()
                    .mockResolvedValue([{ title: 'Dune', type: 'movie' }]),
                getAllPlaybackPositions: jest.fn().mockResolvedValue([
                    {
                        contentType: 'episode',
                        seriesXtreamId: 7,
                        seasonNumber: 1,
                        episodeNumber: 1,
                    },
                ]),
                getContentByXtreamId: jest.fn().mockResolvedValue({
                    title: 'Dark',
                    category_id: 5,
                    added: '200',
                }),
            };
            const episode = (episode_num: number, added: string) => ({
                season: 1,
                episode_num,
                added,
            });
            api = {
                getSeriesInfo: jest.fn().mockResolvedValue({
                    episodes: { '1': [episode(1, '50'), episode(3, '200')] },
                }),
            };
            router = {
                navigateByUrl: jest.fn().mockResolvedValue(true),
                navigate: jest.fn().mockResolvedValue(true),
            };
            TestBed.configureTestingModule({
                providers: [
                    { provide: XTREAM_DATA_SOURCE, useValue: source },
                    { provide: XtreamApiService, useValue: api },
                    { provide: PWA_CATALOG_RELOAD_GATE, useValue: () => film },
                    {
                        provide: LazySnackBar,
                        useValue: { resolve: async () => bar.bar },
                    },
                    { provide: TranslateService, useValue: translate },
                    { provide: Router, useValue: router },
                    provideMockStore({
                        selectors: [
                            {
                                selector: selectAllPlaylistsMeta,
                                value: [ACCOUNT],
                            },
                        ],
                    }),
                ],
            });
            followed = TestBed.inject(NewEpisodesService);
            followed.follow({ playlistId: 'a', seriesId: 7, changed: 100 });
            TestBed.inject(WaitedSearchesService).wait({
                term: 'dune',
                playlistId: 'a',
                types: ['movie'],
                excludeHidden: false,
            });
        });
        afterEach(() => localStorage.removeItem(NEW_EPISODES_STORAGE_KEY));

        const texts = () => bar.toasts.map((toast) => toast.data.text());
        const episodesDeps = () => ({
            snackBar: { resolve: async () => bar.bar as never },
            translate,
            router,
            followed,
            catalog: source,
        });

        it('the day’s update: asked with the account’s own access when its series list was read, said once what he waited for is gone', async () => {
            const arrivals = TestBed.runInInjectionContext(updateArrivals);
            await arrivals.check(ACCOUNT, outcome(1));
            await arrivals.check({ ...ACCOUNT, password: '' }, withSeries());
            expect(source.getAllPlaybackPositions).not.toHaveBeenCalled();

            await arrivals.check(ACCOUNT, withSeries());
            expect(api.getSeriesInfo.mock.calls).toEqual([
                [
                    {
                        serverUrl: 'http://host',
                        username: 'user',
                        password: 'secret',
                        userAgent: 'VLC',
                    },
                    7,
                    { suppressErrorLog: true },
                ],
            ]);

            const toasts: Promise<void>[] = [];
            let filmOver: () => void = () => undefined;
            arrivals.queue(
                toasts,
                () => new Promise((resolve) => (filmOver = resolve))
            );
            expect(toasts).toHaveLength(2);
            await settle();
            expect(texts()).toEqual([]);
            filmOver();
            await settle();
            expect(texts()).toEqual([`${WAIT}.ARRIVED_ONE|Dune|dune`]);
            bar.toasts[0].dismissed.next();
            await settle();
            // A film again: the second toast waits for its end too.
            expect(texts()).toHaveLength(1);
            expect(followed.unsaid()).toHaveLength(1);
            // Another update before its end finds one more, and waits too.
            followed.follow({
                ...row(7, 'Dark'),
                arrived: {
                    season: 1,
                    number: 4,
                    at: 3,
                    title: 'Dark',
                    count: 1,
                },
            });
            queueNewEpisodes(episodesDeps(), toasts);
            filmOver();
            await settle();
            expect(texts()[1]).toBe(`${NEW}.ONE|Dark|1|4|1`);
            // Shown: never said again, « Voir » or not.
            expect(followed.unsaid()).toEqual([]);
            bar.toasts[1].dismissed.next();
            await Promise.all(toasts);
            expect(texts()).toHaveLength(2);
        });

        it('after « Préparer »: once its « à jour » toast and what he waited for are gone', async () => {
            const after = TestBed.runInInjectionContext(
                waitedSearchesAfterUpdate
            );
            let shownOver: () => void = () => undefined;
            after(
                'a',
                withSeries(),
                new Promise<void>((resolve) => (shownOver = resolve))
            );
            for (let i = 0; i < 5 && followed.unsaid().length === 0; i++)
                await settle();
            expect(followed.unsaid()).toHaveLength(1);
            expect(texts()).toEqual([]);

            shownOver();
            await settle();
            expect(texts()).toEqual([`${WAIT}.ARRIVED_ONE|Dune|dune`]);
            bar.toasts[0].dismissed.next();
            await settle();
            expect(texts()[1]).toBe(`${NEW}.ONE|Dark|1|3|1`);
        });

        it('« Voir » opens the series’ sheet; several, or one gone from the catalog, the Home page', async () => {
            const view = async (series: FollowedSeries[]) => {
                void openNewEpisodesToast(episodesDeps(), series);
                await settle();
                bar.toasts[bar.toasts.length - 1].action.next();
                await settle();
            };
            await view([row(7, 'Dark')]);
            expect(router.navigate).toHaveBeenCalledWith(
                ['/workspace', 'xtreams', 'a', 'series', '5', '7'],
                { state: undefined }
            );
            expect(router.navigateByUrl).not.toHaveBeenCalled();

            await view([row(7, 'Dark'), row(8, '1899')]);
            source.getContentByXtreamId.mockResolvedValue(null);
            await view([row(7, 'Dark')]);
            expect(router.navigateByUrl.mock.calls).toEqual([
                ['/workspace/dashboard'],
                ['/workspace/dashboard'],
            ]);
            expect(router.navigate).toHaveBeenCalledTimes(1);
        });

        it('says one episode, several of a series, several series by their first three names; Windows’ notification too', () => {
            const one = newEpisodesText(translate, [
                row(7, 'FR - Dark (2017)'),
            ]);
            expect(one.text).toBe(`${NEW}.ONE|Dark|1|3|1`);
            expect(one.notice).toEqual({
                title: `${NEW}.NOTICE_ONE_TITLE|Dark|1|3|1`,
                body: `${NEW}.NOTICE_BODY|Dark|1|3|1`,
            });
            const many = row(7, 'Dark');
            expect(
                newEpisodesText(translate, [
                    {
                        ...many,
                        arrived: many.arrived && { ...many.arrived, count: 4 },
                    },
                ]).text
            ).toBe(`${NEW}.MANY|Dark|1|3|4`);
            const four = ['A', 'B', 'C', 'D'].map((name, i) => row(i, name));
            expect(newEpisodesText(translate, four)).toEqual({
                text: `${NEW}.SERIES|4|A, B, C…`,
                notice: {
                    title: `${NEW}.NOTICE_SERIES_TITLE|4|A, B, C…`,
                    body: `${NEW}.NOTICE_SERIES_BODY|4|A, B, C…`,
                },
            });
        });

        it('its texts are in French and in English, with their values', () => {
            const values = {
                ONE: ['title', 'season', 'number'],
                MANY: ['count', 'title', 'season', 'number'],
                SERIES: ['count', 'names'],
                NOTICE_ONE_TITLE: ['title'],
                NOTICE_MANY_TITLE: ['count', 'title'],
                NOTICE_BODY: ['season', 'number'],
                NIGHT_BODY: ['season', 'number'],
                NOTICE_SERIES_TITLE: ['count'],
                NOTICE_SERIES_BODY: ['names'],
            };
            for (const language of ['fr', 'en'] as const) {
                const said = i18n(language).WORKSPACE.NEW_EPISODES;
                expect(Object.keys(said)).toEqual(Object.keys(values));
                for (const [key, names] of Object.entries(values))
                    for (const name of names)
                        expect(said[key]).toContain(`{{${name}}}`);
            }
        });

        /**
         * 4.47: the same two after the updates the phone makes itself, found
         * in the lists it keeps (`PHONE_ARRIVALS`, `provider-arrivals`): the
         * session's hold nothing on the Home alone.
         */
        describe('in the phone app (4.47)', () => {
            const NEWS: PhoneNews = {
                playlistId: 'a',
                types: ['movie', 'series'],
            };
            const DUNE = { title: 'Dune', type: 'movie' };
            let kept: { search: jest.Mock; series: jest.Mock };
            let waited: WaitedSearchesService;
            const check = (...news: PhoneNews[]) =>
                TestBed.runInInjectionContext(phoneArrivals)(news, kept);
            const turns = async () => {
                for (let turn = 0; turn < 5; turn++) await settle();
            };
            const waitFor = (term: string) =>
                waited.wait({
                    term,
                    playlistId: 'a',
                    types: ['movie'],
                    excludeHidden: false,
                });

            beforeEach(() => {
                source.searchContent.mockResolvedValue([]);
                source.getContentByXtreamId.mockResolvedValue(null);
                const dark = { title: 'Dark', category_id: 5, added: '200' };
                kept = {
                    search: jest.fn(async () => new Map([['dune', [DUNE]]])),
                    series: jest.fn(async () => new Map([[7, dark]])),
                };
                waited = TestBed.inject(WaitedSearchesService);
            });

            it('both found in the lists it keeps, read once for all; « Voir » opens the sheet, nothing of it in memory', async () => {
                waitFor('alien');
                await check(NEWS);
                expect(kept.search.mock.calls).toEqual([
                    [
                        NEWS,
                        [
                            expect.objectContaining({ term: 'alien' }),
                            expect.objectContaining({ term: 'dune' }),
                        ],
                    ],
                ]);
                expect(kept.series.mock.calls).toEqual([['a', new Set([7])]]);
                expect(api.getSeriesInfo).toHaveBeenCalledTimes(1);

                await turns();
                expect(texts()).toEqual([`${WAIT}.ARRIVED_ONE|Dune|dune`]);
                bar.toasts[0].dismissed.next();
                await turns();
                expect(texts()[1]).toBe(`${NEW}.ONE|Dark|1|3|1`);
                bar.toasts[1].action.next();
                await turns();
                expect(router.navigate).toHaveBeenCalledWith(
                    ['/workspace', 'xtreams', 'a', 'series', '5', '7'],
                    { state: undefined }
                );
            });

            it('nothing is read for what the lists that came cannot bring', async () => {
                await check({ playlistId: 'a', types: ['live'] });
                await check({ playlistId: 'b', types: ['movie'] });
                expect(kept.search).not.toHaveBeenCalled();
                expect(source.getAllPlaybackPositions).not.toHaveBeenCalled();
            });

            it('written before it is said, never over a film; not seen, said at the next opening', async () => {
                let over: () => void = () => undefined;
                film = new Promise((resolve) => (over = resolve));
                await check(NEWS);
                await turns();
                expect(waited.find('a', 'dune')?.arrived?.title).toBe('Dune');
                expect(followed.unsaid()).toHaveLength(1);
                expect(texts()).toEqual([]);
                over();
                await turns();
                expect(texts()).toHaveLength(1);
            });

            it('what an earlier opening found is said again, nothing read', async () => {
                waited.arrive('a', 'dune', { at: 2, title: 'Dune', count: 1 });
                await check();
                await turns();
                expect(texts()).toEqual([`${WAIT}.ARRIVED_ONE|Dune|dune`]);
                expect(kept.search).not.toHaveBeenCalled();
            });

            it('at night, told to Android, nothing on the screen; only what came then, and the app says it in the morning (6.2)', async () => {
                const tell = jest.fn();
                const phone = globalThis as { AuroraPhone?: unknown };
                phone.AuroraPhone = { tell };
                const byNight = (...news: PhoneNews[]) =>
                    TestBed.runInInjectionContext(phoneArrivals)(
                        news,
                        kept,
                        true
                    );
                try {
                    await byNight(NEWS);
                    await turns();
                    expect(tell.mock.calls).toEqual([
                        [
                            'notice',
                            'waited',
                            `${WAIT}.NOTICE_ONE_TITLE|Dune`,
                            `${WAIT}.NIGHT_ONE_BODY|dune`,
                        ],
                        [
                            'notice',
                            'episodes',
                            `${NEW}.NOTICE_ONE_TITLE|Dark|1|3|1`,
                            `${NEW}.NIGHT_BODY|1|3`,
                        ],
                    ]);
                    expect(texts()).toEqual([]);
                    expect(waited.find('a', 'dune')?.seen).toBe(false);
                    expect(followed.unsaid()).toHaveLength(1);

                    // The next night: neither is told again.
                    tell.mockClear();
                    waitFor('alien');
                    waitFor('heat');
                    const hit = (title: string) => [{ title, type: 'movie' }];
                    kept.search.mockResolvedValue(
                        new Map([
                            ['alien', hit('Alien')],
                            ['heat', hit('Heat')],
                        ])
                    );
                    await byNight(NEWS);
                    expect(tell.mock.calls).toEqual([
                        [
                            'notice',
                            'waited',
                            `${WAIT}.NOTICE_MANY_TITLE|2`,
                            'Heat, Alien',
                        ],
                    ]);

                    await check();
                    await turns();
                    expect(texts()).toHaveLength(1);
                } finally {
                    delete phone.AuroraPhone;
                }
            });

            it('« à jour » of « Préparer » stays its whole time', async () => {
                const gone = new Subject<void>();
                bar.bar._openedSnackBarRef = { afterDismissed: () => gone };
                await check(NEWS);
                await turns();
                expect(texts()).toEqual([]);
                bar.bar._openedSnackBarRef = null;
                gone.next();
                await turns();
                expect(texts()).toHaveLength(1);
            });

            it('two updates: one message at a time', async () => {
                const films: PhoneNews = { playlistId: 'a', types: ['movie'] };
                await check(films);
                await turns();
                waitFor('alien');
                kept.search.mockResolvedValue(
                    new Map([['alien', [{ title: 'Alien', type: 'movie' }]]])
                );
                await check(films);
                await turns();
                expect(texts()).toHaveLength(1);
                bar.toasts[0].dismissed.next();
                await turns();
                expect(texts()[1]).toBe(`${WAIT}.ARRIVED_ONE|Alien|alien`);
            });

            it('lists that cannot be read: he still waits, the rest goes on', async () => {
                kept.search.mockRejectedValue(new Error('No list to look in'));
                await check(NEWS);
                expect(waited.find('a', 'dune')?.arrived).toBeUndefined();
                expect(followed.unsaid()).toHaveLength(1);
            });
        });
    });
});
