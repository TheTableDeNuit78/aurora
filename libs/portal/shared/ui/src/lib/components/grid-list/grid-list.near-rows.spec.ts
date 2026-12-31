import {
    afterNextRender,
    Component,
    TemplateRef,
    viewChild,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ColumnDrag } from '@iptvnator/ui/components';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { GridListComponent } from './grid-list.component';
import { GRID_WINDOW_KILL_SWITCH_KEY } from './grid-window';

/**
 * 5-FICHE-QUITTEE-LISTE-REVIENT-F3 — the PC's Films and Series keep in the
 * page only the rows near the screen, and nothing looks different.
 *
 * A tiny layout engine for jsdom, as a browser places a CSS grid: the cards
 * `columns` a row, 16px apart, a row as tall as its tallest card (284px with
 * a long title, 266 when all are short), a spacer on a row of its own, the
 * one its style says or the next, as tall as its style says. The grid 400px
 * down a 600px scroller (the showcase
 * above it), the bar and the header 72px high; the offset stops at the end
 * of the page, as a real one does.
 */
const GAP = 16;
const OFFSET = 400;
const VIEWPORT = 600;
const LINE = 72;
const LONG = 284;
const SHORT = 266;

/** `cuts`: a page cut short takes its offset with it, as a browser's does. */
const layout = {
    columns: 4,
    width: 600,
    /** Narrower, the pictures are less tall: each row of cards is, by that. */
    shorter: 0,
    /** The line the cards scroll under: the header grows a row, narrower. */
    line: LINE,
    /** What the header lost of its height: the grid starts that much higher. */
    lost: 0,
    hidden: false,
    cuts: false,
    /** Scrolled by whole pixels, as a browser does. */
    whole: false,
};
/** How many cards were on the page each time a card's height was asked. */
let laidOut: number[] = [];

/** A page's own words for an empty list, as the catalog's showcase gives. */
@Component({ template: '<ng-template #own>Rien</ng-template>' })
class OwnEmptyHost {
    readonly own = viewChild.required<TemplateRef<unknown>>('own');
}

const rect = (top: number, height: number) =>
    ({
        top,
        height,
        bottom: top + height,
        left: 0,
        right: 600,
        width: 600,
    }) as DOMRect;

/** Each row on the page: its height, and the cards or the spacer in it. */
function rowsOf(grid: Element): { height: number; nodes: Element[] }[] {
    const rows: { height: number; nodes: Element[] }[] = [];
    const told: { at: number; height: number; nodes: Element[] }[] = [];
    let cards: Element[] = [];
    const close = () => {
        if (!cards.length) return;
        const long = cards.some((card) =>
            card.getAttribute('aria-label')?.startsWith('Long')
        );
        const height = (long ? LONG : SHORT) - layout.shorter;
        rows.push({ height, nodes: cards });
        cards = [];
    };
    // From card to card, as the grid reads them (`gridCards`): each place asked
    // reads every card, and `children` is a proxy in jsdom, half the time of a
    // whole list read.
    let child = grid.firstElementChild;
    for (; child; child = child.nextElementSibling) {
        if (child.tagName === 'MAT-CARD') {
            cards.push(child);
            if (cards.length === layout.columns) close();
        } else if (child.classList.contains('grid-list__spacer')) {
            const { style } = child as HTMLElement;
            const height = Number.parseFloat(style.height);
            const line = Number(style.getPropertyValue('grid-row'));
            if (line) told.push({ at: line - 1, height, nodes: [child] });
            else {
                close();
                rows.push({ height, nodes: [child] });
            }
        }
    }
    close();
    for (const { at, ...row } of told) rows.splice(at, 0, row);
    return rows;
}

/** Every third row has short titles only, 4 a row; the ids start at `from`. */
const movies = (count: number, from: number) =>
    Array.from({ length: count }, (_, index) => ({
        stream_id: from + index,
        name: `${Math.floor(index / 4) % 3 === 1 ? 'Short' : 'Long'} ${index}`,
    }));

class FakeResizeObserver {
    static all: FakeResizeObserver[] = [];
    readonly nodes = new Set<Element>();
    constructor(private readonly callback: () => void) {
        FakeResizeObserver.all.push(this);
    }
    observe(node: Element) {
        this.nodes.add(node);
    }
    unobserve(node: Element) {
        this.nodes.delete(node);
    }
    disconnect() {
        this.nodes.clear();
    }
    static resized() {
        for (const each of FakeResizeObserver.all) {
            if (each.nodes.size) each.callback();
        }
    }
}

describe('GridListComponent, the rows near the screen', () => {
    let fixture: ComponentFixture<GridListComponent>;
    let host: HTMLElement;
    const realObserver = globalThis.ResizeObserver;

    const cards = () =>
        Array.from(host.querySelectorAll<HTMLElement>('mat-card'));
    const places = () =>
        cards().map((card) =>
            Number(card.getAttribute('aria-label')?.split(' ')[1])
        );
    const card = (place: number) =>
        cards().find((each) =>
            each.getAttribute('aria-label')?.endsWith(` ${place}`)
        ) as HTMLElement;
    const topOf = (place: number) => card(place).getBoundingClientRect().top;
    /** The first title of the row at the top of the screen. */
    const atTop = () =>
        places().find(
            (place) => card(place).getBoundingClientRect().bottom > layout.line
        ) as number;
    /** The same within the grid, wherever the page is scrolled. */
    const topIn = (place: number) => topOf(place) - OFFSET + host.scrollTop;
    const spacers = () => host.querySelectorAll('.grid-list__spacer').length;
    const total = () => {
        const rows = rowsOf(host.querySelector('.grid-list__grid') as Element);
        return rows.reduce((sum, row) => sum + row.height + GAP, -GAP);
    };
    const render = async () => {
        for (let pass = 0; pass < 3; pass++) {
            TestBed.tick();
            await fixture.whenStable();
        }
    };
    /** The first picture painted: the near rows join the screen's. */
    const painted = async () => {
        await new Promise((done) =>
            requestAnimationFrame(() => setTimeout(done))
        );
        await render();
    };
    const scrollTo = async (top: number) => {
        host.scrollTop = top;
        host.dispatchEvent(new Event('scroll'));
        await render();
    };
    /** Down the whole list, a screen at a time: every row was drawn once. */
    const readAll = async () => {
        for (let top = 0; top < OFFSET + total(); top += VIEWPORT) {
            await scrollTo(top);
        }
    };
    /** A page made anew: every height is known, its near rows alone drawn. */
    const openKnown = async (items: object[]) => {
        await open(items);
        await readAll();
        await comeBack(items, () => undefined);
        await render();
    };
    /** Where every row of `count` titles is, drawn all together. */
    const trueTop = (place: number) => {
        let top = 0;
        for (let row = 0; row < Math.floor(place / 4); row++) {
            top += (row % 3 === 1 ? SHORT : LONG) + GAP;
        }
        return top;
    };

    function installLayout(): void {
        let scrollTop = 0;
        const within = (value: number) =>
            Math.max(0, Math.min(value, OFFSET + total() - VIEWPORT));
        Object.defineProperty(host, 'scrollTop', {
            get: () => {
                if (layout.cuts) scrollTop = within(scrollTop);
                return scrollTop;
            },
            set: (value: number) => {
                scrollTop = within(value);
                if (layout.whole) scrollTop = Math.floor(scrollTop);
            },
        });
        host.scrollTo = ((to: ScrollToOptions) => {
            host.scrollTop = to.top ?? 0;
        }) as typeof host.scrollTo;
        Object.defineProperty(host, 'clientHeight', { value: VIEWPORT });
        Object.defineProperty(host, 'scrollHeight', {
            get: () => OFFSET + total(),
        });
        host.getBoundingClientRect = () => rect(0, VIEWPORT);
    }

    /** The grid on a page just made, nothing drawn yet. */
    async function create(items: object[], near = true): Promise<void> {
        await TestBed.configureTestingModule({ imports: [GridListComponent] })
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
        fixture.componentRef.setInput('nearRows', near);
        fixture.componentRef.setInput('items', items);
    }
    async function open(items: object[], near = true): Promise<void> {
        await create(items, near);
        await render();
    }
    /** The page left, then made anew with the same list, `back` run as the page does. */
    async function comeBack(
        items: object[],
        back: () => void,
        box?: HTMLElement
    ): Promise<void> {
        fixture.destroy();
        TestBed.resetTestingModule();
        await create(items);
        if (box) {
            host.replaceWith(box);
            box.append(host);
        }
        TestBed.runInInjectionContext(() => afterNextRender(back));
        TestBed.tick();
    }

    beforeEach(() => {
        layout.columns = 4;
        layout.width = 600;
        layout.shorter = 0;
        layout.line = LINE;
        layout.lost = 0;
        layout.hidden = false;
        layout.cuts = false;
        layout.whole = false;
        laidOut = [];
        FakeResizeObserver.all = [];
        globalThis.ResizeObserver =
            FakeResizeObserver as unknown as typeof ResizeObserver;
        const realStyle = window.getComputedStyle.bind(window);
        jest.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
            if (element.tagName === 'APP-GRID-LIST' || element === host) {
                return {
                    overflowY: 'auto',
                    scrollPaddingTop: `${layout.line}px`,
                } as CSSStyleDeclaration;
            }
            if (element.classList?.contains('grid-list__grid')) {
                return {
                    gridTemplateColumns: Array(layout.columns)
                        .fill(`${layout.width / layout.columns}px`)
                        .join(' '),
                    gridTemplateRows: rowsOf(element)
                        .map((row) => `${row.height}px`)
                        .join(' '),
                    rowGap: `${GAP}px`,
                } as CSSStyleDeclaration;
            }
            return realStyle(element);
        });
        jest.spyOn(
            HTMLElement.prototype,
            'getBoundingClientRect'
        ).mockImplementation(function (this: HTMLElement) {
            const grid = this.closest<HTMLElement>('.grid-list__grid');
            if (!grid || layout.hidden) return rect(0, 0);
            let top = OFFSET - layout.lost - host.scrollTop;
            if (this === grid) {
                return { ...rect(top, total()), width: layout.width };
            }
            for (const row of rowsOf(grid)) {
                if (row.nodes.includes(this)) return rect(top, row.height);
                top += row.height + GAP;
            }
            return rect(0, 0);
        });
        jest.spyOn(
            HTMLElement.prototype,
            'offsetHeight',
            'get'
        ).mockImplementation(function (this: HTMLElement) {
            // By their name: the selectors the grid itself asks are counted.
            if (this.tagName === 'MAT-CARD') {
                laidOut.push(document.getElementsByTagName('mat-card').length);
            }
            return this.tagName === 'MAT-CARD' && !layout.hidden ? LONG : 0;
        });
    });

    afterEach(() => {
        localStorage.removeItem(GRID_WINDOW_KILL_SWITCH_KEY);
        globalThis.ResizeObserver = realObserver;
        jest.restoreAllMocks();
    });

    it('draws the rows near the screen only, the page as tall as with every card', async () => {
        // Enough for rows gone on both sides of title 120: the first test pays
        // for the file's start too, and it took 15 s on a busy machine.
        const list = movies(160, 10_000);
        await create(list);
        TestBed.tick();
        // The lock on the cause: for its first picture, the row on screen.
        expect(places()).toEqual([0, 1, 2, 3]);
        // Moved before it is painted: the near rows at once.
        host.scrollTop = VIEWPORT;
        host.dispatchEvent(new Event('scroll'));
        TestBed.tick();
        expect(cards().length).toBeGreaterThan(20);
        fixture.destroy();
        TestBed.resetTestingModule();

        await openKnown(list);
        await painted();

        // The showcase over the top of the screen: rows 0 to 3.
        expect(places()).toEqual(Array.from({ length: 16 }, (_, i) => i));
        expect(host.classList).toContain('grid-list--near-rows');
        expect(host.classList).not.toContain('grid-list--windowed');

        await scrollTo(OFFSET + trueTop(120) - LINE);

        // The lock on the cause: never the whole list in the page.
        expect(cards().length).toBeLessThan(45);
        expect(spacers()).toBe(2);
        expect(total()).toBe(trueTop(160) - GAP);
        // Every title where it is with every card drawn.
        expect(topOf(120)).toBe(LINE);
        expect(topOf(124) - topOf(120)).toBe(trueTop(124) - trueTop(120));
    });

    it('keeps the cards still there as the rows change', async () => {
        await open(movies(300, 11_000));
        const asked = jest.spyOn(Element.prototype, 'querySelectorAll');
        await scrollTo(OFFSET + 3000);
        // The page asks for it each time the wheel stops.
        expect(fixture.componentInstance.topTitle.anchor()).not.toBeNull();
        // Read by the grid's own children: a selector walks through every
        // card, inside too, at each step of the wheel.
        const bySelector = asked.mock.calls.filter(([what]) =>
            what.includes('mat-card')
        );
        asked.mockRestore();
        expect(bySelector).toEqual([]);
        const before = cards();
        const [last] = before.slice(-1);
        const place = places().at(-1);

        await scrollTo(OFFSET + 3300);

        expect(places()[0]).toBeGreaterThan(0);
        expect(last.getAttribute('aria-label')).toContain(` ${place}`);
        // The lock on the cause: a row gone past stays, and the wheel back
        // over it builds nothing.
        const after = cards();
        expect(after.length).toBeGreaterThan(before.length);
        expect(after.slice(0, before.length)).toEqual(before);
        await scrollTo(OFFSET + 3000);
        expect(cards()).toEqual(after);

        // The bar dragged far below: the rows near the screen alone.
        await scrollTo(OFFSET + 12_000);
        expect(cards().length).toBeLessThan(45);
        expect(last.isConnected).toBe(false);
    });

    it('builds the rows missing while the list rests, one at a time, and skips the cards measured', async () => {
        const frames: FrameRequestCallback[] = [];
        const idle: (() => void)[] = [];
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation((run) =>
            frames.push(run)
        );
        Object.assign(window, {
            requestIdleCallback: (run: () => void) => idle.push(run),
            cancelIdleCallback: () => undefined,
        });
        /** A frame, then an idle moment, until none is asked for. */
        const rest = async (each: () => void = () => undefined) => {
            for (let turn = 0; turn < 40; turn++) {
                if (!frames.length && !idle.length) return;
                for (const run of frames.splice(0)) run(0);
                idle.shift()?.();
                await render();
                each();
            }
        };
        const laidOut = () =>
            cards().filter(
                (each) => !each.classList.contains('grid-card--measured')
            );
        let now = 0;
        const clock = jest.spyOn(performance, 'now');
        clock.mockImplementation(() => (now += 1000));
        try {
            const list = movies(100, 28_000);
            await openKnown(list);
            await scrollTo(OFFSET + 3000);
            const shown = cards();
            // None has been through a frame at rest: all are laid out.
            expect(laidOut()).toEqual(shown);
            // Rows are missing above the near ones, and below.
            expect(places()[0]).toBeGreaterThan(0);
            const place = places()[8];
            const top = topOf(place);
            card(place).focus();

            let count = shown.length;
            expect(count).toBeLessThan(45);
            // None joins while the column beside them is dragged: the browser
            // would place it too, at each pixel.
            TestBed.inject(ColumnDrag).active.set(true);
            await render();
            await rest(() => expect(cards()).toEqual(shown));
            TestBed.inject(ColumnDrag).active.set(false);
            await render();
            await rest(() => {
                expect(cards().length - count).toBeLessThanOrEqual(4);
                count = cards().length;
            });

            // The wheel finds every card, as when all were drawn at once.
            expect(places()).toEqual(Array.from({ length: 100 }, (_, i) => i));
            expect(shown.every((each) => each.isConnected)).toBe(true);
            expect(topOf(place)).toBe(top);
            expect(spacers()).toBe(0);
            // The lock on the cause: 300 cards kept laid out were painted
            // at each frame of the wheel.
            expect(laidOut()).toEqual([]);

            // The column let go: the cards skipped remember a width they went
            // through, all are measured again. The others come back at rest.
            TestBed.inject(ColumnDrag).active.set(true);
            await render();
            expect(cards().length).toBeLessThan(45);
            expect(laidOut()).toEqual([]);
            TestBed.inject(ColumnDrag).active.set(false);
            await render();
            expect(laidOut()).toEqual(cards());
            await rest();
            expect(cards()).toHaveLength(100);
            expect(topOf(place)).toBe(top);
            expect(laidOut()).toEqual([]);

            // Another title at that place: its card is measured again. On a
            // hidden page it has no size to remember, so it waits.
            const renamed = (at: number) => {
                list[at] = { ...list[at] };
                fixture.componentRef.setInput('items', [...list]);
                return render();
            };
            await renamed(place);
            expect(laidOut()).toEqual([card(place)]);
            await rest();
            expect(laidOut()).toEqual([]);
            layout.hidden = true;
            await renamed(place + 1);
            await rest();
            expect(laidOut()).toEqual([card(place + 1)]);
            layout.hidden = false;
            FakeResizeObserver.resized();
            await rest();
            expect(laidOut()).toEqual([]);

            // Other columns: what they remember is another height.
            layout.columns = 5;
            FakeResizeObserver.resized();
            expect(laidOut()).toEqual(cards());
        } finally {
            // It calls its own off while the window still can.
            fixture.destroy();
            Reflect.deleteProperty(window, 'requestIdleCallback');
            Reflect.deleteProperty(window, 'cancelIdleCallback');
        }
    });

    it('writes a new order into the cards already there', async () => {
        const list = movies(300, 12_000);
        await open(list);
        await scrollTo(OFFSET + 3000);
        const before = cards();
        const kept = card(44);

        fixture.componentRef.setInput('items', [...list].reverse());
        await render();

        // The same element, the title now at that place in it.
        expect(card(299 - 44)).toBe(kept);
        // The rows drawn moved by one at most: the others are not rebuilt.
        const rebuilt = cards().filter((each) => !before.includes(each));
        expect(rebuilt.length).toBeLessThanOrEqual(layout.columns);
    });

    it('keeps the focused card until it loses the focus, never all that parts it from the screen', async () => {
        await openKnown(movies(300, 13_000));
        await scrollTo(OFFSET + 3000);
        const above = card(40);
        above.focus();

        await scrollTo(OFFSET + 9000);
        expect(document.activeElement).toBe(above);
        // Its row and one on each side, then the screen's: the next Tab goes
        // where it would with every card there.
        const shown = places();
        expect(shown.slice(0, 12)).toEqual(
            Array.from({ length: 12 }, (_, i) => 36 + i)
        );
        expect(shown[12]).toBeGreaterThan(100);
        // The lock on the cause: the wheel kept every row it went past.
        expect(shown.length).toBeLessThan(45 + 12);
        expect(spacers()).toBe(3);
        // Every title where it is with every card drawn.
        expect(total()).toBe(trueTop(300) - GAP);
        expect(topIn(40)).toBe(trueTop(40));
        expect(topIn(shown[12])).toBe(trueTop(shown[12]));

        // The focus on a card of the screen: the rows left behind go.
        const below = card(shown[24]);
        below.focus();
        await render();
        expect(above.isConnected).toBe(false);
        expect(spacers()).toBe(2);

        // The wheel up to the top, as back from a sheet: the same below.
        await scrollTo(OFFSET);
        expect(document.activeElement).toBe(below);
        expect(places()[0]).toBe(0);
        expect(cards().length).toBeLessThan(45 + 12);
        expect(spacers()).toBe(2);
        expect(topIn(0)).toBe(0);
        expect(topIn(shown[24])).toBe(trueTop(shown[24]));
        expect(total()).toBe(trueTop(300) - GAP);

        below.blur();
        await render();
        expect(below.isConnected).toBe(false);
        expect(cards().length).toBeLessThan(45);
    });

    it('is back at its place on a page made anew, in its first render, its rows alone drawn', async () => {
        const list = movies(300, 14_000);
        await open(list);
        await readAll();
        const left = OFFSET + trueTop(160) - 90;
        await scrollTo(left);
        const shown = topOf(160);
        const made = jest.spyOn(document, 'createElement');
        laidOut = [];

        await comeBack(list, () =>
            fixture.componentInstance.restoreScrollPosition(left)
        );

        // After one render, before any frame.
        expect(host.scrollTop).toBe(left);
        expect(topOf(160)).toBe(shown);
        expect(total()).toBe(trueTop(300) - GAP);
        // Its screen alone: three rows, the one cut by its top with them.
        expect(places()).toEqual(Array.from({ length: 12 }, (_, i) => 156 + i));
        // Never the top of the list first: one card to know the columns.
        const built = made.mock.calls.filter(([tag]) => tag === 'mat-card');
        expect(built.length).toBeLessThan(14);
        // Nor the whole page laid out for that one card: the columns are the
        // last page's, read again with the rows.
        expect(laidOut.length).toBeGreaterThan(0);
        expect(Math.min(...laidOut)).toBeGreaterThan(1);

        // The event of the page put back at its place asks for nothing more;
        // the picture painted, the near rows join it, and nothing moves.
        host.dispatchEvent(new Event('scroll'));
        TestBed.tick();
        expect(cards()).toHaveLength(12);
        await painted();
        expect(cards().length).toBeGreaterThan(30);
        expect(cards().length).toBeLessThan(45);
        expect(host.scrollTop).toBe(left);
        expect(topOf(160)).toBe(shown);
        expect(total()).toBe(trueTop(300) - GAP);

        // Drawn ahead of the click in a box of its own width, a grid is no
        // page: the next one learns its own columns, from one card.
        const ahead = document.createElement('div');
        ahead.dataset['rehearsal'] = '';
        layout.columns = 2;
        await comeBack(list, () => undefined, ahead);
        await render();
        layout.columns = 4;
        laidOut = [];
        await comeBack(list, () => undefined);
        ahead.remove();
        expect(Math.min(...laidOut)).toBe(1);
    });

    it('brings the title back to its place on a page made anew, its row not drawn yet', async () => {
        const list = movies(300, 15_000);
        await open(list);
        await scrollTo(OFFSET + 6000);
        const anchor = fixture.componentInstance.topTitle.anchor();
        const place = list.findIndex(
            (item) => String(item.stream_id) === anchor?.key
        );
        const shown = topOf(place);
        let found = false;

        await comeBack(list, () => {
            found =
                !!anchor && fixture.componentInstance.topTitle.restore(anchor);
        });

        expect(found).toBe(true);
        expect(place).toBeGreaterThan(60);
        expect(topOf(place)).toBe(shown);
        expect(cards().length).toBeLessThan(45);

        // A title gone from the list: the page gives its px back instead.
        expect(
            fixture.componentInstance.topTitle.restore({
                key: 'gone',
                layout: '4x600',
                fromLine: 0,
            })
        ).toBe(false);

        // Other columns than the last page's (the list's column shut since):
        // the title on the line all the same, its row whole.
        layout.columns = 5;
        await comeBack(list, () => {
            if (anchor) fixture.componentInstance.topTitle.restore(anchor);
        });
        await render();
        expect(topOf(place)).toBe(LINE);
        expect(places()[0] % 5).toBe(0);
        expect(cards().length).toBeLessThan(60);
    });

    it('keeps the title at the top when the cards take another size', async () => {
        await open(movies(300, 16_000));
        await scrollTo(OFFSET + trueTop(160) - LINE + 40);
        const kept = card(160);

        fixture.componentInstance.topTitle.keep(() => {
            layout.columns = 7;
        });
        await render();

        // Seven a row now, its rows not measured there before.
        expect(kept.isConnected).toBe(true);
        expect(kept.getBoundingClientRect().top).toBe(LINE);
        expect(places()[0] % 7).toBe(0);
        expect(cards().length).toBeLessThan(80);
    });

    it.each([
        ['', null, 17_000],
        [', the focused card far above it', 40, 27_000],
    ])(
        'keeps it too when the window alone changes the columns%s',
        async (_far, focused, from) => {
            await open(movies(300, from));
            await readAll();
            if (focused !== null) {
                await scrollTo(OFFSET + trueTop(focused));
                card(focused).focus();
            }
            await scrollTo(OFFSET + trueTop(160) - LINE + 40);
            expect(topOf(160)).toBe(LINE - 40);

            layout.columns = 5;
            FakeResizeObserver.resized();

            // At once, before the frame: 160 opens a row of five, as far over
            // the line as it was.
            expect(topOf(160)).toBe(LINE - 40);
            expect(
                places().every((place, at) => at % 5 || place % 5 === 0)
            ).toBe(true);
            expect(cards().length).toBeLessThan(75);

            // Three a row, 160 is the second of its own; four again, it is
            // still the one held: 159, the first, ends the row above there.
            // The header grows a row, then loses it: told between two widths,
            // it leaves the title where it is on the screen.
            for (const [columns, first, line] of [
                [3, 159, LINE + 18],
                [4, 160, LINE],
            ]) {
                layout.columns = columns;
                layout.line = line;
                FakeResizeObserver.resized();
                await render();
                expect(atTop()).toBe(first);
                expect(topOf(160)).toBe(LINE - 40);
            }

            // A column that slides: the event of the last scroll comes first,
            // on a page laid out anew. The header has lost its row there, its
            // line not told yet, and a column of cards came in the same frame.
            for (const [columns, width, lost] of [
                [5, 640, 18],
                [4, 600, 0],
            ]) {
                Object.assign(layout, { columns, width, lost });
                host.dispatchEvent(new Event('scroll'));
                FakeResizeObserver.resized();
                await render();
                expect(topOf(160)).toBe(LINE - 40);
            }

            // Its lead grown above it, the grid as wide: nothing tells it but
            // the next scroll. The title went down with it, and that is where
            // other columns keep it; back up with it the same.
            for (const [columns, width, lost, top] of [
                [5, 640, -30, LINE - 10],
                [4, 600, 0, LINE - 40],
            ]) {
                layout.lost = lost;
                host.dispatchEvent(new Event('scroll'));
                expect(topOf(160)).toBe(top);
                Object.assign(layout, { columns, width });
                FakeResizeObserver.resized();
                await render();
                expect(topOf(160)).toBe(top);
            }

            // Width after width, the part of a pixel lost never adds up.
            layout.whole = true;
            for (let step = 1; step <= 40; step++) {
                layout.width = 600 - step;
                layout.shorter = step * 0.3;
                FakeResizeObserver.resized();
                await render();
            }
            expect(Math.abs(topOf(160) - (LINE - 40))).toBeLessThanOrEqual(1);

            // The header's row, told once the page rests, leaves another row at
            // the top: 10px of 168 went under it, or 2px of the row above 160
            // came out. Nobody scrolled: the columns back, the list is where
            // it was, dragged there and back in two goes too.
            layout.whole = false;
            const { active } = TestBed.inject(ColumnDrag);
            for (const [place, over, columns, line, shorter] of [
                [168, 274, 3, LINE + 18, 0],
                [168, 274, 3, LINE + 18, 20],
                [160, 0, 5, LINE - 18, 0],
            ]) {
                for (const dragged of [false, true]) {
                    Object.assign(layout, { width: 600, shorter: 0 });
                    FakeResizeObserver.resized();
                    await scrollTo(OFFSET + trueTop(place) - LINE + over);
                    expect(atTop()).toBe(place);
                    for (const next of [
                        { columns, line, shorter },
                        { columns: 4, line: LINE, shorter: 0 },
                    ]) {
                        active.set(dragged);
                        await render();
                        layout.columns = next.columns;
                        layout.shorter = next.shorter;
                        FakeResizeObserver.resized();
                        await render();
                        active.set(false);
                        await render();
                        layout.line = next.line;
                        FakeResizeObserver.resized();
                        await render();
                    }
                    expect(topOf(place)).toBe(LINE - over);
                }
            }
        }
    );

    it('moves nothing at the top of the page when the columns change', async () => {
        await open(movies(300, 18_000));

        layout.columns = 6;
        FakeResizeObserver.resized();

        expect(host.scrollTop).toBe(0);
        expect(places()[0]).toBe(0);
        expect(cards().length % 6).toBe(0);
    });

    it('leaves the cards alone while the column beside them is dragged, the title at the top held', async () => {
        await open(movies(300, 33_000));
        await readAll();
        await scrollTo(OFFSET + trueTop(160) - LINE + 40);
        const all = cards();
        const { active } = TestBed.inject(ColumnDrag);
        const pixel = async (width: number, shorter: number) => {
            layout.width = width;
            layout.shorter = shorter;
            FakeResizeObserver.resized();
        };

        // Taken: the rows far from the screen leave, before the first pixel.
        active.set(true);
        await render();
        const near = cards();
        expect(all).toHaveLength(300);
        expect(near.length).toBeLessThan(45);
        expect(near.every((each) => all.includes(each))).toBe(true);
        expect(topOf(160)).toBe(LINE - 40);

        laidOut = [];
        for (let step = 1; step <= 20; step++) {
            await pixel(600 - step, step / 4);
            // At once, before the frame: the rows above it are less tall.
            expect(topOf(160)).toBe(LINE - 40);
            host.dispatchEvent(new Event('scroll'));
            await render();
        }
        // The lock on the cause: at each pixel the rows kept were dropped,
        // every card measured again and the page drawn anew.
        expect(laidOut).toEqual([]);
        expect(cards()).toEqual(near);

        // The header grows a row, and the line goes down with it, told in the
        // middle of the drag: the title stays where it is on the screen.
        layout.line = LINE + 18;
        await pixel(579.5, 5.125);
        expect(topOf(160)).toBe(LINE - 40);

        // Fewer cards a row: the rows not drawn are elsewhere, once.
        layout.columns = 3;
        await pixel(579, 5.25);
        expect(topOf(160)).toBe(LINE - 40);
        await render();
        expect(places()[0] % 3).toBe(0);
        const fewer = cards();
        laidOut = [];
        await pixel(578, 5.5);
        await render();
        expect(topOf(160)).toBe(LINE - 40);
        expect(laidOut).toEqual([]);
        expect(cards()).toEqual(fewer);

        // Let go there, 160 is the second of its row. Taken again and four a
        // row once more, it is still the one held: 159, the first, ends the
        // row above in four, and the list would be left a row too high.
        active.set(false);
        await render();
        expect(atTop()).toBe(159);
        expect(topOf(160)).toBe(LINE - 40);
        active.set(true);
        await render();
        layout.columns = 4;
        await pixel(579.5, 5.125);
        expect(atTop()).toBe(160);
        expect(topOf(160)).toBe(LINE - 40);
        layout.columns = 3;
        await pixel(578, 5.5);
        await render();
        expect(topOf(160)).toBe(LINE - 40);

        // A few px more in the same row, whoever scrolled: 160 is still the
        // one held, from where it now is, once the columns are back.
        await scrollTo(host.scrollTop + 6);
        layout.columns = 4;
        await pixel(579.5, 5.125);
        expect(atTop()).toBe(160);
        expect(topOf(160)).toBe(LINE - 46);
        layout.columns = 3;
        await pixel(578, 5.5);
        await render();
        laidOut = [];

        // Scrolled by a hand meanwhile: the title it leaves there is held.
        await scrollTo(host.scrollTop + 700);
        const left = atTop();
        expect(left).toBeGreaterThan(162);
        const from = topOf(left);
        // The header a row less again.
        layout.line = LINE;
        await pixel(570, 7.5);
        expect(topOf(left)).toBe(from);
        expect(laidOut).toEqual([]);

        // Let go: they are measured, once, and the page is as tall as it is
        // with every card of that size.
        active.set(false);
        await render();
        expect(laidOut.length).toBeGreaterThan(0);
        expect(topOf(left)).toBe(from);
        FakeResizeObserver.resized();
        await render();
        expect(topOf(left)).toBe(from);

        // A click on the handle moves nothing, the line told since or not.
        layout.line = LINE + 18;
        const put = host.scrollTop;
        const still = cards();
        active.set(true);
        await render();
        active.set(false);
        await render();
        expect(host.scrollTop).toBe(put);
        expect(cards()).toEqual(still);

        // Every card drawn for a while, and the list scrolled: asked for again
        // in the same drag, the title now at the top is the one held.
        active.set(true);
        await render();
        fixture.componentRef.setInput('nearRows', false);
        await render();
        await scrollTo(host.scrollTop + 700);
        fixture.componentRef.setInput('nearRows', true);
        await render();
        const again = atTop();
        const there = topOf(again);
        expect(again).not.toBe(left);
        await pixel(560, 10);
        expect(topOf(again)).toBe(there);
    });

    it('holds the title of the end of the list, and the top of the page, while the column is dragged', async () => {
        await openKnown(movies(300, 34_000));
        const { active } = TestBed.inject(ColumnDrag);
        layout.cuts = true;
        await scrollTo(OFFSET + total() - VIEWPORT - 40);
        // Between two rows there: the one under the line is the one held.
        const last = atTop();
        const from = topOf(last);
        expect(from).toBeGreaterThan(LINE);
        active.set(true);
        await render();
        expect(topOf(last)).toBe(from);

        // The page less tall takes the list up with it, and the event of that
        // comes before the cards' new size: no hand did it.
        const lower = host.scrollTop;
        layout.width = 580;
        layout.shorter = 9;
        host.dispatchEvent(new Event('scroll'));
        expect(host.scrollTop).toBeLessThan(lower);
        FakeResizeObserver.resized();
        expect(topOf(last)).toBe(from);
        active.set(false);
        await render();
        expect(topOf(last)).toBe(from);

        // Nothing is held at the top of the page, nor on a hidden one.
        await scrollTo(0);
        active.set(true);
        await render();
        layout.width = 560;
        layout.shorter = 15;
        FakeResizeObserver.resized();
        expect(host.scrollTop).toBe(0);
        layout.hidden = true;
        FakeResizeObserver.resized();
        layout.hidden = false;
        active.set(false);
        await render();
        expect(host.scrollTop).toBe(0);
        expect(places()[0]).toBe(0);
    });

    it('leaves the list where it is when they are asked for down the page', async () => {
        await open(movies(300, 27_000), false);
        await scrollTo(OFFSET + 3000);
        layout.cuts = true;

        // The account's strip gone, Films takes its showcase and these rows.
        fixture.componentRef.setInput('nearRows', true);
        await render();
        await painted();
        expect(host.scrollTop).toBe(OFFSET + 3000);
        expect(places()[0]).toBeGreaterThan(0);
        expect(topOf(places()[0])).toBeLessThan(0);
        expect(cards().length).toBeLessThan(45);

        // The strip back: every card, the list elsewhere, a wider window.
        fixture.componentRef.setInput('nearRows', false);
        await render();
        expect(cards()).toHaveLength(300);
        layout.columns = 5;
        await scrollTo(OFFSET + 9000);
        fixture.componentRef.setInput('nearRows', true);
        await render();
        expect(host.scrollTop).toBe(OFFSET + 9000);
        expect(topOf(places()[0])).toBeLessThan(0);
        expect(cards().length).toBeLessThan(60);
    });

    // DEFAUT-LISTE-CHAINES-PERDUE-AU-RETOUR (24 Dec 2026): the phone's
    // channels, every one drawn, their page aside beside the mini.
    it('is where it was left when its page is put back in the document', async () => {
        await open(movies(120, 31_000), false);
        await scrollTo(OFFSET + 2000);
        const place = host.parentElement;
        host.remove();
        host.scrollTop = 0;
        FakeResizeObserver.resized();
        await render();
        place?.append(host);
        FakeResizeObserver.resized();
        expect(host.scrollTop).toBe(OFFSET + 2000);
    });

    it('draws every card on a hidden page, then the near rows once shown', async () => {
        // The layout of a page before it, known already, changes nothing.
        await open(movies(120, 32_000));
        fixture.destroy();
        TestBed.resetTestingModule();
        layout.hidden = true;
        await open(movies(120, 19_000));
        expect(cards()).toHaveLength(120);

        layout.hidden = false;
        FakeResizeObserver.resized();
        await render();
        await painted();
        expect(cards()).toHaveLength(16);
    });

    it('shows an empty list, then a longer one, without a spacer left behind', async () => {
        await open(movies(300, 20_000));
        await scrollTo(OFFSET + 6000);
        const own = TestBed.createComponent(OwnEmptyHost);
        own.detectChanges();
        fixture.componentRef.setInput(
            'emptyTemplate',
            own.componentInstance.own()
        );

        fixture.componentRef.setInput('items', []);
        await render();
        expect(cards()).toHaveLength(0);
        expect(spacers()).toBe(0);
        expect(host.querySelector('.grid-empty-state')).not.toBeNull();

        host.scrollTop = 0;
        host.dispatchEvent(new Event('scroll'));
        fixture.componentRef.setInput('items', movies(50, 21_000));
        await render();
        expect(places()[0]).toBe(0);
        expect(spacers()).toBe(1);
    });

    it.each([
        ['the page does not ask for it', false, 'on'],
        ['the kill switch is set', true, 'off'],
    ])('draws every card when %s', async (_why, near, stored) => {
        localStorage.setItem(GRID_WINDOW_KILL_SWITCH_KEY, stored);
        await open(movies(120, 22_000), near);
        await scrollTo(OFFSET + 3000);

        expect(cards()).toHaveLength(120);
        expect(spacers()).toBe(0);
        expect(host.classList).not.toContain('grid-list--near-rows');
    });

    /** The page of a phone, whose browser holds its place itself or not. */
    function onPhone(anchors: boolean): void {
        const noListener = () => undefined;
        Object.assign(window, {
            matchMedia: (query: string) => ({
                matches: query === '(hover: none) and (pointer: coarse)',
                media: query,
                addEventListener: noListener,
                removeEventListener: noListener,
            }),
            CSS: {
                supports: (property: string) =>
                    anchors && property === 'overflow-anchor',
            },
        });
        layout.columns = 3;
    }

    describe('by touch (APK-MOBILE.md, 3.28)', () => {
        // jsdom has neither: gone again, not left there empty.
        afterEach(() => {
            Reflect.deleteProperty(window, 'matchMedia');
            Reflect.deleteProperty(window, 'CSS');
        });

        it('keeps under 45 cards once 300 titles have gone past, the page as tall as with every card', async () => {
            onPhone(true);
            const list = movies(300, 24_000);
            await open(list, false);
            const whole = total();
            fixture.destroy();
            TestBed.resetTestingModule();

            await open(list);
            await readAll();

            expect(places().at(-1)).toBe(299);
            expect(cards().length).toBeLessThan(45);
            expect(total()).toBe(whole);

            await scrollTo(OFFSET + 6000);
            expect(cards().length).toBeLessThan(45);
            expect(spacers()).toBe(2);
            // The posters a flick reaches are already asked for.
            const [last] = cards().slice(-1);
            expect(last.getBoundingClientRect().bottom).toBeGreaterThan(
                VIEWPORT + 1250
            );
        });

        it('lets go of the focused card, the one come back to from a sheet', async () => {
            onPhone(true);
            await open(movies(300, 25_000));
            await scrollTo(OFFSET + 3000);
            const left = card(places()[12]);
            left.focus();
            expect(document.activeElement).toBe(left);

            await scrollTo(OFFSET + 15_000);

            expect(left.isConnected).toBe(false);
            expect(cards().length).toBeLessThan(45);
        });

        it('writes a new list on screen first, below it once that is painted', async () => {
            onPhone(true);
            await open(movies(300, 27_000));
            await painted();
            const ids = () =>
                cards().map((each) =>
                    Number(each.getAttribute('data-catalog-focus-key'))
                );
            const drawnCards = cards();
            expect(drawnCards.length).toBeGreaterThan(9);
            const onScreen = drawnCards.filter(
                (each) => each.getBoundingClientRect().top < VIEWPORT
            ).length;

            fixture.componentRef.setInput('items', movies(300, 28_000));
            await render();

            // The lock on the cause: the screen's cards alone are written.
            expect(ids().filter((id) => id >= 28_000)).toHaveLength(onScreen);
            expect(ids().slice(0, onScreen)).toEqual(
                Array.from({ length: onScreen }, (_, at) => 28_000 + at)
            );
            expect(cards()).toEqual(drawnCards);

            await painted();
            expect(ids()).toEqual(drawnCards.map((_, at) => 28_000 + at));
            expect(cards()).toEqual(drawnCards);
        });

        it('writes the cards a finger brings on screen before that picture', async () => {
            onPhone(true);
            await open(movies(300, 29_000));
            await painted();
            fixture.componentRef.setInput('items', movies(300, 30_000));
            await render();

            await scrollTo(OFFSET + 900);
            const seen = cards().filter((each) => {
                const { top, bottom } = each.getBoundingClientRect();
                return bottom > 0 && top < VIEWPORT;
            });
            expect(seen.length).toBeGreaterThan(0);
            for (const each of seen) {
                expect(
                    Number(each.getAttribute('data-catalog-focus-key'))
                ).toBeGreaterThanOrEqual(30_000);
            }
        });

        it('builds a row that comes near a card a frame, never short of the screen', async () => {
            onPhone(true);
            await open(movies(300, 31_000));
            // The near rows, then the frame that counts them.
            await painted();
            await painted();
            const frames: FrameRequestCallback[] = [];
            jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
                (frame) => frames.push(frame)
            );
            const last = () => places().at(-1) as number;
            /** The last card of each frame, until none joins. */
            const joining = async () => {
                const seen = [last()];
                for (let still = 0; still < 2;) {
                    for (const frame of frames.splice(0)) frame(0);
                    await render();
                    still = last() === seen[seen.length - 1] ? still + 1 : 0;
                    if (!still) seen.push(last());
                }
                return seen;
            };
            const [first] = (await joining()).slice(-1);
            const row = LONG + GAP;

            // The lock on the cause: never a whole row in one frame.
            await scrollTo(host.scrollTop + row);
            expect(await joining()).toEqual([first + 1, first + 2, first + 3]);
            // Two rows behind: two cards, then as above.
            await scrollTo(host.scrollTop + 2 * row);
            expect(await joining()).toEqual(
                [2, 4, 5, 6].map((more) => first + 3 + more)
            );
            // A jump: all of them at once, as before.
            await scrollTo(OFFSET + 15_000);
            expect(await joining()).toHaveLength(1);

            // The end of a list, reached at once: what the screen shows.
            fixture.componentRef.setInput('items', movies(18, 32_000));
            await scrollTo(0);
            const end = (await joining()).slice(-1)[0] + 1;
            fixture.componentRef.setInput('items', movies(end + 6, 33_000));
            await render();
            await scrollTo(OFFSET + 15_000);
            expect(last()).toBe(end + 5);
        });

        it('draws every card where the browser does not hold its place', async () => {
            onPhone(false);
            await open(movies(120, 26_000));

            expect(cards()).toHaveLength(120);
            expect(host.classList).not.toContain('grid-list--near-rows');
        });
    });

    it('does nothing more once destroyed', async () => {
        await open(movies(300, 23_000));
        const { componentInstance } = fixture;
        fixture.destroy();

        expect(() => {
            componentInstance.restoreScrollPosition(4000);
            FakeResizeObserver.resized();
        }).not.toThrow();
    });
});
