import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { By } from '@angular/platform-browser';
import { NavigationEnd, Router } from '@angular/router';
import { Subject } from 'rxjs';
import {
    EpgQueueService,
    HIDDEN_TITLES_STORAGE_KEY,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import { EpgItem } from '@iptvnator/shared/interfaces';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    playlist,
    sampleChannel,
    StubGridListComponent,
    StubWebPlayerViewComponent,
} from './live-stream-layout-stubs.spec-data';

/**
 * C88 A (Hugo, 19 Nov 2026 at 19:12, « C88 A »): Direct's tiles on screen ask
 * the guide queue for their programme; its answer comes back to the grid
 * under the tile's id. Apart from `live-stream-layout.component.spec.ts`,
 * which sits at the spec line cap.
 */
describe("LiveStreamLayoutComponent — the programme under Direct's tiles", () => {
    const { accountFull, emptyList, restoreElectron, xtreamStore } =
        setupLiveStreamLayoutNativeFixture();

    afterEach(restoreElectron);

    it('hands the grid the programme the queue found for a tile on screen', () => {
        const channel = { xtream_id: 7, name: 'TF1', category_id: '7' };
        xtreamStore.selectedItem.set(null);
        xtreamStore.selectedCategoryId.set(null);
        emptyList.set([channel]);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const grid = fixture.debugElement.query(
            By.directive(StubGridListComponent)
        ).componentInstance as StubGridListComponent;
        expect(grid.tilePrograms()).toEqual(new Map());
        // Idea 50: what each channel sent when it was watched here.
        expect(grid.seenQuality()).toBe(
            fixture.componentInstance.seenQualityText
        );

        // A scroll's tiles go straight to it: an output would have this page
        // checked at each row.
        expect(grid.tilesPassing()).toBe(
            fixture.componentInstance.liveTileEpg.onPassing
        );
        // The lock of the cause (5-DIRECT-OUVRIR-UNE-CHAINE-DES-TUILES-F4): the
        // guide of a channel opened from its tile was read after the click only.
        expect(grid.tileAboutToOpen()).toBe(
            fixture.componentInstance.liveTileEpg.onAboutToOpen
        );

        grid.visibleItemsChange.emit([channel]);
        const start = Math.floor(Date.now() / 1000) - 600;
        TestBed.inject(EpgQueueService).epgResult$.next({
            streamId: 7,
            items: [
                {
                    title: 'Le Journal',
                    start_timestamp: String(start),
                    stop_timestamp: String(start + 3600),
                } as EpgItem,
            ],
        });
        fixture.detectChanges();
        const entry = grid.tilePrograms()?.get('7') as
            { program: { title: string }; progress: number } | undefined;
        expect(entry?.program.title).toBe('Le Journal');
        expect(entry?.progress).toBeCloseTo(100 / 6, 0);
        fixture.destroy();
    });

    // The 4K badge of Direct (Hugo, 27 Nov 2026 at 12:45): the grid reads a
    // channel's category name on the account's live categories, by the id
    // the channel carries — not on the list the column shows, which follows
    // the selected type.
    it("hands the grid Direct's category names, by the id a channel carries", () => {
        xtreamStore.selectedItem.set(null);
        xtreamStore.liveCategories.set([
            { id: 1, xtream_id: 1, name: 'News' },
            { id: 4, xtream_id: 40, name: '|AR| BEIN SPORTS 4K' },
        ]);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const grid = fixture.debugElement.query(
            By.directive(StubGridListComponent)
        ).componentInstance as StubGridListComponent;
        expect(grid.categoryNames()).toEqual(
            new Map([
                ['1', 'News'],
                ['4', '|AR| BEIN SPORTS 4K'],
            ])
        );

        xtreamStore.liveCategories.set([]);
        fixture.detectChanges();
        expect(grid.categoryNames()).toBeNull();
        fixture.destroy();
        xtreamStore.liveCategories.set([{ id: 1, xtream_id: 1, name: 'News' }]);
    });

    // Moved from `live-stream-layout.component.spec.ts` (at its line cap),
    // unchanged but for this harness's names.
    it('plays a live all-items grid card and selects its category', () => {
        const channel = {
            xtream_id: 301,
            name: 'Grid Channel',
            category_id: '7',
            added: String(
                Math.floor(Date.parse('2026-04-04T12:00:00Z') / 1000)
            ),
        };
        xtreamStore.selectedItem.set(null);
        xtreamStore.selectedCategoryId.set(null);
        xtreamStore.selectedTypeContentLoading.set(false);
        emptyList.set([channel]);
        xtreamStore.selectItemsFromSelectedCategory.mockReturnValue([channel]);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);

        fixture.detectChanges();

        const grid = fixture.debugElement.query(
            By.directive(StubGridListComponent)
        );
        grid.componentInstance.itemClicked.emit(channel);
        fixture.detectChanges();

        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(channel);
        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(7);
        expect(
            fixture.debugElement.query(By.directive(StubWebPlayerViewComponent))
        ).not.toBeNull();
        fixture.destroy();
    });

    // C704 A (Hugo, 25 Dec 2026 at 21:51): « Masquer cette chaîne ».
    it('hides the channel of a tile, with all its versions, from its right click, and « Annuler » gives it back; a section title keeps the system’s menu', async () => {
        localStorage.removeItem(HIDDEN_TITLES_STORAGE_KEY);
        const undo = new Subject<void>();
        const toast = jest
            .spyOn(TestBed.inject(MatSnackBar), 'openFromComponent')
            .mockReturnValue({ onAction: () => undo } as never);
        const hidden = TestBed.inject(XtreamHiddenTitlesService);
        const channel = {
            xtream_id: 7,
            title: 'FR - FRANCE 2 FHD ◉',
            category_id: '7',
        };
        xtreamStore.selectedItem.set(null);
        xtreamStore.selectedCategoryId.set(null);
        emptyList.set([channel]);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const grid = fixture.debugElement.query(
            By.directive(StubGridListComponent)
        ).componentInstance as StubGridListComponent;
        const rightClick = async (item: object) => {
            const event = new MouseEvent('contextmenu', { cancelable: true });
            grid.cardMenuRequested.emit({
                item,
                clientX: 144,
                clientY: 188,
                event,
            });
            await Promise.resolve();
            fixture.detectChanges();
            return {
                taken: event.defaultPrevented,
                hide: document.querySelector<HTMLElement>(
                    '.cdk-overlay-container [data-testid="channel-hide"]'
                ),
            };
        };

        expect(
            await rightClick({ xtream_id: 8, title: '##### FRANCE #####' })
        ).toEqual({ taken: false, hide: null });

        const { taken, hide } = await rightClick(channel);
        expect(taken).toBe(true);
        const anchor = fixture.nativeElement.querySelector(
            '.channel-context-menu-anchor'
        ) as HTMLElement;
        expect([anchor.style.left, anchor.style.top]).toEqual([
            '144px',
            '188px',
        ]);
        hide?.click();
        expect(hidden.titles()).toEqual([
            { type: 'live', name: 'FR - FRANCE 2' },
        ]);
        expect(toast.mock.lastCall?.[1]).toMatchObject({
            data: { name: 'FR - FRANCE 2' },
            duration: 6000,
        });

        undo.next();
        expect(hidden.titles()).toEqual([]);
        fixture.destroy();
    });

    // 5-TEL-ONGLETS-LENTS-F5: a phone keeps the page for its way back.
    it('kept aside, heeds neither the keys nor what another page’s entry asks; back, its grid is at the top and its account asked again; never kept while a channel plays', () => {
        const events = new Subject<unknown>();
        TestBed.overrideProvider(Router, {
            useValue: { events, navigate: jest.fn() },
        });
        const channel = { xtream_id: 7, name: 'TF1', category_id: '7' };
        xtreamStore.selectedItem.set(null);
        xtreamStore.selectedCategoryId.set(null);
        emptyList.set([channel]);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const page = fixture.componentInstance;
        const grid = fixture.debugElement.query(
            By.directive(StubGridListComponent)
        ).componentInstance as StubGridListComponent;
        const keys = jest.spyOn(page.guide, 'handleKey');
        const press = () =>
            document.body.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'F15', bubbles: true })
            );
        expect(page.mayStayAside()).toBe(true);

        page.routeAside();
        press();
        expect(keys).not.toHaveBeenCalled();
        window.history.replaceState({ openXtreamLiveItemId: 7 }, '');
        events.next(new NavigationEnd(1, '/recherche', '/recherche'));
        fixture.detectChanges();
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
        window.history.replaceState({}, '');

        accountFull.askChannelAhead.mockClear();
        page.routeBack();
        fixture.detectChanges();
        expect(grid.openedAtTop).toBe(1);
        expect(accountFull.askChannelAhead).toHaveBeenCalledWith(playlist);
        press();
        expect(keys).toHaveBeenCalledTimes(1);

        page.playLive(channel);
        expect(page.mayStayAside()).toBe(false);
        fixture.destroy();
    });

    // The phone's side of the case above (3R-TEL-MINI-DIRECT-F5): the phone
    // has no list on the left, and its mini finds the tiles where they were
    // left — « Tout » stays « Tout ».
    it('keeps the category on a phone: its mini finds the tiles where they were left', () => {
        // The phone held upright (`inline-player-phone.ts`), read when the
        // component is built.
        const onPhone = (query: string) =>
            query.includes('(pointer: coarse)') &&
            query.includes('(max-width: 699px)');
        const saved = window.matchMedia;
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            writable: true,
            value: (query: string) => ({
                matches: onPhone(query),
                media: query,
                onchange: null,
                addListener: () => undefined,
                removeListener: () => undefined,
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
                dispatchEvent: () => false,
            }),
        });
        try {
            const channel = { ...sampleChannel, category_id: '7' };
            xtreamStore.selectedItem.set(null);
            xtreamStore.selectedCategoryId.set(null);
            xtreamStore.setSelectedCategory.mockClear();
            const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
            fixture.detectChanges();

            fixture.componentInstance.playLive(channel);

            expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(
                channel
            );
            expect(xtreamStore.setSelectedCategory).not.toHaveBeenCalled();
            fixture.destroy();
        } finally {
            Object.defineProperty(window, 'matchMedia', {
                configurable: true,
                writable: true,
                value: saved,
            });
        }
    });
});
