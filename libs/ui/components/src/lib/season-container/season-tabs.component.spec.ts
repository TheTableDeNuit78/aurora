import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SeasonTabsComponent } from './season-tabs.component';

describe("Aurora's season pills", () => {
    it('carries each known episode count outside the tab name', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(SeasonTabsComponent);
        fixture.componentRef.setInput('seasonKeys', ['1', '2', '3']);
        fixture.componentRef.setInput('selectedSeason', '1');
        fixture.componentRef.setInput('episodeCounts', { '1': 24, '2': 0 });
        fixture.componentRef.setInput('seasonLoadStates', { '3': 'loading' });
        fixture.detectChanges();
        const counts = Array.from(
            fixture.nativeElement.querySelectorAll(
                '[role="tab"]'
            ) as NodeListOf<HTMLButtonElement>,
            (tab) => tab.querySelector('[data-testid="season-tab-count"]')
        );

        expect(
            counts.map((count) => count?.textContent?.trim() ?? null)
        ).toEqual(['24', null, null]);
        // The count is seen, not read: the tab is still named "Season 1".
        expect(counts[0]?.getAttribute('aria-hidden')).toBe('true');
        fixture.destroy();
    });

    it("wears the top bar's selection pill on the chosen season", () => {
        // From the workspace root: the ESM runner has no `__dirname`.
        const scss = readFileSync(
            resolve(
                process.cwd(),
                'libs/ui/components/src/lib/season-container/season-tabs.component.scss'
            ),
            'utf8'
        );
        const pill = /&__pill \{([\s\S]*?)\n {4}\}/.exec(scss)?.[1] ?? '';

        expect(pill).toMatch(/border-radius: 999px;/);
        expect(pill).toMatch(/height: 32px;/);
        expect(pill).toMatch(
            /&--active \{[\s\S]*var\(--app-selection-surface-strong\),\s*var\(--app-selection-surface\)[\s\S]*color: var\(--app-selection-text-color\);/
        );
    });
});

describe('Season tabs keyboard navigation', () => {
    it('uses one stop and moves selection with arrows, Home and End', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(SeasonTabsComponent);
        fixture.componentRef.setInput('seasonKeys', ['1', '2', '3']);
        fixture.componentRef.setInput('selectedSeason', '2');
        fixture.detectChanges();
        const tabs = Array.from(
            fixture.nativeElement.querySelectorAll('[role="tab"]')
        ) as HTMLButtonElement[];
        const selected = jest.fn((key: string) => {
            fixture.componentRef.setInput('selectedSeason', key);
            fixture.detectChanges();
        });
        fixture.componentInstance.seasonSelected.subscribe(selected);
        expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
        tabs[1].focus();
        for (const [key, index] of [
            ['ArrowRight', 2],
            ['ArrowRight', 0],
            ['End', 2],
            ['Home', 0],
        ] as const) {
            tabs.find((tab) => tab === document.activeElement)!.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key,
                    bubbles: true,
                    cancelable: true,
                })
            );
            fixture.detectChanges();
            expect(document.activeElement).toBe(tabs[index]);
            expect(tabs.filter((tab) => tab.tabIndex === 0)).toEqual([
                tabs[index],
            ]);
            expect(tabs[index].getAttribute('aria-selected')).toBe('true');
        }
        const modified = new KeyboardEvent('keydown', {
            key: 'ArrowRight',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
        });
        tabs[0].dispatchEvent(modified);
        expect(document.activeElement).toBe(tabs[0]);
        expect(modified.defaultPrevented).toBe(false);
        tabs[0].style.direction = 'rtl';
        tabs[0].dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'ArrowLeft',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(document.activeElement).toBe(tabs[1]);
        expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
        fixture.destroy();
    });
    it('keeps rapid keys ordered before the parent renders the selected input', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(SeasonTabsComponent);
        fixture.componentRef.setInput('seasonKeys', ['1', '2', '3']);
        fixture.componentRef.setInput('selectedSeason', '1');
        fixture.detectChanges();
        const tabs = Array.from(
            fixture.nativeElement.querySelectorAll('[role="tab"]')
        ) as HTMLButtonElement[];
        const selected = jest.fn();
        fixture.componentInstance.seasonSelected.subscribe(selected);
        tabs[0].dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'End',
                bubbles: true,
                cancelable: true,
            })
        );
        tabs[2].dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Home',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(selected.mock.calls).toEqual([['3'], ['1']]);
        expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
        expect(document.activeElement).toBe(tabs[0]);
        fixture.destroy();
    });
});

// 5-FICHES-SAISON-CHOISIE-AVANT-LE-CLIC-F4: a season's names and images were
// asked for after the click only.
describe('A season told before the click', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    function render(seasonCount: number) {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(SeasonTabsComponent);
        fixture.componentRef.setInput(
            'seasonKeys',
            Array.from({ length: seasonCount }, (_, index) => `${index + 1}`)
        );
        fixture.componentRef.setInput('selectedSeason', '1');
        fixture.detectChanges();
        const told = jest.fn();
        const selected = jest.fn();
        fixture.componentInstance.seasonPrefetch.subscribe(told);
        fixture.componentInstance.seasonSelected.subscribe(selected);
        return { fixture, told, selected };
    }
    const press = (element: HTMLElement) =>
        element.dispatchEvent(
            Object.assign(new Event('pointerdown'), {
                button: 0,
                isPrimary: true,
            })
        );

    it('tells a tab rested on for 0.15 s or pressed, never the season shown nor one only crossed', () => {
        const { fixture, told, selected } = render(3);
        const tabs = Array.from(
            fixture.nativeElement.querySelectorAll('[role="tab"]')
        ) as HTMLButtonElement[];

        tabs[1].dispatchEvent(new Event('pointerenter'));
        jest.advanceTimersByTime(149);
        tabs[1].dispatchEvent(new Event('pointerleave'));
        tabs[0].dispatchEvent(new Event('pointerenter'));
        jest.advanceTimersByTime(1000);
        press(tabs[0]);
        expect(told).not.toHaveBeenCalled();

        tabs[1].dispatchEvent(new Event('pointerenter'));
        jest.advanceTimersByTime(150);
        expect(told.mock.calls).toEqual([['2']]);
        press(tabs[2]);
        expect(told.mock.calls).toEqual([['2'], ['3']]);
        expect(selected).not.toHaveBeenCalled();
        fixture.destroy();
    });

    it('tells a row of the menu too', () => {
        const { fixture, told, selected } = render(6);
        (
            fixture.nativeElement.querySelector(
                '[data-testid="season-dropdown"]'
            ) as HTMLButtonElement
        ).click();
        fixture.detectChanges();
        const rows = Array.from(
            document.querySelectorAll<HTMLButtonElement>(
                '[data-testid="season-menu-item"]'
            )
        );
        expect(rows).toHaveLength(6);

        press(rows[0]);
        rows[4].dispatchEvent(new Event('pointerenter'));
        jest.advanceTimersByTime(150);
        expect(told.mock.calls).toEqual([['5']]);
        expect(selected).not.toHaveBeenCalled();
        fixture.destroy();
    });
});

describe('The old series sheet’s seasons (`look="text"`)', () => {
    function render(look: 'pills' | 'text' | null) {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(SeasonTabsComponent);
        fixture.componentRef.setInput('seasonKeys', ['1', '2', '3']);
        fixture.componentRef.setInput('selectedSeason', '1');
        fixture.componentRef.setInput('episodeCounts', { '1': 6, '2': 6 });
        if (look) fixture.componentRef.setInput('look', look);
        fixture.detectChanges();
        return fixture;
    }

    function line(fixture: ReturnType<typeof render>): HTMLElement | null {
        return (fixture.nativeElement as HTMLElement).querySelector(
            '[data-testid="season-tabs-line"]'
        );
    }

    it('keeps the pills, with no line, by default (the fullscreen episode panel)', () => {
        const fixture = render(null);
        const root = fixture.nativeElement.querySelector('.season-tabs');
        expect(root.classList).not.toContain('season-tabs--text');
        expect(line(fixture)).toBeNull();
        fixture.destroy();
    });

    it('draws words over a line under the chosen season, hidden from readers', async () => {
        const fixture = render('text');
        const root = fixture.nativeElement.querySelector('.season-tabs');
        expect(root.classList).toContain('season-tabs--text');
        const [first, second] = Array.from(
            fixture.nativeElement.querySelectorAll('[role="tab"]')
        ) as HTMLButtonElement[];
        // jsdom has no layout: place the row and the tabs by hand.
        const rect = (
            left: number,
            top: number,
            width: number,
            height: number
        ) =>
            ({
                left,
                top,
                width,
                height,
                right: left + width,
                bottom: top + height,
                x: left,
                y: top,
                toJSON: () => ({}),
            }) as DOMRect;
        (root as HTMLElement).getBoundingClientRect = () =>
            rect(90, 40, 600, 54);
        first.getBoundingClientRect = () => rect(100, 50, 87, 34);
        second.getBoundingClientRect = () => rect(193, 50, 86, 34);
        fixture.componentInstance.measureLine();
        fixture.detectChanges();
        const drawn = line(fixture);
        expect(drawn?.getAttribute('aria-hidden')).toBe('true');
        // Beside the tab list, which owns only tabs.
        expect(drawn?.closest('[role="tablist"]')).toBeNull();
        // Inside the row: 12 px in, on the tab's last 3 px, 24 px narrower.
        expect([
            drawn?.style.left,
            drawn?.style.top,
            drawn?.style.width,
        ]).toEqual(['22px', '41px', '63px']);

        fixture.componentRef.setInput('selectedSeason', '2');
        fixture.detectChanges();
        fixture.componentInstance.measureLine();
        fixture.detectChanges();
        expect([line(fixture)?.style.left, line(fixture)?.style.width]).toEqual(
            ['115px', '62px']
        );
        fixture.destroy();
    });

    // 5-FICHE-PLACES-LUES-AVANT-L-IMAGE-F5: read while the sheet is being
    // built, the tabs' places cost one layout more.
    it('reads no place before the browser tells the row’s size, then draws the line in that image', () => {
        const told: ResizeObserverCallback[] = [];
        const real = globalThis.ResizeObserver;
        globalThis.ResizeObserver = class {
            constructor(tell: ResizeObserverCallback) {
                told.push(tell);
            }
            observe = jest.fn();
            unobserve = jest.fn();
            disconnect = jest.fn();
        };
        const read = jest.spyOn(Element.prototype, 'getBoundingClientRect');
        try {
            const fixture = render('text');
            fixture.detectChanges();
            expect(read).not.toHaveBeenCalled();
            expect(told).toHaveLength(1);

            told[0]([], {} as ResizeObserver);
            expect(read).toHaveBeenCalled();
            expect(line(fixture)).not.toBeNull();

            // From then on, another season is measured as soon as drawn.
            read.mockClear();
            fixture.componentRef.setInput('selectedSeason', '2');
            fixture.detectChanges();
            expect(read).toHaveBeenCalled();
            fixture.destroy();
        } finally {
            read.mockRestore();
            globalThis.ResizeObserver = real;
        }
    });
});
