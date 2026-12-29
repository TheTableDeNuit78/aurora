import {
    EpgPreferencesService,
    EpgSourceSettingsService,
} from '@iptvnator/services';
import {
    CdkFixedSizeVirtualScroll,
    CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, of, Subject } from 'rxjs';
import {
    FavoriteItem,
    EpgQueueService,
    FavoritesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { ChannelListItemComponent } from '@iptvnator/ui/components';
import { eachRowItsLine } from '../live-stream-layout/live-lines.test-fixture';
import { XtreamSeenQualityService } from '../live-stream-layout/xtream-seen-quality.service';
import { PortalChannelsListComponent } from './portal-channels-list.component';
import { XtreamFavoriteMarksService } from './xtream-favorite-marks.service';
import { EpgRefreshCoordinator } from './epg-refresh-coordinator.service';

const translated = (key: string) =>
    key === 'CHANNELS.LOADING' ? 'Loading channels...' : key;

function buildEpgItem(
    params: Record<'id' | 'title' | 'start' | 'stop', string> &
        Record<'startTimestamp' | 'stopTimestamp', number>
) {
    return {
        id: params.id,
        epg_id: `epg-${params.id}`,
        title: params.title,
        description: `${params.title} description`,
        lang: 'en',
        start: params.start,
        end: params.stop,
        stop: params.stop,
        channel_id: 'channel-1',
        start_timestamp: String(params.startTimestamp),
        stop_timestamp: String(params.stopTimestamp),
    };
}

const demoPlaylist = {
    id: 'playlist-1',
    password: 'secret',
    serverUrl: 'http://demo.example',
    username: 'demo',
};

describe('PortalChannelsListComponent', () => {
    const testWindow = window as unknown as { electron?: unknown };
    const originalElectron = testWindow.electron;
    let fixture: ComponentFixture<PortalChannelsListComponent>;
    const selectedChannels = signal<unknown[]>([]);
    const selectedItem = signal<unknown>(null);
    const epgItems = signal<unknown[]>([]);
    const selectedTypeContentLoading = signal(true);
    const selectedContentType = signal('live');
    const currentPlaylist = signal<unknown>(null);
    const selectedCategoryId = signal<number | null>(1);
    const liveCategories = signal<unknown[]>([]);
    const storeSignals = {
        selectItemsFromSelectedCategory: selectedChannels,
        liveVersionRows: selectedChannels,
        liveRowsBeforeSearch: selectedChannels,
        liveLines: () => eachRowItsLine(),
        getCategoriesBySelectedType: liveCategories,
        selectedItem,
        epgItems,
        selectedTypeContentLoading,
        selectedContentType,
        currentPlaylist,
        selectedCategoryId,
        setSelectedCategory: jest.fn(),
        toggleFavorite: jest.fn().mockResolvedValue(true),
    };
    const epgResults$ = new Subject<{ streamId: number; items: unknown[] }>();
    const favoritesService = {
        getFavorites: jest.fn().mockReturnValue(of([] as FavoriteItem[])),
    };
    const epgQueueService = {
        epgResult$: epgResults$,
        enterAccount: jest.fn(),
        getCached: jest.fn().mockReturnValue(null),
        recall: jest.fn().mockReturnValue(null),
        showFromThisPc: jest.fn().mockResolvedValue(new Map()),
        awaitsProvider: () => false,
        enqueue: jest.fn().mockResolvedValue(undefined),
        invalidate: jest.fn(),
    };
    let providerEpgAvailable = true;

    // jsdom has no Element.scrollTo, and the list places itself as it is born.
    beforeAll(() => {
        HTMLElement.prototype.scrollTo = function (
            this: HTMLElement,
            options: ScrollToOptions
        ) {
            this.scrollTop = options.top ?? 0;
        } as HTMLElement['scrollTo'];
    });

    beforeEach(async () => {
        providerEpgAvailable = true;
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: { platform: 'darwin' },
        });
        storeSignals.setSelectedCategory.mockClear();
        storeSignals.toggleFavorite.mockClear();
        selectedChannels.set([]);
        selectedItem.set(null);
        epgItems.set([]);
        selectedTypeContentLoading.set(true);
        selectedContentType.set('live');
        currentPlaylist.set(null);
        selectedCategoryId.set(1);
        liveCategories.set([]);
        favoritesService.getFavorites.mockReturnValue(of([] as FavoriteItem[]));
        epgQueueService.getCached.mockReturnValue(null);
        epgQueueService.enqueue.mockClear();
        epgQueueService.invalidate.mockClear();

        await TestBed.configureTestingModule({
            imports: [PortalChannelsListComponent, NoopAnimationsModule],
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        instant: translated,
                        get: (key: string) => of(translated(key)),
                        stream: (key: string) => of(translated(key)),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: storeSignals,
                },
                {
                    provide: FavoritesService,
                    useValue: favoritesService,
                },
                {
                    provide: EpgQueueService,
                    useValue: epgQueueService,
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        get supportsProviderEpg() {
                            return providerEpgAvailable;
                        },
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            params: {},
                        },
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(PortalChannelsListComponent);
    });

    afterEach(() => {
        jest.useRealTimers();
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: originalElectron,
        });
    });

    it('clears visible cached XMLTV previews and re-enqueues after a source changes', () => {
        const component = fixture.componentInstance;
        component.epgPrograms.set(50, { title: 'Removed programme' } as never);
        component.currentProgramsProgress.set(50, 20);
        TestBed.inject(EpgSourceSettingsService).changed$.next();
        expect(component.epgPrograms.size).toBe(0);
        expect(component.currentProgramsProgress.size).toBe(0);
    });

    it('asks again for its rows when a source’s programmes are in, the previews shown kept', () => {
        const component = fixture.componentInstance;
        component.epgPrograms.set(50, { title: 'On air' } as never);
        const ask = jest.spyOn(
            component as unknown as { loadEpgForVisibleChannels: () => void },
            'loadEpgForVisibleChannels'
        );

        TestBed.inject(EpgSourceSettingsService).imported$.next(
            'https://example.com/guide.xml'
        );

        expect(ask).toHaveBeenCalledTimes(1);
        expect(component.epgPrograms.size).toBe(1);
    });

    it('renders a loading placeholder instead of the empty state while xtream live content is still loading', () => {
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.channels-loading-state')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('.empty-search-state')
        ).toBeNull();
    });

    it('renders the empty state once loading has finished and the selected category has no channels', () => {
        selectedTypeContentLoading.set(false);

        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.channels-loading-state')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.empty-search-state')
        ).not.toBeNull();
    });

    it("keeps the platforms' channels last in either name sort, as the grid does (C84 A)", () => {
        liveCategories.set([
            { category_id: '1', category_name: '|FR| GENERAL' },
            { category_id: '2', category_name: '|EU| DISNEY+ PPV' },
        ]);
        const rows = [
            { title: 'TF1', category_id: '1', xtream_id: 1 },
            { title: 'DISNEY+ 1', category_id: '2', xtream_id: 2 },
            { title: 'arte', category_id: '1', xtream_id: 3 },
        ];
        selectedChannels.set(rows);
        const titles = () =>
            fixture.componentInstance
                .sortedChannels()
                .map((channel) => channel.title);

        fixture.componentRef.setInput('sortMode', 'name-asc');
        expect(titles()).toEqual(['arte', 'TF1', 'DISNEY+ 1']);
        fixture.componentRef.setInput('sortMode', 'name-desc');
        expect(titles()).toEqual(['TF1', 'arte', 'DISNEY+ 1']);

        // The fullscreen copy hands in the same store list: same order.
        fixture.componentRef.setInput('channelsOverride', rows);
        expect(titles()).toEqual(['TF1', 'arte', 'DISNEY+ 1']);
    });

    // Idea 7, C104 A (Hugo, 22 Nov 2026 at 14:56: « cadres sup »).
    it('sorts A-Z by the name the row writes, frames off', () => {
        selectedChannels.set([
            {
                title: '- NO EVENT STREAMING - | 8K',
                category_id: '1',
                xtream_id: 1,
            },
            { title: 'Zulu', category_id: '1', xtream_id: 2 },
            { title: '##### LIVE EVENT #####', category_id: '1', xtream_id: 3 },
            { title: 'arte', category_id: '1', xtream_id: 4 },
        ]);
        fixture.componentRef.setInput('sortMode', 'name-asc');
        expect(
            fixture.componentInstance
                .sortedChannels()
                .map((channel) => channel.xtream_id)
        ).toEqual([4, 3, 1, 2]);
    });

    it('receives guide results after hydration and ignores them while disabled', async () => {
        const preferences = TestBed.inject(EpgPreferencesService);
        const registerRefresh = jest.spyOn(
            TestBed.inject(EpgRefreshCoordinator),
            'register'
        );
        preferences.beginLoad();
        selectedTypeContentLoading.set(false);
        selectedChannels.set([{ title: 'Synthetic channel', xtream_id: 50 }]);
        currentPlaylist.set({
            id: 'synthetic-playlist',
            serverUrl: 'https://example.test',
            username: 'fixture-user',
            password: 'fixture-password',
        });
        fixture.detectChanges();
        const component = fixture.componentInstance;
        const result = {
            streamId: 50,
            items: [
                buildEpgItem({
                    id: 'synthetic-programme',
                    title: 'Synthetic programme',
                    start: new Date(Date.now() - 60_000).toISOString(),
                    stop: new Date(Date.now() + 60_000).toISOString(),
                    startTimestamp: Math.floor((Date.now() - 60_000) / 1000),
                    stopTimestamp: Math.floor((Date.now() + 60_000) / 1000),
                }),
            ],
        };

        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
        await preferences.apply(true);
        epgResults$.next(result);
        expect(component.epgPrograms.get(50)?.title).toBe(
            'Synthetic programme'
        );
        expect(registerRefresh).toHaveBeenCalledTimes(1);
        await preferences.apply(false);
        epgQueueService.enqueue.mockClear();
        epgResults$.next(result);
        expect(component.epgPrograms.size).toBe(0);
        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
        await preferences.apply(true);
        epgResults$.next(result);
        expect(component.epgPrograms.get(50)?.title).toBe(
            'Synthetic programme'
        );
    });

    it('selects the current preview program by timestamps, preserves them, and updates progress from them', () => {
        jest.useFakeTimers();
        const currentStartTimestamp = Math.floor(
            Date.parse('2026-04-05T05:30:00.000Z') / 1000
        );
        const currentStopTimestamp = Math.floor(
            Date.parse('2026-04-05T06:00:00.000Z') / 1000
        );
        const previousStartTimestamp = Math.floor(
            Date.parse('2026-04-05T05:00:00.000Z') / 1000
        );
        const previousStopTimestamp = Math.floor(
            Date.parse('2026-04-05T05:30:00.000Z') / 1000
        );

        jest.setSystemTime(new Date('2026-04-05T05:45:00.000Z'));

        selectedTypeContentLoading.set(false);
        selectedChannels.set([
            {
                title: 'Cartoon Network',
                xtream_id: 50,
            },
        ]);
        currentPlaylist.set(demoPlaylist);

        fixture.detectChanges();

        epgResults$.next({
            streamId: 50,
            items: [
                buildEpgItem({
                    id: 'previous',
                    title: 'Previous Show',
                    start: '2026-04-05T03:00:00.000Z',
                    stop: '2026-04-05T03:30:00.000Z',
                    startTimestamp: previousStartTimestamp,
                    stopTimestamp: previousStopTimestamp,
                }),
                buildEpgItem({
                    id: 'current',
                    title: 'Current Show',
                    start: '2026-04-05T03:00:00.000Z',
                    stop: '2026-04-05T03:30:00.000Z',
                    startTimestamp: currentStartTimestamp,
                    stopTimestamp: currentStopTimestamp,
                }),
            ],
        });

        fixture.detectChanges();

        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)).toEqual(
            expect.objectContaining({
                title: 'Current Show',
                startTimestamp: currentStartTimestamp,
                stopTimestamp: currentStopTimestamp,
            })
        );
        expect(component.currentProgramsProgress.get(50)).toBeCloseTo(50, 1);
    });

    /** Sizes the viewport so its rendered range covers the given channels and
     * `lastVisibleChannels` gets populated, matching what a real scroll does.
     * `frames`: 16 ms frames first, for the rows to render; `debounce: false`
     * stops before renderedRangeStream's 300 ms debounce. */
    async function renderViewport(
        fixture: ComponentFixture<PortalChannelsListComponent>,
        { frames = 0, debounce = true } = {}
    ) {
        const viewport = fixture.componentInstance.viewport();
        if (!viewport) {
            throw new Error('Expected channel viewport');
        }
        Object.defineProperty(
            viewport.elementRef.nativeElement,
            'clientHeight',
            {
                configurable: true,
                value: 520,
            }
        );
        viewport.checkViewportSize();
        fixture.detectChanges();
        await fixture.whenStable();
        for (let frame = 0; frame < frames; frame += 1) {
            jest.advanceTimersByTime(16);
            fixture.detectChanges();
            await fixture.whenStable();
        }
        if (debounce) jest.advanceTimersByTime(300); // renderedRangeStream's debounceTime
        fixture.detectChanges();
    }

    it('a list born while a channel plays shows the programmes already cached in its first render, without the 300 ms range wait (5-10)', async () => {
        // The Live sidebar is created on the click that starts a channel; its
        // rows used to stay bare until the range debounce, then be redrawn.
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-04-05T05:45:00.000Z'));
        const current = buildEpgItem({
            id: 'current',
            title: 'Current Show',
            start: '2026-04-05T05:30:00.000Z',
            stop: '2026-04-05T06:00:00.000Z',
            startTimestamp: Date.parse('2026-04-05T05:30:00.000Z') / 1000,
            stopTimestamp: Date.parse('2026-04-05T06:00:00.000Z') / 1000,
        });
        selectedTypeContentLoading.set(false);
        selectedChannels.set([
            { title: 'Cartoon Network', xtream_id: 50 },
            { title: 'Boomerang', xtream_id: 51 },
            { title: 'M6', xtream_id: 52 },
        ]);
        currentPlaylist.set(demoPlaylist);
        // The guide of the third stopped six days ago
        // (DEFAUT-LIGNE-EMISSION-D-UN-AUTRE-JOUR).
        const stopped = buildProgram(
            'Six Days Old',
            '2026-03-30T12:15:00.000Z',
            '2026-03-30T12:50:00.000Z'
        );
        const cached = new Map([
            [50, [current]],
            [52, [stopped]],
        ]);
        epgQueueService.getCached.mockImplementation(
            (streamId: number) => cached.get(streamId) ?? null
        );

        fixture.detectChanges();
        // 64 ms of frames for the rows to render, far from the 300 ms debounce.
        await renderViewport(fixture, { frames: 4, debounce: false });

        // The range debounce has not run: the cached programme is there from
        // the start…
        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)?.title).toBe('Current Show');
        expect(component.currentProgramsProgress.get(50)).toBeCloseTo(50, 1);
        const rows = fixture.debugElement
            .queryAll(By.directive(ChannelListItemComponent))
            .map((row) => row.injector.get(ChannelListItemComponent));
        expect(rows).toHaveLength(3);
        const titles = rows.map((row) => row.epgProgram()?.title ?? null);
        expect(titles).toEqual(['Current Show', null, null]);
        // …read from the cache only: nothing was asked of the provider, and
        // the row nobody knows is not given anything.
        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
        expect(component.epgPrograms.has(51)).toBe(false);

        // The range debounce still asks for the uncached row, and only it.
        jest.advanceTimersByTime(300);
        fixture.detectChanges();
        expect(epgQueueService.enqueue).toHaveBeenCalledTimes(1);
        expect(epgQueueService.enqueue).toHaveBeenCalledWith(
            [expect.objectContaining({ streamId: 51 })],
            expect.any(Set),
            expect.objectContaining({ serverUrl: 'http://demo.example' })
        );
        expect(component.epgPrograms.get(50)?.title).toBe('Current Show');
        expect(component.epgPrograms.has(52)).toBe(false);
    });

    it('re-picks a channel current program once its end time passes, without a scroll or re-entry (#767)', async () => {
        await renderSingleChannel(fixture, '2026-04-05T05:45:00.000Z');

        const firstProgram = buildProgram(
            'Current Show',
            '2026-04-05T05:30:00.000Z',
            '2026-04-05T06:00:00.000Z'
        );
        const secondProgram = buildProgram(
            'Next Show',
            '2026-04-05T06:00:00.000Z',
            '2026-04-05T06:30:00.000Z'
        );

        epgResults$.next({
            streamId: 50,
            items: [firstProgram, secondProgram],
        });
        fixture.detectChanges();

        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)?.title).toBe('Current Show');

        // The queue's cache holds both programmes for this channel, as it
        // would once the EPG result above had arrived through the real
        // service.
        epgQueueService.getCached.mockImplementation((streamId: number) =>
            streamId === 50 ? [firstProgram, secondProgram] : null
        );
        epgQueueService.enqueue.mockClear();

        // Wall-clock time moves past the first programme's end with no
        // scroll-out/in and no EPG settings change: the reporter's exact
        // scenario from #767. The channel stays on screen throughout; the
        // 60s interval fires several times along the way, landing on the
        // next programme by the time 20 minutes have passed.
        jest.advanceTimersByTime(20 * 60 * 1000);

        expect(component.epgPrograms.get(50)?.title).toBe('Next Show');
        // The cache was already warm, so the refresh re-picked from it
        // instead of enqueuing a new fetch.
        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
    });

    it('re-fetches EPG on the refresh tick once the cache has expired, without blanking the row (#767)', async () => {
        // The queue's own cache is short-lived (a 5 minute TTL); a channel
        // left on screen without a scroll event needs the periodic refresh
        // to re-fetch it, not just re-pick from a cache entry that is gone.
        await renderSingleChannel(fixture, '2026-04-05T05:45:00.000Z');

        epgResults$.next({
            streamId: 50,
            items: [
                buildProgram(
                    'Current Show',
                    '2026-04-05T05:30:00.000Z',
                    '2026-04-05T06:00:00.000Z'
                ),
            ],
        });
        fixture.detectChanges();
        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)?.title).toBe('Current Show');

        // Simulate the cache having aged out: getCached now returns null.
        epgQueueService.getCached.mockReturnValue(null);
        epgQueueService.enqueue.mockClear();

        // 06:03: over for less than the five minutes a refill is given.
        jest.advanceTimersByTime(18 * 60 * 1000);

        expect(epgQueueService.enqueue).toHaveBeenCalledWith(
            expect.arrayContaining([expect.objectContaining({ streamId: 50 })]),
            expect.any(Set),
            expect.objectContaining({ serverUrl: 'http://demo.example' })
        );
        // The row is never cleared while the fetch is in flight: it keeps
        // showing the last-known program instead of going blank.
        expect(component.epgPrograms.get(50)?.title).toBe('Current Show');

        // The fetch resolves with the next programme; the row updates.
        epgResults$.next({
            streamId: 50,
            items: [
                buildProgram(
                    'Next Show',
                    '2026-04-05T06:00:00.000Z',
                    '2026-04-05T06:30:00.000Z'
                ),
            ],
        });
        fixture.detectChanges();
        expect(component.epgPrograms.get(50)?.title).toBe('Next Show');
    });

    it('does not fetch off-screen channels on the refresh tick when nothing has been scrolled into view', () => {
        // No renderViewport() here: lastVisibleChannels stays empty, as it
        // would before the first scroll event settles.
        jest.useFakeTimers();
        selectedTypeContentLoading.set(false);
        selectedChannels.set(
            Array.from({ length: 60 }, (_, index) => ({
                title: `Channel ${index + 1}`,
                xtream_id: index + 1,
            }))
        );
        currentPlaylist.set(demoPlaylist);

        fixture.detectChanges();
        epgQueueService.enqueue.mockClear();

        jest.advanceTimersByTime(60_000);

        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
    });

    /**
     * One channel on screen, the clock parked at `nowIso`.
     *
     * `keepTimers` is for a second list mounted beside the first: re-installing
     * the fake clock would drop the intervals the first one had registered, and
     * the test would silently observe a single component.
     */
    async function renderSingleChannel(
        fixture: ComponentFixture<PortalChannelsListComponent>,
        nowIso: string,
        options: { keepTimers?: boolean } = {}
    ) {
        if (!options.keepTimers) {
            jest.useFakeTimers();
        }
        jest.setSystemTime(new Date(nowIso));
        selectedTypeContentLoading.set(false);
        selectedChannels.set([{ title: 'Cartoon Network', xtream_id: 50 }]);
        currentPlaylist.set(demoPlaylist);

        fixture.detectChanges();
        await renderViewport(fixture);
        epgQueueService.enqueue.mockClear();
        epgQueueService.invalidate.mockClear();
    }

    function buildProgram(title: string, startIso: string, stopIso: string) {
        return buildEpgItem({
            id: title,
            title,
            start: startIso,
            stop: stopIso,
            startTimestamp: Math.floor(Date.parse(startIso) / 1000),
            stopTimestamp: Math.floor(Date.parse(stopIso) / 1000),
        });
    }

    it('never falls back to a finished program once the cached guide runs out (#767)', async () => {
        // The queue caches a short EPG for five minutes, so a channel whose
        // listings are shorter than that reaches a state where every cached
        // program has already ended -- the shape an uploaded-XMLTV fallback
        // always has, since it caches the single current program.
        await renderSingleChannel(fixture, '2026-04-05T05:45:00.000Z');

        const early = buildProgram(
            'Early Show',
            '2026-04-05T05:30:00.000Z',
            '2026-04-05T06:00:00.000Z'
        );
        const short = buildProgram(
            'Short Show',
            '2026-04-05T06:00:00.000Z',
            '2026-04-05T06:02:00.000Z'
        );
        epgQueueService.getCached.mockImplementation((streamId: number) =>
            streamId === 50 ? [early, short] : null
        );

        epgResults$.next({ streamId: 50, items: [early, short] });
        fixture.detectChanges();
        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)?.title).toBe('Early Show');

        // 05:45 -> 06:03: both cached programs are now over. The row must not
        // rewind to the oldest one.
        jest.advanceTimersByTime(18 * 60 * 1000);

        expect(component.epgPrograms.get(50)?.title).toBe('Short Show');
        // The exhausted entry is dropped, because the queue skips any stream
        // that still has a cached answer, and fresh data is requested.
        expect(epgQueueService.invalidate).toHaveBeenCalledWith(50);
        expect(epgQueueService.enqueue).toHaveBeenCalledWith(
            expect.arrayContaining([expect.objectContaining({ streamId: 50 })]),
            expect.any(Set),
            expect.objectContaining({ serverUrl: 'http://demo.example' })
        );

        epgResults$.next({
            streamId: 50,
            items: [
                buildProgram(
                    'Live Show',
                    '2026-04-05T06:02:00.000Z',
                    '2026-04-05T06:40:00.000Z'
                ),
            ],
        });
        fixture.detectChanges();
        expect(component.epgPrograms.get(50)?.title).toBe('Live Show');
    });

    it('keeps the last program when a refill answers with the same stale guide, then empties the row', async () => {
        // The provider has simply stopped publishing for this channel, so the
        // refill returns the window that is already over: it must not walk the
        // row back to the oldest entry, nor leave the last one there for days
        // (DEFAUT-LIGNE-EMISSION-D-UN-AUTRE-JOUR).
        await renderSingleChannel(fixture, '2026-04-05T05:45:00.000Z');

        const early = buildProgram(
            'Early Show',
            '2026-04-05T05:30:00.000Z',
            '2026-04-05T06:00:00.000Z'
        );
        const short = buildProgram(
            'Short Show',
            '2026-04-05T06:00:00.000Z',
            '2026-04-05T06:02:00.000Z'
        );
        epgQueueService.getCached.mockImplementation((streamId: number) =>
            streamId === 50 ? [early, short] : null
        );
        epgResults$.next({ streamId: 50, items: [early, short] });
        // A row off the screen.
        epgResults$.next({ streamId: 51, items: [early] });
        fixture.detectChanges();

        jest.advanceTimersByTime(18 * 60 * 1000);
        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)?.title).toBe('Short Show');

        epgResults$.next({ streamId: 50, items: [early, short] });
        fixture.detectChanges();

        expect(component.epgPrograms.get(50)?.title).toBe('Short Show');
        expect(component.epgPrograms.has(51)).toBe(true);

        // 06:08: over for more than five minutes, and nothing came after it.
        jest.advanceTimersByTime(5 * 60 * 1000);
        expect(component.epgPrograms.size).toBe(0);
        expect(component.currentProgramsProgress.size).toBe(0);
        fixture.detectChanges();
        const row = fixture.debugElement.query(
            By.directive(ChannelListItemComponent)
        ).componentInstance as ChannelListItemComponent;
        expect(row.epgProgram()).toBeNull();

        // The same with no row on screen: a search that finds nothing.
        epgResults$.next({
            streamId: 50,
            items: [
                buildProgram(
                    'Late Show',
                    '2026-04-05T06:05:00.000Z',
                    '2026-04-05T06:10:00.000Z'
                ),
            ],
        });
        selectedChannels.set([]);
        fixture.detectChanges();
        expect(component.epgPrograms.get(50)?.title).toBe('Late Show');
        jest.advanceTimersByTime(8 * 60 * 1000);
        expect(component.epgPrograms.size).toBe(0);
    });

    it('refills an exhausted guide at most once per cache lifetime', async () => {
        // A provider whose guide has genuinely run out answers the refill with
        // the same finished program, so without a floor the row would drop and
        // re-request its cache on every single tick.
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');

        const finished = buildProgram(
            'Finished Show',
            '2026-04-05T05:30:00.000Z',
            '2026-04-05T06:00:00.000Z'
        );
        epgQueueService.getCached.mockImplementation((streamId: number) =>
            streamId === 50 ? [finished] : null
        );
        epgResults$.next({ streamId: 50, items: [finished] });
        fixture.detectChanges();
        // The row says it has no programme, and asks no more often for that.
        const { epgPrograms } = fixture.componentInstance;
        expect(epgPrograms.has(50)).toBe(false);

        jest.advanceTimersByTime(4 * 60 * 1000);
        expect(epgQueueService.invalidate).toHaveBeenCalledTimes(1);
        expect(epgQueueService.enqueue).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(2 * 60 * 1000);
        expect(epgQueueService.invalidate).toHaveBeenCalledTimes(2);
        expect(epgQueueService.enqueue).toHaveBeenCalledTimes(2);
        expect(epgPrograms.has(50)).toBe(false);
    });

    it('shares the refill floor between the sidebar list and its fullscreen copy', async () => {
        // A live layout mounts this component more than once over one EPG
        // queue. A refill record per component would hand each copy its own
        // allowance, so the same exhausted guide would be dropped and
        // refetched once per mounted list every minute.
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');
        const fullscreenCopy = TestBed.createComponent(
            PortalChannelsListComponent
        );
        await renderSingleChannel(fullscreenCopy, '2026-04-05T06:03:00.000Z', {
            keepTimers: true,
        });

        const finished = buildProgram(
            'Finished Show',
            '2026-04-05T05:30:00.000Z',
            '2026-04-05T06:00:00.000Z'
        );
        epgQueueService.getCached.mockImplementation((streamId: number) =>
            streamId === 50 ? [finished] : null
        );
        epgResults$.next({ streamId: 50, items: [finished] });
        fixture.detectChanges();
        fullscreenCopy.detectChanges();

        jest.advanceTimersByTime(4 * 60 * 1000);

        expect(epgQueueService.invalidate).toHaveBeenCalledTimes(1);
    });

    it('refreshes the rows on screen now, not the ones a stale snapshot holds', async () => {
        // The viewport's rendered range only emits when the INDEX range
        // changes, so swapping a one-channel category for another leaves the
        // snapshot pointing at the previous list while the indices still
        // describe what is rendered.
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');

        selectedChannels.set([{ title: 'Boomerang', xtream_id: 77 }]);
        fixture.detectChanges();
        epgQueueService.getCached.mockReturnValue(null);
        epgQueueService.enqueue.mockClear();

        jest.advanceTimersByTime(60_000);

        expect(epgQueueService.enqueue).toHaveBeenCalledWith(
            [expect.objectContaining({ streamId: 77 })],
            new Set([77]),
            expect.objectContaining({ serverUrl: 'http://demo.example' })
        );
    });

    it('refreshes nothing while a search shows no results', async () => {
        // A search with no matches destroys the viewport, so there is no
        // rendered range at all; naming the rows it used to hold would keep
        // fetching channels that are off screen.
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');
        epgQueueService.getCached.mockReturnValue(null);

        fixture.componentRef.setInput('searchTermInput', 'no-such-channel');
        fixture.detectChanges();
        epgQueueService.enqueue.mockClear();

        jest.advanceTimersByTime(5 * 60 * 1000);

        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
        expect(epgQueueService.invalidate).not.toHaveBeenCalled();
    });

    it('does not walk a row back when the selected channel guide has run out', async () => {
        // Selecting a row loads the provider's full guide. When that guide
        // holds only finished programmes, none of them may undo what the
        // refresh advanced to, nor fill the row once it is emptied.
        await renderSingleChannel(fixture, '2026-04-05T06:01:00.000Z');

        const early = buildProgram(
            'Early Show',
            '2026-04-05T05:30:00.000Z',
            '2026-04-05T06:00:00.000Z'
        );
        const short = buildProgram(
            'Short Show',
            '2026-04-05T06:00:00.000Z',
            '2026-04-05T06:02:00.000Z'
        );
        epgResults$.next({ streamId: 50, items: [short] });
        fixture.detectChanges();
        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)?.title).toBe('Short Show');

        jest.advanceTimersByTime(2 * 60 * 1000); // 06:03
        selectedItem.set({ xtream_id: 50 });
        epgItems.set([early, short]);
        fixture.detectChanges();

        expect(component.epgPrograms.get(50)?.title).toBe('Short Show');

        jest.advanceTimersByTime(5 * 60 * 1000); // 06:08
        epgItems.set([early, short]);
        fixture.detectChanges();

        expect(component.epgPrograms.has(50)).toBe(false);
    });

    it('leaves a channel the provider has no EPG for alone', async () => {
        // An empty answer is cached deliberately; re-requesting it would put
        // one call per EPG-less visible row on the wire every minute.
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');
        epgQueueService.getCached.mockReturnValue([]);

        jest.advanceTimersByTime(5 * 60 * 1000);

        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
        expect(epgQueueService.invalidate).not.toHaveBeenCalled();
    });

    it('advances the progress bar of a running program without touching the queue', async () => {
        await renderSingleChannel(fixture, '2026-04-05T06:00:00.000Z');
        epgQueueService.getCached.mockReturnValue(null);

        epgResults$.next({
            streamId: 50,
            items: [
                buildProgram(
                    'Long Show',
                    '2026-04-05T05:00:00.000Z',
                    '2026-04-05T07:00:00.000Z'
                ),
            ],
        });
        fixture.detectChanges();
        const component = fixture.componentInstance;
        expect(component.currentProgramsProgress.get(50)).toBeCloseTo(50, 1);
        epgQueueService.getCached.mockClear();

        jest.advanceTimersByTime(30 * 60 * 1000);

        expect(component.currentProgramsProgress.get(50)).toBeCloseTo(75, 1);
        expect(epgQueueService.getCached).not.toHaveBeenCalled();
        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
    });

    it('does not derive or subscribe to row EPG previews without a portal transport', async () => {
        providerEpgAvailable = false;
        selectedTypeContentLoading.set(false);
        selectedChannels.set([
            {
                title: 'Cartoon Network',
                xtream_id: 50,
            },
        ]);
        selectedItem.set({ xtream_id: 50 });
        epgItems.set([
            buildEpgItem({
                id: 'current',
                title: 'Current Show',
                start: new Date(Date.now() - 60_000).toISOString(),
                stop: new Date(Date.now() + 60_000).toISOString(),
                startTimestamp: Math.floor((Date.now() - 60_000) / 1000),
                stopTimestamp: Math.floor((Date.now() + 60_000) / 1000),
            }),
        ]);

        fixture.destroy();
        fixture = TestBed.createComponent(PortalChannelsListComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        epgResults$.next({
            streamId: 50,
            items: [
                buildEpgItem({
                    id: 'queued-current',
                    title: 'Queued Current Show',
                    start: new Date(Date.now() - 60_000).toISOString(),
                    stop: new Date(Date.now() + 60_000).toISOString(),
                    startTimestamp: Math.floor((Date.now() - 60_000) / 1000),
                    stopTimestamp: Math.floor((Date.now() + 60_000) / 1000),
                }),
            ],
        });

        const pwaComponent = fixture.componentInstance;
        expect(pwaComponent.supportsProviderEpg).toBe(false);
        expect(pwaComponent.channelItemSize).toBe(52);
        expect(pwaComponent.epgPrograms.size).toBe(0);
        expect(pwaComponent.currentProgramsProgress.size).toBe(0);

        const virtualScrollElement = fixture.debugElement.query(
            By.css('cdk-virtual-scroll-viewport')
        );
        if (!virtualScrollElement) {
            throw new Error(
                `Expected PWA channel viewport, received: ${fixture.nativeElement.innerHTML.slice(0, 1000)}`
            );
        }
        const virtualScroll = virtualScrollElement.injector.get(
            CdkFixedSizeVirtualScroll
        );
        Object.defineProperty(
            virtualScrollElement.nativeElement,
            'clientHeight',
            {
                configurable: true,
                value: 520,
            }
        );
        pwaComponent.viewport()?.checkViewportSize();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        // Found by what Direct reads as the button goes down (`askListAhead`).
        const channelRow = fixture.debugElement
            .query(By.css('app-channel-list-item[data-live-channel="50"]'))
            .injector.get(ChannelListItemComponent);
        expect(virtualScroll.itemSize).toBe(52);
        expect(channelRow.showEpg()).toBe(false);
        // Idea 50: said once the channel was watched here.
        expect(channelRow.seenQuality()).toBeNull();
        currentPlaylist.set(demoPlaylist);
        TestBed.inject(XtreamSeenQualityService).note(demoPlaylist.id, 50, {
            quality: '4K',
            frameRate: null,
        });
        fixture.detectChanges();
        expect(channelRow.seenQuality()).toBe('4K');
        expect(
            fixture.nativeElement
                .querySelector('.channel-list-item')
                .classList.contains('compact')
        ).toBe(true);
    });

    it('derives row EPG previews in browser/PWA mode through the portal transport', async () => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: undefined,
        });
        selectedTypeContentLoading.set(false);
        selectedChannels.set([{ title: 'Cartoon Network', xtream_id: 50 }]);

        fixture.destroy();
        fixture = TestBed.createComponent(PortalChannelsListComponent);
        fixture.detectChanges();
        await fixture.whenStable();

        epgResults$.next({
            streamId: 50,
            items: [
                buildEpgItem({
                    id: 'pwa-current',
                    title: 'PWA Current Show',
                    start: new Date(Date.now() - 60_000).toISOString(),
                    stop: new Date(Date.now() + 60_000).toISOString(),
                    startTimestamp: Math.floor((Date.now() - 60_000) / 1000),
                    stopTimestamp: Math.floor((Date.now() + 60_000) / 1000),
                }),
            ],
        });

        const component = fixture.componentInstance;
        expect(component.supportsProviderEpg).toBe(true);
        expect(component.channelItemSize).toBe(68);
        expect(component.epgPrograms.get(50)?.title).toBe('PWA Current Show');
    });

    it('refreshes live hearts on synchronization, discards superseded loads, and has them in its first image when opened again', () => {
        const old: FavoriteItem = {
            content_id: 50,
            playlist_id: 'synthetic-playlist',
            type: 'live',
            title: 'Synthetic old channel',
            category_id: 1,
            xtream_id: 50,
        };
        const next: FavoriteItem = {
            ...old,
            content_id: 51,
            xtream_id: 51,
            title: 'Synthetic new channel',
        };
        favoritesService.getFavorites.mockReturnValue(of([old]));
        currentPlaylist.set({
            id: 'synthetic-playlist',
            serverUrl: 'https://synthetic.invalid',
            username: 'fixture',
            password: 'fixture',
        });
        fixture.detectChanges();
        expect(fixture.componentInstance.favorites.get('live:50')).toBe(true);
        const delayed = new Subject<FavoriteItem[]>();
        favoritesService.getFavorites.mockReturnValueOnce(delayed);
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        favoritesService.getFavorites.mockReturnValue(of([next]));
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        expect(fixture.componentInstance.favorites.get('live:51')).toBe(true);
        expect(
            fixture.componentInstance.favorites.get('live:50')
        ).toBeUndefined();
        delayed.next([old]);
        expect(
            fixture.componentInstance.favorites.get('live:50')
        ).toBeUndefined();
        // 5-DIRECT-ETOILES-RETOUR-VIDES-F3: its stars came after its rows.
        favoritesService.getFavorites.mockReturnValue(NEVER);
        const openAgain = () => {
            fixture.destroy();
            fixture = TestBed.createComponent(PortalChannelsListComponent);
            fixture.detectChanges();
            return [...fixture.componentInstance.favorites.keys()];
        };
        expect(openAgain()).toEqual(['live:51']);
        const calls = favoritesService.getFavorites.mock.calls.length;
        fixture.destroy();
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        expect(favoritesService.getFavorites).toHaveBeenCalledTimes(calls);
        expect(openAgain()).toEqual([]);
    });

    it('does not mark a live item as favorite when only a colliding movie ID is favorited', () => {
        favoritesService.getFavorites.mockReturnValue(
            of([
                {
                    content_id: 42,
                    playlist_id: 'playlist-1',
                    type: 'movie',
                    title: 'Krypton',
                    category_id: 7,
                    xtream_id: 290,
                },
            ] satisfies FavoriteItem[])
        );
        selectedTypeContentLoading.set(false);
        selectedChannels.set([
            {
                title: 'SE: V Film Premiere FHD',
                type: 'live',
                xtream_id: 290,
            },
        ]);
        currentPlaylist.set(demoPlaylist);

        fixture.detectChanges();

        const component = fixture.componentInstance;
        expect(component.favorites.get('movie:290')).toBe(true);
        expect(component.favorites.get('live:290')).toBeUndefined();
        expect(
            component.favoriteKeyFor({
                title: 'SE: V Film Premiere FHD',
                type: 'live',
                xtream_id: 290,
            })
        ).toBe('live:290');
    });

    // OnPush: favorites resolve asynchronously (IPC or IndexedDB), outside
    // any template event, so the heart must follow without a zone tick.
    it('renders favorites that load after the first render', async () => {
        const favorites$ = new Subject<FavoriteItem[]>();
        favoritesService.getFavorites.mockReturnValue(favorites$);
        selectedTypeContentLoading.set(false);
        selectedChannels.set([{ title: 'Cartoon Network', xtream_id: 50 }]);
        currentPlaylist.set(demoPlaylist);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const viewport = fixture.componentInstance.viewport();
        Object.defineProperty(
            viewport?.elementRef.nativeElement,
            'clientHeight',
            { configurable: true, value: 520 }
        );
        viewport?.checkViewportSize();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const row = () =>
            fixture.debugElement.query(By.directive(ChannelListItemComponent))
                .componentInstance as ChannelListItemComponent;
        expect(row().isFavorite()).toBe(false);

        // From here the fixture renders on its own: a forced detectChanges()
        // would hide a favorites handler that does not mark the view.
        fixture.autoDetectChanges();
        favorites$.next([
            {
                content_id: 1,
                playlist_id: 'playlist-1',
                type: 'live',
                title: 'Cartoon Network',
                category_id: 7,
                xtream_id: 50,
            },
        ] satisfies FavoriteItem[]);
        await fixture.whenStable();
        await new Promise((resolve) => setTimeout(resolve));

        expect(row().isFavorite()).toBe(true);
    });

    it('explicitly reveals and focuses an unchanged selected channel after browsing away', () => {
        const requestFrame = jest
            .spyOn(window, 'requestAnimationFrame')
            .mockReturnValue(100000);
        selectedTypeContentLoading.set(false);
        selectedChannels.set(
            Array.from({ length: 20 }, (_, index) => ({
                xtream_id: index + 1,
                title: `Channel ${index + 1}`,
            }))
        );
        selectedItem.set({ xtream_id: 16 });
        fixture.detectChanges();
        const viewport = fixture.componentInstance.viewport();
        if (!viewport) throw new Error('Expected channel viewport');
        const scroll = jest.spyOn(viewport, 'scrollToIndex');
        const focus = jest.spyOn(viewport.elementRef.nativeElement, 'focus');
        fixture.componentRef.setInput('revealRequest', {
            channelId: 16,
            sequence: 1,
        });
        fixture.detectChanges();
        expect(scroll).not.toHaveBeenCalled();
        const frame =
            requestFrame.mock.calls[requestFrame.mock.calls.length - 1]?.[0];
        frame?.(0);
        requestFrame.mockRestore();
        expect(scroll).toHaveBeenCalledWith(15, 'auto');
        expect(focus).toHaveBeenCalledWith({ preventScroll: true });
        scroll.mockClear();
        selectedChannels.set([...selectedChannels()]);
        fixture.detectChanges();
        expect(scroll).not.toHaveBeenCalled();
    });

    /** The list is born, then the CDK takes it a microtask later. */
    async function openList(length: number) {
        selectedTypeContentLoading.set(false);
        selectedChannels.set(
            Array.from({ length }, (_, index) => ({
                title: `Channel ${index + 1}`,
                xtream_id: index + 1,
            }))
        );
        fixture.detectChanges();
        const viewport =
            fixture.componentInstance.viewport() as CdkVirtualScrollViewport;
        Object.defineProperty(
            viewport.elementRef.nativeElement,
            'clientHeight',
            { configurable: true, value: 520 }
        );
        const drawn: { start: number; end: number }[] = [];
        viewport.renderedRangeStream.subscribe((rows) => drawn.push(rows));
        await Promise.resolve();
        fixture.detectChanges();
        return { viewport, drawn };
    }

    // The lock of the cause (5-DIRECT-LISTE-OUVRE-SUR-LA-CHAINE-F7): the list
    // asked the CDK for the row before the CDK had it, and stayed at its top.
    it.each([
        ['a few rows above it', null, { start: 35, end: 48 }],
        [
            'on its very row when asked to show it',
            { channelId: 41, sequence: 1 },
            { start: 38, end: 51 },
        ],
    ])(
        'born beside the channel that plays, draws its rows there at once, %s',
        async (_, revealRequest, rows) => {
            selectedItem.set({ xtream_id: 41 });
            fixture.componentRef.setInput('revealRequest', revealRequest);
            const { drawn } = await openList(60);
            expect(drawn).toEqual([rows]);
        }
    );

    it('does not start smooth alignment when a selected row is already visible', async () => {
        const { viewport } = await openList(20);
        jest.spyOn(viewport, 'getViewportSize').mockReturnValue(400);
        jest.spyOn(viewport, 'measureScrollOffset').mockReturnValue(0);
        const scroll = jest.spyOn(viewport, 'scrollToIndex');
        selectedItem.set({ xtream_id: 2 });
        fixture.detectChanges();
        expect(scroll).not.toHaveBeenCalled();
    });

    it('does not realign after an update to the same selected channel', async () => {
        const { viewport } = await openList(20);
        selectedItem.set({ xtream_id: 2 });
        fixture.detectChanges();
        const scroll = jest.spyOn(viewport, 'scrollToIndex');
        selectedItem.set({ xtream_id: 2 });
        fixture.detectChanges();
        expect(scroll).not.toHaveBeenCalled();
    });

    it('scrolls the virtual list to the selected live channel, and not again when the search filter changes', async () => {
        const { viewport } = await openList(20);
        const scrollToIndex = jest.spyOn(viewport, 'scrollToIndex');

        selectedItem.set({ xtream_id: 16 });
        fixture.detectChanges();
        expect(scrollToIndex).toHaveBeenCalledWith(15, 'smooth');

        scrollToIndex.mockClear();
        fixture.componentRef.setInput('searchTermInput', 'Channel 16');
        fixture.detectChanges();

        expect(scrollToIndex).not.toHaveBeenCalled();
    });

    it('carries the live-channels pane id only outside the fullscreen panel copy', () => {
        // The category list's ArrowRight hand-off looks the pane up by id,
        // so the panel's second instance must not duplicate it.
        selectedTypeContentLoading.set(false);
        selectedChannels.set([{ title: 'Channel 1', xtream_id: 1 }]);
        fixture.detectChanges();
        const viewport = () =>
            fixture.nativeElement.querySelector(
                'cdk-virtual-scroll-viewport'
            ) as HTMLElement;
        expect(viewport().id).toBe('live-channels');
        expect(viewport().hasAttribute('tabindex')).toBe(true);

        fixture.componentRef.setInput('fullscreenPanelCopy', true);
        fixture.detectChanges();
        expect(viewport().hasAttribute('id')).toBe(false);
        expect(viewport().hasAttribute('tabindex')).toBe(true);
    });

    it('lights the star at the click, takes it back when nothing was written, and passes the live content type', async () => {
        selectedTypeContentLoading.set(false);
        currentPlaylist.set(demoPlaylist);
        fixture.detectChanges();
        let answer: (isFavorite: boolean) => void = () => undefined;
        storeSignals.toggleFavorite.mockReturnValueOnce(
            new Promise<boolean>((resolve) => (answer = resolve))
        );
        const channel = { title: 'Cartoon Network', xtream_id: 253 };
        const component = fixture.componentInstance;
        const click = () =>
            component.toggleFavorite(new MouseEvent('click'), channel);
        const shown = () => component['isFavoriteShown'](channel);
        const settle = () => new Promise((resolve) => setTimeout(resolve));

        expect(shown()).toBe(false);
        click();
        expect(shown()).toBe(true);
        expect(storeSignals.toggleFavorite).toHaveBeenCalledWith(
            253,
            'playlist-1',
            'live',
            undefined,
            undefined,
            true
        );
        answer(false);
        await settle();
        expect(shown()).toBe(false);

        click();
        await settle();
        expect(component.favorites.get('live:253')).toBe(true);
    });

    it('shares favorite toggles with the other list instances of the playlist', async () => {
        // The sidebar and the fullscreen channel panel each mount their own
        // instance; a heart toggled in one must flip in the other too.
        selectedTypeContentLoading.set(false);
        currentPlaylist.set(demoPlaylist);
        fixture.detectChanges();

        const marks = TestBed.inject(XtreamFavoriteMarksService);
        const published: unknown[] = [];
        marks.changes$.subscribe((change) => published.push(change));

        // A toggle here is announced to every instance.
        fixture.componentInstance.toggleFavorite(new MouseEvent('click'), {
            title: 'Cartoon Network',
            xtream_id: 253,
        });
        await Promise.resolve();
        expect(published).toEqual([
            { playlistId: 'playlist-1', key: 'live:253', isFavorite: true },
        ]);

        // A toggle announced by another instance lands here …
        marks.notify({
            playlistId: 'playlist-1',
            key: 'live:7',
            isFavorite: true,
        });
        expect(fixture.componentInstance.favorites.get('live:7')).toBe(true);
        marks.notify({
            playlistId: 'playlist-1',
            key: 'live:253',
            isFavorite: false,
        });
        expect(
            fixture.componentInstance.favorites.get('live:253')
        ).toBeUndefined();

        // … unless it belongs to another playlist.
        marks.notify({
            playlistId: 'playlist-2',
            key: 'live:9',
            isFavorite: true,
        });
        expect(
            fixture.componentInstance.favorites.get('live:9')
        ).toBeUndefined();
    });
});
