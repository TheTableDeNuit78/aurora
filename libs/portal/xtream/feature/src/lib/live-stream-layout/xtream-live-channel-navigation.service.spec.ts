import {
    Component,
    computed,
    createEnvironmentInjector,
    EnvironmentInjector,
    inject,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    ActivatedRoute,
    convertToParamMap,
    NavigationStart,
    Router,
    provideRouter,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
    CATALOG_LIST_SEARCH,
    LiveLayoutSidebarStateService,
} from '@iptvnator/portal/shared/util';
import { foldSearchText } from '@iptvnator/shared/interfaces';
import {
    liveChannelKey,
    liveLines as linesOfChannels,
    type XtreamLiveLines,
    XtreamHiddenTitlesService,
    XtreamLiveVersionsService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { SettingsStore } from '@iptvnator/services';
import { BehaviorSubject, Subject } from 'rxjs';
import { eachRowItsLine } from './live-lines.test-fixture';
import { XtreamLiveChannelNavigationService } from './xtream-live-channel-navigation.service';

const first = { xtream_id: 1, category_id: '10', title: 'Zulu' };
const second = { xtream_id: 2, category_id: '10', title: 'Alpha' };
const other = { xtream_id: 3, category_id: '20', title: 'Other' };
const turkish = { xtream_id: 4, category_id: '10', title: 'İnşaat TV' };

@Component({
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    providers: [XtreamLiveChannelNavigationService],
})
class NavigationHostComponent {
    readonly navigation = inject(XtreamLiveChannelNavigationService);
}

describe('XtreamLiveChannelNavigationService', () => {
    const currentPlaylist = signal({ id: 'source-1' });
    const selectedContentType = signal('live');
    const selectedCategoryId = signal<number | null>(10);
    const categorySearchTerm = signal('');
    const liveStreams = signal([first, second, other]);
    const categories = signal<
        { category_id: number; hidden: boolean; category_name?: string }[]
    >([
        { category_id: 10, hidden: false },
        { category_id: 20, hidden: false },
    ]);
    const selectedChannels = computed(() =>
        liveStreams().filter(
            (item) =>
                (!selectedCategoryId() ||
                    Number(item.category_id) === selectedCategoryId()) &&
                // Mirrors the real store's withSelection filter, which
                // folds the term (issue #609).
                foldSearchText(item.title).includes(
                    foldSearchText(categorySearchTerm())
                )
        )
    );
    const liveLines = signal(eachRowItsLine());
    const versionRows = signal<(typeof first)[] | null>(null);
    const store = {
        currentPlaylist,
        selectedContentType,
        selectedCategoryId,
        categorySearchTerm,
        liveStreams,
        getCategoriesBySelectedType: categories,
        selectItemsFromSelectedCategory: selectedChannels,
        liveVersionRows: () => versionRows() ?? selectedChannels(),
        liveLines,
        setSelectedCategory: jest.fn((id: number) =>
            selectedCategoryId.set(id)
        ),
        setCategorySearchTerm: jest.fn((term: string) =>
            categorySearchTerm.set(term)
        ),
        constructStreamUrl: jest.fn(),
        setSelectedItem: jest.fn(),
    };
    let service: XtreamLiveChannelNavigationService;
    let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
    let events: Subject<NavigationStart>;
    let route: {
        snapshot: {
            params: Record<string, string>;
            queryParamMap: ReturnType<typeof convertToParamMap>;
        };
        queryParamMap: unknown;
    };
    const navigate = jest.fn();
    const sidebar = { setState: jest.fn(), expand: jest.fn() };
    const showLiveSectionTitles = signal(false);

    beforeEach(() => {
        showLiveSectionTitles.set(false);
        liveLines.set(eachRowItsLine());
        versionRows.set(null);
        currentPlaylist.set({ id: 'source-1' });
        selectedContentType.set('live');
        selectedCategoryId.set(10);
        categorySearchTerm.set('');
        liveStreams.set([first, second, other]);
        categories.set([
            { category_id: 10, hidden: false },
            { category_id: 20, hidden: false },
        ]);
        query = new BehaviorSubject(convertToParamMap({}));
        events = new Subject();
        route = {
            snapshot: { params: {}, queryParamMap: convertToParamMap({}) },
            queryParamMap: query.asObservable(),
        };
        jest.clearAllMocks();
        navigate.mockImplementation(() => {
            events.next(new NavigationStart(1, '/live'));
            query.next(convertToParamMap({}));
            return Promise.resolve(true);
        });
        TestBed.configureTestingModule({
            providers: [
                XtreamLiveChannelNavigationService,
                { provide: XtreamStore, useValue: store },
                { provide: ActivatedRoute, useValue: route },
                { provide: Router, useValue: { events, navigate } },
                { provide: LiveLayoutSidebarStateService, useValue: sidebar },
                {
                    provide: SettingsStore,
                    useValue: { showLiveSectionTitles },
                },
            ],
        });
        service = TestBed.inject(XtreamLiveChannelNavigationService);
        TestBed.flushEffects();
    });

    // Idea 7, C104 A + B (Hugo, 22 Nov 2026 at 14:56): the list writes
    // « NO EVENT STREAMING… » without its « - », and no section title
    // (« ##### SPORT ##### », nothing to play) is a channel to zap to.
    it('sorts A-Z by the name the row writes, frames off', () => {
        const noEvent = {
            xtream_id: 6,
            category_id: '10',
            title: '- NO EVENT STREAMING - | 8K',
        };
        liveStreams.set([first, second, noEvent]);
        service.sortMode.set('name-asc');
        expect(service.displayedChannels()).toEqual([second, noEvent, first]);
    });

    // DEFAUT-SUIVANTE-TOMBE-SUR-FAUX-TITRE (seen on 25 Dec 2026 at 19:47):
    // shown in the list, « ##### FRANCE REGIONAL ##### » was the channel ⏭
    // went to; nothing played, and the full screen closed.
    it('opens from the History without the section titles, unless shown, and never zaps to one', () => {
        const sport = {
            xtream_id: 7,
            category_id: '10',
            title: '##### SPORT #####',
            epg_channel_id: '',
        };
        const event = {
            xtream_id: 8,
            category_id: '10',
            title: '##### LIVE EVENT #####',
            epg_channel_id: 'event.fr',
        };
        liveStreams.set([sport, first, event, second, other]);
        service.sortMode.set('name-asc');
        expect(service.channelsForAutoOpen(first)).toEqual([
            second,
            event,
            first,
        ]);

        showLiveSectionTitles.set(true);
        expect(service.channelsForAutoOpen(first)).toEqual([
            second,
            event,
            sport,
            first,
        ]);

        expect(service.displayedChannels()).toContain(sport);
        service.capture(event);
        expect(service.remoteChannels()).toEqual([second, event, first]);
        // Chosen by hand, it keeps its place until ⏭ leaves it.
        service.capture(sport);
        expect(service.remoteChannels()).toEqual([second, event, sport, first]);
        service.capture(first, undefined, 'preserve');
        expect(service.remoteChannels()).toEqual([second, event, first]);
    });

    it('skips a channel he hid, the one that plays keeping its place until ⏭ leaves it (C704 A)', () => {
        const hd = { xtream_id: 11, category_id: '10', title: 'FR - TF1 HD' };
        const fhd = { xtream_id: 12, category_id: '10', title: 'FR - TF1 FHD' };
        const hiding = TestBed.inject(XtreamHiddenTitlesService);
        liveStreams.set([first, hd, fhd, second, other]);
        service.capture(hd);
        const tf1 = hiding.hide('live', 'FR - TF1 FHD');
        try {
            // It plays on: ⏮ ⏭ go from it to its neighbours, never to its
            // other version, and no list has it to be shown in.
            expect(service.remoteChannels()).toEqual([first, hd, second]);
            selectedCategoryId.set(20);
            expect(service.canReveal()).toBe(false);
            service.capture(second, undefined, 'preserve');
            expect(service.remoteChannels()).toEqual([first, second]);
            expect(service.canReveal()).toBe(true);

            // Opened from the History, it is there; from another, it is not.
            expect(service.channelsForAutoOpen(hd)).toEqual([
                first,
                hd,
                second,
            ]);
            expect(service.channelsForAutoOpen(first)).toEqual([first, second]);
        } finally {
            hiding.unhide(tf1 as NonNullable<typeof tf1>);
        }
        expect(service.remoteChannels()).toEqual([first, hd, fhd, second]);
    });

    it('lists the dotted capital İ for a lower-case route query, like the sidebar (issue #609)', () => {
        // The rendered sidebar and this playback-order source must agree on
        // what the query matches, or capture() records a queue that does not
        // contain the row the user just clicked.
        liveStreams.set([first, second, other, turkish]);

        query.next(convertToParamMap({ q: 'inş' }));
        expect(service.displayedChannels()).toEqual([turkish]);

        query.next(convertToParamMap({ q: 'İNŞ' }));
        expect(service.displayedChannels()).toEqual([turkish]);
    });

    // Idea 44: one line per channel. The 4K has no line of its own, a search
    // finds it all the same; the zapping goes from line to line.
    it('searches through every version, and zaps by the lines', () => {
        const fourK = { xtream_id: 5, category_id: '10', title: 'Zulu 4K' };
        const linesOf = jest.fn((rows: readonly unknown[]) => rows);
        liveLines.set(
            eachRowItsLine({
                oneLine: signal(true),
                linesOf: linesOf as unknown as XtreamLiveLines['linesOf'],
            })
        );
        versionRows.set([first, fourK, second]);
        expect(service.displayedChannels()).toEqual([first, second]);

        query.next(convertToParamMap({ q: 'zulu 4k' }));
        expect(service.displayedChannels()).toEqual([fourK]);
        expect(linesOf).toHaveBeenLastCalledWith([fourK], { searched: true });

        expect(service.channelsForAutoOpen(first)).toEqual([first, second]);
        expect(linesOf).toHaveBeenLastCalledWith([first, second], {
            open: first.xtream_id,
        });

        // By name, a line stands at its first version's place, as its tile:
        // « Sport » before « Sport 1 », though it shows « Sport FHD ».
        const [fhd, plain, one] = ['Sport FHD', 'Sport', 'Sport 1'].map(
            (title, index) => ({
                xtream_id: 20 + index,
                category_id: '10',
                title,
            })
        );
        liveLines.set(
            eachRowItsLine({
                oneLine: signal(true),
                linesOf: <T>(rows: readonly T[]) =>
                    rows
                        .filter((row) => (row as unknown) !== fhd)
                        .map((row) =>
                            (row as unknown) === plain ? (fhd as T) : row
                        ),
            })
        );
        query.next(convertToParamMap({}));
        liveStreams.set([fhd, one]);
        versionRows.set([fhd, one, plain]);
        service.sortMode.set('name-asc');
        expect(service.displayedChannels()).toEqual([fhd, one]);
        service.sortMode.set('name-desc');
        expect(service.displayedChannels()).toEqual([one, fhd]);

        // In the provider's order too, though the version it shows is filed
        // with the 4K ones, which go last in « Tout ».
        categories.set([
            { category_id: 10, hidden: false, category_name: '|EU| FRANCE' },
            { category_id: 20, hidden: false, category_name: '|EU| FRANCE 4K' },
        ]);
        const chosen = { xtream_id: 23, category_id: '20', title: 'Sport 4K' };
        selectedCategoryId.set(null);
        liveStreams.set([chosen, one]);
        service.sortMode.set('server');
        expect(service.displayedChannels()).toEqual([chosen, one]);
    });

    // DEFAUT-RECHERCHE-QUALITE-VERSION-CHOISIE (Hugo, 24 Dec 2026 at 22:49):
    // the FHD chosen under « sport 4k » left ⏮ ⏭ alone with it.
    it('keeps the neighbours of a line whose version was chosen under a search', () => {
        const [fourK, kids, fhd] = [
            'Sport 4K',
            'Sport 4K Kids',
            'Sport FHD',
        ].map((title, index) => ({
            xtream_id: 30 + index,
            category_id: '10',
            title,
        }));
        const versions = TestBed.inject(XtreamLiveVersionsService);
        const wishes = {
            open: fhd.xtream_id,
            chosen: new Map([[liveChannelKey(fhd), fhd]]),
            starred: new Set<number>(),
        };
        liveStreams.set([fourK, kids, fhd]);
        liveLines.set(
            eachRowItsLine({
                oneLine: signal(true),
                linesOf: ((rows: readonly (typeof fhd)[]) =>
                    linesOfChannels(
                        rows,
                        wishes,
                        versions.picked()
                    )) as unknown as XtreamLiveLines['linesOf'],
            })
        );
        query.next(convertToParamMap({ q: 'sport 4k' }));
        expect(service.displayedChannels()).toEqual([fourK, kids]);

        versions.choose(fhd);
        service.capture(fhd);
        expect(service.remoteChannels()).toEqual([fhd, kids]);
        localStorage.removeItem('aurora-live-versions');

        // DEFAUT-VERSION-SOUS-UN-MOT-LISTE-VIDE (25 Dec 2026): from « Tout »,
        // the HD picked on the 4K « 4k » found, both filed apart. The 4K was
        // the version chosen: its line is at home with the HD.
        const [hd, hevc, uhd] = [
            ['Sport HD', '10'],
            ['Sport 4K HEVC', '30'],
            ['Sport 4K', '20'],
        ].map(([title, category_id], index) => ({
            xtream_id: 40 + index,
            category_id,
            title,
        }));
        const own = <T>(rows: readonly unknown[]) => rows as readonly T[];
        let chosen = uhd;
        liveLines.set(
            eachRowItsLine({
                oneLine: signal(true),
                rowsOf: <T>() => own<T>([hd, hevc, uhd]),
                homeOf: <T>(row: T) =>
                    ((row as unknown) === chosen ? hd : row) as T,
            })
        );
        selectedCategoryId.set(null);
        const opens = (q: string, line = uhd, version = line) => {
            query.next(convertToParamMap({ q }));
            return service.categoryToOpen(line, version);
        };
        expect(opens('4k', uhd, hd)).toBe(20);
        // Words that find the channel in its line's category too, and none.
        expect(opens('sport', uhd, other)).toBe(10);
        expect(opens('', uhd, hd)).toBe(10);
        // The 4K itself, clicked: it shows there, chosen.
        expect(opens('4k')).toBe(10);
        // It finds none of the channel's versions, picked in the bar or in
        // the full screen's list: the list he searched stays
        // (DEFAUT-BARRE-VERSION-SOUS-UN-MOT-LISTE-VIDE).
        expect(opens('cinema', uhd, hd)).toBeNull();
        // The HD chosen since, back in « Tout », « 4k » still typed.
        chosen = hd;
        expect(opens('4k', hd)).toBe(30);
    });

    // The lock of the cause (3R-FILTRES-PLI-LENTEUR-F5): the zapping reads
    // the names once too, not at each letter typed in the list beside it.
    it('reads each channel once, however many letters are typed', () => {
        let reads = 0;
        const counted = (xtream_id: number, title: string) => ({
            xtream_id,
            category_id: '10',
            get title() {
                reads += 1;
                return title;
            },
        });
        liveStreams.set([counted(1, 'Zulu'), counted(2, 'Alpha')]);
        service.sortMode.set('name-asc');
        const type = (q: string) => {
            query.next(convertToParamMap({ q }));
            return service.displayedChannels().map((item) => item.xtream_id);
        };

        expect(type('l')).toEqual([2, 1]);
        const afterFirstLetter = reads;
        expect(afterFirstLetter).toBeGreaterThan(0);

        expect(type('lp')).toEqual([2]);
        expect(type('lph')).toEqual([2]);
        expect(reads).toBe(afterFirstLetter);
    });

    // 5-DIRECT-MOT-EFFACE-ATTEND-F3: the shell writes the address 0.3 s
    // after the last letter.
    describe('with the field of the shell', () => {
        const typed = signal('');
        const input = jest.fn((value: string) => typed.set(value));

        beforeEach(() => {
            typed.set('');
            service = createEnvironmentInjector(
                [
                    {
                        provide: CATALOG_LIST_SEARCH,
                        useValue: { query: typed, input },
                    },
                    XtreamLiveChannelNavigationService,
                ],
                TestBed.inject(EnvironmentInjector)
            ).get(XtreamLiveChannelNavigationService);
        });

        it('follows the word typed, erased or replaced before the address has it', () => {
            query.next(convertToParamMap({ q: 'zulu' }));
            typed.set('alpha ');
            expect(service.displayedChannels()).toEqual([second]);

            typed.set('');
            expect(service.displayedChannels()).toEqual([first, second]);
        });

        it('shows the playing channel again before the address has the word', async () => {
            service.capture(first);
            typed.set('alpha');
            expect(service.canReveal()).toBe(true);

            await service.reveal();
            expect(typed()).toBe('');
            expect(navigate).not.toHaveBeenCalled();
            expect(service.revealRequest()?.channelId).toBe(first.xtream_id);
        });
    });

    it('captures the displayed sort and keeps it after category, search, and sort changes', () => {
        service.sortMode.set('name-asc');
        service.capture(first);
        selectedCategoryId.set(20);
        service.sortMode.set('name-desc');
        query.next(convertToParamMap({ q: 'Other' }));
        expect(service.remoteChannels()).toEqual([second, first]);
        service.capture(second, service.displayedChannels(), 'preserve');
        expect(service.remoteChannels()).toEqual([second, first]);
        service.capture(second);
        expect(service.remoteChannels()).toEqual([second, first]);
    });

    it("zaps in the list's order, the platforms' channels last in « Tout » (C84 A)", () => {
        selectedCategoryId.set(null);
        categories.set([
            { category_id: 10, hidden: false, category_name: '|FR| GENERAL' },
            { category_id: 20, hidden: false, category_name: '|UK| NETFLIX' },
        ]);
        const netflix = { xtream_id: 5, category_id: '20', title: 'Action' };
        liveStreams.set([first, second, netflix]);
        service.sortMode.set('name-asc');

        expect(service.displayedChannels()).toEqual([second, first, netflix]);
        service.capture(first);
        expect(service.remoteChannels()).toEqual([second, first, netflix]);
    });

    it('captures fullscreen filtered rows and replaces the queue on a new explicit selection', () => {
        service.capture(first, [first]);
        expect(service.remoteChannels()).toEqual([first]);
        service.capture(other, [other, second]);
        expect(service.remoteChannels()).toEqual([other, second]);
    });

    // The lock of the cause (5-DIRECT-TABLE-DES-CHAINES-REFAITE-F3).
    it('indexes the account once, however many channels are played', () => {
        let reads = 0;
        const elsewhere = {
            category_id: '20',
            title: 'Elsewhere',
            get xtream_id() {
                reads += 1;
                return 9;
            },
        };
        liveStreams.set([first, second, elsewhere]);
        service.capture(first, [first]);
        expect(service.remoteChannels()).toEqual([first]);
        const afterFirstChannel = reads;
        expect(afterFirstChannel).toBeGreaterThan(0);

        service.capture(second, [first, second]);
        expect(service.remoteChannels()).toEqual([first, second]);
        expect(reads).toBe(afterFirstChannel);
    });

    it('drops hidden and removed channels without adopting the browsed list', () => {
        selectedCategoryId.set(null);
        service.capture(first);
        categories.set([
            { category_id: 10, hidden: false },
            { category_id: 20, hidden: true },
        ]);
        expect(service.remoteChannels()).toEqual([first, second]);
        liveStreams.set([second, other]);
        expect(service.remoteChannels()).toEqual([second]);
        expect(service.canReveal()).toBe(false);
    });

    it('resolves the queued category copy when another category has the same stream', () => {
        const copy = {
            ...second,
            category_id: '20',
            epg_channel_id: 'synthetic.other',
        };
        const queued = { ...second, epg_channel_id: 'synthetic.queued' };
        liveStreams.set([first, queued, copy]);
        service.capture(first, [first, queued]);
        const refreshed = {
            ...queued,
            category_id: '010',
            epg_channel_id: 'synthetic.updated',
        };
        liveStreams.set([first, refreshed, copy]);
        expect(service.remoteChannels()).toEqual([first, refreshed]);
        liveStreams.set([first, copy]);
        expect(service.remoteChannels()).toEqual([first]);
    });

    it('invalidates a queue when its source changes, and keeps it through Films, unread there', () => {
        service.capture(first);
        currentPlaylist.set({ id: 'source-2' });
        expect(service.remoteChannels()).toEqual([]);
        TestBed.flushEffects();
        currentPlaylist.set({ id: 'source-1' });
        expect(service.remoteChannels()).toEqual([]);
        service.capture(first);
        const queue = service.remoteChannels();
        expect(queue).toContain(first);
        const films = () => {
            selectedContentType.set('vod');
            TestBed.flushEffects();
            expect(service.remoteChannels()).toEqual([]);
            expect(service.activeItem()).toBeNull();
        };
        films();
        selectedContentType.set('live');
        TestBed.flushEffects();
        expect(service.remoteChannels()).toEqual(queue);
        expect(service.activeItem()).toBe(first);

        // Another account chosen from Films: its own channels, its own queue.
        films();
        currentPlaylist.set({ id: 'source-2' });
        selectedContentType.set('live');
        TestBed.flushEffects();
        currentPlaylist.set({ id: 'source-1' });
        expect(service.remoteChannels()).toEqual([]);
        expect(service.activeItem()).toBeNull();
    });

    it('captures a new queue when the confirmed channel is a different category copy', () => {
        const copy = { ...first, category_id: '20' };
        liveStreams.set([first, second, copy, other]);
        service.capture(first, [first, second]);
        expect(service.remoteChannels()).toEqual([first, second]);

        service.capture(copy, [first, copy, other]);
        expect(service.remoteChannels()).toEqual([copy, other]);
    });

    it('shows reveal only when the playing channel is absent from the actual filtered list', () => {
        service.capture(first);
        expect(service.canReveal()).toBe(false);
        query.next(convertToParamMap({ q: 'Alpha' }));
        expect(service.canReveal()).toBe(true);
        categories.set([{ category_id: 10, hidden: true }]);
        expect(service.canReveal()).toBe(false);
    });

    it('reveals the playing category copy when the browsed copy shares its ID', async () => {
        const copy = { ...first, category_id: '20' };
        liveStreams.set([first, second, copy, other]);
        selectedCategoryId.set(10);
        service.capture(copy, [copy, other]);
        expect(service.canReveal()).toBe(true);
        await service.reveal();
        expect(selectedCategoryId()).toBe(20);
        expect(service.revealRequest()).toMatchObject({
            channelId: first.xtream_id,
            categoryId: 20,
        });

        // The version chosen in the menu, filed elsewhere: its line's
        // (DEFAUT-VERSION-CHOISIE-ROUVRE-AUTRE-CATEGORIE, 25 Dec 2026).
        liveLines.set(
            eachRowItsLine({
                homeOf: <T>(row: T) =>
                    ((row as unknown) === copy ? first : row) as T,
            })
        );
        selectedCategoryId.set(30);
        await service.reveal();
        expect(selectedCategoryId()).toBe(10);
        expect(service.revealRequest()).toMatchObject({
            channelId: copy.xtream_id,
            categoryId: 10,
        });
    });

    it.each([false, true])(
        'reveals from a category route=%s without touching playback or queue',
        async (categoryRoute) => {
            service.capture(first);
            selectedCategoryId.set(20);
            categorySearchTerm.set('Other');
            query.next(convertToParamMap({ q: 'Other' }));
            if (categoryRoute) route.snapshot.params = { categoryId: '20' };
            await service.reveal();
            expect(navigate).toHaveBeenCalledWith(
                categoryRoute ? ['../', 10] : [],
                {
                    relativeTo: route,
                    queryParams: { q: null },
                    queryParamsHandling: 'merge',
                }
            );
            expect(selectedCategoryId()).toBe(10);
            expect(categorySearchTerm()).toBe('');
            expect(sidebar.expand).toHaveBeenCalledWith('portal');
            expect(service.revealRequest()).toEqual(
                expect.objectContaining({ channelId: 1 })
            );
            expect(service.remoteChannels()).toEqual([first, second]);
            expect(store.constructStreamUrl).not.toHaveBeenCalled();
            expect(store.setSelectedItem).not.toHaveBeenCalled();
        }
    );

    it.each(['live', 'live/20', 'live-without-query'])(
        'keeps the live host mounted and synchronizes real %s navigation',
        async (path) => {
            TestBed.resetTestingModule();
            TestBed.configureTestingModule({
                providers: [
                    provideRouter([
                        {
                            path: 'workspace/xtreams/:id',
                            children: [
                                {
                                    path: 'live',
                                    component: NavigationHostComponent,
                                },
                                {
                                    path: 'live/:categoryId',
                                    component: NavigationHostComponent,
                                },
                            ],
                        },
                    ]),
                    { provide: XtreamStore, useValue: store },
                    {
                        provide: LiveLayoutSidebarStateService,
                        useValue: sidebar,
                    },
                ],
            });
            selectedCategoryId.set(20);
            const harness = await RouterTestingHarness.create();
            const host = await harness.navigateByUrl(
                `/workspace/xtreams/source-1/${path === 'live-without-query' ? 'live' : `${path}?q=Other`}`,
                NavigationHostComponent
            );
            host.navigation.capture(first, [first, second]);
            await host.navigation.reveal();
            harness.detectChanges();
            expect(TestBed.inject(Router).url).toBe(
                `/workspace/xtreams/source-1/${path !== 'live/20' ? 'live' : 'live/10'}`
            );
            expect(harness.routeDebugElement?.componentInstance).toBe(host);
            expect(selectedCategoryId()).toBe(10);
            expect(host.navigation.revealRequest()?.channelId).toBe(
                first.xtream_id
            );
            expect(host.navigation.remoteChannels()).toEqual([first, second]);
        }
    );

    it.each([
        'playback',
        'source',
        'category',
        'navigation',
        'hidden',
        'cancelled',
    ])('ignores a stale reveal after %s changes', async (change) => {
        route.snapshot.params = { categoryId: '20' };
        service.capture(first);
        selectedCategoryId.set(20);
        let finish!: (value: boolean) => void;
        navigate.mockImplementation(() => {
            events.next(new NavigationStart(1, '/live'));
            return new Promise<boolean>((resolve) => {
                finish = resolve;
            });
        });
        const reveal = service.reveal();
        if (change === 'playback') service.capture(other);
        if (change === 'source') currentPlaylist.set({ id: 'source-2' });
        if (change === 'category') selectedCategoryId.set(30);
        if (change === 'navigation')
            events.next(new NavigationStart(2, '/elsewhere'));
        if (change === 'hidden')
            categories.set([{ category_id: 10, hidden: true }]);
        finish(change !== 'cancelled');
        await reveal;
        expect(store.setSelectedCategory).not.toHaveBeenCalled();
        expect(sidebar.setState).not.toHaveBeenCalled();
        expect(sidebar.expand).not.toHaveBeenCalled();
        expect(service.revealRequest()).toBeNull();
    });
});
