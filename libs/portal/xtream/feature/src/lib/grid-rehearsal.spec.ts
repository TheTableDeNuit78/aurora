import { ApplicationRef, Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SettingsStore } from '@iptvnator/services';
import { TranslateModule } from '@ngx-translate/core';
import { rehearseGrid } from './grid-rehearsal';
import { drawGridAhead } from './load-bar-pages';

// 5-FILMS-1ER-CLIC-UN-BLOC-DE-120-MS-F3: the first grid of a session took
// twice the time of the next ones. It is drawn once at rest instead: nobody
// may see it, hear it, reach it or wait for it, and nothing of it is left.

describe('the grid drawn once before the first click', () => {
    const cards = () =>
        Array.from(document.querySelectorAll<HTMLElement>('mat-card'));
    /** Which made-up title a card shows. */
    const titleOf = (card?: HTMLElement) =>
        /Aurora \d+/.exec(card?.textContent ?? '')?.[0];
    /** The page, without what the tooltips' own service keeps on it. */
    const page = () =>
        Array.from(document.body.children).filter(
            (part) => !part.matches('.cdk-describedby-message-container')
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
        });
        made = jest.spyOn(document, 'createElement');
    });

    afterEach(() => {
        jest.restoreAllMocks();
        document.documentElement.classList.remove('tv-shell');
        document.querySelector('app-grid-list')?.remove();
    });

    it('draws one card, a whole list, then another, out of sight and of reach, and leaves nothing', async () => {
        const before = page();
        const app = TestBed.inject(ApplicationRef);
        const views = app.viewCount;
        const attached = jest.spyOn(app, 'attachView');
        // Kept here and checked after: whatever throws in a step is dropped.
        const steps: {
            cards: number;
            first: string | undefined;
            boxes: (HTMLElement | null)[];
            onThePage: boolean;
            pictures: string[];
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
            });
        });

        expect(steps.map((step) => step.cards)).toEqual([0, 1, 40]);
        for (const { first, boxes, onThePage, pictures } of steps.slice(1)) {
            expect(first).toBe('Aurora 0');
            expect(boxes).toHaveLength(1);
            expect(onThePage).toBe(true);
            const [box] = boxes;
            expect(box?.inert).toBe(true);
            expect(box?.style.visibility).toBe('hidden');
            expect(box?.style.position).toBe('fixed');
            // Never the page's own grid, for whoever looks for it.
            expect(box?.localName).not.toBe('app-grid-list');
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

    it('stops as soon as the page has a grid of its own', async () => {
        let moments = 0;
        await rehearseGrid(TestBed.inject(Injector), async () => {
            moments += 1;
            if (moments === 2) {
                document.body.append(document.createElement('app-grid-list'));
            }
        });

        expect(moments).toBe(2);
        expect(cardsMade()).toHaveLength(1);
        expect(cards()).toEqual([]);
    });

    it('drops whatever goes wrong, its box taken away', async () => {
        let moments = 0;
        const failing = rehearseGrid(TestBed.inject(Injector), async () => {
            moments += 1;
            if (moments === 2) throw new Error('no idle moment left');
        });

        await expect(failing).resolves.toBeUndefined();
        expect(cardsMade()).toHaveLength(1);
        expect(cards()).toEqual([]);
    });

    it('is asked for at rest on the PC and the phone, the TV guide after it, never on the TV', async () => {
        TestBed.overrideProvider(SettingsStore, {
            useValue: { resolvedEpgOffsetMinutes: signal(0) },
        });
        const guidesMade = () =>
            made.mock.results.filter(
                ({ value }) =>
                    (value as HTMLElement).localName ===
                    'cdk-virtual-scroll-viewport'
            ).length;
        document.documentElement.classList.add('tv-shell');
        await drawGridAhead(TestBed.inject(Injector));
        expect(cardsMade()).toEqual([]);
        expect(guidesMade()).toBe(0);

        document.documentElement.classList.remove('tv-shell');
        await drawGridAhead(TestBed.inject(Injector));
        expect(cardsMade()).toHaveLength(40);
        expect(cards()).toEqual([]);
        expect(guidesMade()).toBe(1);
        expect(
            document.querySelector('cdk-virtual-scroll-viewport')
        ).toBeNull();
    });
});
