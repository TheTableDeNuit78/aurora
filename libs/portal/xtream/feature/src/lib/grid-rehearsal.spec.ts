import { ApplicationRef, Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    NavigationStart,
    Router,
    type Event as RouterEvent,
} from '@angular/router';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { TranslateModule } from '@ngx-translate/core';
import type { Subject } from 'rxjs';
import { rehearseGrid } from './grid-rehearsal';
import { drawGridAhead } from './load-bar-pages';

// 5-FILMS-1ER-CLIC-UN-BLOC-DE-120-MS-F3: the first page of titles of a session
// took twice the time of the next ones. It is drawn once at rest instead:
// nobody may see it, hear it, reach it or wait for it, and nothing of it is
// left.

describe("Films' page drawn once before the first click", () => {
    const cards = () =>
        Array.from(document.querySelectorAll<HTMLElement>('mat-card'));
    /** Which made-up title a card shows. */
    const titleOf = (card?: HTMLElement) =>
        /Aurora \d+/.exec(card?.textContent ?? '')?.[0];
    /**
     * The page, without what the tooltips and the screen reader's voice keep
     * on it: one empty box each, for the whole app.
     */
    const page = () =>
        Array.from(document.body.children).filter(
            (part) =>
                !part.matches(
                    '.cdk-describedby-message-container, .cdk-live-announcer-element:empty'
                )
        );
    let made: jest.SpyInstance;
    /** Every card made since the test began, still on the page or not. */
    const cardsMade = () =>
        made.mock.results
            .map(({ value }) => value as HTMLElement)
            .filter(({ localName }) => localName === 'mat-card');

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [{ provide: SettingsStore, useValue: {} }],
        });
        made = jest.spyOn(document, 'createElement');
    });

    afterEach(() => {
        jest.restoreAllMocks();
        document.documentElement.classList.remove('tv-shell');
        document
            .querySelector('app-category-content-view, app-grid-list')
            ?.remove();
    });

    it('draws one card, a whole list, then another, out of sight and of reach, and leaves nothing', async () => {
        const before = page();
        const app = TestBed.inject(ApplicationRef);
        const views = app.viewCount;
        const attached = jest.spyOn(app, 'attachView');
        // The shell's: a page there lays the categories out beside it.
        const shell = TestBed.inject(CatalogShowcaseLayoutService);
        // Kept here and checked after: whatever throws in a step is dropped.
        const steps: {
            cards: number;
            first: string | undefined;
            boxes: (HTMLElement | null)[];
            onThePage: boolean;
            pictures: string[];
            toolbar: boolean;
            grid: boolean;
            shellMoved: boolean;
        }[] = [];

        await rehearseGrid(TestBed.inject(Injector), async () => {
            const drawn = cards();
            const boxes = new Set(
                drawn.map((card) =>
                    card.closest<HTMLElement>('[aria-hidden="true"]')
                )
            );
            steps.push({
                cards: drawn.length,
                first: titleOf(drawn[0]),
                boxes: [...boxes],
                onThePage: [...boxes].every(
                    (box) => box?.parentElement === document.body
                ),
                pictures: Array.from(
                    document.querySelectorAll('mat-card img'),
                    (picture) => picture.getAttribute('src') ?? ''
                ),
                toolbar: !!document.querySelector(
                    '[data-rehearsal] .catalog-showcase-header .catalog-list-search'
                ),
                grid: !!document.querySelector(
                    '[data-rehearsal] app-grid-list'
                ),
                shellMoved: shell.active(),
            });
        });

        // The whole page, a part at a time: its toolbar and its grid in one
        // moment took 88 ms on a slow machine.
        expect(
            steps.map(({ toolbar, grid, cards }) => [toolbar, grid, cards])
        ).toEqual([
            [false, false, 0],
            [false, false, 0],
            [true, false, 0],
            [true, true, 0],
            [true, true, 1],
            [true, true, 40],
        ]);
        expect(steps.filter((step) => step.shellMoved)).toEqual([]);
        for (const { first, boxes, onThePage, pictures } of steps.slice(4)) {
            expect(first).toBe('Aurora 0');
            expect(boxes).toHaveLength(1);
            expect(onThePage).toBe(true);
            const [box] = boxes;
            expect(box?.inert).toBe(true);
            expect(box?.style.visibility).toBe('hidden');
            expect(box?.style.position).toBe('fixed');
            // What tells the grid and the header that it is no page of his.
            expect(box?.dataset['rehearsal']).toBe('');
            expect(box?.localName).not.toBe('app-category-content-view');
            // No picture is asked of anyone.
            expect(pictures.length).toBeGreaterThan(0);
            expect(pictures.filter((src) => !/^data:/.test(src))).toEqual([]);
        }
        // The last list was written into the very same cards.
        expect(cardsMade()).toHaveLength(40);
        expect(titleOf(cardsMade()[1])).toBe('Aurora 41');
        expect(cards()).toEqual([]);
        expect(page()).toEqual(before);
        expect(app.viewCount).toBe(views);
        // Thrown away, not only put aside: its memory goes too.
        expect(attached.mock.calls.map(([view]) => view.destroyed)).toEqual([
            true,
        ]);
    });

    it.each(['app-grid-list', 'app-category-content-view'])(
        'stops as soon as he has opened a page of titles (%s)',
        async (part) => {
            let moments = 0;
            await rehearseGrid(TestBed.inject(Injector), async () => {
                moments += 1;
                if (moments === 5) {
                    document.body.append(document.createElement(part));
                }
            });

            expect(moments).toBe(5);
            expect(cardsMade()).toHaveLength(1);
            expect(cards()).toEqual([]);
        }
    );

    it('leaves the page as soon as he clicks, before the one he asked for', async () => {
        const clicks = TestBed.inject(Router).events as Subject<RouterEvent>;
        const boxes: Element[][] = [];
        const look = () =>
            boxes.push(
                Array.from(document.querySelectorAll('[data-rehearsal]'))
            );
        await rehearseGrid(TestBed.inject(Injector), async () => {
            look();
            if (boxes.length === 5) {
                clicks.next(new NavigationStart(1, '/workspace'));
                look();
            }
        });

        expect(boxes.map((found) => found.length)).toEqual([0, 1, 1, 1, 1, 0]);
        expect(cardsMade()).toHaveLength(1);
        expect(cards()).toEqual([]);
        // Nothing of it follows his next clicks: the box would stay in memory.
        const removed = jest.spyOn(boxes[1][0], 'remove');
        clicks.next(new NavigationStart(2, '/workspace'));
        expect(removed).not.toHaveBeenCalled();
    });

    // At the second moment, its page is made but not the app's yet.
    it.each([
        [2, 0],
        [5, 1],
    ])(
        'drops whatever goes wrong at moment %i, its box taken away',
        async (last, drawn) => {
            const before = page();
            let moments = 0;
            const failing = rehearseGrid(TestBed.inject(Injector), async () => {
                moments += 1;
                if (moments === last) throw new Error('no idle moment left');
            });

            await expect(failing).resolves.toBeUndefined();
            expect(cardsMade()).toHaveLength(drawn);
            expect(page()).toEqual(before);
        }
    );

    it('is asked for at rest on the PC and the phone, never on the TV', async () => {
        document.documentElement.classList.add('tv-shell');
        await drawGridAhead(TestBed.inject(Injector));
        expect(cardsMade()).toEqual([]);

        document.documentElement.classList.remove('tv-shell');
        await drawGridAhead(TestBed.inject(Injector));
        expect(cardsMade()).toHaveLength(40);
        expect(cards()).toEqual([]);

        // A phone hot or short of battery: later (the mobile app, 4.76).
        made.mockClear();
        const phone = globalThis as { AuroraPhone?: unknown };
        const say = (calm: boolean) => {
            phone.AuroraPhone = { tell: jest.fn(), calm };
            window.dispatchEvent(
                new CustomEvent('aurora:app', { detail: { order: 'calm' } })
            );
        };
        try {
            say(true);
            const drawing = drawGridAhead(TestBed.inject(Injector));
            for (let i = 0; i < 20; i++) {
                await new Promise((resolve) => setTimeout(resolve, 0));
            }
            expect(cardsMade()).toEqual([]);
            say(false);
            delete phone.AuroraPhone;
            await drawing;
            expect(cardsMade()).toHaveLength(40);
        } finally {
            delete phone.AuroraPhone;
        }
    });
});
