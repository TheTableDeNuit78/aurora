import {
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    linkedSignal,
    Signal,
    signal,
    Type,
    untracked,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
    CATALOG_SHOWCASE,
    CatalogShowcaseLayoutService,
    type CatalogShowcaseInputs,
    type PortalCatalogFacade,
} from '@iptvnator/portal/shared/util';
import { createCatalogCountryScope } from './catalog-country-scope';
import { watchCatalogHeaderLine } from './catalog-header-line';
import { createCatalogCoverSizes } from './catalog-cover-sizes';
import { createCatalogViewOptions } from './catalog-view-options';

/** `vod` or `series` from the page's route or one of its parents, else null. */
function sectionOfRoute(
    route: Pick<ActivatedRoute, 'routeConfig' | 'parent'> | null
): 'vod' | 'series' | null {
    for (let at = route; at; at = at.parent) {
        const path = at.routeConfig?.path;
        if (path === 'vod' || path === 'series') {
            return path;
        }
    }
    return null;
}

/**
 * The old Aurora's Films page ("films on garde comme l'ancien avec la
 * vitrine", Hugo, 17 Nov 2026): the home page's showcase, the title "Films",
 * then the categories beside the header and the grid, in one scrolling box;
 * and Series the same way (`notes/ecrans-ancien/series.md`, T7b). Xtream
 * films and series only, where the app can feed the showcase
 * (`CATALOG_SHOWCASE`); everywhere else the page stays IPTVnator's, with its
 * featured title. Called in the page's injection context.
 */
export function createCategoryContentShowcase(
    catalog: Pick<
        PortalCatalogFacade,
        | 'provider'
        | 'playlist'
        | 'createGridFavorites'
        | 'createTitleLists'
        | 'countryScope'
        | 'catalogTitles'
        | 'isPaginatedContentLoading'
        | 'platforms'
    > & {
        contentType: Signal<string | null | undefined>;
    },
    page: {
        searchTerm: Signal<string>;
        /** What runs above the categories: the showcase and the title. */
        showcaseLead: Signal<ElementRef<HTMLElement> | undefined>;
        /**
         * A pixel at the top of the title, there while no showcase heads the
         * page (C276 a): watched to tell the bar its top is still clear.
         */
        titleBarMark?: Signal<ElementRef<HTMLElement> | undefined>;
    }
) {
    const loader = inject(CATALOG_SHOWCASE);
    const layout = inject(CatalogShowcaseLayoutService);
    // Each new list of the account's titles (an import, a category hidden)
    // counts one change. Not the cards': a sort, a category opened or a page
    // more made the showcase read the database again, for the same titles
    // (5-FILMS-F3).
    const catalogChanges = linkedSignal<unknown, number>({
        source: () => catalog.catalogTitles?.(),
        computation: (_titles, previous) => (previous?.value ?? 0) + 1,
    });

    // Films, then Series (T7b, series.md): the old Aurora's two catalogue
    // pages were one browser, each with its showcase of five. The page's own
    // route says which from its creation (`xtreams/:id/vod`, `…/series`); the
    // store learns it only once the navigation has ended, so Series opened
    // from Films read « vod » meanwhile, from Direct « live » (V).
    const routeType = sectionOfRoute(
        inject(ActivatedRoute, { optional: true })
    );
    const showcaseType = computed<'vod' | 'series' | null>(() => {
        const type = routeType ?? catalog.contentType();
        return type === 'vod' || type === 'series' ? type : null;
    });
    const mode = computed(
        () =>
            loader !== null &&
            catalog.provider === 'xtream' &&
            showcaseType() !== null &&
            !!catalog.playlist()?.id &&
            // The account's warning strip stays in view, below the bar.
            !layout.noticeAbove()
    );
    // Already loaded (the shell warms it once the first page has rendered):
    // in the page's first render, with no wait for `import()` (R1).
    const component = signal<Type<unknown> | null>(loader?.loaded?.() ?? null);

    // The showcase's code is the home page's: loaded once, on demand.
    effect(() => {
        if (!loader || !mode() || component()) {
            return;
        }
        untracked(() =>
            loader().then(
                (loaded) => component.set(loaded),
                (error) =>
                    console.warn(
                        '[CategoryContentView] Showcase not loaded',
                        error
                    )
            )
        );
    });
    // The shell lays the categories out below the showcase and title — told
    // as the page is created (V): the router destroys the page left and
    // creates this one with no detection between, so the shell's column,
    // kept, is not built twice at each tab (a plain one, then ours again).
    untracked(() => layout.active.set(mode()));
    effect(() => {
        const active = mode();
        untracked(() => layout.active.set(active));
    });
    effect((onCleanup) => {
        const lead = page.showcaseLead()?.nativeElement;
        if (!lead || typeof ResizeObserver === 'undefined') {
            untracked(() => layout.leadHeight.set(0));
            return;
        }
        // On the shell in the same frame, not at the next detection.
        const observer = new ResizeObserver(() =>
            layout.measureLead(lead.offsetHeight)
        );
        observer.observe(lead);
        onCleanup(() => observer.disconnect());
    });
    // 4-12: the line the cards scroll under is the header's real bottom,
    // read from the header itself (`catalog-header-line.ts`).
    effect((onCleanup) => {
        const lead = page.showcaseLead()?.nativeElement;
        if (lead) {
            onCleanup(watchCatalogHeaderLine(lead));
        }
    });
    // C276 a: with no showcase at its top (a search, the showcase loading),
    // the bar rests until the title goes under it. This page's own report:
    // the page left never clears the one that replaced it.
    const topOwner = {};
    effect((onCleanup) => {
        const mark = page.titleBarMark?.()?.nativeElement;
        if (mark) {
            onCleanup(untracked(() => layout.watchTop(topOwner, mark)));
        }
    });
    // Kept under a sheet, the page gives the shell's frame back as one that
    // goes, and takes it again as it returns. Gone meanwhile, it touches
    // nothing: the frame is another page's by then.
    let aside: { readonly leadHeight: number } | null = null;
    const leaveFrame = () => {
        layout.active.set(false);
        layout.leadHeight.set(0);
    };
    inject(DestroyRef).onDestroy(() => {
        if (!aside) leaveFrame();
    });

    return {
        mode,
        /** 5-FICHE-QUITTEE-PAGE-GARDEE-F6: under a sheet, out of the document. */
        leaveFrame(): void {
            aside = { leadHeight: untracked(layout.leadHeight) };
            leaveFrame();
        },
        /** Back in the document. */
        takeFrame(): void {
            layout.active.set(untracked(mode));
            layout.leadHeight.set(aside?.leadHeight ?? 0);
            aside = null;
        },
        /** The showcase leaves during a search, as the old one did (D558). */
        visible: computed(() => mode() && !page.searchTerm().trim()),
        component: component.asReadonly(),
        /**
         * The star on each card of the showcase grid (C68 A, Hugo, 18 Nov
         * 2026 at 14:00): made here, in the page's injection context, once —
         * never by the route's facade, which outlives the page.
         */
        favorites: catalog.createGridFavorites?.() ?? null,
        /** The bookmark beside it (idea 122), made the same way. */
        titleLists: catalog.createTitleLists?.() ?? null,
        /** Grid or list, kept for Films and Series apart (C61 2 B). */
        catalogView: createCatalogViewOptions(
            computed(() => (mode() ? showcaseType() : null))
        ),
        /** The four cover sizes, the setting Settings shows (C61 2 B). */
        coverSizes: createCatalogCoverSizes(),
        /** The account the cards' closing country is compared with (D798). */
        country: createCatalogCountryScope(catalog),
        /** The page's title under the showcase: « Films » or « Séries ». */
        titleKey: computed(() =>
            showcaseType() === 'series'
                ? 'WORKSPACE.SHELL.BAR.SERIES'
                : 'WORKSPACE.SHELL.BAR.MOVIES'
        ),
        inputs: computed<CatalogShowcaseInputs>(() => ({
            playlistId: String(catalog.playlist()?.id ?? ''),
            contentType: showcaseType() ?? 'vod',
            // An account just added fills the database while Films opens,
            // and a category hidden takes its films out: each new list of
            // the account's titles tells the showcase to look again.
            revision: catalogChanges(),
            // An account being imported has no title yet: the showcase
            // waits for its titles with its skeleton (no 400 px jump).
            // A platform's titles on their way (idea 65) are no import.
            importing:
                catalog.isPaginatedContentLoading() &&
                !catalog.platforms?.searching(),
        })),
    };
}
