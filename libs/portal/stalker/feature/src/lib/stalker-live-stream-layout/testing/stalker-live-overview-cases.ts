import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    LIVE_CATEGORIES_POPOVER,
    LiveLayoutSidebarStateService,
} from '@iptvnator/portal/shared/util';
import { EpgPreferencesService } from '@iptvnator/services';
import { StalkerItvAllItemsComponent } from '../stalker-itv-all-items.component';
import { StalkerLiveStreamLayoutComponent } from '../stalker-live-stream-layout.component';

interface OverviewHarness {
    fixture(): ComponentFixture<StalkerLiveStreamLayoutComponent>;
    component(): StalkerLiveStreamLayoutComponent;
    enterOverview(fullList?: boolean): void;
    setFullListLoading(loading: boolean): void;
    settle(): Promise<void>;
    ensureBulk(): jest.Mock;
    fetchShort(): jest.Mock;
    applyMapping: jest.Mock;
    mockFutureOnlyBulkEpg(): void;
    switchPlaylist(): void;
}

/** Shares the live-layout fixture without growing its legacy spec past the limit. */
export function registerStalkerLiveOverviewCases(
    harness: OverviewHarness
): void {
    const overview = (): StalkerItvAllItemsComponent =>
        harness
            .fixture()
            .debugElement.query(By.directive(StalkerItvAllItemsComponent))
            .componentInstance;
    /** jsdom lays nothing out: the grid's word on the channels on screen. */
    const showRows = (): void =>
        overview().visibleChannelsChanged.emit(overview().rows());

    afterEach(() => localStorage.removeItem('stalker-live-channel-sort-mode'));

    it('shows all channels instead of the placeholder when the full list is available', () => {
        harness.enterOverview();
        harness.fixture().detectChanges();

        const grid = harness
            .fixture()
            .nativeElement.querySelector('app-stalker-itv-all-items');
        expect(grid).toBeTruthy();
        expect(grid.querySelectorAll('mat-card')).toHaveLength(2);
        expect(
            harness
                .fixture()
                .nativeElement.querySelector('app-portal-empty-state')
        ).toBeNull();
    });

    describe('folded categories rail', () => {
        const state = (): LiveLayoutSidebarStateService =>
            TestBed.inject(LiveLayoutSidebarStateService);
        const showButton = (): HTMLButtonElement | null =>
            harness
                .fixture()
                .nativeElement.querySelector(
                    '[data-test-id="live-show-categories"]'
                );

        afterEach(() => state().setState('portal', 'expanded'));

        it('floats the way back over the page and unfolds through the popover bridge', async () => {
            harness.enterOverview();
            harness.fixture().detectChanges();
            expect(showButton()).toBeNull();
            (document.activeElement as HTMLElement | null)?.blur();

            state().hideCategories('portal');
            harness.fixture().detectChanges();
            await harness.settle();

            // The page's header starts clear of the button.
            expect(overview().categoriesFolded()).toBe(true);
            expect(showButton()?.classList).toContain('sidebar-restore');
            expect(document.activeElement).toBe(showButton());

            showButton()?.click();
            expect(
                TestBed.inject(LIVE_CATEGORIES_POPOVER).showCategoriesPanel
            ).toHaveBeenCalledTimes(1);
        });

        it('offers it on the placeholder too, where no header exists', () => {
            harness.enterOverview(false);
            state().hideCategories('portal');
            harness.fixture().detectChanges();

            expect(showButton()?.classList).toContain('sidebar-restore');
        });

        it('keeps one button, and its focus, from the loading overview to the placeholder', async () => {
            harness.enterOverview(false);
            harness.setFullListLoading(true);
            harness.fixture().detectChanges();
            state().hideCategories('portal');
            await harness.settle();
            const button = showButton();
            expect(overview().loading()).toBe(true);
            expect(document.activeElement).toBe(button);

            harness.setFullListLoading(false);
            await harness.settle();

            expect(
                harness
                    .fixture()
                    .nativeElement.querySelector('app-stalker-itv-all-items')
            ).toBeNull();
            expect(showButton()).toBe(button);
            expect(document.activeElement).toBe(button);
        });

        it('leaves the player-only level to the floating restore handle', () => {
            harness.enterOverview();
            state().collapse('portal');
            harness.fixture().detectChanges();

            expect(overview().categoriesFolded()).toBe(false);
            expect(showButton()).toBeNull();
        });
    });

    it('starts bulk EPG on the overview before any category has channels', async () => {
        harness.enterOverview();
        harness.fixture().detectChanges();
        showRows();
        await harness.settle();

        expect(harness.ensureBulk()).toHaveBeenCalledWith(168);
        expect(overview().epgPrograms().get('10001')?.title).toBe(
            'Current Show'
        );
        expect(overview().epgProgress().get('10001')).toBeGreaterThan(0);
        expect(harness.applyMapping).toHaveBeenCalledWith(['10001', '10002']);
    });

    it('forwards explicit overview activation to in-app channel playback', () => {
        harness.enterOverview();
        harness.fixture().detectChanges();
        const play = jest
            .spyOn(harness.component(), 'playChannel')
            .mockResolvedValue(undefined);
        const channel = overview().channels()[0];
        overview().channelActivated.emit(channel);
        expect(play).toHaveBeenCalledWith(channel);
    });

    it('floats the panels’ way back over the page, and gives it the focus', async () => {
        harness.enterOverview();
        if (harness.component().isSidebarCollapsed()) {
            harness.component().livePanels.toggleSidebar();
        }
        await harness.settle();
        const restore = (): HTMLButtonElement | null =>
            harness.fixture().nativeElement.querySelector('.sidebar-restore');
        expect(restore()).toBeNull();
        (document.activeElement as HTMLElement | null)?.blur();
        harness.component().livePanels.collapsePanels();
        harness.fixture().detectChanges();
        await harness.fixture().whenStable();

        expect(overview().sidebarCollapsed()).toBe(true);
        expect(restore()).not.toBeNull();
        expect(document.activeElement).toBe(restore());
        restore()?.click();
        harness.fixture().detectChanges();
        expect(harness.component().isSidebarCollapsed()).toBe(false);
    });

    it('sorts the channels by their names, keeps the choice, and the player walks that order', () => {
        harness.enterOverview();
        harness.fixture().detectChanges();
        const ids = (rows: readonly { id: string | number }[]) =>
            rows.map((row) => String(row.id));
        expect(ids(overview().rows())).toEqual(['10001', '10002']);

        overview().sortModeChange.emit('name-desc');
        harness.fixture().detectChanges();
        expect(overview().sortMode()).toBe('name-desc');
        expect(ids(overview().rows())).toEqual(['10002', '10001']);
        expect(ids(harness.component().navigation.channels())).toEqual([
            '10002',
            '10001',
        ]);
        expect(localStorage.getItem('stalker-live-channel-sort-mode')).toBe(
            'name-desc'
        );
    });

    it('reads the portal’s channels again with the toolbar’s « Rafraîchir »', () => {
        harness.enterOverview();
        harness.fixture().detectChanges();
        const refresh = harness.component().stalkerStore
            .refreshItvChannels as unknown as jest.Mock;
        refresh.mockClear();
        overview().refreshRequested.emit();
        expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('stars a channel from its tile, the tile told at once', () => {
        harness.enterOverview();
        harness.fixture().detectChanges();
        const toggle = jest.spyOn(harness.component(), 'toggleFavorite');
        const before = overview().favoriteIds();
        overview().favoriteToggled.emit(overview().rows()[1]);
        expect(toggle).toHaveBeenCalledWith(overview().channels()[1]);

        const add = harness.component().stalkerStore
            .addToFavorites as unknown as jest.Mock;
        const done = add.mock.lastCall?.[1] as (() => void) | undefined;
        if (!harness.component().favorites.has('10002')) done?.();
        harness.fixture().detectChanges();
        expect(overview().favoriteIds()).not.toBe(before);
        expect([...overview().favoriteIds()]).toContain('10002');
    });

    it('keeps overview EPG requests disabled by the global preference', async () => {
        await TestBed.inject(EpgPreferencesService).apply(false);
        harness.enterOverview();
        harness.applyMapping.mockClear();
        await harness.settle();

        expect(harness.ensureBulk()).not.toHaveBeenCalled();
        expect(harness.fetchShort()).not.toHaveBeenCalled();
        expect(harness.applyMapping).not.toHaveBeenCalled();
        expect(overview().showEpg()).toBe(false);
        expect(overview().epgPrograms().size).toBe(0);
    });

    it('replaces bulk preview snapshots when the overview reports a different rendered window', async () => {
        harness.enterOverview();
        harness.fixture().detectChanges();
        showRows();
        await harness.settle();
        const initialPrograms = overview().epgPrograms();
        const initialProgress = overview().epgProgress();
        overview().drawnChannelsChanged.emit([overview().channels()[1]]);
        await harness.settle();

        expect([...overview().epgPrograms().keys()]).toEqual(['10002']);
        expect(overview().epgPrograms()).not.toBe(initialPrograms);
        expect(overview().epgProgress()).not.toBe(initialProgress);
        expect([...initialPrograms.keys()]).toEqual(['10001', '10002']);
        expect(harness.fetchShort()).not.toHaveBeenCalled();
    });

    it('retires the old overview window before resolving EPG for another portal', async () => {
        harness.enterOverview();
        harness.fixture().detectChanges();
        showRows();
        await harness.settle();
        expect(harness.component().overviewVisibleChannels()).toHaveLength(2);
        expect(harness.component().overviewDrawnChannels()).toHaveLength(2);
        harness.applyMapping.mockClear();
        harness.fetchShort().mockClear();

        // The old child is still mounted until the new portal supplies its list.
        harness.switchPlaylist();
        await harness.settle();

        expect(harness.component().overviewVisibleChannels()).toEqual([]);
        expect(harness.component().overviewDrawnChannels()).toEqual([]);
        expect(overview().epgPrograms().size).toBe(0);
        expect(harness.applyMapping).not.toHaveBeenCalled();
        expect(harness.fetchShort()).not.toHaveBeenCalled();
    });

    it('gives every tile drawn the guide it already has, none of them on screen yet', async () => {
        harness.enterOverview();
        harness.fixture().detectChanges();
        await harness.settle();

        expect(harness.component().overviewVisibleChannels()).toEqual([]);
        expect([...overview().epgPrograms().keys()]).toEqual([
            '10001',
            '10002',
        ]);
    });

    it('asks the portal only for the channels on screen', async () => {
        harness.enterOverview();
        harness.mockFutureOnlyBulkEpg();
        harness.fixture().detectChanges();
        await harness.settle();
        await new Promise<void>((resolve) => setTimeout(resolve, 300));
        expect(harness.fetchShort()).not.toHaveBeenCalled();

        overview().visibleChannelsChanged.emit([overview().rows()[1]]);
        await harness.settle();
        await new Promise<void>((resolve) => setTimeout(resolve, 300));
        harness.fixture().detectChanges();

        expect(harness.fetchShort().mock.calls.map(([id]) => id)).toEqual([
            '10002',
        ]);
        expect([...overview().epgPrograms().keys()]).toEqual(['10002']);
    });

    it('publishes new overview map snapshots when the short EPG fallback completes', async () => {
        harness.enterOverview();
        harness.mockFutureOnlyBulkEpg();
        harness.fixture().detectChanges();
        showRows();
        harness.fixture().detectChanges();
        const initialPrograms = overview().epgPrograms();
        const initialProgress = overview().epgProgress();
        await harness.settle();
        await new Promise<void>((resolve) => setTimeout(resolve, 600));
        harness.fixture().detectChanges();

        expect(overview().epgPrograms()).not.toBe(initialPrograms);
        expect(overview().epgProgress()).not.toBe(initialProgress);
        expect(initialPrograms.size).toBe(0);
        expect(overview().epgPrograms().get('10001')?.title).toBe('Now 10001');
        expect(overview().epgPrograms().get('10002')?.title).toBe('Now 10002');
        expect(overview().epgProgress().get('10002')).toBeGreaterThan(0);
    });
}
