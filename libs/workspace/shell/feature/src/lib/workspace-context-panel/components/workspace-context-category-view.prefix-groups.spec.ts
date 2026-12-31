import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
import { CONTEXT_DRAWER_MEDIA } from '../../workspace-shell/components/workspace-shell-context-sidebar/drawer-layout';
import {
    WorkspaceCategoryViewItem,
    WorkspaceContextCategoryViewComponent,
} from './workspace-context-category-view.component';

const NAMES = [
    'Zeta',
    'FR - Action',
    'EN | Drama',
    'DE - Solo',
    'FR - Comedy',
    '|EU| Sport',
    'EN | News',
    'Alpha',
    '|EU| Kids',
    'FR - Kids',
    'Sci-Fi',
    'EN | Music',
    'Omega',
];

const items = (names: readonly string[]): WorkspaceCategoryViewItem[] =>
    names.map((category_name, index) => ({
        category_id: index + 1,
        category_name,
    }));

/**
 * C69 A (Hugo, 18 Nov 2026 at 14:00): the old Aurora's column groups a long
 * list by prefix under headers that fold (films.md § 2.4, `125224.png`).
 */
describe('the showcase column, grouped by prefix', () => {
    let fixture: ComponentFixture<WorkspaceContextCategoryViewComponent>;
    const host = (): HTMLElement => fixture.nativeElement;
    // A header reads « ▾ PREFIX N »: its caret, its name, its count.
    const rows = (): string[] =>
        Array.from(
            host().querySelectorAll<HTMLElement>(
                '.category-item .nav-item-label, .category-group__head'
            ),
            (el) =>
                el.classList.contains('category-group__head')
                    ? Array.from(el.children, (part) =>
                          // C82 C: the registry draws the caret (svgIcon).
                          part.localName === 'mat-icon'
                              ? part.getAttribute('data-mat-icon-name')
                              : part.textContent?.trim()
                      ).join(' ')
                    : (el.textContent?.trim() ?? '')
        );
    const head = (prefix: string): HTMLButtonElement =>
        Array.from(
            host().querySelectorAll<HTMLButtonElement>('.category-group__head')
        ).find(
            (button) =>
                button.querySelector('.category-group__name')?.textContent ===
                prefix
        )!;

    function render(
        names: readonly string[],
        showcase: boolean,
        selected: number | null = null
    ): void {
        fixture = TestBed.createComponent(
            WorkspaceContextCategoryViewComponent
        );
        fixture.componentRef.setInput('items', items(names));
        fixture.componentRef.setInput('showcase', showcase);
        fixture.componentRef.setInput('selectedCategoryId', selected);
        fixture.detectChanges();
    }

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [
                TranslateModule.forRoot(),
                WorkspaceContextCategoryViewComponent,
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            WORKSPACE: {
                CONTEXT: {
                    CATEGORY_GROUP_TITLE: '{{prefix}} — {{count}} catégories',
                },
            },
        });
        translate.use('fr');
    });

    it('lists the names without a shared prefix first, then each group A to Z, its names without the prefix', () => {
        render(NAMES, true);

        expect(rows()).toEqual([
            'Zeta',
            'DE - Solo',
            'Alpha',
            'Sci-Fi',
            'Omega',
            'expand_more EN 3',
            'Drama',
            'News',
            'Music',
            'expand_more EU 2',
            'Sport',
            'Kids',
            'expand_more FR 3',
            'Action',
            'Comedy',
            'Kids',
        ]);
        expect(head('FR').getAttribute('aria-expanded')).toBe('true');
        expect(head('FR').getAttribute('title')).toBe('FR — 3 catégories');
        // The whole name stays readable in the row's tooltip.
        const action = host().querySelector<HTMLElement>(
            '.category-item[data-category-id="2"]'
        );
        expect(action?.getAttribute('title')).toBe('FR - Action');
        expect(action?.classList).toContain('category-item--sub');
    });

    it('groups by the label at the end, as the dialog does, each name shown without only that label (C310)', () => {
        // Hugo's provider: every Films name starts with « VOD - » and ends
        // with its language; the column stayed flat under one « VOD ».
        render(
            [
                'VOD - ACTION [FR]',
                'VOD - NEW ADDED [EN]',
                'VOD - DRAME [FR]',
                'VOD - FRENCH 4K',
                'VOD - DOCUMENTARY [EN]',
                'VOD - KRIMI [DE]',
                'VOD - ANIME [FR]',
                'VOD - ENGLISH SUB [EN]',
                'VOD - أفلام عربية',
                'VOD - أفلام أجنبية',
                'Nouveautés',
                'VOD - IRAN [IR]',
                'VOD - KIDS [FR]',
            ],
            true
        );

        expect(rows()).toEqual([
            'VOD - KRIMI [DE]',
            'Nouveautés',
            'VOD - IRAN [IR]',
            'expand_more EN 3',
            'VOD - NEW ADDED',
            'VOD - DOCUMENTARY',
            'VOD - ENGLISH SUB',
            'expand_more FR 4',
            'VOD - ACTION',
            'VOD - DRAME',
            'VOD - ANIME',
            'VOD - KIDS',
            'expand_more VOD 3',
            'FRENCH 4K',
            'أفلام عربية',
            'أفلام أجنبية',
        ]);
    });

    it('folds a group on its header, and unfolds it again', () => {
        render(NAMES, true);

        head('EN').click();
        fixture.detectChanges();

        expect(head('EN').getAttribute('aria-expanded')).toBe('false');
        expect(
            head('EN')
                .querySelector('mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('chevron_right');
        expect(rows()).not.toContain('Drama');
        expect(rows()).toContain('Sport');

        head('EN').click();
        fixture.detectChanges();

        expect(rows()).toContain('Drama');
        expect(head('EN').getAttribute('aria-expanded')).toBe('true');
    });

    it('opens a grouped category with its whole item, and marks it chosen', () => {
        render(NAMES, true, 5);
        const clicked: WorkspaceCategoryViewItem[] = [];
        fixture.componentInstance.categoryClicked.subscribe((item) =>
            clicked.push(item)
        );

        const comedy = host().querySelector<HTMLButtonElement>(
            '.category-item[data-category-id="5"]'
        );
        expect(comedy?.getAttribute('aria-current')).toBe('true');
        comedy?.click();

        expect(clicked).toEqual([
            { category_id: 5, category_name: 'FR - Comedy' },
        ]);
    });

    it('keeps a list of 12 flat, every name whole', () => {
        render(NAMES.slice(0, 12), true);

        expect(host().querySelectorAll('.category-group__head')).toHaveLength(
            0
        );
        expect(rows()).toEqual(NAMES.slice(0, 12));
    });

    it("keeps IPTVnator's own column (no showcase) flat", () => {
        render(NAMES, false);

        expect(host().querySelectorAll('.category-group__head')).toHaveLength(
            0
        );
        expect(rows()).toEqual(NAMES);
    });

    /**
     * jsdom lays nothing out: the list as the window shows it, 500px tall
     * for 900px of lines, its foot `under` px below the window's.
     */
    function laidOut(screen: { under: number }): HTMLElement {
        render(NAMES, true);
        const list = host();
        Object.defineProperties(list, {
            clientHeight: { get: () => 500 },
            scrollHeight: {
                get: () => 900 + (parseFloat(list.style.paddingBottom) || 0),
            },
        });
        list.getBoundingClientRect = () =>
            ({ bottom: window.innerHeight + screen.under }) as DOMRect;
        return list;
    }

    it('gives the list the room it has under the window, and takes back only what is not scrolled', () => {
        const screen = { under: 0 };
        const list = laidOut(screen);
        const roomAt = (mouse: 'pointerenter' | 'wheel'): string => {
            list.dispatchEvent(new Event(mouse));
            return list.style.paddingBottom;
        };

        // Whole in the window (Direct, the phone's drawer): none.
        expect(roomAt('pointerenter')).toBe('');
        // Below the showcase: its end comes up to the window's foot.
        screen.under = 300;
        expect(roomAt('pointerenter')).toBe('300px');
        // Turned to its end, then the page has risen: its names stay put,
        // and the room goes as the list goes up.
        list.scrollTop = 700;
        screen.under = 0;
        expect(roomAt('wheel')).toBe('300px');
        list.scrollTop = 520;
        expect(roomAt('wheel')).toBe('120px');
        list.scrollTop = 100;
        expect(roomAt('wheel')).toBe('');
        // A window lower than the column's own start: never over its height,
        // or the room would make the list taller, and itself with it.
        screen.under = 640;
        expect(roomAt('pointerenter')).toBe('500px');
    });

    it("slides the list back to the window's foot once the page has risen, no gap left under its last line", () => {
        const screen = { under: 300 };
        const list = laidOut(screen);
        const slides: ScrollToOptions[] = [];
        list.scrollTo = ((to: ScrollToOptions) => {
            slides.push(to);
        }) as typeof list.scrollTo;
        const scrollEnds = (box: Element, top = list.scrollTop): string => {
            list.scrollTop = top;
            box.dispatchEvent(new Event('scrollend'));
            return list.style.paddingBottom;
        };

        // Turned to its end, the page still at its top: nothing to take back.
        list.dispatchEvent(new Event('pointerenter'));
        expect(scrollEnds(list, 700)).toBe('300px');
        // The page rises by 180px, then whole: each time the lines slide down
        // by as much, and the room they leave goes.
        screen.under = 120;
        expect(scrollEnds(document.body)).toBe('300px');
        expect(scrollEnds(list, 520)).toBe('120px');
        screen.under = 0;
        expect(scrollEnds(document.body)).toBe('120px');
        expect(scrollEnds(list, 400)).toBe('');
        expect(slides).toEqual([
            { top: 520, behavior: 'smooth' },
            { top: 400, behavior: 'smooth' },
        ]);
    });

    it("brings the line the keyboard reaches above the window's foot, and leaves a clicked one where it is", () => {
        const list = laidOut({ under: 300 });
        const line = host().querySelector<HTMLElement>(
            '.category-item[data-category-id="10"]'
        )!;
        line.getBoundingClientRect = () =>
            ({
                bottom: window.innerHeight + 120 - list.scrollTop,
            }) as DOMRect;
        let byKeyboard = false;
        jest.spyOn(line, 'matches').mockImplementation(
            (selector: string) => selector === ':focus-visible' && byKeyboard
        );
        const focus = (): void => {
            line.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        };

        focus();
        expect(list.scrollTop).toBe(0);

        byKeyboard = true;
        focus();
        expect(list.scrollTop).toBe(120);
        expect(list.style.paddingBottom).toBe('300px');
    });

    // Back to Films from a screen without the column, it is built again with
    // its category chosen already, at the top of the window: the page measures
    // its showcase after that first render, and the column goes down, the
    // chosen line with it, under the window's foot. The list itself ends down
    // there: only the window says what is seen.
    describe('the chosen category, the showcase measured after the first render', () => {
        const LINE = 40;
        const TALL = 600;
        const SMOOTH = expect.objectContaining({ behavior: 'smooth' });

        /**
         * 30 lines in a list of 600px, as the window (768px) shows them. The
         * column's start is kept here, never read from the page's signal: read
         * while the column looks at its boxes, it would make it follow a
         * measure it does not follow by itself.
         */
        function filmsColumn() {
            render(
                Array.from({ length: 30 }, (_, line) => `Genre ${line}`),
                true
            );
            let start = 100;
            const list = host();
            const room = () => parseFloat(list.style.paddingBottom) || 0;
            Object.defineProperties(list, {
                clientHeight: { value: TALL },
                scrollHeight: { get: () => 30 * LINE + room() },
            });
            list.getBoundingClientRect = () => new DOMRect(0, start, 200, TALL);
            const scrollTo = jest.fn(({ top = 0 }: ScrollToOptions) => {
                list.scrollTop = Math.min(top, list.scrollHeight - TALL);
            });
            list.scrollTo = scrollTo as unknown as typeof list.scrollTo;
            const lines = Array.from(list.querySelectorAll('.category-item'));
            lines.forEach((line, index) => {
                line.getBoundingClientRect = () => {
                    const top = start + index * LINE - list.scrollTop;
                    return new DOMRect(0, top, 200, LINE);
                };
            });
            const rendered = async () => {
                fixture.detectChanges();
                await fixture.whenStable();
            };
            return {
                list,
                lines,
                scrollTo,
                choose: (line: number) => {
                    fixture.componentRef.setInput(
                        'selectedCategoryId',
                        line + 1
                    );
                    return rendered();
                },
                /** The same lines, told again by the shell. */
                tellLines: () => {
                    fixture.componentRef.setInput('items', [
                        ...fixture.componentInstance.items(),
                    ]);
                    return rendered();
                },
                measure: async (showcase: number) => {
                    start = 100 + showcase;
                    TestBed.inject(CatalogShowcaseLayoutService).measureLead(
                        showcase
                    );
                    await rendered();
                    // The first look may still hold the list's place, a frame
                    // later (`createScrollPositionPreserver`).
                    await new Promise((shown) =>
                        requestAnimationFrame(() =>
                            requestAnimationFrame(shown)
                        )
                    );
                },
                inSight: (line: number) => {
                    const { top, bottom } = lines[line].getBoundingClientRect();
                    return top >= start && bottom <= window.innerHeight;
                },
            };
        }

        it.each([
            { where: 'in the middle of the list', line: 10 },
            // Its place is past the list's own end: the room under the window
            // comes first (`category-list-room.ts`).
            { where: 'the last one', line: 29 },
        ])(
            "comes back above the window's foot at once, and once only: $where",
            async ({ line }) => {
                const column = filmsColumn();
                const { list, scrollTo, tellLines, measure, inSight } = column;
                await column.choose(line);
                expect(inSight(line)).toBe(true);
                await tellLines();

                await measure(400);
                expect(inSight(line)).toBe(true);
                // Never a slide: it would end where it was first aimed.
                expect(scrollTo).not.toHaveBeenCalledWith(SMOOTH);

                // A showcase so tall that the window shows no line, then a
                // shorter one, the line still seen: nothing moves, not even to
                // hold the list where it is (it would stop a slide).
                scrollTo.mockClear();
                await measure(700);
                await measure(300);
                expect(scrollTo).not.toHaveBeenCalled();

                // The list elsewhere: its lines told again leave it there, and
                // so does the page left for a sheet, then found again.
                list.scrollTop = 0;
                await tellLines();
                expect(list.scrollTop).toBe(0);
                await measure(0);
                await measure(400);
                expect(list.scrollTop).toBe(0);
            }
        );

        it.each(['wheel', 'pointerdown', 'keydown', 'focusin'])(
            'leaves a list touched meanwhile where it is (%s), until the next choice',
            async (touch) => {
                const { list, lines, scrollTo, choose, measure, inSight } =
                    filmsColumn();
                await choose(10);
                // The focus the keyboard brings: a click has its `pointerdown`.
                jest.spyOn(lines[10], 'matches').mockImplementation(
                    (selector: string) => selector === ':focus-visible'
                );
                lines[10].dispatchEvent(new Event(touch, { bubbles: true }));
                await measure(400);
                expect(list.scrollTop).toBe(0);

                await choose(29);
                expect(inSight(29)).toBe(true);
                expect(scrollTo).toHaveBeenLastCalledWith(SMOOTH);
            }
        );

        // 5-TEL-FILMS-CATEGORIE-123MS-F1: no button opens Films' drawer, and a
        // look at its lines laid the page out before the chip's picture.
        it.each([
            { page: 'Films', narrow: true, direct: false },
            { page: 'Direct', narrow: true, direct: true },
            {
                page: 'Films, wider than a drawer',
                narrow: false,
                direct: false,
            },
        ])(
            "gives no room to the phone's list, and looks at it only where it can show: $page",
            async ({ narrow, direct }) => {
                const kept = Object.getOwnPropertyDescriptor(
                    globalThis,
                    'matchMedia'
                );
                let drawer = narrow;
                const turned: (() => void)[] = [];
                Object.defineProperty(globalThis, 'matchMedia', {
                    configurable: true,
                    value: (query: string) => ({
                        get matches() {
                            return (
                                query === TOUCH_PHONE_MEDIA ||
                                (query === CONTEXT_DRAWER_MEDIA && drawer)
                            );
                        },
                        addEventListener: (_: string, heard: () => void) =>
                            turned.push(heard),
                        removeEventListener: jest.fn(),
                    }),
                });
                TestBed.inject(CatalogShowcaseLayoutService).fixedLead.set(
                    direct
                );
                try {
                    const { list, scrollTo, choose, measure, tellLines } =
                        filmsColumn();
                    const looked = jest.spyOn(list, 'getBoundingClientRect');
                    await choose(29);
                    await measure(400);
                    expect(list.style.paddingBottom).toBe('');
                    if (!narrow || direct) {
                        expect(scrollTo).toHaveBeenLastCalledWith(SMOOTH);
                        return;
                    }
                    // The lock on the cause.
                    expect(looked).not.toHaveBeenCalled();
                    expect(scrollTo).not.toHaveBeenCalled();

                    // Wider, it is a column again, on its line.
                    drawer = false;
                    turned.forEach((heard) => heard());
                    await tellLines();
                    expect(scrollTo).toHaveBeenLastCalledWith(SMOOTH);
                    expect(list.scrollTop).toBeGreaterThan(0);
                } finally {
                    Object.defineProperty(
                        globalThis,
                        'matchMedia',
                        kept ?? { configurable: true, value: undefined }
                    );
                }
            }
        );
    });
});
