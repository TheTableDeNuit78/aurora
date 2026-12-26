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
});
