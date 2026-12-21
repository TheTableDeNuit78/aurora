import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateService } from '@ngx-translate/core';
import { CategoryContentViewComponent } from '../category-content-view.component';

/**
 * D798 (Hugo, 21 Nov 2026 at 18:08: « vous terminez à 100% l'accueil, film,
 * série et direct »): the page hands its grid the facade's account and the
 * app's language, so a card writes the country closing its name only where
 * it tells two titles apart, in full (« Love Island (États-Unis) »).
 * Registered inside the showcase block, its loader set.
 */
export function registerCountryScopeCases({ catalog }: { catalog: object }) {
    const facade = catalog as { countryScope?: unknown };
    const grid = (own: ReturnType<typeof TestBed.createComponent>) =>
        own.debugElement.query(By.css('app-grid-list')).componentInstance as {
            countryScope(): readonly object[] | null;
            countryLanguage(): string;
        };
    const create = async () => {
        const own = TestBed.createComponent(CategoryContentViewComponent);
        own.detectChanges();
        await own.whenStable();
        own.detectChanges();
        return own;
    };

    it("hands the grid the facade's account and the app's language (D798)", async () => {
        const titles = [{ name: 'FR - Love Island (US) (2019)' }];
        const scope = signal<readonly object[] | null>(titles);
        facade.countryScope = scope;
        const translate = TestBed.inject(TranslateService) as {
            currentLang: string;
        };
        const before = translate.currentLang;
        translate.currentLang = 'fr';
        try {
            const own = await create();
            expect(grid(own).countryScope()).toBe(titles);
            expect(grid(own).countryLanguage()).toBe('fr');

            scope.set(null);
            own.detectChanges();
            expect(grid(own).countryScope()).toBeNull();
        } finally {
            delete facade.countryScope;
            translate.currentLang = before;
        }
    });

    it('hands the grid no account when the facade gives none', async () => {
        const own = await create();
        expect(grid(own).countryScope()).toBeNull();
        expect(grid(own).countryLanguage()).toBe('en');
    });

    // D1202 (Hugo, 21 Nov 2026 at 21:21: « meme les defauts rencontre sont
    // aussi corriger ? »): a card without a language tag wears its category's,
    // as the old card's `langueDuTitre(nom, catégorie)` (MediaCard.tsx:80).
    it("hands the grid the facade's category names, or none (D1202)", async () => {
        const named = facade as { categoryNames?: unknown };
        const names = new Map([['48', 'FR - Policier']]);
        const source = signal<ReadonlyMap<string, string> | null>(names);
        named.categoryNames = source;
        const categoryNames = (own: Awaited<ReturnType<typeof create>>) =>
            (
                own.debugElement.query(By.css('app-grid-list'))
                    .componentInstance as {
                    categoryNames(): ReadonlyMap<string, string> | null;
                }
            ).categoryNames();
        try {
            const own = await create();
            expect(categoryNames(own)).toBe(names);

            source.set(null);
            own.detectChanges();
            expect(categoryNames(own)).toBeNull();
        } finally {
            delete named.categoryNames;
        }
        expect(categoryNames(await create())).toBeNull();
    });

    // Idée 22, C106 A (Hugo, 22 Nov 2026 at 15:48): a card loses « NOUVEAU »
    // once its sheet was opened on the account — the facade's set, as it is.
    it("hands the grid the facade's opened sheets, or none (idée 22)", async () => {
        const opened = facade as { openedIds?: unknown };
        const ids = new Set(['7']);
        const source = signal<ReadonlySet<string> | null>(ids);
        opened.openedIds = source;
        const openedIds = (own: Awaited<ReturnType<typeof create>>) =>
            (
                own.debugElement.query(By.css('app-grid-list'))
                    .componentInstance as {
                    openedIds(): ReadonlySet<string> | null;
                }
            ).openedIds();
        try {
            const own = await create();
            expect(openedIds(own)).toBe(ids);

            const more = new Set(['7', '8']);
            source.set(more);
            own.detectChanges();
            expect(openedIds(own)).toBe(more);
        } finally {
            delete opened.openedIds;
        }
        expect(openedIds(await create())).toBeNull();
    });
}
