import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import {
    EpgQueueService,
    FavoritesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { ChannelListItemComponent } from '@iptvnator/ui/components';
import { PortalChannelsListComponent } from './portal-channels-list.component';

// C201 a (Hugo, 29 Nov 2026 at 18:05: « je veux pas qu'il apparaisse après le
// retour. Je veux, si c'est possible, qu'il apparaisse direct »): the list
// beside Direct's player marks the row of a channel that answers without a
// picture as soon as Direct hands it the mark (`liveMuted.ids()`), as its tile
// is marked. Kept apart from the component's main spec, which is at its
// length limit.
describe('PortalChannelsListComponent — Direct’s ⚠', () => {
    const testWindow = window as unknown as { electron?: unknown };
    const originalElectron = testWindow.electron;

    beforeEach(() => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: { platform: 'darwin' },
        });
    });

    afterEach(() => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: originalElectron,
        });
    });

    it('marks the rows of the muted channels as soon as they are handed in', async () => {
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
                        selectItemsFromSelectedCategory: signal([
                            { title: 'France 2 HD', xtream_id: 2 },
                            { title: 'Arte', xtream_id: 7 },
                        ]),
                        getCategoriesBySelectedType: signal([]),
                        selectedItem: signal(null),
                        epgItems: signal([]),
                        selectedTypeContentLoading: signal(false),
                        selectedContentType: signal('live'),
                        currentPlaylist: signal(null),
                        selectedCategoryId: signal(1),
                        setSelectedCategory: jest.fn(),
                        toggleFavorite: jest.fn().mockResolvedValue(true),
                    },
                },
                {
                    provide: FavoritesService,
                    useValue: {
                        getFavorites: jest.fn().mockReturnValue(of([])),
                    },
                },
                {
                    provide: EpgQueueService,
                    useValue: {
                        epgResult$: new Subject(),
                        getCached: jest.fn().mockReturnValue(null),
                        enqueue: jest.fn().mockResolvedValue(undefined),
                        invalidate: jest.fn(),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsProviderEpg: true },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        openStreamOnDoubleClick: signal(false),
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
                {
                    provide: ActivatedRoute,
                    useValue: { snapshot: { params: {} } },
                },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(PortalChannelsListComponent);
        fixture.detectChanges();
        await fixture.whenStable();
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
        const marks = () =>
            fixture.debugElement
                .queryAll(By.directive(ChannelListItemComponent))
                .map((row) => {
                    const item =
                        row.componentInstance as ChannelListItemComponent;
                    return `${item.name()}:${item.muted()}`;
                });
        expect(marks()).toEqual(['France 2 HD:false', 'Arte:false']);

        // Marked during the playback: its row at once, the other untouched.
        fixture.componentRef.setInput('mutedIds', new Set(['2']));
        fixture.detectChanges();
        expect(marks()).toEqual(['France 2 HD:true', 'Arte:false']);

        // It answers again (S2-2): the mark leaves its row.
        fixture.componentRef.setInput('mutedIds', null);
        fixture.detectChanges();
        expect(marks()).toEqual(['France 2 HD:false', 'Arte:false']);

        // 3R-T1, C232 a′: the channels not asked of late carry the hourglass,
        // by their provider id as the ⚠; asked, it leaves their row.
        const unchecked = () =>
            fixture.debugElement
                .queryAll(By.directive(ChannelListItemComponent))
                .map((row) =>
                    (
                        row.componentInstance as ChannelListItemComponent
                    ).unchecked()
                );
        expect(unchecked()).toEqual([false, false]);
        fixture.componentRef.setInput('uncheckedIds', new Set(['7']));
        fixture.detectChanges();
        expect(unchecked()).toEqual([false, true]);
        fixture.componentRef.setInput('uncheckedIds', new Set());
        fixture.detectChanges();
        expect(unchecked()).toEqual([false, false]);

        // 3R-CASE-ROND-SONDE: the channel whose start waits carries the
        // spinner on its row, by its provider id; started, it leaves.
        const starting = () =>
            fixture.debugElement
                .queryAll(By.directive(ChannelListItemComponent))
                .map((row) =>
                    (
                        row.componentInstance as ChannelListItemComponent
                    ).starting()
                );
        expect(starting()).toEqual([false, false]);
        fixture.componentRef.setInput('startingIds', new Set(['2']));
        fixture.detectChanges();
        expect(starting()).toEqual([true, false]);
        expect(
            fixture.nativeElement.querySelectorAll(
                '[data-test-id="channel-list-starting"]'
            ).length
        ).toBe(1);
        fixture.componentRef.setInput('startingIds', new Set());
        fixture.detectChanges();
        expect(starting()).toEqual([false, false]);
    });
});
