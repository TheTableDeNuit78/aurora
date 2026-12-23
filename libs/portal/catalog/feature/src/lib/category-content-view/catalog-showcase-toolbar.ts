import {
    computed,
    inject,
    Injector,
    runInInjectionContext,
    Signal,
    untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs/operators';
import {
    CatalogShowcaseLayoutService,
    PortalCatalogSortMode,
} from '@iptvnator/portal/shared/util';
import { normalizeDateLocale } from '@iptvnator/pipes';

/** The page's count line: a translation key and its parameters. */
export interface CatalogCountText {
    readonly key: string;
    readonly params: Record<string, unknown>;
}

const ITEM_COUNT_KEY = /^WORKSPACE\.CONTEXT\.ITEM_COUNT_/;

/**
 * The app's language, followed once first read: only the showcase reads it,
 * so a page built without translations (a spec's, its template empty) still
 * builds, as before.
 */
function lazyLanguage(injector: Injector): () => string {
    let language: Signal<string> | undefined;
    return () => {
        language ??= untracked(() =>
            runInInjectionContext(injector, () => {
                const translate = inject(TranslateService);
                return toSignal(
                    translate.onLangChange.pipe(map((event) => event.lang)),
                    {
                        initialValue:
                            translate.currentLang || translate.defaultLang,
                    }
                );
            })
        );
        return language();
    };
}

/** Grouped as the language does ("106 174"); a code Intl refuses, plain. */
function formatCount(count: number, language: string): string {
    try {
        return new Intl.NumberFormat(normalizeDateLocale(language)).format(
            count
        );
    } catch {
        return String(count);
    }
}

/**
 * Films' toolbar as the old Aurora's (`notes/ecrans-ancien/films.md` § 2.2,
 * T7a F4): the sort as a drop-down list, "Refresh", "Categories" and "Hide
 * watched", the result count at the far right — each on the function
 * IPTVnator already has. The workspace lends the two it owns, the playlist
 * refresh and the categories' manage dialog (`CatalogShowcaseLayoutService`):
 * the page cannot import it. Called in the page's injection context.
 */
export function createCatalogShowcaseToolbar(page: {
    subtitle: Signal<CatalogCountText>;
    contentSortMode: Signal<PortalCatalogSortMode | null>;
    setContentSortMode(mode: PortalCatalogSortMode): void;
}) {
    const layout = inject(CatalogShowcaseLayoutService);
    const language = lazyLanguage(inject(Injector));
    const refreshing = computed(() => layout.refresh()?.busy?.() ?? false);
    // Shown always, as the old ones were: disabled while nothing is lent
    // (outside the workspace) or while the workspace says no.
    const canRefresh = computed(
        () => (layout.refresh()?.enabled() ?? false) && !refreshing()
    );
    const canManageCategories = computed(
        () => layout.manageCategories()?.enabled() ?? false
    );
    return {
        canRefresh,
        /** The old "Maj…", its icon spinning, while the refresh runs. */
        refreshing,
        refresh(): void {
            if (canRefresh()) layout.refresh()?.run();
        },
        canManageCategories,
        /** The old « Catégories (N) »: the shown ones while some are masked. */
        categoriesShown: computed(
            () => layout.manageCategories()?.count?.() ?? null
        ),
        manageCategories(): void {
            if (canManageCategories()) layout.manageCategories()?.run();
        },
        /**
         * The column's categories as one row of pills, lent on a phone held
         * upright only (T-CATEGORIES-PASTILLES): `null` on the PC, where the
         * page draws none.
         */
        categories: layout.categories.asReadonly(),
        /**
         * The old "106 174 résultat(s)", grouped as the app's language does;
         * a load or an error keep IPTVnator's text.
         */
        count: computed<CatalogCountText>(() => {
            const subtitle = page.subtitle();
            if (!ITEM_COUNT_KEY.test(subtitle.key)) {
                return subtitle;
            }
            const count = Number(subtitle.params['count'] ?? 0);
            return {
                key: subtitle.key.endsWith('_MORE')
                    ? 'WORKSPACE.SHOWCASE_TOOLBAR.RESULTS_MORE'
                    : 'WORKSPACE.SHOWCASE_TOOLBAR.RESULTS',
                params: { count: formatCount(count, language()) },
            };
        }),
        sortChanged(event: Event): void {
            const mode = (event.target as HTMLSelectElement)
                .value as PortalCatalogSortMode;
            if (mode && mode !== page.contentSortMode()) {
                page.setContentSortMode(mode);
            }
        },
    };
}
