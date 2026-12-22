import { effect, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { GridListComponent } from './grid-list.component';
import type { GridTopTitleAnchor } from './grid-top-title-anchor';

/**
 * C123 2 (Hugo, 24 Nov 2026: « deux oui »): a new cover size keeps the same
 * title at the top. A tiny layout engine for jsdom: the cards `columns` a
 * row, rows 300px apart, the grid 400px below the scroller's top (the
 * showcase above it), the bar and the header 72px high (`scroll-padding-top`).
 * The size reaches the layout as in the app: the store changes at once, an
 * effect writes it on the page at the next render (`app.component.ts`).
 */
const PITCH = 300;
const GRID_OFFSET = 400;
const LINE = 72;

const rect = (top: number, height: number) =>
    ({
        top,
        height,
        bottom: top + height,
        left: 0,
        right: 600,
        width: 600,
    }) as DOMRect;

describe('GridListComponent keeps the title at the top (C123 2)', () => {
    let fixture: ComponentFixture<GridListComponent>;
    let host: HTMLElement;
    const layout = { columns: 4 };
    const size = signal(4);

    const cards = () =>
        Array.from(host.querySelectorAll<HTMLElement>('mat-card'));
    const render = async () => {
        for (let pass = 0; pass < 3; pass++) {
            TestBed.tick();
            await fixture.whenStable();
        }
    };

    function installLayout(): void {
        let scrollTop = 0;
        Object.defineProperty(host, 'scrollTop', {
            get: () => scrollTop,
            set: (value: number) => (scrollTop = value),
        });
        Object.defineProperty(host, 'clientHeight', { value: 600 });
        host.getBoundingClientRect = () => rect(0, 600);
        const realStyle = window.getComputedStyle.bind(window);
        jest.spyOn(window, 'getComputedStyle').mockImplementation((element) =>
            element === host
                ? ({
                      overflowY: 'auto',
                      scrollPaddingTop: `${LINE}px`,
                  } as CSSStyleDeclaration)
                : realStyle(element)
        );
        jest.spyOn(
            HTMLElement.prototype,
            'getBoundingClientRect'
        ).mockImplementation(function (this: HTMLElement) {
            const grid = this.closest<HTMLElement>('.grid-list__grid');
            if (this.tagName !== 'MAT-CARD' || !grid) return rect(0, 0);
            const index = Array.from(
                grid.querySelectorAll(':scope > mat-card')
            ).indexOf(this);
            const row = Math.floor(index / layout.columns);
            return rect(GRID_OFFSET + row * PITCH - host.scrollTop, PITCH - 16);
        });
    }

    beforeEach(async () => {
        layout.columns = 4;
        size.set(4);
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
        host = fixture.nativeElement;
        installLayout();
        // The app's effect: the size drawn on the page at the next render.
        TestBed.runInInjectionContext(() =>
            effect(() => {
                layout.columns = size();
            })
        );
        fixture.componentRef.setInput(
            'items',
            Array.from({ length: 200 }, (_, index) => ({
                stream_id: 1000 + index,
                name: `Movie ${index}`,
            }))
        );
        await render();
    });

    afterEach(() => jest.restoreAllMocks());

    it('brings the title half hidden under the header back there once the new size is drawn', async () => {
        // Row 5 (cards 20-23): its top 40px under the header, its title shown.
        host.scrollTop = GRID_OFFSET + 5 * PITCH - LINE + 40;
        const anchor = cards()[20];
        expect(anchor.getBoundingClientRect().top).toBe(LINE - 40);
        let changes = 0;

        fixture.componentInstance.topTitle.keep(() => {
            changes += 1;
            size.set(7);
        });
        // The size asked for; the page not drawn yet, nothing moved. The
        // browser's own anchoring is off: it would hold another card.
        expect(changes).toBe(1);
        expect(layout.columns).toBe(4);
        expect(host.scrollTop).toBe(1868);
        expect(host.style.overflowAnchor).toBe('none');

        await render();
        // 7 a row: card 20 in row 2, its top on the line, fully shown.
        expect(layout.columns).toBe(7);
        expect(anchor.getBoundingClientRect().top).toBe(LINE);
        expect(host.scrollTop).toBe(GRID_OFFSET + 2 * PITCH - LINE);
        expect(host.style.overflowAnchor).toBe('');
        expect(changes).toBe(1);
    });

    const resize = async (columns: number) => {
        fixture.componentInstance.topTitle.keep(() => size.set(columns));
        await render();
        expect(layout.columns).toBe(columns);
    };
    const rowOnLine = (row: number) => GRID_OFFSET + row * PITCH - LINE;

    it('keeps the same title through two sizes in a row, never drifting (4-12)', async () => {
        // Row 5 (cards 20-23) at the top, 40px of it under the header.
        host.scrollTop = rowOnLine(5) + 40;
        const anchor = cards()[20];

        // 7 a row: card 20 is the last of row 2 (cards 14-20), on the line.
        await resize(7);
        expect(anchor.getBoundingClientRect().top).toBe(LINE);
        expect(host.scrollTop).toBe(rowOnLine(2));

        // Back to 4: card 20 again, not card 14 (the row's first), which
        // would bring row 3 to the top — the page a row higher each round.
        await resize(4);
        expect(anchor.getBoundingClientRect().top).toBe(LINE);
        expect(host.scrollTop).toBe(rowOnLine(5));
        await resize(7);
        await resize(4);
        expect(host.scrollTop).toBe(rowOnLine(5));
    });

    it('takes the first title of the top row again once scrolled to another row', async () => {
        host.scrollTop = rowOnLine(5) + 40;
        await resize(7);
        // A hand scrolls row 4 (cards 28-34) to the top.
        host.scrollTop = rowOnLine(4) + 40;
        await resize(4);
        expect(cards()[28].getBoundingClientRect().top).toBe(LINE);
        expect(host.scrollTop).toBe(rowOnLine(7));
    });

    it('does not keep a card the grid re-used for another title', async () => {
        host.scrollTop = rowOnLine(5) + 40;
        await resize(7);
        // Another list, the same cards: card 20 shows another title now.
        fixture.componentRef.setInput(
            'items',
            Array.from({ length: 200 }, (_, index) => ({
                stream_id: 5000 + index,
                name: `Other ${index}`,
            }))
        );
        await render();
        host.scrollTop = rowOnLine(2);
        expect(cards()[20].dataset['catalogFocusKey']).toBe('5020');
        // The top row's first title (card 14), not the re-used card 20.
        await resize(4);
        expect(cards()[14].getBoundingClientRect().top).toBe(LINE);
        expect(host.scrollTop).toBe(rowOnLine(3));
    });

    it('keeps the title a return from Settings brought back through the next size (4-12-RETOUR-REGLAGES-F4)', async () => {
        // Row 5 (cards 20-23) at the top at 4 a row: the page notes card 20.
        host.scrollTop = rowOnLine(5) + 40;
        const anchor = fixture.componentInstance.topTitle.anchor();
        expect(anchor?.key).toBe('1020');
        // 7 a row chosen in Settings, drawn while the page was away; the px
        // given back are those of 4 a row, then the title is brought back.
        size.set(7);
        await render();
        expect(
            fixture.componentInstance.topTitle.restore(
                anchor as GridTopTitleAnchor
            )
        ).toBe(true);
        // Card 20, the last of row 2 (cards 14-20), on the line.
        expect(cards()[20].getBoundingClientRect().top).toBe(LINE);
        expect(host.scrollTop).toBe(rowOnLine(2));

        // Off to Settings again: the page notes card 20 still, not card 14
        // (the row's first) — two sizes chosen there would bring row 3 to
        // the top at 4 a row.
        expect(fixture.componentInstance.topTitle.anchor()).toEqual({
            key: '1020',
            layout: anchor?.layout.replace('4x', '7x'),
            fromLine: 0,
        });

        // The next size keeps card 20 as well.
        await resize(4);
        expect(cards()[20].getBoundingClientRect().top).toBe(LINE);
        expect(host.scrollTop).toBe(rowOnLine(5));
    });

    it('moves nothing at the top of the page', async () => {
        let changes = 0;
        fixture.componentInstance.topTitle.keep(() => {
            changes += 1;
            size.set(7);
        });
        expect(changes).toBe(1);
        expect(host.style.overflowAnchor).toBe('');
        await render();
        expect(layout.columns).toBe(7);
        expect(host.scrollTop).toBe(0);
    });
});
