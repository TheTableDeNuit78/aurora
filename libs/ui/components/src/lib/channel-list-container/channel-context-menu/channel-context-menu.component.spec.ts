import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatMenuTrigger } from '@angular/material/menu';
import { TranslateModule } from '@ngx-translate/core';
import { ChannelContextMenuComponent } from './channel-context-menu.component';

describe('ChannelContextMenuComponent', () => {
    let fixture: ComponentFixture<ChannelContextMenuComponent>;

    function render(inputs: Partial<Record<string, unknown>>) {
        TestBed.configureTestingModule({
            imports: [ChannelContextMenuComponent, TranslateModule.forRoot()],
        });
        fixture = TestBed.createComponent(ChannelContextMenuComponent);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture.componentInstance;
    }

    async function openAt(clientX: number, clientY: number) {
        fixture.componentInstance.open({ clientX, clientY });
        fixture.detectChanges();
        await Promise.resolve();
        fixture.detectChanges();
    }

    function panel(): HTMLElement | null {
        return document.querySelector(
            '.cdk-overlay-container .mat-mdc-menu-panel'
        );
    }

    /** Each row as "icon label"; Material projects the icon outside the label span. */
    // Each row: its icon's registry name (C99 A: no icon font, so no
    // ligature text), then its words.
    function rowTexts(): string[] {
        return rows().map(
            (row) =>
                `${row.querySelector('mat-icon')?.getAttribute('data-mat-icon-name')} ${row
                    .querySelector('.mat-mdc-menu-item-text')
                    ?.textContent?.trim()}`
        );
    }

    function rows(): HTMLElement[] {
        return Array.from(
            document.querySelectorAll<HTMLElement>(
                '.cdk-overlay-container [mat-menu-item]'
            )
        );
    }

    afterEach(() => {
        fixture?.componentInstance.close();
        fixture?.detectChanges();
        jest.restoreAllMocks();
    });

    it('opens at the pointer with the rows in one order and Remove as a danger row after a divider', async () => {
        render({
            showMapEpg: true,
            showDetails: true,
            openInPlaylistName: 'Living room',
            showHide: true,
            showRemoveFromHistory: true,
        });

        await openAt(144, 188);

        const anchor = fixture.nativeElement.querySelector(
            '.channel-context-menu-anchor'
        ) as HTMLElement;
        expect(anchor.style.left).toBe('144px');
        expect(anchor.style.top).toBe('188px');
        expect(panel()).not.toBeNull();
        expect(rowTexts()).toEqual([
            'settings_remote CHANNELS.MAP_EPG',
            'info CHANNELS.SHOW_DETAILS',
            'open_in_new PORTALS.VIEW_IN_PORTAL_TOOLTIP',
            'visibility_off CHANNELS.HIDE_CHANNEL',
            'delete WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY',
        ]);
        expect(rows()[2].dataset['testid']).toBe('channel-open-in-playlist');
        expect(rows()[3].dataset['testid']).toBe('channel-hide');
        expect(rows()[4].classList).toContain('app-menu-item--danger');
        const divider = panel()?.querySelector('mat-divider');
        expect(divider?.nextElementSibling).toBe(rows()[4]);
    });

    it('renders only the rows the host asks for, without a divider before a lone Remove', async () => {
        render({ showRemoveFromHistory: true });

        await openAt(10, 20);

        expect(rowTexts()).toEqual([
            'delete WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY',
        ]);
        expect(panel()?.querySelector('mat-divider')).toBeNull();

        // « Masquer cette chaîne » alone over it is enough (C704 A).
        fixture.componentRef.setInput('showHide', true);
        fixture.detectChanges();
        expect(panel()?.querySelector('mat-divider')).not.toBeNull();
    });

    it('offers the playlist row for a playlist saved without a name', async () => {
        render({ openInPlaylistName: '' });

        await openAt(10, 20);

        expect(rows()).toHaveLength(1);
        expect(rows()[0].dataset['testid']).toBe('channel-open-in-playlist');
    });

    it('moves an open menu to the new pointer position', async () => {
        render({ showDetails: true });
        await openAt(10, 20);

        await openAt(300, 400);

        const anchor = fixture.nativeElement.querySelector(
            '.channel-context-menu-anchor'
        ) as HTMLElement;
        expect(anchor.style.left).toBe('300px');
        expect(anchor.style.top).toBe('400px');
        expect(panel()).not.toBeNull();
    });

    // C83 B: each edge, and the margins, are held by the card's menu
    // (`catalog-card-menu.component.spec.ts`), on the same code.
    it('stays at the pointer in the corner of the window, slid up and left just enough', async () => {
        const [x, y] = [window.innerWidth - 30, window.innerHeight - 20];
        const native = Element.prototype.getBoundingClientRect;
        // Where Material puts it there: before and above the pointer.
        jest.spyOn(
            Element.prototype,
            'getBoundingClientRect'
        ).mockImplementation(function (this: Element) {
            return this.classList.contains('cdk-overlay-pane')
                ? new DOMRect(x - 230, y - 64, 230, 64)
                : native.call(this);
        });
        const placedAgain = jest.spyOn(
            MatMenuTrigger.prototype,
            'updatePosition'
        );
        render({ showHide: true });
        await openAt(x, y);

        const anchor = fixture.nativeElement.querySelector(
            '.channel-context-menu-anchor'
        ) as HTMLElement;
        expect([anchor.style.left, anchor.style.top]).toEqual([
            `${window.innerWidth - 20}px`,
            `${window.innerHeight - 4}px`,
        ]);
        expect(placedAgain).toHaveBeenCalledTimes(1);
    });

    it('reports each row to the host', async () => {
        const menu = render({
            showMapEpg: true,
            showDetails: true,
            openInPlaylistName: 'Living room',
            showHide: true,
            showRemoveFromHistory: true,
        });
        const picked: string[] = [];
        menu.mapEpg.subscribe(() => picked.push('map-epg'));
        menu.details.subscribe(() => picked.push('details'));
        menu.openInPlaylist.subscribe(() => picked.push('open-in-playlist'));
        menu.hideChannel.subscribe(() => picked.push('hide'));
        menu.removeFromHistory.subscribe(() => picked.push('remove'));

        for (let index = 0; index < 5; index++) {
            await openAt(10, 20);
            rows()[index].click();
            fixture.detectChanges();
        }

        expect(picked).toEqual([
            'map-epg',
            'details',
            'open-in-playlist',
            'hide',
            'remove',
        ]);
    });
});
