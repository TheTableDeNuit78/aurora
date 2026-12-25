import { DOCUMENT } from '@angular/common';
import {
    ApplicationRef,
    type ComponentRef,
    computed,
    createComponent,
    createEnvironmentInjector,
    EnvironmentInjector,
    type Injector,
    type Provider,
    signal,
    type Signal,
} from '@angular/core';
import {
    ActivatedRoute,
    convertToParamMap,
    NavigationStart,
    Router,
} from '@angular/router';
import type { GridListItem } from '@iptvnator/portal/shared/ui';
import {
    CATALOG_LIST_SEARCH,
    CATALOG_SHOWCASE,
    CatalogShowcaseLayoutService,
    PORTAL_CATALOG_DETAIL_COMPONENT,
    PORTAL_CATALOG_FACADE,
    type PortalCatalogFacade,
    type PortalWatchStateFilter,
} from '@iptvnator/portal/shared/util';
import { of } from 'rxjs';

/** One transparent pixel, in the address itself: nothing is asked for. */
const NO_PICTURE =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
/** More than its box shows: the rows near the screen are chosen, as for real. */
const TITLES = 40;
/**
 * The box nobody sees: laid out by the browser as the real page, never drawn,
 * out of reach of the keyboard and of a voice. Its width is no window's: the
 * rows' heights are kept by the columns' own pixels (`GridRowHeights`), and
 * the real page must never read these.
 */
const BOX =
    'position:fixed;top:0;left:0;width:613.7px;height:480px;overflow:auto;visibility:hidden;contain:strict;pointer-events:none;z-index:-1';

/** Made-up titles, one of each kind of card: new, seen, started. */
function madeUpTitles(from: number): GridListItem[] {
    const added = String(Math.floor(Date.now() / 1000));
    const kinds: Partial<GridListItem>[] = [
        { added },
        { watchState: 'watched' },
        { watchState: 'in-progress', progress: 40 },
    ];
    return Array.from({ length: TITLES }, (_, at) => {
        const id = `rehearsal-${from + at}`;
        return {
            id,
            xtream_id: id,
            title: `FR - Aurora ${from + at} 4K (2026)`,
            poster_url: NO_PICTURE,
            rating: '7.5',
            ...kinds[at % kinds.length],
        };
    });
}

const nothing = () => undefined;

/**
 * An account of its own for the page drawn ahead: made-up titles, no store,
 * no address, nothing asked of anyone. Whatever the page would change for the
 * others (the shell's layout) is its own copy. As long as `reading` holds a
 * filter, the page waits for it: its toolbar is there, its grid is not.
 */
function madeUpAccount(
    titles: Signal<readonly GridListItem[]>,
    reading: Signal<PortalWatchStateFilter>
): Provider[] {
    const marked = (id: string) => () => ({
        ids: signal(new Set([id])),
        toggle: nothing,
        mark: nothing,
        choose: nothing,
    });
    const catalog: PortalCatalogFacade<unknown, GridListItem> = {
        provider: 'xtream',
        contentType: signal('vod'),
        playlist: signal({ id: 'rehearsal' }),
        selectedCategory: signal({ id: 'rehearsal' }),
        selectedCategoryTitle: signal(null),
        selectedItem: signal(null),
        paginatedContent: titles,
        categoryItemCount: computed(() => titles().length),
        isPaginatedContentLoading: signal(false),
        hasMore: signal(false),
        isAppending: signal(false),
        appendError: signal(false),
        searchQuery: signal(''),
        contentSortMode: signal('date-desc'),
        supportsRatingSort: true,
        supportsWatchStateFilter: true,
        watchStateFilter: reading,
        watchFilterLoadState: signal('loading'),
        setWatchStateFilter: nothing,
        mergeDuplicates: {
            supported: signal(true),
            enabled: signal(false),
            setEnabled: nothing,
        },
        createGridFavorites: marked('rehearsal-1'),
        createTitleLists: marked('rehearsal-2'),
        getItemProgress: ({ progress, watchState }) => ({
            progress,
            watchState,
        }),
        initialize: nothing,
        loadMore: nothing,
        retryAppend: nothing,
        clearSelectedItem: nothing,
        setContentSortMode: nothing,
        selectItem: () => null,
    };
    const noParameters = of(convertToParamMap({}));
    return [
        CatalogShowcaseLayoutService,
        { provide: PORTAL_CATALOG_FACADE, useValue: catalog },
        { provide: PORTAL_CATALOG_DETAIL_COMPONENT, useValue: null },
        {
            provide: CATALOG_LIST_SEARCH,
            useValue: { query: signal(''), input: nothing },
        },
        // Its place only: the home page's showcase, drawn already, reads the
        // account's titles.
        {
            provide: CATALOG_SHOWCASE,
            useValue: () => new Promise<never>(nothing),
        },
        {
            provide: ActivatedRoute,
            useValue: {
                paramMap: noParameters,
                queryParamMap: noParameters,
                routeConfig: { path: 'vod' },
                parent: null,
            },
        },
    ];
}

/**
 * 5-FILMS-1ER-CLIC-UN-BLOC-DE-120-MS-F3 (Hugo, 22 Dec 2026: every answer of
 * the app as short as it can be): the first page of titles of a session took
 * twice the time of the next ones. Its code was there already, but none of it
 * had run, and its styles were read after the click.
 *
 * So Films' own page, with made-up titles, is drawn once while nobody waits,
 * in a box laid out with the app but never shown, one idle moment per step. A
 * real page of titles there: nothing is left to prepare. Whatever goes wrong
 * here is dropped: the click draws the page as before.
 */
export async function rehearseGrid(
    injector: Injector,
    idle: () => Promise<void>
): Promise<void> {
    const app = injector.get(ApplicationRef);
    const page = injector.get(DOCUMENT);
    const titles = signal<readonly GridListItem[]>([]);
    const reading = signal<PortalWatchStateFilter>('unwatched');
    const environmentInjector = createEnvironmentInjector(
        madeUpAccount(titles, reading),
        injector.get(EnvironmentInjector)
    );
    const box = page.createElement('div');
    box.style.cssText = BOX;
    box.inert = true;
    box.dataset['rehearsal'] = '';
    box.setAttribute('aria-hidden', 'true');

    /** His own page of titles, its grid there or still to come. */
    const realPage = () =>
        Array.from(
            page.querySelectorAll('app-category-content-view, app-grid-list')
        ).some((part) => !box.contains(part));
    let films: ComponentRef<unknown> | undefined;
    // He clicks: the box leaves at once, the rest at the next idle moment. The
    // page he asked for is the only one of titles there.
    let clicked = false;
    const clicks = injector.get(Router).events.subscribe((event) => {
        if (event instanceof NavigationStart) {
            clicked = true;
            box.remove();
        }
    });
    try {
        const { CategoryContentViewComponent } =
            await import('@iptvnator/portal/catalog/feature');
        // One long moment would hold a click back on a slow machine. So the
        // page, its toolbar, its grid with nothing in it, one card, the list.
        const steps = [
            () => {
                films = createComponent(CategoryContentViewComponent, {
                    environmentInjector,
                    hostElement: box,
                });
                page.body.append(box);
            },
            () => {
                if (films) app.attachView(films.hostView);
            },
            () => reading.set(null),
            () => titles.set(madeUpTitles(0).slice(0, 1)),
            () => titles.set(madeUpTitles(0)),
            // Other titles in the cards already there, as a new list or a sort.
            () => titles.set(madeUpTitles(TITLES)),
        ];
        for (const step of steps) {
            await idle();
            if (clicked || realPage()) break;
            step();
            app.tick();
        }
    } catch {
        // Nobody waits for it.
    }
    clicks.unsubscribe();
    films?.destroy();
    // A page never attached would leave its box behind.
    box.remove();
    environmentInjector.destroy();
}
