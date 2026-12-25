import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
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
});
