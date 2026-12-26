import { TranslateModule } from '@ngx-translate/core';
import { EpgArchiveDownloadService } from '@iptvnator/ui/epg';
import { EpgArchiveCopyService } from '@iptvnator/ui/epg';
import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    ActivatedRoute,
    convertToParamMap,
    NavigationEnd,
    Router,
} from '@angular/router';
import {
    FavoritesService,
    XtreamStore,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import { LiveStreamAutoOpenStateService } from './live-stream-auto-open-state.service';
import { eachRowItsLine } from './live-lines.test-fixture';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';
import { provideEmptyLiveTileEpgQueue } from './live-tile-epg.test-fixture';
import { XtreamLiveGuideService } from './xtream-live-guide.service';

const target = { xtream_id: 202, category_id: '7', name: 'Search Channel' };
const alpha = { xtream_id: 201, category_id: '7', name: 'Alpha' };
const zulu = { xtream_id: 203, category_id: '7', name: 'Zulu' };
const other = { xtream_id: 101, category_id: '1', name: 'Other' };
const catalog = [other, target, zulu, alpha];

describe('Xtream live auto-open playback queue', () => {
    let fixture: ComponentFixture<LiveStreamLayoutComponent>;
    let component: LiveStreamLayoutComponent;
    const selectedCategoryId = signal<number | null>(1);
    const selectedItem = signal<XtreamLiveChannelItem | null>(null);
    const categorySearchTerm = signal('');
    const visibleItems = computed(() =>
        catalog.filter(
            (item) =>
                (!selectedCategoryId() ||
                    Number(item.category_id) === selectedCategoryId()) &&
                item.name
                    .toLowerCase()
                    .includes(categorySearchTerm().toLowerCase())
        )
    );
    let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
    let events: Subject<NavigationEnd>;
    const store = {
        getCategoriesBySelectedType: signal([
            { category_id: 1 },
            { category_id: 7 },
        ]),
        getCategoryItemCounts: signal(new Map()),
        epgItems: signal([]),
        currentEpgItem: signal(null),
        selectedTypeContentLoading: signal(false),
        isLoadingEpg: signal(false),
        selectedCategoryId,
        selectedItem,
        categorySearchTerm,
        selectedContentType: signal('live'),
        selectedTypeContentReady: signal(true),
        currentPlaylist: signal({ id: 'playlist-1' }),
        liveStreams: signal(catalog),
        isContentInitialized: signal(true),
        getPaginatedContent: signal(catalog),
        hasMoreContent: signal(false),
        selectItemsFromSelectedCategory: visibleItems,
        setSelectedCategory: jest.fn((id: number) =>
            selectedCategoryId.set(id)
        ),
        setLiveSortMode: jest.fn(),
        // C63 A: the whole account, for the header.
        liveRootContent: jest.fn((): unknown[] => []),
        liveVersionRows: visibleItems,
        liveLines: jest.fn(() => eachRowItsLine()),
        setSelectedItem: jest.fn((item: XtreamLiveChannelItem) =>
            selectedItem.set(item)
        ),
        constructStreamUrl: jest.fn((item: XtreamLiveChannelItem) => {
            selectedItem.set(item);
            return `https://example.test/live/${item.xtream_id}.ts`;
        }),
    };

    const accountFull = {
        holds: jest.fn(),
        confirmStart: jest.fn(),
        askChannelAhead: jest.fn(),
    };

    beforeEach(async () => {
        accountFull.holds.mockReset().mockReturnValue(true);
        accountFull.confirmStart.mockReset().mockResolvedValue(true);
        selectedCategoryId.set(1);
        selectedItem.set(null);
        categorySearchTerm.set('');
        store.constructStreamUrl.mockClear();
        store.setSelectedCategory.mockClear();
        store.currentPlaylist.set({ id: 'playlist-1' });
        store.liveStreams.set(catalog);
        store.isContentInitialized.set(true);
        window.history.replaceState({}, '');
        localStorage.removeItem('xtream-live-channel-sort-mode');
        query = new BehaviorSubject(convertToParamMap({}));
        events = new Subject();
        await TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), LiveStreamLayoutComponent],
            providers: [
                provideEmptyLiveTileEpgQueue(),
                // « Compte plein »: this app reads the account, start at once.
                {
                    provide: AccountFullCheckService,
                    useValue: accountFull,
                },
                {
                    provide: EpgArchiveDownloadService,
                    useValue: { start: jest.fn() },
                },
                {
                    provide: EpgArchiveCopyService,
                    useValue: { copy: jest.fn() },
                },
                { provide: XtreamStore, useValue: store },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            data: {},
                            params: {},
                            queryParamMap: convertToParamMap({}),
                        },
                        queryParamMap: query,
                    },
                },
                { provide: Router, useValue: { events, navigate: jest.fn() } },
                {
                    provide: FavoritesService,
                    useValue: { getFavorites: () => of([]) },
                },
                {
                    provide: XtreamUrlService,
                    useValue: { constructAutoLiveTsUrl: () => undefined },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        isElectron: false,
                        supportsProviderEpg: false,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        resolvedEpgViewMode: signal('timeline'),
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
            ],
        })
            .overrideComponent(LiveStreamLayoutComponent, {
                set: { template: '', imports: [] },
            })
            .compileComponents();
        fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        component.setLiveChannelSortMode('name-asc');
    });

    afterEach(() => {
        fixture.destroy();
        window.history.replaceState({}, '');
        localStorage.removeItem('xtream-live-channel-sort-mode');
    });

    it.each([
        { category: 1, query: 'Other' },
        { category: null, query: '' },
    ])(
        'auto-opens with the destination category queue from $category',
        async ({ category, query: previousQuery }) => {
            selectedCategoryId.set(category);
            categorySearchTerm.set(previousQuery);
            query.next(convertToParamMap({ q: previousQuery }));
            window.history.replaceState(
                { openXtreamLiveItemId: target.xtream_id },
                ''
            );
            events.next(new NavigationEnd(1, '/live', '/live'));
            fixture.detectChanges();

            expect(store.setSelectedCategory).toHaveBeenCalledWith(7);
            expect(component.channelNavigation.remoteChannels()).toEqual([
                alpha,
                target,
                zulu,
            ]);
            component['handleRemoteChannelChange']('down');
            expect(store.constructStreamUrl).toHaveBeenLastCalledWith(zulu);

            // DEFAUT-BARRE-VERSION-SOUS-UN-MOT-LISTE-VIDE (25 Dec 2026): in
            // the full screen's list, with its own word, he picks a channel
            // the word still typed on the left does not find. The list he
            // searched there stays; without a word, the category opens.
            const picked = (item: typeof target) => {
                store.setSelectedCategory.mockClear();
                component.onLiveTileClick(item, [alpha, target, zulu]);
                expect(store.constructStreamUrl).toHaveBeenLastCalledWith(item);
                return store.setSelectedCategory.mock.calls;
            };
            const opened = previousQuery ? [] : [[7]];
            expect(picked(alpha)).toEqual(opened);
            // Nor does a channel handed over, then given up in « Compte
            // plein », leave its category to the next click on it.
            accountFull.holds.mockReturnValue(false);
            accountFull.confirmStart.mockResolvedValue(false);
            window.history.replaceState(
                { openXtreamLiveItemId: target.xtream_id },
                ''
            );
            events.next(new NavigationEnd(2, '/live', '/live'));
            fixture.detectChanges();
            await new Promise<void>((resolve) => setTimeout(resolve));
            expect(accountFull.confirmStart).toHaveBeenCalledTimes(1);
            expect(store.constructStreamUrl).toHaveBeenLastCalledWith(alpha);
            accountFull.holds.mockReturnValue(true);
            expect(picked(target)).toEqual(opened);
        }
    );

    // DEFAUT-VERSION-CHOISIE-ROUVRE-AUTRE-CATEGORIE (25 Dec 2026): from the
    // Accueil too, the version chosen opens in the category of its line.
    it('auto-opens the version chosen among the channels of its line', () => {
        store.liveLines.mockReturnValue(
            eachRowItsLine({
                oneLine: signal(true),
                homeOf: <T>(row: T) =>
                    ((row as unknown) === other ? target : row) as T,
                // It stands at the place of its line, as in the real store.
                linesOf: <T>(rows: readonly T[]) =>
                    rows.map((row) =>
                        (row as unknown) === target ? (other as T) : row
                    ),
            })
        );
        selectedCategoryId.set(null);
        window.history.replaceState(
            { openXtreamLiveItemId: other.xtream_id },
            ''
        );
        events.next(new NavigationEnd(1, '/live', '/live'));
        fixture.detectChanges();

        expect(store.constructStreamUrl).toHaveBeenLastCalledWith(other);
        expect(store.setSelectedCategory.mock.calls).toEqual([[7]]);
        expect(component.channelNavigation.remoteChannels()).toEqual([
            alpha,
            other,
            zulu,
        ]);
        store.liveLines.mockImplementation(() => eachRowItsLine());
    });

    /** The guide opened on a programme (idea 57), told apart from by hand. */
    function guideOpenedOn() {
        return jest.spyOn(
            fixture.debugElement.injector.get(XtreamLiveGuideService),
            'openAt'
        );
    }

    function autoOpenState(): LiveStreamAutoOpenStateService {
        return fixture.debugElement.injector.get(
            LiveStreamAutoOpenStateService
        );
    }

    it('serves a handoff that landed before the layout was mounted', () => {
        // The Xtream shell mounts the live layout after its session bootstrap,
        // so the arrival's NavigationEnd has already fired; the history entry
        // still carries the keys and the constructor read consumes them.
        fixture.destroy();
        window.history.replaceState(
            {
                openXtreamLiveItemId: target.xtream_id,
                openXtreamLivePlaylistId: 'playlist-1',
            },
            ''
        );

        fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        component = fixture.componentInstance;
        const openAt = guideOpenedOn();
        fixture.detectChanges();

        expect(store.constructStreamUrl).toHaveBeenCalledWith(target);
        expect(window.history.state).toEqual({});
        expect(openAt).not.toHaveBeenCalled();
    });

    // Idea 57: « Un clic lance la chaîne si c'est en cours, sinon ouvre
    // l'émission dans le Guide »: the guide is only there over a channel, and
    // the account's first start asks the provider before anything plays.
    it('opens the guide on the programme to come once its channel plays', async () => {
        let answer!: (go: boolean) => void;
        accountFull.holds.mockReturnValue(false);
        accountFull.confirmStart.mockReturnValueOnce(
            new Promise<boolean>((resolve) => (answer = resolve))
        );
        const program = {
            title: 'Koh-Lanta',
            desc: null,
            start: '2026-12-24T19:55:00.000Z',
            stop: '2026-12-24T22:00:00.000Z',
            channel: 'Search Channel',
            category: null,
        };
        const openAt = guideOpenedOn();
        window.history.replaceState(
            {
                openXtreamLiveItemId: target.xtream_id,
                openXtreamLivePlaylistId: 'playlist-1',
                openXtreamLiveProgramme: program,
            },
            ''
        );
        events.next(new NavigationEnd(1, '/live', '/live'));
        fixture.detectChanges();

        expect(openAt).toHaveBeenCalledTimes(1);
        const [hit, isItsChannel] = openAt.mock.calls[0];
        expect(hit).toEqual({
            channelId: '202',
            channelName: 'Search Channel',
            program,
        });
        expect(window.history.state).toEqual({});
        expect(isItsChannel()).toBe(false);
        answer(true);
        await new Promise<void>((resolve) => setTimeout(resolve));
        expect(store.constructStreamUrl).toHaveBeenLastCalledWith(target);
        expect(isItsChannel()).toBe(true);
        // Another channel is asked for: the programme's is no longer awaited.
        component.playLive(zulu);
        expect(isItsChannel()).toBe(false);
    });

    it('keeps waiting while the shared store still serves another playlist', () => {
        // NavigationEnd fires before the route session resets the store, so
        // liveStreams is still the previous playlist's catalog here.
        window.history.replaceState(
            {
                openXtreamLiveItemId: 555,
                openXtreamLivePlaylistId: 'playlist-2',
            },
            ''
        );
        events.next(new NavigationEnd(1, '/live', '/live'));
        fixture.detectChanges();

        expect(store.constructStreamUrl).not.toHaveBeenCalled();
        expect(autoOpenState().pendingItemId()).toBe(555);

        // The session switches to the requested playlist and its catalog
        // lands: the handoff completes and the state keys are consumed.
        const arrived = { xtream_id: 555, category_id: '7', name: 'Arrived' };
        store.currentPlaylist.set({ id: 'playlist-2' });
        store.liveStreams.set([arrived]);
        fixture.detectChanges();

        expect(store.constructStreamUrl).toHaveBeenCalledWith(arrived);
        expect(autoOpenState().pendingItemId()).toBeNull();
        expect(window.history.state).toEqual({});
    });

    it('never plays a colliding id from the previous playlist catalog', () => {
        // Stream ids are provider-local: playlist-1's catalog holds the same
        // numeric id as the channel requested in playlist-2.
        window.history.replaceState(
            {
                openXtreamLiveItemId: target.xtream_id,
                openXtreamLivePlaylistId: 'playlist-2',
            },
            ''
        );
        events.next(new NavigationEnd(1, '/live', '/live'));
        fixture.detectChanges();

        expect(store.constructStreamUrl).not.toHaveBeenCalled();
        expect(autoOpenState().pendingItemId()).toBe(target.xtream_id);
        expect(window.history.state.openXtreamLiveItemId).toBe(
            target.xtream_id
        );

        const theirs = {
            xtream_id: target.xtream_id,
            category_id: '9',
            name: 'Theirs',
        };
        store.currentPlaylist.set({ id: 'playlist-2' });
        store.liveStreams.set([theirs]);
        fixture.detectChanges();

        expect(store.constructStreamUrl).toHaveBeenCalledTimes(1);
        expect(store.constructStreamUrl).toHaveBeenCalledWith(theirs);
    });

    it('gives up only once the requested playlist has loaded its catalog', () => {
        window.history.replaceState(
            {
                openXtreamLiveItemId: 555,
                openXtreamLivePlaylistId: 'playlist-1',
            },
            ''
        );
        store.isContentInitialized.set(false);
        events.next(new NavigationEnd(1, '/live', '/live'));
        fixture.detectChanges();

        expect(autoOpenState().pendingItemId()).toBe(555);

        store.isContentInitialized.set(true);
        fixture.detectChanges();

        expect(autoOpenState().pendingItemId()).toBeNull();
        expect(store.constructStreamUrl).not.toHaveBeenCalled();
    });

    it('keeps the actual displayed cross-category list for an explicit All Items click', () => {
        selectedCategoryId.set(null);
        component.onLiveRootItemClick(target);
        expect(component.channelNavigation.remoteChannels()).toEqual(catalog);
    });
});
