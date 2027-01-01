import { BrowserPlatformLocation, PlatformLocation } from '@angular/common';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    NavigationEnd,
    NavigationExtras,
    NavigationStart,
    Router,
} from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, NEVER, Subject } from 'rxjs';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { WorkspaceStartupPreferencesService } from '@iptvnator/workspace/shell/util';
import { SettingsRevealService } from '@iptvnator/workspace/shell/util/settings-reveal';
import { SEARCH_INPUT_DEBOUNCE_MS } from './helpers/workspace-shell-constants';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';
import { WorkspaceShellSearchSyncService } from './workspace-shell-search-sync.service';
import { clearCategoryScope } from '../../workspace-context-panel/workspace-context-panel-route.utils';

const DOWNLOADS_URL = '/workspace/downloads';

describe('WorkspaceShellSearchSyncService', () => {
    let service: WorkspaceShellSearchSyncService;
    let routeState: WorkspaceShellRouteStateService;
    let events: Subject<NavigationStart | NavigationEnd>;
    let searchService: WorkspaceShellSearchService;
    const xtreamCategoryId = signal<number | null>(null);
    const stalkerCategoryId = signal<string | null>(null);
    /** The PC, whose Recherche reads the app's own database. */
    const runtime = {
        isElectron: true,
        supportsDownloads: true,
        supportsXtreamSqliteDataSource: true,
    };
    /** The Recherche draws each answer in time (`withSearch`). */
    let follows: boolean;
    let trigger: 'imperative' | 'popstate';
    let navigationInfo: unknown;
    const currentNavigation = signal<{ extras: NavigationExtras } | null>(null);
    let router: {
        url: string;
        events: Subject<NavigationStart | NavigationEnd>;
        navigate: jest.Mock;
        navigateByUrl: jest.Mock;
        parseUrl: jest.Mock;
        currentNavigation: typeof currentNavigation;
        lastSuccessfulNavigation: () => {
            trigger: string;
            extras: NavigationExtras;
        };
    };

    /**
     * Emits the NavigationEnd both shell services listen for. `origin` mirrors
     * `Navigation.trigger`: 'imperative' is the app navigating, 'popstate' is
     * the user moving through browser history.
     */
    function navigateTo(
        url: string,
        origin: 'imperative' | 'popstate' = 'imperative'
    ): void {
        router.url = url;
        currentNavigation.set(null);
        trigger = origin;
        events.next(new NavigationEnd(1, url, url));
    }

    /** The open category clicked again, as the categories panel does. */
    function clearScope(provider: string, section: string): void {
        clearCategoryScope({
            router: TestBed.inject(Router),
            provider,
            store: TestBed.inject<unknown>(
                provider === 'xtreams' ? XtreamStore : StalkerStore
            ),
            playlistId: 'pl-1',
            section,
            searchQuery: service.searchQuery(),
        } as Parameters<typeof clearCategoryScope>[0]);
    }

    beforeEach(() => {
        jest.useFakeTimers();
        follows = true;
        xtreamCategoryId.set(null);
        stalkerCategoryId.set(null);
        events = new Subject<NavigationStart | NavigationEnd>();
        trigger = 'imperative';
        navigationInfo = undefined;
        currentNavigation.set(null);
        router = {
            url: DOWNLOADS_URL,
            events,
            navigate: jest.fn().mockResolvedValue(true),
            navigateByUrl: jest.fn().mockResolvedValue(true),
            currentNavigation,
            lastSuccessfulNavigation: () => ({
                trigger,
                extras: { info: navigationInfo },
            }),
            parseUrl: jest.fn((url: string) => {
                const parsed = new URL(url, 'http://localhost');
                const queryParams: Record<string, string> = {};
                parsed.searchParams.forEach((value, key) => {
                    queryParams[key] = value;
                });
                return { queryParams };
            }),
        };

        TestBed.configureTestingModule({
            providers: [
                WorkspaceShellRouteStateService,
                WorkspaceShellSearchSyncService,
                WorkspaceShellSearchService,
                { provide: Router, useValue: router },
                // The window's own address and history, not the test bed's.
                {
                    provide: PlatformLocation,
                    useClass: BrowserPlatformLocation,
                },
                {
                    provide: Store,
                    useValue: {
                        selectSignal: jest.fn().mockReturnValue(signal([])),
                        dispatch: jest.fn(),
                    },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: { activePlaylist: signal(null) },
                },
                {
                    provide: WorkspaceStartupPreferencesService,
                    useValue: {
                        persistLastRestorablePath: jest.fn(),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: jest.fn((key: string) => key),
                        onLangChange: NEVER,
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtime,
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        setSearchTerm: jest.fn(),
                        followsTyping: () => follows,
                        setCategorySearchTerm: jest.fn(),
                        selectedCategoryId: xtreamCategoryId,
                        setSelectedCategory: jest.fn((id: number | null) =>
                            xtreamCategoryId.set(id)
                        ),
                        setSelectedItem: jest.fn(),
                    },
                },
                {
                    provide: StalkerStore,
                    useValue: {
                        setSearchPhrase: jest.fn(),
                        itvFullListActive: signal(false),
                        selectedCategoryId: stalkerCategoryId,
                        setSelectedCategory: jest.fn((id: string) =>
                            stalkerCategoryId.set(id)
                        ),
                        setPage: jest.fn(),
                        clearSelectedItem: jest.fn(),
                    },
                },
            ],
        });

        routeState = TestBed.inject(WorkspaceShellRouteStateService);
        service = TestBed.inject(WorkspaceShellSearchSyncService);
        searchService = TestBed.inject(WorkspaceShellSearchService);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe.each([
        ['xtreams', 'live'],
        ['xtreams', 'vod'],
        ['xtreams', 'series'],
        ['stalker', 'vod'],
        ['stalker', 'series'],
    ])('clearing a %s %s category scope', (provider, section) => {
        it.each([
            ['', 'neo'],
            ['neo', 'neon'],
            ['neo', ''],
            ['Alpha', 'Alpha '],
            ['', 'Alpha '],
        ])(
            'preserves pending search changes from "%s" to "%s"',
            (previous, pending) => {
                navigateTo(
                    `/workspace/${provider}/pl-1/${section}/7?sort=name&q=${previous}`
                );
                Object.defineProperty(router, 'routerState', {
                    value: {
                        snapshot: {
                            root: {
                                url: [{ path: 'live' }, { path: '7' }],
                                paramMap: {
                                    has: (key: string) => key === 'categoryId',
                                },
                                children: [],
                            },
                        },
                    },
                });
                router.navigate.mockImplementation(
                    (commands: string[], extras: NavigationExtras) => {
                        navigationInfo = extras.info;
                        const nextUrl = new URL(router.url, 'http://localhost');
                        nextUrl.pathname = commands.join('/');
                        if (extras.queryParamsHandling !== 'preserve') {
                            Object.entries(extras.queryParams ?? {}).forEach(
                                ([key, value]) => {
                                    if (value === null) {
                                        nextUrl.searchParams.delete(key);
                                    } else {
                                        nextUrl.searchParams.set(
                                            key,
                                            String(value)
                                        );
                                    }
                                }
                            );
                        }
                        navigateTo(nextUrl.pathname + nextUrl.search);
                        return Promise.resolve(true);
                    }
                );
                xtreamCategoryId.set(7);
                stalkerCategoryId.set('7');
                TestBed.flushEffects();
                router.navigate.mockClear();
                router.navigateByUrl.mockClear();

                service.onSearchInput(pending);
                clearScope(provider, section);

                expect(router.navigate).toHaveBeenCalledWith(
                    ['/workspace', provider, 'pl-1', section],
                    expect.objectContaining({
                        queryParamsHandling: 'merge',
                        queryParams: { q: pending.trim() || null },
                    })
                );
                const query = pending.trim() ? `&q=${pending.trim()}` : '';
                expect(router.url).toBe(
                    `/workspace/${provider}/pl-1/${section}?sort=name${query}`
                );
                expect(service.searchQuery()).toBe(pending);
                // An Xtream list follows each letter; a Stalker portal, asked
                // for each term, waits for the typing to pause.
                expect(service.appliedSearchQuery()).toBe(
                    provider === 'xtreams' ? pending.trim() : previous
                );
                TestBed.flushEffects();
                expect(router.navigateByUrl).not.toHaveBeenCalled();
                jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

                expect(service.searchQuery()).toBe(pending);
                expect(service.appliedSearchQuery()).toBe(pending.trim());
            }
        );
    });

    it.each([false, true])(
        'preserves newer typing while scope navigation is pending (debounce settled: %s)',
        (settled) => {
            navigateTo('/workspace/xtreams/pl-1/vod/7?q=Alpha');
            xtreamCategoryId.set(7);
            TestBed.flushEffects();
            router.navigateByUrl.mockClear();
            service.onSearchInput('Alpha ');
            clearScope('xtreams', 'vod');
            const extras: NavigationExtras = router.navigate.mock.calls[0][1];
            currentNavigation.set({ extras });

            service.onSearchInput('Alpha Beta');
            if (settled) {
                jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
            }
            TestBed.flushEffects();
            expect(router.navigateByUrl).not.toHaveBeenCalled();

            navigationInfo = extras.info;
            navigateTo('/workspace/xtreams/pl-1/vod?q=Alpha');
            TestBed.flushEffects();
            expect(service.searchQuery()).toBe('Alpha Beta');
            jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
            TestBed.flushEffects();
            expect(service.appliedSearchQuery()).toBe('Alpha Beta');
            expect(router.navigateByUrl).toHaveBeenCalledWith(
                '/workspace/xtreams/pl-1/vod?q=Alpha+Beta',
                { replaceUrl: true }
            );
        }
    );

    it.each(['Alpha', 'Alpha '])(
        'reconciles the URL when typing returns to the applied term: %p',
        (latest) => {
            navigateTo('/workspace/xtreams/pl-1/vod/7?q=Alpha');
            xtreamCategoryId.set(7);
            TestBed.flushEffects();
            router.navigateByUrl.mockClear();
            service.onSearchInput('Beta');
            clearScope('xtreams', 'vod');
            const extras: NavigationExtras = router.navigate.mock.calls[0][1];
            currentNavigation.set({ extras });
            service.onSearchInput(latest);
            navigationInfo = extras.info;
            navigateTo('/workspace/xtreams/pl-1/vod?q=Beta');
            TestBed.flushEffects();
            expect(router.navigateByUrl).not.toHaveBeenCalled();

            jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
            TestBed.flushEffects();
            expect(service.searchQuery()).toBe(latest);
            expect(service.appliedSearchQuery()).toBe('Alpha');
            expect(router.navigateByUrl).toHaveBeenCalledWith(
                '/workspace/xtreams/pl-1/vod?q=Alpha',
                { replaceUrl: true }
            );
        }
    );

    // 3R-FILTRE-LISTE-ATTEND-FIN-DE-FRAPPE-F4: the filter of a list acted
    // 300 ms after the last letter only. 5-RECHERCHE-FILTRES-F3: so did the
    // account's Recherche, on the PC; then on the phone, whose lists are in
    // memory (5-TEL-TAPER-RECHERCHE-ATTENTE-F5).
    it.each(['vod', 'series', 'live', 'search'])(
        'follows each letter in the %s of an Xtream account, the URL once the typing pauses',
        (section) => {
            const url = `/workspace/xtreams/pl-1/${section}`;
            const store = TestBed.inject(XtreamStore);
            const setTerm = (
                section === 'search'
                    ? store.setSearchTerm
                    : store.setCategorySearchTerm
            ) as jest.Mock;
            navigateTo(url);
            TestBed.flushEffects();
            setTerm.mockClear();

            for (const typed of ['a', 'am', 'ame']) {
                service.onSearchInput(typed);
                TestBed.flushEffects();
                expect(setTerm).toHaveBeenLastCalledWith(typed);
                jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS - 1);
            }
            expect(setTerm).toHaveBeenCalledTimes(3);
            expect(router.navigateByUrl).not.toHaveBeenCalled();

            jest.advanceTimersByTime(1);
            TestBed.flushEffects();
            expect(router.navigateByUrl).toHaveBeenCalledTimes(1);
            expect(router.navigateByUrl).toHaveBeenCalledWith(`${url}?q=ame`, {
                replaceUrl: true,
            });
        }
    );

    it('waits for the typing to pause in the Recherche of a phone too slow to draw each answer', () => {
        follows = false;
        navigateTo('/workspace/xtreams/pl-1/search');
        TestBed.flushEffects();
        const setTerm = TestBed.inject(XtreamStore).setSearchTerm as jest.Mock;
        setTerm.mockClear();

        for (const typed of ['ame', 'amel']) {
            service.onSearchInput(typed);
            TestBed.flushEffects();
            jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS - 1);
        }
        expect(setTerm).not.toHaveBeenCalled();

        jest.advanceTimersByTime(1);
        TestBed.flushEffects();
        expect(setTerm.mock.calls).toEqual([['amel']]);
    });

    // 5-FAVORIS-HISTORIQUE-CHAQUE-LETTRE-F6: a list follows each letter, its
    // address the pause after the last one only. A title opened in between
    // left the list's entry without the term: Back gave it unfiltered.
    describe('a title opened before the typing pauses', () => {
        const LIST = '/workspace/xtreams/pl-1/vod';
        const HISTORY = '/workspace/global-recent';
        const VIEW = { collectionViewState: { scope: 'all' } };
        const address = () => window.location.pathname + window.location.search;

        function show(url: string): void {
            window.history.replaceState(VIEW, document.title, url);
            navigateTo(url);
        }

        /** The router starts on its way to `url`. */
        function leaveFor(
            url: string,
            extras: NavigationExtras = {},
            origin: 'imperative' | 'popstate' = 'imperative'
        ): void {
            currentNavigation.set({ extras });
            events.next(new NavigationStart(2, url, origin));
            currentNavigation.set(null);
        }

        afterEach(() => window.history.replaceState({}, document.title, '/'));

        it.each([
            [LIST, 'dune 2 ', `${LIST}?q=dune+2`],
            [`${LIST}?q=dun`, 'dune', `${LIST}?q=dune`],
            [`${LIST}?q=dune`, '', LIST],
        ])(
            'leaves what was typed in the entry of %s, for Back',
            (url, typed, kept) => {
                show(url);
                service.onSearchInput(typed);
                expect(address()).toBe(url);

                leaveFor(`${LIST}/7/12`);

                expect(address()).toBe(kept);
                expect(window.history.state).toEqual(VIEW);
            }
        );

        it('writes nothing for a way back, a page that takes this one’s place, the same page, or Settings', () => {
            show(LIST);
            service.onSearchInput('dune');
            leaveFor('/workspace/dashboard', {}, 'popstate');
            leaveFor('/workspace/dashboard', { replaceUrl: true });
            leaveFor(`${LIST}?sort=name`);
            expect(address()).toBe(LIST);

            show('/workspace/settings');
            service.onSearchInput('them');
            leaveFor('/workspace/dashboard');
            expect(address()).toBe('/workspace/settings');
        });

        it('keeps a title open over the list when the pause comes', () => {
            show(HISTORY);
            TestBed.flushEffects();
            router.navigateByUrl.mockClear();
            service.onSearchInput('dune');

            searchService.listSearch.keep?.();
            expect(address()).toBe(`${HISTORY}?q=dune`);
            const open = { ...VIEW, openCollectionDetailItem: { item: {} } };
            window.history.pushState(open, document.title);
            jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
            TestBed.flushEffects();

            expect(router.navigateByUrl.mock.calls).toEqual([
                [`${HISTORY}?q=dune`, { replaceUrl: true, state: open }],
            ]);
        });
    });

    it('keeps the letters typed while the URL was being given the term before them', () => {
        navigateTo('/workspace/xtreams/pl-1/vod');
        service.onSearchInput('am');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
        TestBed.flushEffects();
        service.onSearchInput('ame');
        navigateTo('/workspace/xtreams/pl-1/vod?q=am');

        expect(service.searchQuery()).toBe('ame');
        expect(service.appliedSearchQuery()).toBe('ame');

        // Nor does a param the page writes, the URL still at « am ».
        service.onSearchInput('amel');
        navigateTo('/workspace/xtreams/pl-1/vod?sort=name&q=am');
        expect(service.searchQuery()).toBe('amel');
        expect(service.appliedSearchQuery()).toBe('amel');
    });

    it('drops a still-debouncing keystroke when a settings result is opened', () => {
        // Typing one more letter and clicking a visible settings result
        // within the debounce window: applying that keystroke afterwards
        // would start a `q` navigation that supersedes the reveal.
        service.onSearchInput('them');
        TestBed.inject(SettingsRevealService).reveal({
            id: 'theme',
            section: 'general',
        });
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('');
    });

    it('waits for its own query navigation instead of starting a duplicate', () => {
        service.onSearchInput('Alpha');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
        TestBed.flushEffects();
        expect(router.navigateByUrl).toHaveBeenCalledTimes(1);

        currentNavigation.set({ extras: { replaceUrl: true } });
        TestBed.flushEffects();
        expect(router.navigateByUrl).toHaveBeenCalledTimes(1);

        navigateTo(`${DOWNLOADS_URL}?q=Alpha`);
        TestBed.flushEffects();
        expect(router.navigateByUrl).toHaveBeenCalledTimes(1);
    });

    it('keeps in-flight typing when the page writes an unrelated query param', () => {
        // The downloads filter chips write `?filter=…` with replaceUrl. Under
        // load that navigation can land after the first keystroke — it must
        // not eat the search term the user is still typing.
        service.onSearchInput('Beta Movie');
        navigateTo(DOWNLOADS_URL);

        expect(service.searchQuery()).toBe('Beta Movie');

        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Beta Movie');
        expect(service.searchQuery()).toBe('Beta Movie');

        // The term has to reach the URL — that is what the page reads back.
        TestBed.flushEffects();
        expect(router.navigateByUrl).toHaveBeenCalledWith(
            `${DOWNLOADS_URL}?q=Beta+Movie`,
            { replaceUrl: true }
        );
    });

    it('does not roll typing back to the term its own q navigation echoes', () => {
        service.onSearchInput('Beta');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
        expect(service.appliedSearchQuery()).toBe('Beta');

        // The user keeps typing while the applied term reaches the URL.
        service.onSearchInput('Beta Movie');
        navigateTo(`${DOWNLOADS_URL}?q=Beta`);

        expect(service.searchQuery()).toBe('Beta Movie');

        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Beta Movie');
    });

    it('clears in-flight typing when the navigation leaves the page', () => {
        service.onSearchInput('Beta Movie');
        navigateTo('/workspace/sources');

        expect(service.searchQuery()).toBe('');

        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('');
        expect(service.searchQuery()).toBe('');
    });

    it('adopts a same-page q that differs from the applied term', () => {
        // Back/forward changes `q` in place; that is
        // real search intent and wins over whatever is being typed.
        service.onSearchInput('Beta Movie');
        navigateTo(`${DOWNLOADS_URL}?q=Alpha`);

        expect(service.searchQuery()).toBe('Alpha');

        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Alpha');
    });

    it('lets browser history win over in-flight typing', () => {
        // Back/forward is authoritative even when the entry restores the term
        // already applied — only app-initiated navigations are treated as
        // echoes worth ignoring.
        service.onSearchInput('Beta');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);
        service.onSearchInput('Beta Movie');

        navigateTo(`${DOWNLOADS_URL}?q=Beta`, 'popstate');

        expect(service.searchQuery()).toBe('Beta');

        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Beta');
    });

    it('does not let a pending keystroke reapply behind an Enter commit', () => {
        // Enter commits the trimmed term immediately; the debounce still
        // holding the untrimmed keystroke must not overwrite it afterwards.
        service.onSearchInput('Beta Movie ');
        searchService.onSearchEnter('Beta Movie ');

        expect(service.appliedSearchQuery()).toBe('Beta Movie');

        navigateTo(`${DOWNLOADS_URL}?q=Beta+Movie`);
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Beta Movie');
        expect(service.searchQuery()).toBe('Beta Movie');
    });

    it('keeps a trailing space when its own trimmed q echo lands after the debounce', () => {
        // #1338 residual: type "Bein ", pause past the debounce. The applied
        // term is trimmed, written to the URL as q=Bein, and the router echoes
        // that navigation back with no debounce pending anymore. The echo must
        // not snap the box back to "Bein" — typing on would yield "BeinSports".
        service.onSearchInput('Bein ');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Bein');
        expect(service.searchQuery()).toBe('Bein ');

        TestBed.flushEffects();
        expect(router.navigateByUrl).toHaveBeenCalledWith(
            `${DOWNLOADS_URL}?q=Bein`,
            { replaceUrl: true }
        );

        navigateTo(`${DOWNLOADS_URL}?q=Bein`);

        expect(service.searchQuery()).toBe('Bein ');

        service.onSearchInput('Bein Sports');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        expect(service.appliedSearchQuery()).toBe('Bein Sports');
        expect(service.searchQuery()).toBe('Bein Sports');
    });

    it('still adopts a history entry matching the applied term after typing settles', () => {
        // The echo guard must stay scoped to app-initiated navigations even
        // when no debounce is pending: back/forward re-applies exactly what
        // the entry carries, dropping the uncommitted trailing space.
        service.onSearchInput('Bein ');
        jest.advanceTimersByTime(SEARCH_INPUT_DEBOUNCE_MS);

        navigateTo(`${DOWNLOADS_URL}?q=Bein`, 'popstate');

        expect(service.searchQuery()).toBe('Bein');
        expect(service.appliedSearchQuery()).toBe('Bein');
    });

    it('adopts an externally crafted q with edge whitespace in trimmed form', () => {
        // A deep link ?q=Bein%20 must not put an untrimmed term into the
        // applied signal: the URL-sync effect rewrites the URL trimmed, and
        // an untrimmed applied term would fail the echo guard's equality
        // check — snapping the box and dispatching the portal search twice.
        navigateTo(`${DOWNLOADS_URL}?q=Bein%20`);

        expect(service.searchQuery()).toBe('Bein');
        expect(service.appliedSearchQuery()).toBe('Bein');

        // The trimmed rewrite's echo is our own navigation — skipped.
        TestBed.flushEffects();
        navigateTo(`${DOWNLOADS_URL}?q=Bein`);

        expect(service.searchQuery()).toBe('Bein');
        expect(service.appliedSearchQuery()).toBe('Bein');
    });

    it('syncs the search box from the url when nothing is being typed', () => {
        navigateTo(`${DOWNLOADS_URL}?q=Gamma`);

        expect(service.searchQuery()).toBe('Gamma');
        expect(service.appliedSearchQuery()).toBe('Gamma');
        expect(routeState.currentUrl()).toBe(`${DOWNLOADS_URL}?q=Gamma`);

        navigateTo('/workspace/settings/general');

        expect(service.searchQuery()).toBe('');
        expect(service.appliedSearchQuery()).toBe('');
    });
});
