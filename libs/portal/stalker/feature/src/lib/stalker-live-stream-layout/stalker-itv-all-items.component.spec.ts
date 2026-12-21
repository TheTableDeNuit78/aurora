import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import {
    GridListComponent,
    LiveShowcaseToolbarComponent,
    LiveTilesPageComponent,
} from '@iptvnator/portal/shared/ui';
import { StalkerItvChannel } from '@iptvnator/portal/stalker/data-access';
import {
    StalkerItvAllItemsComponent,
    stalkerLiveTile,
} from './stalker-itv-all-items.component';

function buildChannels(count: number): StalkerItvChannel[] {
    return Array.from({ length: count }, (_, index) => ({
        id: `ch-${index}`,
        cmd: `ffrt4://itv/${index}`,
        name: `Channel ${index}`,
        o_name: `Channel ${index}`,
        number: String(index + 1),
        logo: `logo-${index}.png`,
        is_series: null,
    }));
}

const PROGRAM = {
    start: '2026-11-02T19:00:00Z',
    stop: '2026-11-02T20:00:00Z',
    channel: 'ch-0',
    title: 'Evening news',
    desc: null,
    category: null,
};

describe('stalkerLiveTile', () => {
    it('gives a portal’s channel the fields Direct’s tile reads', () => {
        const tile = stalkerLiveTile({
            ...buildChannels(1)[0],
            id: 42,
            o_name: 'FR: TF1',
            name: 'TF1',
            number: '7',
        });
        expect(tile).toMatchObject({
            xtream_id: '42',
            title: 'FR: TF1',
            num: '7',
            stream_icon: 'logo-0.png',
        });
        expect('is_series' in tile).toBe(false);
        expect(
            stalkerLiveTile({ ...buildChannels(1)[0], o_name: '' }).title
        ).toBe('Channel 0');
    });
});

describe('StalkerItvAllItemsComponent', () => {
    let fixture: ComponentFixture<StalkerItvAllItemsComponent>;
    let component: StalkerItvAllItemsComponent;

    const set = (inputs: Record<string, unknown>) => {
        for (const [name, value] of Object.entries(inputs))
            fixture.componentRef.setInput(name, value);
        fixture.detectChanges();
    };
    const page = (): LiveTilesPageComponent<StalkerItvChannel> =>
        fixture.debugElement.query(By.directive(LiveTilesPageComponent))
            .componentInstance;
    const toolbar = (): LiveShowcaseToolbarComponent | undefined =>
        fixture.debugElement.query(By.directive(LiveShowcaseToolbarComponent))
            ?.componentInstance;
    const element = (selector: string): HTMLElement | null =>
        (fixture.nativeElement as HTMLElement).querySelector(selector);

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [StalkerItvAllItemsComponent, TranslateModule.forRoot()],
        });
        fixture = TestBed.createComponent(StalkerItvAllItemsComponent);
        component = fixture.componentInstance;
    });

    it('shows the portal’s channels on Direct’s own page, in the order it is given', () => {
        const channels = buildChannels(120);
        const rows = [...channels].reverse();
        set({ channels, rows });

        expect(page().channels()).toBe(channels);
        expect(page().rows()).toBe(rows);
        expect(page().items()[0]).toMatchObject({ xtream_id: 'ch-119' });
        expect(element('mat-card')).not.toBeNull();
        // IPTVnator's own view is gone, with its head and its toggle.
        expect(element('mat-button-toggle-group')).toBeNull();
        expect(element('.overview-restore')).toBeNull();
    });

    // C514 A (Hugo, 11 Dec 2026): one click starts a channel, and the rest of
    // a double click starts nothing more.
    it.each(['grid', 'list'] as const)(
        'starts a channel on one click in the %s view',
        (view) => {
            const activate = jest.fn();
            component.channelActivated.subscribe(activate);
            const rows = buildChannels(3);
            set({ channels: rows, rows });
            page().liveView.set(view);
            fixture.detectChanges();

            element('mat-card')?.click();
            expect(activate).toHaveBeenCalledTimes(1);
            expect(activate).toHaveBeenCalledWith(rows[0]);
            page().liveView.set('grid');
        }
    );

    it('asks the portal for its channels again with the toolbar’s « Rafraîchir »', () => {
        const refresh = jest.fn();
        component.refreshRequested.subscribe(refresh);
        const rows = buildChannels(2);
        set({ channels: rows, rows });

        expect(toolbar()?.canRefresh()).toBe(true);
        element('[data-test-id="live-refresh"]')?.click();
        expect(refresh).toHaveBeenCalledTimes(1);

        // While it runs the channels stay, and the button says so.
        set({ loading: true });
        expect(toolbar()?.refreshing()).toBe(true);
        expect(toolbar()?.canRefresh()).toBe(false);
        expect(element('mat-card')).not.toBeNull();
        expect(element('.all-items-progress')).toBeNull();
    });

    it('offers neither the list’s field nor « Catégories »: a portal has no masks', () => {
        const rows = buildChannels(2);
        set({ channels: rows, rows });

        expect(element('app-live-list-search')).toBeNull();
        expect(element('[data-test-id="live-manage-categories"]')).toBeNull();
        expect(element('[data-test-id="live-sort-select"]')).not.toBeNull();
        expect(page().guideCount()).toBeNull();
    });

    it('counts the favourites the portal still lists, and marks their tiles', () => {
        const toggled = jest.fn();
        component.favoriteToggled.subscribe(toggled);
        const rows = buildChannels(3);
        set({
            channels: rows,
            rows,
            favoriteIds: new Set(['ch-1', 'gone']),
        });

        expect(component.favoriteCount()).toBe(1);
        expect(page().favorites()).toBe(1);
        const grid: GridListComponent = fixture.debugElement.query(
            By.directive(GridListComponent)
        ).componentInstance;
        expect([...(grid.favoriteIds() ?? [])]).toContain('ch-1');
        grid.favoriteToggled.emit(page().items()[2]);
        expect(toggled).toHaveBeenCalledWith(rows[2]);
    });

    it('writes the programme on air on its tile, and none while the guide is off', () => {
        const rows = buildChannels(1);
        set({
            channels: rows,
            rows,
            showEpg: true,
            epgPrograms: new Map([['ch-0', PROGRAM]]),
            epgProgress: new Map([['ch-0', 35]]),
        });
        expect(component.tilePrograms()?.get('ch-0')).toEqual({
            program: PROGRAM,
            progress: 35,
        });
        expect(element('mat-card')?.textContent).toContain('Evening news');

        set({ showEpg: false });
        expect(component.tilePrograms()).toBeNull();
        expect(element('mat-card')?.textContent).not.toContain('Evening news');
    });

    it('tells the channels drawn, and those on screen, worth asking for', () => {
        const drawn = jest.fn();
        const visible = jest.fn();
        component.drawnChannelsChanged.subscribe(drawn);
        component.visibleChannelsChanged.subscribe(visible);
        const rows = buildChannels(5);
        set({ channels: rows, rows, showEpg: true });
        expect(drawn).toHaveBeenLastCalledWith(rows);
        expect(visible).not.toHaveBeenCalled();
        page().visibleRowsChange.emit(rows.slice(0, 2));
        expect(visible).toHaveBeenCalledWith(rows.slice(0, 2));
    });

    it('says how far the first load is, over the tiles’ skeletons', () => {
        set({
            channels: [],
            rows: [],
            loading: true,
            progress: { loaded: 140, total: 400 },
        });

        expect(element('.grid-skeleton-card')).not.toBeNull();
        expect(element('[role="status"]')?.textContent).toContain(
            'PORTALS.LOADING_ALL_CHANNELS'
        );
        expect(
            element('.all-items-progress')?.textContent?.replace(/\s+/g, '')
        ).toContain('140/400');
        expect(toolbar()).toBeUndefined();
    });
});
