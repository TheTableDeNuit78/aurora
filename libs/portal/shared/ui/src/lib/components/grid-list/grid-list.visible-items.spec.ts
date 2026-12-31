import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import {
    GridListComponent,
    GridListItem,
    GridTileProgram,
} from './grid-list.component';
import {
    GRID_PAGE_SCROLLER,
    GRID_VISIBLE_SETTLE_MS,
} from './grid-visible-items';

/**
 * C88 A (Hugo, 19 Nov 2026 at 19:12, « C88 A »): Direct's tiles show the
 * programme on air, asked for the tiles on screen only. A tiny jsdom layout:
 * 3 columns, rows 100px apart, the grid 10px below the top of a 200px
 * scroll viewport (the grid is not windowed on a PC: every card renders).
 */
const COLUMNS = 3;
const PITCH = 100;
const GRID_OFFSET = 10;
const VIEWPORT = 200;

const rect = (top: number, height: number) =>
    ({ top, height, bottom: top + height, left: 0, right: 600 }) as DOMRect;

/** `page` is what scrolls: the grid itself, or the page it is laid out in. */
function installLayout(host: HTMLElement, page = host): void {
    // Direct's list view: one row per channel, the same pitch.
    const columns = () =>
        host.classList.contains('grid-list--rows') ? 1 : COLUMNS;
    let scrollTop = 0;
    Object.defineProperty(page, 'scrollTop', {
        get: () => scrollTop,
        set: (value: number) => (scrollTop = value),
    });
    Object.defineProperty(page, 'clientHeight', { value: VIEWPORT });
    page.getBoundingClientRect = () => rect(0, VIEWPORT);
    const realStyle = window.getComputedStyle.bind(window);
    jest.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
        if (element === page) {
            return { overflowY: 'auto' } as CSSStyleDeclaration;
        }
        if ((element as HTMLElement).classList?.contains('grid-list__grid')) {
            return {
                gridTemplateColumns: Array(columns()).fill('148px').join(' '),
                rowGap: '12px',
            } as CSSStyleDeclaration;
        }
        return realStyle(element);
    });
    jest.spyOn(
        HTMLElement.prototype,
        'getBoundingClientRect'
    ).mockImplementation(function (this: HTMLElement) {
        const grid = this.closest<HTMLElement>('.grid-list__grid');
        const gridTop = GRID_OFFSET - page.scrollTop;
        if (this.matches('.grid-list__grid')) return rect(gridTop, 100_000);
        if (this.tagName !== 'MAT-CARD' || !grid) return rect(0, 0);
        const index = Array.from(
            grid.querySelectorAll(':scope > mat-card')
        ).indexOf(this);
        return rect(
            gridTop + Math.floor(index / columns()) * PITCH,
            PITCH - 12
        );
    });
}

const channels = (count: number): GridListItem[] =>
    Array.from({ length: count }, (_, index) => ({
        xtream_id: 100 + index,
        title: `FR: Chaîne ${index}`,
        num: index + 1,
    }));

const settle = () =>
    new Promise((resolve) => setTimeout(resolve, GRID_VISIBLE_SETTLE_MS + 60));

/**
 * What follows happens in the same instant, however long a busy machine
 * takes to render it: past the wait, a new list counts as a still grid.
 */
const holdClock = () => {
    const now = performance.now();
    jest.spyOn(performance, 'now').mockReturnValue(now);
};

describe('GridListComponent — the tiles on screen and their programme (C88 A)', () => {
    let fixture: ComponentFixture<GridListComponent>;
    let host: HTMLElement;
    let reported: (readonly GridListItem[])[];
    /** What a scroll passed over, told as it came. */
    let passed: (readonly GridListItem[])[];

    const render = async () => {
        for (let pass = 0; pass < 3; pass++) {
            TestBed.tick();
            await fixture.whenStable();
        }
    };
    const ids = (slice: readonly GridListItem[] | undefined) =>
        (slice ?? []).map((item) => item.xtream_id);

    async function create(
        items: GridListItem[],
        programs: ReadonlyMap<string, GridTileProgram> | null,
        loading = false,
        page?: HTMLElement
    ): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
            providers: page
                ? [{ provide: GRID_PAGE_SCROLLER, useValue: page }]
                : [],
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
        installLayout(host, page);
        reported = [];
        passed = [];
        fixture.componentInstance.visibleItemsChange.subscribe((visible) =>
            reported.push(visible)
        );
        fixture.componentRef.setInput('items', items);
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('auroraTiles', true);
        fixture.componentRef.setInput('tilePrograms', programs);
        fixture.componentRef.setInput(
            'tilesPassing',
            (visible: readonly GridListItem[]) => passed.push(visible)
        );
        fixture.componentRef.setInput('isLoading', loading);
        await render();
    }

    afterEach(() => jest.restoreAllMocks());

    it('says nothing on every grid that asks for no programme', async () => {
        await create(channels(30), null);
        await settle();
        host.scrollTop = 500;
        host.dispatchEvent(new Event('scroll'));
        await settle();
        expect(reported).toEqual([]);
        expect(passed).toEqual([]);
    });

    it('reports the rows on screen and one more each side in the render that lays them out, a scroll once the grid is still', async () => {
        await create(channels(30), new Map());
        // H26 5-11: no wait before the first slice — rows 0 to 2 on screen
        // (0-200px), plus row 3: 12 tiles.
        expect(reported).toHaveLength(1);
        expect(ids(reported.at(-1))).toEqual(
            Array.from({ length: 12 }, (_, i) => 100 + i)
        );
        await settle();
        expect(reported).toHaveLength(1);

        // Scrolled to 500px: nothing while the grid may still move, then
        // rows 4 to 6 on screen, rows 3 and 7 around.
        host.scrollTop = 500;
        host.dispatchEvent(new Event('scroll'));
        await render();
        expect(reported).toHaveLength(1);
        await settle();
        expect(ids(reported.at(-1))).toEqual(
            Array.from({ length: 15 }, (_, i) => 109 + i)
        );

        // A scroll that keeps the same rows says nothing new.
        const count = reported.length;
        host.scrollTop = 495;
        host.dispatchEvent(new Event('scroll'));
        await settle();
        expect(reported).toHaveLength(count);
    });

    // 4.60: the favourites' « Tout » scrolls as one page, its grid laid out
    // whole in it. Read as its own scroller, the grid said every channel.
    it('reports the rows the page around it shows, when that page scrolls and not the grid (4.60)', async () => {
        const page = document.createElement('div');
        await create(channels(30), new Map(), false, page);
        expect(ids(reported.at(-1))).toEqual(
            Array.from({ length: 12 }, (_, i) => 100 + i)
        );
        await settle();
        expect(reported).toHaveLength(1);

        page.scrollTop = 500;
        page.dispatchEvent(new Event('scroll'));
        await settle();
        expect(ids(reported.at(-1))).toEqual(
            Array.from({ length: 15 }, (_, i) => 109 + i)
        );
    });

    it('reports a new list (a category, a sort) even on the same rows', async () => {
        await create(channels(30), new Map());
        await settle();
        const next = channels(30).reverse();
        fixture.componentRef.setInput('items', next);
        await render();
        await settle();
        expect(ids(reported.at(-1))[0]).toBe(129);
    });

    // H26 5-11, the cause's lock: a category click on Direct asked for its
    // tiles' programmes 300 ms after the tiles were drawn, so even those
    // already in the cache showed that late (318 ms from the click, 300 of
    // them this wait; 27 Nov 2026, 06:58).
    it('reports a new list in the render that lays it out, without waiting for the grid to settle (5-11)', async () => {
        await create(channels(30), new Map());
        await settle();
        const before = reported.length;
        fixture.componentRef.setInput('items', channels(30).reverse());
        await render();
        expect(reported).toHaveLength(before + 1);
        expect(ids(reported.at(-1))[0]).toBe(129);
        await settle();
        expect(reported).toHaveLength(before + 1);
    });

    it('reports the tiles once their cards replace the skeletons, in that render (5-11)', async () => {
        await create(channels(30), new Map(), true);
        expect(reported).toEqual([]);
        fixture.componentRef.setInput('isLoading', false);
        await render();
        expect(ids(reported.at(-1))).toHaveLength(12);
        await settle();
        expect(reported).toHaveLength(1);
    });

    // No more asking than before: a burst of lists is told twice at most,
    // a next page during a scroll waits for the grid to settle, and the same
    // tiles are never told twice.
    it('tells a burst of new lists twice at most: the first at once, the last once still (5-11)', async () => {
        await create(channels(30), new Map());
        await settle();
        const before = reported.length;
        const lists = [
            channels(30).reverse(),
            channels(30).slice(3),
            channels(30).slice(6),
        ];
        holdClock();
        for (const list of lists) {
            fixture.componentRef.setInput('items', list);
            await render();
        }
        expect(reported).toHaveLength(before + 1);
        await settle();
        expect(reported).toHaveLength(before + 2);
        expect(ids(reported.at(-1))[0]).toBe(106);
    });

    it('waits for the grid to settle before telling a next page added during a scroll (5-11)', async () => {
        await create(channels(30), new Map());
        await settle();
        const before = reported.length;
        host.scrollTop = 500;
        host.dispatchEvent(new Event('scroll'));
        const firstPage = fixture.componentInstance.items();
        fixture.componentRef.setInput('items', [
            ...firstPage,
            ...channels(60).slice(30),
        ]);
        await render();
        expect(reported).toHaveLength(before);
        await settle();
        expect(reported).toHaveLength(before + 1);
        expect(ids(reported.at(-1))[0]).toBe(109);
    });

    it('never tells the same tiles twice, a new list holding them as they were (5-11)', async () => {
        await create(channels(30), new Map());
        await settle();
        const before = reported.length;
        fixture.componentRef.setInput('items', [
            ...fixture.componentInstance.items(),
        ]);
        await render();
        await settle();
        expect(reported).toHaveLength(before);
    });

    // The old list view of Direct (direct.md § 6 point 5): the rows show
    // other channels than the tiles at the same scroll, the grid's box
    // unchanged — no scroll, no resize, no new list to tell it.
    it('reports the channels on screen anew when the tiles become rows', async () => {
        await create(channels(30), new Map());
        await settle();
        host.scrollTop = 500;
        host.dispatchEvent(new Event('scroll'));
        await settle();
        expect(ids(reported.at(-1))[0]).toBe(109);

        fixture.componentRef.setInput('listRows', true);
        await render();
        await settle();
        // One channel a row: rows 4 to 6 on screen, rows 3 and 7 around.
        expect(ids(reported.at(-1))).toEqual([103, 104, 105, 106, 107]);
    });

    // The locks of the cause (5-DIRECT-TUILES-PROGRAMME-300-MS-F6): what this
    // PC knew of a tile waited for the scroll to stand still for 300 ms, and
    // each programme shown put that wait back.
    describe('the tiles a scroll is passing over', () => {
        const scrollTo = (top: number) => {
            host.scrollTop = top;
            host.dispatchEvent(new Event('scroll'));
        };

        it('are told as they come, each row once, the cards measured once', async () => {
            await create(channels(60), new Map());
            await settle();
            expect(passed).toEqual([]);
            const styles = jest.mocked(window.getComputedStyle);
            styles.mockClear();

            scrollTo(500);
            expect(passed.map((slice) => ids(slice)[0])).toEqual([109]);
            expect(ids(passed[0])).toHaveLength(15);
            scrollTo(495);
            expect(passed).toHaveLength(1);
            scrollTo(900);
            expect(passed.map((slice) => ids(slice)[0])).toEqual([109, 121]);
            expect(styles).not.toHaveBeenCalled();
            // The provider's turn comes once the grid is still, as before.
            expect(reported).toHaveLength(1);
            await settle();
            expect(reported.map((slice) => ids(slice)[0])).toEqual([100, 121]);
            expect(passed).toHaveLength(2);

            // Other cards under the same scroll, right after a new list:
            // measured again.
            await settle();
            holdClock();
            fixture.componentRef.setInput('items', channels(60).reverse());
            await render();
            expect(ids(reported.at(-1))[0]).toBe(138);
            fixture.componentRef.setInput('listRows', true);
            await render();
            expect(ids(passed.at(-1))[0]).toBe(152);
        });

        it('are told of a next page, and of new lists faster than the wait', async () => {
            await create(channels(6), new Map());
            await settle();
            fixture.componentRef.setInput('items', [
                ...fixture.componentInstance.items(),
                ...channels(30).slice(6),
            ]);
            await render();
            expect(ids(passed.at(-1))).toHaveLength(12);
            await settle();
            await settle();

            const before = passed.length;
            holdClock();
            fixture.componentRef.setInput('items', channels(30).reverse());
            await render();
            fixture.componentRef.setInput('items', channels(30).slice(3));
            await render();
            // The first went to `visibleItemsChange`, in its render.
            expect(passed.slice(before).map((slice) => ids(slice)[0])).toEqual([
                103,
            ]);
        });

        it('do not wait longer for a programme that arrives', async () => {
            await create(channels(30), new Map());
            await settle();
            jest.useFakeTimers();
            try {
                scrollTo(500);
                jest.advanceTimersByTime(GRID_VISIBLE_SETTLE_MS - 50);
                fixture.componentRef.setInput(
                    'tilePrograms',
                    new Map<string, GridTileProgram>()
                );
                TestBed.tick();
                expect(reported).toHaveLength(1);
                jest.advanceTimersByTime(50);
                expect(ids(reported.at(-1))[0]).toBe(109);
            } finally {
                jest.useRealTimers();
            }
        });
    });

    it('draws the programme and its bar on the tile, and says it with the name', async () => {
        const programs = new Map<string, GridTileProgram>([
            [
                '101',
                {
                    program: {
                        title: 'Le Journal',
                        start: '2026-11-19 20:00:00',
                        stop: '2026-11-19 20:40:00',
                    } as GridTileProgram['program'],
                    progress: 25,
                },
            ],
        ]);
        await create(channels(3), programs);
        const cards = Array.from(host.querySelectorAll('mat-card'));
        const now = cards[1].querySelector('.channel-tile-now-title');
        expect(now?.textContent).toContain('Le Journal');
        // Its whole title on hover, as the old `.nnNow`.
        expect(now?.getAttribute('title')).toBe('Le Journal');
        expect(
            cards[1].querySelector<HTMLElement>('.channel-tile-bar-fill')?.style
                .width
        ).toBe('25%');
        expect(cards[1].getAttribute('aria-label')).toBe(
            'FR 2 Chaîne 1, Le Journal'
        );
        // A tile with nothing found: its name alone, no bar.
        expect(cards[0].querySelector('.channel-tile-now-title')).toBeNull();
        expect(cards[0].querySelector('.channel-tile-bar')).toBeNull();
        expect(cards[0].getAttribute('aria-label')).toBe('FR 1 Chaîne 0');
    });

    it('says the grid is gone, so nothing is asked for its tiles any more', async () => {
        await create(channels(30), new Map());
        await settle();
        expect(ids(reported.at(-1))).toHaveLength(12);
        fixture.destroy();
        expect(reported.at(-1)).toEqual([]);
    });

    it('follows a list view, one channel a row: fewer on screen', async () => {
        await create(channels(30), new Map());
        fixture.componentRef.setInput('listRows', true);
        await render();
        await settle();
        // One channel a row: rows 0 to 2 seen, row 3 around.
        expect(ids(reported.at(-1))).toEqual([100, 101, 102, 103]);
    });

    it('says nothing new when a next page is laid under the screen', async () => {
        await create(channels(15), new Map());
        await settle();
        const before = reported.length;
        fixture.componentRef.setInput('items', [
            ...fixture.componentInstance.items(),
            ...channels(30).slice(15),
        ]);
        await render();
        await settle();
        expect(reported).toHaveLength(before);
    });
});
