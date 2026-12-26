import type { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { NEVER, Subject, of } from 'rxjs';
import {
    EpgQueueService,
    FavoritesService,
    HIDDEN_TITLES_STORAGE_KEY,
    XtreamFullEpgService,
    XtreamHiddenTitlesService,
    type XtreamLiveLines,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import type { EpgItem } from '@iptvnator/shared/interfaces';
import {
    ChannelListItemComponent,
    EpgMappingDialogComponent,
    SHEET_PREFETCH_DWELL_MS,
} from '@iptvnator/ui/components';
import { eachRowItsLine } from '../live-stream-layout/live-lines.test-fixture';
import { PortalChannelsListComponent } from './portal-channels-list.component';

// What each gesture on the list costs, apart from
// `portal-channels-list.component.spec.ts`: that file is at its 1,200 lines.
describe('PortalChannelsListComponent — its gestures', () => {
    const testWindow = window as unknown as { electron?: unknown };
    const originalElectron = testWindow.electron;
    let fixture: ComponentFixture<PortalChannelsListComponent>;
    const selectedChannels = signal<unknown[]>([]);
    const currentPlaylist = signal<unknown>(null);
    /** Every version of the category, which a search reads (idea 44). */
    const versionRows = signal<unknown[]>([]);
    /** Them all, when the sidebar holds a word; null: it holds none. */
    const rowsBeforeSearch = signal<unknown[] | null>(null);
    const liveLines = signal(eachRowItsLine());
    const categorySearchTerm = signal('');
    const liveCategories = signal<unknown[]>([]);
    const toggleFavorite = jest.fn().mockResolvedValue(true);
    const selectedItem = signal<unknown>(null);
    const selectedTypeContentLoading = signal(false);
    const selectedContentType = signal('live');
    const selectedCategoryId = signal(1);
    const readAhead = jest.fn().mockResolvedValue(undefined);
    const epgQueueService = {
        epgResult$: NEVER,
        enterAccount: jest.fn(),
        getCached: jest.fn().mockReturnValue(null),
        recall: jest.fn().mockReturnValue(null),
        showFromThisPc: jest.fn().mockResolvedValue(new Map()),
        awaitsProvider: jest.fn().mockReturnValue(false),
        enqueue: jest.fn().mockResolvedValue(undefined),
        invalidate: jest.fn(),
    };

    beforeEach(async () => {
        testWindow.electron = { platform: 'darwin' };
        selectedChannels.set([]);
        versionRows.set([]);
        rowsBeforeSearch.set(null);
        liveLines.set(eachRowItsLine());
        categorySearchTerm.set('');
        liveCategories.set([]);
        currentPlaylist.set(null);
        toggleFavorite.mockClear();
        selectedItem.set(null);
        selectedTypeContentLoading.set(false);
        selectedContentType.set('live');
        selectedCategoryId.set(1);
        epgQueueService.invalidate.mockClear();

        await TestBed.configureTestingModule({
            imports: [
                PortalChannelsListComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: XtreamStore,
                    useValue: {
                        selectItemsFromSelectedCategory: selectedChannels,
                        liveVersionRows: versionRows,
                        liveRowsBeforeSearch: () =>
                            rowsBeforeSearch() ?? versionRows(),
                        liveLines,
                        categorySearchTerm,
                        getCategoriesBySelectedType: liveCategories,
                        selectedItem,
                        epgItems: signal([]),
                        selectedTypeContentLoading,
                        selectedContentType,
                        currentPlaylist,
                        selectedCategoryId,
                        setSelectedCategory: jest.fn(),
                        toggleFavorite,
                    },
                },
                {
                    provide: FavoritesService,
                    useValue: { getFavorites: () => of([]) },
                },
                { provide: EpgQueueService, useValue: epgQueueService },
                { provide: XtreamFullEpgService, useValue: { readAhead } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsProviderEpg: true },
                },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: signal(0) },
                },
                {
                    provide: ActivatedRoute,
                    useValue: { snapshot: { params: {} } },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(PortalChannelsListComponent);
    });

    afterEach(() => {
        testWindow.electron = originalElectron;
    });

    // The lock of the cause (3R-FILTRES-PLI-LENTEUR-F5): each letter typed
    // used to read and fold the name of every channel again. The fullscreen
    // panel stamps this same list.
    it('reads each channel once, however many letters are typed', () => {
        let reads = 0;
        const counted = (xtream_id: number, title: string) => ({
            xtream_id,
            category_id: '1',
            get title() {
                reads += 1;
                return title;
            },
        });
        selectedChannels.set([
            counted(1, 'TF1'),
            counted(2, 'arte'),
            counted(3, 'TF1 Séries'),
        ]);
        fixture.componentRef.setInput('sortMode', 'name-asc');
        versionRows.set(selectedChannels());
        const type = (term: string) => {
            fixture.componentRef.setInput('searchTermInput', term);
            return fixture.componentInstance
                .filteredChannels()
                .map((channel) => channel.xtream_id);
        };

        expect(type('t')).toEqual([2, 1, 3]);
        const afterFirstLetter = reads;
        expect(afterFirstLetter).toBeGreaterThan(0);

        expect(type('tf')).toEqual([1, 3]);
        expect(type('tf1 s')).toEqual([3]);
        expect(reads).toBe(afterFirstLetter);
    });

    // The lock of the cause (the Direct's gestures, series 5): the window
    // waited for a database answer it only needs once closed.
    it('opens the guide window at the click, while the database has not answered, and refreshes the row only when its link changed', async () => {
        const answers: ((link: { epgChannelId: string } | null) => void)[] = [];
        testWindow.electron = {
            platform: 'darwin',
            getEpgMapping: () =>
                new Promise((resolve) => answers.push(resolve)),
        };
        const open = jest.spyOn(EpgMappingDialogComponent, 'open');
        const component = fixture.componentInstance;
        Object.defineProperty(component, 'supportsEpgMapping', { value: true });
        const channel = { title: 'TF1', xtream_id: 253 };
        currentPlaylist.set({ id: 'playlist-1' });
        selectedChannels.set([channel]);
        fixture.detectChanges();
        component.contextMenuChannel.set(channel);

        const link = async (before: string | null, after: string | null) => {
            const closed = new Subject<undefined>();
            open.mockClear();
            open.mockReturnValue({ afterClosed: () => closed } as never);
            component.openEpgMapping();
            expect(open).toHaveBeenCalledTimes(1);
            closed.next(undefined);
            for (const epgChannelId of [before, after]) {
                answers.shift()?.(epgChannelId ? { epgChannelId } : null);
                await new Promise((resolve) => setTimeout(resolve));
            }
        };

        await link(null, 'tf1.fr');
        expect(epgQueueService.invalidate.mock.calls).toEqual([[253]]);
        await link('tf1.fr', 'tf1.fr');
        expect(epgQueueService.invalidate).toHaveBeenCalledTimes(1);
        open.mockRestore();
    });

    // DEFAUT-LISTE-CHAINES-PERDUE-AU-RETOUR (24 Dec 2026): a channel plays far
    // down the list, the page goes aside beside the mini, alive but out of the
    // document, then comes back. Its rows were still drawn far down, the list
    // at its top: empty by Home, back at its first channels by Films.
    it('comes back from Home and from Films on the rows it was left at, and beside the next channel asked of the mini; another category opens at its top, or beside the channel that plays, and a search at its top', async () => {
        let report: (() => void)[] = [];
        Reflect.set(
            globalThis,
            'ResizeObserver',
            class {
                constructor(private readonly callback: () => void) {}
                observe = () => report.push(this.callback);
                disconnect = () =>
                    (report = report.filter((each) => each !== this.callback));
            }
        );
        const page: HTMLElement = fixture.nativeElement;
        const place = page.parentElement;
        try {
            selectedChannels.set(
                Array.from({ length: 60 }, (_, index) => ({
                    title: `Channel ${index + 1}`,
                    xtream_id: index + 1,
                }))
            );
            // Idea 44: what is typed finds each channel by its other version only.
            const versions = selectedChannels().map((_line, index) => ({
                title: `Version ${index + 1}`,
                xtream_id: 1001 + index,
            }));
            versionRows.set(versions);
            liveLines.set(
                eachRowItsLine({
                    oneLine: signal(true),
                    linesOf: (rows) =>
                        rows.map(
                            (row) =>
                                ({
                                    ...row,
                                    xtream_id: row.xtream_id % 1000,
                                }) as typeof row
                        ),
                })
            );
            fixture.componentRef.setInput('searchTermInput', 'version');
            fixture.detectChanges();
            const viewport =
                fixture.componentInstance.viewport() as CdkVirtualScrollViewport;
            const pane = viewport.elementRef.nativeElement;
            Object.defineProperty(pane, 'clientHeight', { value: 520 });
            const smooth = jest
                .spyOn(viewport, 'scrollToIndex')
                .mockReturnValue();
            const render = async () => {
                for (let pass = 0; pass < 3; pass++) {
                    fixture.detectChanges();
                    await Promise.resolve();
                }
            };
            const rows = () => viewport.getRenderedRange();
            const leave = async () => {
                page.remove();
                pane.scrollTop = 0;
                report.forEach((callback) => callback());
                await render();
            };
            const comeBack = async () => {
                place?.append(page);
                fixture.detectChanges();
                report.forEach((callback) => callback());
                await render();
            };
            const drawnAround = (channel: number) =>
                rows().start < channel && channel <= rows().end;

            await render();
            selectedItem.set({ xtream_id: 41 });
            await render();
            // He goes on down the list by himself, the channel out of it.
            pane.scrollTop = 25 * 68;
            pane.dispatchEvent(new Event('scroll'));
            viewport.checkViewportSize();
            await render();
            const left = rows();
            expect(drawnAround(26)).toBe(true);
            smooth.mockClear();

            await leave();
            await comeBack();
            expect(pane.scrollTop).toBe(25 * 68);
            expect(rows()).toEqual(left);

            // Films: the store's list, category, loading and selection are its
            // own; a film of number 2 is not the channel 2.
            await leave();
            const channels = selectedChannels();
            selectedContentType.set('vod');
            selectedCategoryId.set(77);
            selectedTypeContentLoading.set(true);
            selectedChannels.set([]);
            versionRows.set([{ title: 'A film', xtream_id: 900 }]);
            selectedItem.set({ xtream_id: 2 });
            fixture.componentRef.setInput('searchTermInput', 'a film');
            await render();
            expect(fixture.componentInstance.filteredChannels()).toHaveLength(
                60
            );
            versionRows.set(versions);
            selectedContentType.set('live');
            selectedCategoryId.set(1);
            selectedTypeContentLoading.set(false);
            selectedChannels.set([...channels]);
            selectedItem.set({ xtream_id: 41 });
            fixture.componentRef.setInput('searchTermInput', 'version');
            await comeBack();
            expect(fixture.componentInstance.viewport()).toBe(viewport);
            expect(pane.scrollTop).toBe(25 * 68);
            expect(rows()).toEqual(left);

            // « Chaîne suivante » in the mini, three rows above it as the
            // list opens; nothing slides under the eyes.
            await leave();
            selectedItem.set({ xtream_id: 11 });
            await comeBack();
            expect(pane.scrollTop).toBe(7 * 68);
            expect(drawnAround(11)).toBe(true);

            // DEFAUT-LISTE-AUTRE-CATEGORIE-AU-MILIEU (24 Dec 2026): on screen,
            // another category opened where this one stood, or at its end.
            // jsdom has no Element.scrollTo.
            Object.defineProperty(pane, 'scrollTo', {
                value: ({ top }: ScrollToOptions) =>
                    (pane.scrollTop = top ?? 0),
            });
            const choose = async (category: number, listed: unknown[]) => {
                selectedCategoryId.set(category);
                versionRows.set(listed);
                await render();
            };
            const drawn: number[] = [];
            viewport.renderedRangeStream.subscribe(({ start }) =>
                drawn.push(start)
            );
            const others = versions.map((_version, index) => ({
                title: `Version ${101 + index}`,
                xtream_id: 1101 + index,
            }));
            await choose(2, others);
            expect(pane.scrollTop).toBe(0);
            // The rows of its middle were never drawn.
            expect(drawn).toEqual([0]);

            // The channel's own: beside it, as the list opens.
            pane.scrollTop = 20 * 68;
            await choose(1, versions);
            expect(pane.scrollTop).toBe(7 * 68);
            expect(drawnAround(11)).toBe(true);

            // Its channels sent again, the category the same: he stays there.
            pane.scrollTop = 20 * 68;
            pane.dispatchEvent(new Event('scroll'));
            await choose(1, [...versions]);
            expect(pane.scrollTop).toBe(20 * 68);

            // DEFAUT-RECHERCHE-CHAINES-AU-MILIEU (25 Dec 2026): « france »
            // over the picture opened on « Chante France », FRANCE 2 to 5
            // hidden above. Each letter finds its first channels on screen,
            // even with the channel that plays among them, further down.
            const type = async (term: string) => {
                fixture.componentRef.setInput('searchTermInput', term);
                await render();
            };
            drawn.length = 0;
            await type('version 1');
            expect(pane.scrollTop).toBe(0);
            expect(drawn).toEqual([0]);
            pane.scrollTop = 5 * 68;
            pane.dispatchEvent(new Event('scroll'));
            await type('version');
            expect(pane.scrollTop).toBe(0);
            // A space more finds the same: he stays where he scrolled.
            pane.scrollTop = 20 * 68;
            pane.dispatchEvent(new Event('scroll'));
            await type('version ');
            expect(pane.scrollTop).toBe(20 * 68);
            // The word gone, beside the channel that plays, as it opens.
            await type('');
            expect(pane.scrollTop).toBe(7 * 68);
            expect(drawnAround(11)).toBe(true);
            await type('version');

            // Another one while the page is aside: beside the channel there.
            await leave();
            await choose(3, [...versions].reverse());
            await comeBack();
            expect(pane.scrollTop).toBe(46 * 68);
            expect(drawnAround(50)).toBe(true);
            expect(smooth).not.toHaveBeenCalled();
        } finally {
            Reflect.deleteProperty(globalThis, 'ResizeObserver');
        }
    });

    // The lock of the cause (5-DIRECT-LIGNES-PROGRAMME-300-MS-F6): what this
    // PC knew of a row waited 300 ms, like the request to the provider.
    describe('the programmes of the rows that come on screen', () => {
        /** Each read of this PC's guide: its rows, and its answer. */
        let reads: {
            ids: number[];
            answer: (ids: number[]) => Promise<void>;
        }[];

        beforeEach(() => {
            jest.useFakeTimers();
            jest.setSystemTime(new Date('2026-04-05T05:45:00.000Z'));
            reads = [];
            epgQueueService.enqueue.mockClear();
            epgQueueService.getCached.mockReturnValue(null);
            epgQueueService.awaitsProvider.mockReturnValue(false);
            epgQueueService.showFromThisPc.mockImplementation(
                (rows: { streamId: number }[]) =>
                    new Promise((resolve) =>
                        reads.push({
                            ids: rows.map((row) => row.streamId),
                            answer: async (ids) => {
                                resolve(
                                    new Map(
                                        ids.map((id) => [
                                            id,
                                            [onAir(`${id} on PC`)],
                                        ])
                                    )
                                );
                                await settle();
                            },
                        })
                    )
            );
            currentPlaylist.set({ id: 'playlist-1' });
        });

        afterEach(() => {
            jest.useRealTimers();
            epgQueueService.getCached.mockReturnValue(null);
            epgQueueService.recall.mockReturnValue(null);
            epgQueueService.awaitsProvider.mockReturnValue(false);
            epgQueueService.showFromThisPc.mockResolvedValue(new Map());
        });

        const settle = async () => {
            for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
        };
        const onAir = (title: string, minutes = 30) => {
            const now = Math.floor(Date.now() / 1000);
            return {
                title,
                start_timestamp: String(now - 60),
                stop_timestamp: String(now + minutes * 60),
            } as EpgItem;
        };
        const channels = (first: number, count: number) =>
            Array.from({ length: count }, (_, index) => ({
                title: `Channel ${first + index}`,
                xtream_id: first + index,
            }));
        const component = () => fixture.componentInstance;
        /** Draws the list, in a viewport of ten rows and their margin. */
        const draw = async () => {
            fixture.detectChanges();
            const viewport = component().viewport();
            if (viewport) {
                // jsdom has no Element.scrollTo, which a search calls.
                Object.defineProperties(viewport.elementRef.nativeElement, {
                    clientHeight: { configurable: true, value: 520 },
                    scrollTo: { configurable: true, value: jest.fn() },
                });
            }
            await settle();
            // The CDK places its rows once more on its first frame. It is 16
            // to 31 ms away, not 16: the fake clock counts its frames from
            // the real time, later than the date set above.
            jest.advanceTimersToNextFrame();
            fixture.detectChanges();
        };
        /** The rows `first` to `last` (their channels' numbers) on screen. */
        const scroll = (first: number, last: number) =>
            component()
                .viewport()
                ?.setRenderedRange({ start: first - 1, end: last });
        const titles = async () => {
            await settle();
            fixture.detectChanges();
            return fixture.debugElement
                .queryAll(By.directive(ChannelListItemComponent))
                .map(
                    (row) =>
                        (
                            row.componentInstance as ChannelListItemComponent
                        ).epgProgram()?.title ?? null
                );
        };
        const asked = () =>
            epgQueueService.enqueue.mock.calls.map(([rows, visible]) => [
                rows.map((row: { streamId: number }) => row.streamId),
                [...visible],
            ]);

        it('are shown at once from this PC, one read at a time, the provider asked after 300 ms of rest', async () => {
            epgQueueService.getCached.mockImplementation((id: number) =>
                id === 1 ? [onAir('1 kept')] : null
            );
            // Too old to be an answer, and still on
            // (5-DIRECT-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4).
            epgQueueService.recall.mockImplementation((id: number) =>
                id === 2 ? [onAir('2 heard')] : null
            );
            // Idea 44: the third has no guide of its own, its sister has.
            const sister = { xtream_id: 303, epg_channel_id: 'tf1.hd' };
            liveLines.set(
                eachRowItsLine({
                    guideLenderOf: (row) =>
                        row.xtream_id === 3 ? sister : null,
                })
            );
            selectedChannels.set(channels(1, 60));
            await draw();
            expect((await titles()).slice(0, 3)).toEqual([
                '1 kept',
                '2 heard',
                null,
            ]);
            expect(epgQueueService.enterAccount).toHaveBeenCalledWith(
                'playlist-1'
            );
            expect(reads).toHaveLength(1);
            expect(reads[0].ids).not.toContain(1);
            // This PC stands in when its provider has nothing to say any more.
            expect(reads[0].ids).toContain(2);
            expect(
                epgQueueService.showFromThisPc.mock.lastCall?.[0]
            ).toContainEqual({
                streamId: 3,
                epgChannelId: 'tf1.hd',
                playlistId: 'playlist-1',
                guideStreamId: 303,
            });

            // The list moves on while that read runs.
            scroll(21, 24);
            scroll(31, 34);
            expect(reads).toHaveLength(1);
            const draws = jest.spyOn(component()['cdr'], 'detectChanges');
            await reads[0].answer(reads[0].ids);
            // The rows that only went past are not read.
            expect(reads.map(({ ids }) => ids).slice(1)).toEqual([
                [31, 32, 33, 34],
            ]);
            await reads[1].answer([31, 32, 33]);
            expect(draws).not.toHaveBeenCalled();
            expect(await titles()).toEqual([
                '31 on PC',
                '32 on PC',
                '33 on PC',
                null,
            ]);
            expect(reads).toHaveLength(2);
            jest.advanceTimersByTime(299);
            expect(asked()).toEqual([]);
            jest.advanceTimersByTime(1);
            expect(asked()).toEqual([[[34], [31, 32, 33, 34]]]);

            // Every row served by this PC: the provider is asked all the same,
            // until it has answered.
            epgQueueService.awaitsProvider.mockImplementation(
                (id: number) => id === 42
            );
            scroll(41, 42);
            await reads[2].answer([41, 42]);
            jest.advanceTimersByTime(300);
            expect(asked().slice(1)).toEqual([[[], [41, 42]]]);
            epgQueueService.awaitsProvider.mockReturnValue(false);
            scroll(31, 33);
            jest.advanceTimersByTime(300);
            expect(asked()).toHaveLength(2);
        });

        // The lock of the cause (5-DIRECT-PROGRAMME-AUTRE-CHAINE-DEUX-IMAGES-F8):
        // read after the click only, the ribbon emptied from one channel to
        // the next.
        it('are all read ahead for the row the mouse rests on, or whose button goes down, and for no row it only crosses', async () => {
            const sister = { xtream_id: 303, epg_channel_id: 'tf1.hd' };
            liveLines.set(
                eachRowItsLine({
                    guideLenderOf: (row) =>
                        row.xtream_id === 23 ? sister : null,
                })
            );
            selectedChannels.set(channels(1, 60));
            await draw();
            scroll(21, 24);
            await titles();
            readAhead.mockClear();
            const pane = component().viewport()?.elementRef
                .nativeElement as HTMLElement;
            const mouse = (type: string, channel: number, button = 0) => {
                const event = new MouseEvent(type, { bubbles: true, button });
                Object.defineProperty(event, 'pointerType', {
                    value: 'mouse',
                });
                pane.querySelectorAll('app-channel-list-item')[
                    channel - 21
                ].firstElementChild?.dispatchEvent(event);
            };

            mouse('pointerover', 21);
            jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS - 1);
            mouse('pointerover', 23);
            jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS - 1);
            // From one part of the row to another: it is the same rest.
            mouse('pointerover', 23);
            expect(readAhead).not.toHaveBeenCalled();
            jest.advanceTimersByTime(1);
            expect(readAhead.mock.calls).toEqual([
                ['playlist-1', 23, 'tf1.hd'],
            ]);

            mouse('pointerover', 24);
            pane.dispatchEvent(new Event('pointerleave'));
            mouse('pointerdown', 22, 2);
            jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS);
            expect(readAhead).toHaveBeenCalledTimes(1);
            mouse('pointerdown', 22);
            expect(readAhead.mock.calls.slice(1)).toEqual([
                ['playlist-1', 22, null],
            ]);
        });

        it('are heard under an unchanged range, and after a search with no result', async () => {
            selectedChannels.set(channels(1, 5));
            await draw();
            await reads[0].answer([1, 2, 3, 4, 5]);
            // Another category, as many rows: the viewport says nothing.
            selectedChannels.set(channels(101, 5));
            await draw();
            expect(reads[1].ids).toEqual([101, 102, 103, 104, 105]);
            await reads[1].answer([101]);
            jest.advanceTimersByTime(300);
            expect(asked()).toEqual([
                [
                    [102, 103, 104, 105],
                    [101, 102, 103, 104, 105],
                ],
            ]);

            selectedChannels.set(channels(201, 60));
            fixture.componentRef.setInput('searchTermInput', 'zzz');
            await draw();
            expect(component().viewport()).toBeUndefined();
            fixture.componentRef.setInput('searchTermInput', '');
            await draw();
            for (const read of reads.slice(2)) await read.answer([]);
            const before = reads.length;
            // The 51st and the 52nd of the sixty.
            scroll(51, 52);
            expect(reads.slice(before).map(({ ids }) => ids)).toEqual([
                [251, 252],
            ]);
        });

        it('replace one that is over, and never come from another account', async () => {
            epgQueueService.getCached.mockReturnValue([onAir('Short', 1)]);
            selectedChannels.set(channels(1, 60));
            await draw();
            expect((await titles())[0]).toBe('Short');
            jest.setSystemTime(new Date('2026-04-05T05:50:00.000Z'));
            epgQueueService.getCached.mockReturnValue([onAir('Next')]);
            scroll(1, 2);
            expect(await titles()).toEqual(['Next', 'Next']);

            // On the minute, from an answer too old to be one, which is asked
            // for again.
            epgQueueService.getCached.mockReturnValue(null);
            epgQueueService.recall.mockImplementation(() => [onAir('Later')]);
            jest.advanceTimersByTime(29 * 60_000);
            expect(await titles()).toEqual(['Next', 'Next']);
            jest.advanceTimersByTime(2 * 60_000);
            expect(await titles()).toEqual(['Later', 'Later']);
            expect(asked().slice(-1)).toEqual([
                [
                    [1, 2],
                    [1, 2],
                ],
            ]);

            epgQueueService.recall.mockReturnValue(null);
            scroll(31, 32);
            currentPlaylist.set({ id: 'playlist-2' });
            await reads[0].answer([31, 32]);
            expect(await titles()).toEqual([null, null]);
        });
    });

    // Idea 44: one row per channel, its version on a button.
    describe('one row per channel', () => {
        const hd = { title: 'CANAL+ HD', xtream_id: 50 };
        const fourK = {
            title: 'CANAL+ 4K',
            xtream_id: 51,
            tv_archive: 1,
            tv_archive_duration: 3,
        };

        const drawRows = async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            fixture.detectChanges();
            // jsdom gives the list no height: no row would be drawn.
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
        };

        // C704 A (Hugo, 25 Dec 2026 at 21:51): « Masquer cette chaîne ».
        it('hides the channel of a row, with all its versions, from its right click, and « Annuler » gives it back; a section title hides nothing', async () => {
            localStorage.removeItem(HIDDEN_TITLES_STORAGE_KEY);
            const undo = new Subject<void>();
            const toast = jest
                .spyOn(TestBed.inject(MatSnackBar), 'openFromComponent')
                .mockReturnValue({ onAction: () => undo } as never);
            const hidden = TestBed.inject(XtreamHiddenTitlesService);
            const component = fixture.componentInstance;
            const shown = [
                { title: '##### FRANCE #####', xtream_id: 52 },
                { title: 'FR - CANAL+ HD', xtream_id: 50 },
            ];
            const menuRows = () => [
                ...document.querySelectorAll<HTMLElement>(
                    '.cdk-overlay-container [mat-menu-item]'
                ),
            ];
            /** The menu's rows as it opens, before the page renders again. */
            const rightClick = async (id: number) => {
                const event = new MouseEvent('contextmenu', {
                    bubbles: true,
                    cancelable: true,
                });
                fixture.nativeElement
                    .querySelector(`[data-live-channel="${id}"] > *`)
                    .dispatchEvent(event);
                await Promise.resolve();
                const rows = event.defaultPrevented
                    ? menuRows().map((row) => row.dataset['testid'] ?? 'guide')
                    : null;
                component.channelContextMenu().close();
                return rows;
            };

            // On the web there is no guide to choose: « Masquer » alone.
            selectedChannels.set(shown);
            await drawRows();
            expect(await rightClick(52)).toBeNull();
            expect(await rightClick(50)).toEqual(['channel-hide']);

            Object.defineProperty(component, 'supportsEpgMapping', {
                value: true,
            });
            selectedChannels.set([...shown]);
            await drawRows();
            expect(await rightClick(52)).toEqual(['guide']);
            expect(await rightClick(50)).toEqual(['guide', 'channel-hide']);
            expect(await rightClick(52)).toEqual(['guide']);

            component.onChannelContextMenu(
                shown[1],
                new MouseEvent('contextmenu')
            );
            await Promise.resolve();
            menuRows()[1].click();
            expect(hidden.titles()).toEqual([
                { type: 'live', name: 'FR - CANAL+' },
            ]);
            expect(toast.mock.lastCall?.[1]).toMatchObject({
                data: { name: 'FR - CANAL+' },
            });
            undo.next();
            expect(hidden.titles()).toEqual([]);
        });

        it('writes the version of a row on its button, plays the one its menu picks, and moves the star of the version that has it', async () => {
            liveLines.set(
                eachRowItsLine({
                    oneLine: signal(true),
                    qualityOf: (row) => (row.xtream_id === 50 ? 'HD' : null),
                    optionsOf: () => [
                        { row: fourK, quality: '4K', name: null },
                        // A copy under the line's very name: the same version.
                        {
                            row: { ...hd, xtream_id: 53 },
                            quality: 'HD',
                            name: null,
                        },
                    ],
                    starredOf: <T>() => fourK as unknown as T,
                })
            );
            selectedChannels.set([hd]);
            currentPlaylist.set({ id: 'playlist-1' });
            await drawRows();
            const picked = jest.fn();
            fixture.componentInstance.versionChosen.subscribe(picked);
            const button = fixture.nativeElement.querySelector(
                '[data-test-id="channel-version"]'
            ) as HTMLElement;
            expect(button.textContent?.trim()).toBe('HD');

            button.click();
            await Promise.resolve();
            fixture.detectChanges();
            const options = [
                ...document.querySelectorAll<HTMLElement>(
                    '[data-test-id="live-version-option"]'
                ),
            ];
            expect(
                options.map((option) => option.getAttribute('aria-checked'))
            ).toEqual(['false', 'true']);
            // The channel each one plays, read as the button goes down on it
            // (`askListAhead`, 5-CHAINE-VERSIONS-DES-L-APPUI-F5).
            expect(
                options.map((option) => option.dataset['liveChannel'])
            ).toEqual(['51', '50']);
            // Only the 4K has a replay: its line of the menu says so.
            expect(
                options.map((option) =>
                    option
                        .querySelector('[data-test-id="live-version-replay"]')
                        ?.textContent?.trim()
                )
            ).toEqual(['CHANNELS.CATCHUP_AVAILABLE_DAYS', undefined]);
            options[0].click();
            expect(picked).toHaveBeenCalledWith({ line: hd, row: fourK });

            const { favorites } = fixture.componentInstance;
            fixture.componentInstance.toggleFavorite(
                new MouseEvent('click'),
                hd
            );
            expect(favorites.has('live:50')).toBe(false);
            expect(toggleFavorite.mock.lastCall?.[0]).toBe(51);
        });

        it('finds a version that has no row of its own', () => {
            selectedChannels.set([hd]);
            versionRows.set([hd, fourK]);
            const found = () =>
                fixture.componentInstance
                    .filteredChannels()
                    .map((channel) => channel.xtream_id);

            expect(found()).toEqual([50]);
            fixture.componentRef.setInput('searchTermInput', 'canal+ 4k');
            expect(found()).toEqual([51]);
        });

        // A version chosen under a search shows until another word is typed:
        // the panel tells its own, the sidebar's is the page's. It looks
        // through every channel, though « m6 » is still typed on the left
        // (DEFAUT-CHERCHER-SUR-L-IMAGE-MOT-DE-GAUCHE); empty, it shows them.
        it.each([true, false])(
            'tells the word typed over the picture, the panel’s: %s',
            (panel) => {
                const searchFor = jest.fn();
                liveLines.set(eachRowItsLine({ searchFor }));
                const m6 = { title: 'FR - M6', xtream_id: 52 };
                selectedChannels.set([m6]);
                versionRows.set([m6]);
                rowsBeforeSearch.set([hd, fourK, m6]);
                const found = () =>
                    fixture.componentInstance
                        .filteredChannels()
                        .map((channel) => channel.xtream_id);
                fixture.componentRef.setInput('fullscreenPanelCopy', panel);
                expect(found()).toEqual([52]);
                fixture.componentRef.setInput('searchTermInput', 'canal+ 4k');
                fixture.detectChanges();
                expect(found()).toEqual(panel ? [51] : []);
                expect(searchFor.mock.calls).toEqual(
                    panel ? [['canal+ 4k']] : []
                );
                // Another list handed in is looked through itself.
                fixture.componentRef.setInput('channelsOverride', [hd]);
                expect(found()).toEqual([]);
            }
        );

        // As its tile: « Sport » before « Sport 1 », though the line shows
        // « Sport FHD ».
        it('keeps a line at the place of its first version, whatever the sort', () => {
            const fhd = { title: 'Sport FHD', xtream_id: 60 };
            const one = { title: 'Sport 1', xtream_id: 61 };
            const plain = { title: 'Sport', xtream_id: 62 };
            const linesOf = jest.fn((rows: readonly unknown[]) =>
                rows
                    .filter((row) => row !== fhd)
                    .map((row) => (row === plain ? fhd : row))
            );
            liveLines.set(
                eachRowItsLine({
                    oneLine: signal(true),
                    linesOf: linesOf as unknown as XtreamLiveLines['linesOf'],
                })
            );
            selectedChannels.set([fhd, one]);
            versionRows.set([fhd, one, plain]);
            const sorted = (mode: string) => {
                fixture.componentRef.setInput('sortMode', mode);
                return fixture.componentInstance
                    .filteredChannels()
                    .map((channel) => channel.xtream_id);
            };

            expect(sorted('server')).toEqual([60, 61]);
            expect(sorted('name-asc')).toEqual([60, 61]);
            expect(sorted('name-desc')).toEqual([61, 60]);
            // In the provider's order too, though the version it shows is
            // filed with the 4K ones, which go last in « Tout ».
            liveCategories.set([
                { category_id: '2', category_name: '|EU| FRANCE 4K' },
            ]);
            selectedChannels.set([
                { title: 'Sport 4K', xtream_id: 63, category_id: '2' },
                one,
            ]);
            expect(sorted('server')).toEqual([63, 61]);
            // Direct's search on, the panel's field empty: only what it found.
            categorySearchTerm.set('sport');
            sorted('name-asc');
            expect(linesOf).toHaveBeenLastCalledWith([plain, one, fhd], {
                searched: true,
            });
            // Another list handed in keeps its own order.
            fixture.componentRef.setInput('channelsOverride', [plain, one]);
            expect(sorted('name-desc')).toEqual([61, 62]);
        });
    });
});
