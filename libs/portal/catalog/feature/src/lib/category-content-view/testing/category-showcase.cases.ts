import {
    ChangeDetectionStrategy,
    Component,
    input,
    signal,
    WritableSignal,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap, ParamMap } from '@angular/router';
import { ReplaySubject } from 'rxjs';
import {
    CatalogShowcaseLayoutService,
    type CatalogShowcaseLoader,
} from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';
import { registerCardMenuCases } from './category-card-menu.cases';
import { registerCatalogPillCases } from './category-catalog-pills.cases';
import { registerCountryScopeCases } from './category-country-scope.cases';
import { registerHiddenTitlesCases } from './category-hidden-titles.cases';
import { registerOldPageFinishCases } from './category-old-page-finish.cases';
import { registerShowcaseLoadingCases } from './category-showcase-loading.cases';
import { registerShowcaseToolbarCases } from './category-showcase-toolbar.cases';
import { registerShowcaseTopCases } from './category-showcase-top.cases';

/** The showcase's place, kept on a phone while its code loads. */
const PLACE = '[data-test-id="catalog-showcase-placeholder"]';

/** Stands in for the home page's showcase the app hands the page. */
@Component({
    selector: 'lib-catalog-hero',
    changeDetection: ChangeDetectionStrategy.OnPush,
    template:
        '<p class="test-showcase" [attr.data-revision]="revision()" [attr.data-importing]="importing()">{{ playlistId() }} {{ contentType() }}</p>',
})
class TestShowcaseComponent {
    readonly playlistId = input('');
    readonly contentType = input('');
    readonly revision = input(0);
    readonly importing = input(false);
}

/**
 * The old Aurora's Films (Hugo, 17 Nov 2026 at 13:22: "films on garde comme
 * l'ancien avec la vitrine"): the showcase, the title "Films", then the
 * header, all heading the grid's scrolling box. On the catalog suite's own
 * fixture: kept apart so the suite stays under the file-length budget.
 */
export function registerShowcaseCases({
    getFixture,
    showcase,
    catalog,
    playlist,
    isPaginatedContentLoading,
    queryParamMap$,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    showcase: { loader: CatalogShowcaseLoader | null };
    catalog: {
        provider: 'xtream' | 'stalker';
        contentType: WritableSignal<string>;
        paginatedContent: WritableSignal<unknown[]>;
        catalogTitles: WritableSignal<readonly object[]>;
        selectedCategoryTitle: WritableSignal<string | null>;
    } & Parameters<typeof registerShowcaseToolbarCases>[0]['catalog'] &
        Parameters<typeof registerShowcaseTopCases>[0]['catalog'] &
        Parameters<typeof registerOldPageFinishCases>[0]['catalog'];
    playlist: WritableSignal<{ id: string } | null>;
    isPaginatedContentLoading: WritableSignal<boolean>;
    queryParamMap$: ReplaySubject<ParamMap> | ReplaySubject<unknown>;
}) {
    const now = Math.floor(Date.now() / 1000);
    const query = (selector: string) =>
        getFixture().nativeElement.querySelector(
            selector
        ) as HTMLElement | null;
    const render = async () => {
        getFixture().detectChanges();
        await getFixture().whenStable();
        getFixture().detectChanges();
    };
    const page = { getFixture, render, query };
    // The old Films cards (T7a F5): the grid draws them in the showcase only.
    const auroraCards = () =>
        (
            getFixture().debugElement.query(By.css('app-grid-list'))
                ?.componentInstance as { auroraCards(): boolean } | undefined
        )?.auroraCards();

    const emptyTemplate = () =>
        (
            getFixture().debugElement.query(By.css('app-grid-list'))
                ?.componentInstance as { emptyTemplate(): unknown } | undefined
        )?.emptyTemplate();

    // Its own block: its set-up must not reach the suite's other cases.
    describe("Films as the old Aurora's (F1)", () => {
        afterEach(() => {
            // The facade stub is shared: the next tests start from an empty page.
            catalog.paginatedContent.set([]);
            catalog.catalogTitles.set([]);
        });

        beforeEach(() => {
            // The every-item grid of a fresh catalogue: where IPTVnator features
            // a title above the cards.
            catalog.selectedCategoryTitle.set(null);
            catalog.paginatedContent.set([
                {
                    xtream_id: 1,
                    category_id: 5,
                    title: 'Fresh',
                    cover: 'a.jpg',
                    added: now - 86_400,
                },
            ]);
            isPaginatedContentLoading.set(false);
            playlist.set({ id: 'p1' });
        });

        describe("the old Aurora's Films: its showcase heads the grid", () => {
            let loader: jest.Mock;

            beforeAll(() => {
                loader = jest.fn(() => Promise.resolve(TestShowcaseComponent));
                showcase.loader = loader;
            });
            afterAll(() => {
                showcase.loader = null;
            });
            beforeEach(() => loader.mockClear());

            it('heads the grid with the showcase, the title, then the header', async () => {
                await render();

                const lead = query(
                    'app-grid-list [data-test-id="catalog-showcase-lead"]'
                );
                expect(
                    lead?.querySelector('.test-showcase')?.textContent?.trim()
                ).toBe('p1 vod');
                expect(
                    lead
                        ?.querySelector('h1.catalog-page-title')
                        ?.textContent?.trim()
                ).toBe('WORKSPACE.SHELL.BAR.MOVIES');
                // IPTVnator's own header, once, after the title in the grid.
                expect(
                    query(
                        'app-grid-list > .catalog-showcase-header .category-content-header'
                    )
                ).not.toBeNull();
                expect(
                    getFixture().nativeElement.querySelectorAll(
                        '.category-content-header'
                    ).length
                ).toBe(1);
                // The showcase stands in for IPTVnator's featured title.
                expect(query('[data-test-id="catalog-featured"]')).toBeNull();
                expect(loader).toHaveBeenCalledTimes(1);
                expect(auroraCards()).toBe(true);
            });

            // 5-FICHE-QUITTEE-LISTE-REVIENT-F3: the PC's wheel up is slower
            // with them; a phone's or a tablet's finger keeps them (3.28).
            it.each([
                ['every card on the PC', false],
                ['only the rows near the screen by touch', true],
            ])('keeps %s', async (_what, touch) => {
                const kept = Object.getOwnPropertyDescriptor(
                    window,
                    'matchMedia'
                );
                Object.defineProperty(window, 'matchMedia', {
                    configurable: true,
                    value: (query: string) => ({
                        matches:
                            touch &&
                            query === '(hover: none) and (pointer: coarse)',
                        addEventListener: jest.fn(),
                        removeEventListener: jest.fn(),
                    }),
                });
                const own = TestBed.createComponent(
                    CategoryContentViewComponent
                );
                try {
                    own.detectChanges();
                    await own.whenStable();
                    own.detectChanges();
                    const grid = own.debugElement.query(By.css('app-grid-list'))
                        .componentInstance as {
                        auroraCards(): boolean;
                        nearRows(): boolean;
                    };
                    expect(grid.auroraCards()).toBe(true);
                    expect(grid.nearRows()).toBe(touch);
                } finally {
                    own.destroy();
                    if (kept) Object.defineProperty(window, 'matchMedia', kept);
                    else Reflect.deleteProperty(window, 'matchMedia');
                }
            });

            // C68 A: the star on each card, the facade's, made by the page.
            it('lends each card its star, toggled through the facade', async () => {
                const ids = signal<ReadonlySet<string> | null>(new Set(['1']));
                const toggle = jest.fn();
                const facade = catalog as unknown as {
                    createGridFavorites?: jest.Mock;
                };
                facade.createGridFavorites = jest.fn(() => ({ ids, toggle }));
                const own = TestBed.createComponent(
                    CategoryContentViewComponent
                );
                try {
                    own.detectChanges();
                    await own.whenStable();
                    own.detectChanges();
                    const grid = own.debugElement.query(By.css('app-grid-list'))
                        .componentInstance as {
                        favoriteIds(): ReadonlySet<string> | null;
                        favoriteToggled: { emit(item: unknown): void };
                    };
                    expect(facade.createGridFavorites).toHaveBeenCalledTimes(1);
                    expect(grid.favoriteIds()).toBe(ids());
                    grid.favoriteToggled.emit({ xtream_id: 1 });
                    expect(toggle).toHaveBeenCalledWith({ xtream_id: 1 });
                } finally {
                    own.destroy();
                    delete facade.createGridFavorites;
                }
            });

            // An account just added fills the database while Films opens:
            // its titles arriving tell the showcase to look again. The cards
            // alone (a sort, a category, a page more) do not: it read the
            // database again at each, for the same titles (5-FILMS-F3).
            it('tells the showcase when the catalogue changes, not the cards, the component loaded once', async () => {
                await render();
                const revision = () =>
                    query('.test-showcase')?.getAttribute('data-revision');
                expect(revision()).toBe('1');

                catalog.paginatedContent.set([
                    {
                        xtream_id: 1,
                        category_id: 5,
                        title: 'Fresh',
                        added: now,
                    },
                    { xtream_id: 2, category_id: 5, title: 'Next', added: now },
                ]);
                await render();
                expect(revision()).toBe('1');

                catalog.catalogTitles.set([{ xtream_id: 1 }, { xtream_id: 2 }]);
                await render();
                expect(revision()).toBe('2');

                // A category hidden: as many titles, another list — the
                // showcase looks again too.
                catalog.catalogTitles.set([{ xtream_id: 3 }, { xtream_id: 2 }]);
                await render();
                expect(revision()).toBe('3');
                expect(loader).toHaveBeenCalledTimes(1);
            });

            // V (Hugo, 18 Nov 2026 at 14:05: « aller sur un autre écran »):
            // the router destroys Films and creates Series with no detection
            // between, so a page that says so as it is created keeps the
            // shell's column — it was built twice at each tab (a plain
            // column, then the showcase's again).
            it('tells the shell as soon as the page is created, before its first render', () => {
                const layout = TestBed.inject(CatalogShowcaseLayoutService);
                layout.active.set(false);
                const own = TestBed.createComponent(
                    CategoryContentViewComponent
                );
                try {
                    expect(layout.active()).toBe(true);
                } finally {
                    own.destroy();
                }
            });

            // The store learns the section only once the navigation has ended
            // (the route session): Series opened from Films read « vod », from
            // Direct « live », in its first render — the column built twice,
            // the title « Films », the showcase loading the films first.
            it.each(['vod', 'live'])(
                'reads Series on its own route, the store still on %s',
                (stale) => {
                    const layout = TestBed.inject(CatalogShowcaseLayoutService);
                    const route = TestBed.inject(ActivatedRoute) as unknown as {
                        parent?: unknown;
                    };
                    layout.active.set(false);
                    catalog.contentType.set(stale);
                    route.parent = { routeConfig: { path: 'series' } };
                    const own = TestBed.createComponent(
                        CategoryContentViewComponent
                    );
                    try {
                        const showcase = own.componentInstance.showcase;
                        expect(layout.active()).toBe(true);
                        expect(showcase.titleKey()).toBe(
                            'WORKSPACE.SHELL.BAR.SERIES'
                        );
                        expect(showcase.inputs().contentType).toBe('series');
                    } finally {
                        own.destroy();
                        delete route.parent;
                        catalog.contentType.set('vod');
                    }
                }
            );

            it('tells the shell to lay the categories out under it, until the page leaves', async () => {
                const layout = TestBed.inject(CatalogShowcaseLayoutService);
                await render();
                expect(layout.active()).toBe(true);

                getFixture().destroy();
                expect(layout.active()).toBe(false);
                expect(layout.leadHeight()).toBe(0);
            });

            it('leaves the showcase out during a search, the title and header staying', async () => {
                queryParamMap$.next(convertToParamMap({ q: 'fresh' }));
                await render();

                expect(query('.test-showcase')).toBeNull();
                // Nor its place: no showcase comes during a search.
                expect(query(PLACE)).toBeNull();
                expect(query('h1.catalog-page-title')).not.toBeNull();
                expect(
                    query('app-grid-list .category-content-header')
                ).not.toBeNull();
            });

            // The account's "saved catalog" strip heads the page: under the
            // bar it would hide, so the page stays IPTVnator's meanwhile.
            it("keeps IPTVnator's page while the account's warning strip shows", async () => {
                const layout = TestBed.inject(CatalogShowcaseLayoutService);
                const strip = {};
                layout.showNotice(strip, true);
                try {
                    await render();
                    expect(
                        query('[data-test-id="catalog-showcase-lead"]')
                    ).toBeNull();
                    expect(
                        query(
                            '.category-content-layout > .category-content-header'
                        )
                    ).not.toBeNull();
                    expect(layout.active()).toBe(false);

                    layout.showNotice(strip, false);
                    await render();
                    expect(
                        query('[data-test-id="catalog-showcase-lead"]')
                    ).not.toBeNull();
                    expect(layout.active()).toBe(true);
                } finally {
                    layout.showNotice(strip, false);
                }
            });

            registerOldPageFinishCases({
                render,
                query,
                catalog,
                emptyTemplate,
            });

            // The old Series page (series.md, T7b): the same browser as
            // Films — its showcase of series, the title « Séries », the
            // header in the grid, the old cards.
            it('opens Series on its showcase too, titled Séries, with its own titles', async () => {
                const layout = TestBed.inject(CatalogShowcaseLayoutService);
                catalog.contentType.set('series');
                try {
                    await render();
                    const lead = query(
                        'app-grid-list [data-test-id="catalog-showcase-lead"]'
                    );
                    expect(
                        lead
                            ?.querySelector('.test-showcase')
                            ?.textContent?.trim()
                    ).toBe('p1 series');
                    expect(
                        lead
                            ?.querySelector('h1.catalog-page-title')
                            ?.textContent?.trim()
                    ).toBe('WORKSPACE.SHELL.BAR.SERIES');
                    expect(
                        query(
                            'app-grid-list > .catalog-showcase-header .category-content-header'
                        )
                    ).not.toBeNull();
                    expect(layout.active()).toBe(true);
                    expect(auroraCards()).toBe(true);
                    expect(loader).toHaveBeenCalledTimes(1);
                } finally {
                    catalog.contentType.set('vod');
                }
            });

            it("keeps IPTVnator's page for live channels and for Stalker portals", async () => {
                const layout = TestBed.inject(CatalogShowcaseLayoutService);
                catalog.contentType.set('live');
                await render();
                expect(
                    query('[data-test-id="catalog-showcase-lead"]')
                ).toBeNull();
                expect(
                    query('.category-content-layout > .category-content-header')
                ).not.toBeNull();
                expect(layout.active()).toBe(false);
                expect(auroraCards()).toBe(false);
                expect(emptyTemplate()).toBeNull();

                catalog.contentType.set('vod');
                catalog.provider = 'stalker';
                playlist.set({ id: 'p2' });
                await render();
                expect(
                    query('[data-test-id="catalog-showcase-lead"]')
                ).toBeNull();
                expect(loader).not.toHaveBeenCalled();
            });

            registerShowcaseToolbarCases({ ...page, catalog });
            // C61 2 B: the grid / list pill, then the four sizes.
            registerCatalogPillCases({ ...page, catalog });
            // C276 a: the title's top, watched while no showcase heads it.
            registerShowcaseTopCases({ ...page, queryParamMap$, catalog });
            // 3R-TEL-FILMS-SAUT-IMPORT-F5: its place while its code loads, and
            // « still loading » told to it.
            registerShowcaseLoadingCases({
                ...page,
                isPaginatedContentLoading,
            });
            // C73 B: « Masquer ce titre » and its chip.
            registerHiddenTitlesCases({ catalog });
            // C75 A: the card menu's other rows.
            registerCardMenuCases({ catalog });
            // D798: the account the cards compare their country with.
            registerCountryScopeCases({ catalog });
        });

        // R1 (18 Nov 2026): the showcase came through `import()` even when its
        // code was there already, after the page's first frame — then landed
        // with the cards and pushed the title and the grid 386 px down (0.172
        // of layout shift). Loaded beforehand (the shell warms it once the
        // first page has rendered), it heads the page from its first render.
        describe('a showcase the app has loaded already', () => {
            let loader: jest.Mock;

            beforeAll(() => {
                loader = jest.fn(() => Promise.resolve(TestShowcaseComponent));
                showcase.loader = Object.assign(loader, {
                    loaded: () => TestShowcaseComponent,
                });
            });
            afterAll(() => {
                showcase.loader = null;
            });

            it('shows it in the page’s first render, above the title, without loading it again', () => {
                getFixture().detectChanges();

                const lead = query(
                    'app-grid-list [data-test-id="catalog-showcase-lead"]'
                );
                expect(
                    lead?.querySelector('.test-showcase')?.textContent?.trim()
                ).toBe('p1 vod');
                expect(
                    lead
                        ?.querySelector('lib-catalog-hero')
                        ?.compareDocumentPosition(
                            lead.querySelector('h1.catalog-page-title') as Node
                        )
                ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
                expect(loader).not.toHaveBeenCalled();
                // No place kept for it: it is there already.
                expect(query(PLACE)).toBeNull();
            });
        });

        it('keeps the featured title above the header where nothing can fill a showcase', async () => {
            await render();

            expect(query('[data-test-id="catalog-showcase-lead"]')).toBeNull();
            expect(
                query('.category-content-layout > .category-content-header')
            ).not.toBeNull();
            expect(
                query('app-grid-list [data-test-id="catalog-featured"]')
            ).not.toBeNull();
            expect(TestBed.inject(CatalogShowcaseLayoutService).active()).toBe(
                false
            );
            expect(auroraCards()).toBe(false);
        });
    });
}
