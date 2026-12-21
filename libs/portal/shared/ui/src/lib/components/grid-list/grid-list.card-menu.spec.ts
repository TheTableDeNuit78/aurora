import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import {
    type GridCardMenuRequest,
    GridListComponent,
    type GridListItem,
} from './grid-list.component';

// C73 B (Hugo, 18 Nov 2026 at 20:05): the old card's right-click menu
// (`MediaCard.tsx`, « Masquer ce titre »). The grid only says which card and
// where; the page decides whether a menu opens there.
describe('GridListComponent — a card’s menu (cardMenuRequested)', () => {
    let fixture: ComponentFixture<GridListComponent>;
    let host: HTMLElement;
    let requests: GridCardMenuRequest[];

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
        })
            .overrideComponent(GridListComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(GridListComponent);
        host = fixture.nativeElement as HTMLElement;
        requests = [];
        fixture.componentInstance.cardMenuRequested.subscribe((request) =>
            requests.push(request)
        );
    });

    const films = (): GridListItem[] => [
        { xtream_id: 11, title: 'Dune' },
        { xtream_id: 12, title: 'Alien' },
    ];
    const cards = () => {
        fixture.componentRef.setInput('items', films());
        fixture.componentRef.setInput('type', 'vod');
        fixture.componentRef.setInput('auroraCards', true);
        fixture.detectChanges();
        return Array.from(host.querySelectorAll<HTMLElement>('mat-card'));
    };

    it('names the card and the pointer, and leaves the native menu to the page', () => {
        const event = new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: 140,
            clientY: 220,
        });
        cards()[1].dispatchEvent(event);

        expect(requests).toHaveLength(1);
        expect(requests[0].item).toEqual({ xtream_id: 12, title: 'Alien' });
        expect([requests[0].clientX, requests[0].clientY]).toEqual([140, 220]);
        expect(requests[0].event).toBe(event);
        expect(event.defaultPrevented).toBe(false);
    });

    it('opens from the middle of the card from the keyboard (no pointer)', () => {
        const card = cards()[0];
        jest.spyOn(card, 'getBoundingClientRect').mockReturnValue({
            left: 100,
            top: 50,
            width: 160,
            height: 240,
        } as DOMRect);
        card.dispatchEvent(
            new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
        );

        expect([requests[0].clientX, requests[0].clientY]).toEqual([180, 170]);
    });
});
