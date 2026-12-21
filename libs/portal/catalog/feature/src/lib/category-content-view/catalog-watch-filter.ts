import { afterNextRender, computed, inject, Injector } from '@angular/core';
import {
    PortalCatalogFacade,
    PortalWatchStateFilter,
} from '@iptvnator/portal/shared/util';
import { CATALOG_WATCH_FILTER_OPTIONS } from './catalog-watch-filter-options';

type WatchFilterOption = (typeof CATALOG_WATCH_FILTER_OPTIONS)[number];

/** The toolbar's watch-status list (C170 a), where a clear sends focus. */
const WATCH_SELECT = '[data-test-id="catalog-watch-select"]';

/**
 * The list's first choice names what it shows — « All movies » beside the
 * sort list, where Affiner's menu could say « All » under its heading.
 */
const WATCH_SELECT_ALL = 'WORKSPACE.SHOWCASE_TOOLBAR.WATCH_ALL';

/** View state for the optional movie refinement, independent of provider. */
export function createCatalogWatchFilter<C, I, S>(
    catalog: PortalCatalogFacade<C, I, S>,
    host: HTMLElement
) {
    const injector = inject(Injector);
    const canFilter = computed(
        () =>
            catalog.contentType() === 'vod' &&
            catalog.supportsWatchStateFilter === true &&
            typeof catalog.setWatchStateFilter === 'function'
    );
    const value = computed(() =>
        canFilter() ? (catalog.watchStateFilter?.() ?? null) : null
    );
    const active = computed(() => value() !== null);
    const loadState = computed(() =>
        active() ? (catalog.watchFilterLoadState?.() ?? 'idle') : 'ready'
    );
    const pending = computed(
        () => loadState() === 'idle' || loadState() === 'loading'
    );
    const error = computed(() => loadState() === 'error');
    const blocked = computed(() => pending() || error());
    const empty = computed(
        () =>
            active() &&
            !blocked() &&
            !catalog.isPaginatedContentLoading() &&
            catalog.categoryItemCount() === 0
    );
    const labelKey = computed(
        () =>
            CATALOG_WATCH_FILTER_OPTIONS.find(
                (option) => option.value === value()
            )?.labelKey ?? 'WORKSPACE.REFINE_WATCH_ALL'
    );
    const set = (value: PortalWatchStateFilter): void => {
        if (!canFilter()) return;
        const focusedClear = host.ownerDocument.activeElement?.closest(
            '.watch-filter-clear'
        );
        catalog.setWatchStateFilter?.(value);
        // The clear button leaves with its state: focus goes to the list.
        if (value === null && focusedClear && host.contains(focusedClear)) {
            afterNextRender(
                () =>
                    host
                        .querySelector<HTMLSelectElement>(WATCH_SELECT)
                        ?.focus(),
                { injector }
            );
        }
    };
    return {
        canFilter,
        value,
        active,
        pending,
        error,
        blocked,
        empty,
        labelKey,
        options: CATALOG_WATCH_FILTER_OPTIONS,
        set,
        /** The toolbar list's choice: its value is the option's, or ''. */
        choose(event: Event): void {
            const chosen = (event.target as HTMLSelectElement | null)?.value;
            const option = CATALOG_WATCH_FILTER_OPTIONS.find(
                (candidate) => (candidate.value ?? '') === chosen
            );
            if (option) set(option.value);
        },
        selectLabelKey(option: WatchFilterOption): string {
            return option.value === null ? WATCH_SELECT_ALL : option.labelKey;
        },
        retry(): void {
            if (canFilter()) catalog.retryWatchFilterPositions?.();
        },
    };
}
