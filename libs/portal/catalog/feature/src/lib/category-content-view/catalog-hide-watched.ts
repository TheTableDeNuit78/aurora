import { afterNextRender, computed, inject, Injector } from '@angular/core';
import { PortalCatalogFacade } from '@iptvnator/portal/shared/util';

/**
 * Where the focus goes when the grid's clear button leaves: the header's sort
 * list, « Masquer les vus » being gone (Hugo, 29 Nov 2026 at 03:05).
 */
const SORT_SELECT = '[data-test-id="catalog-sort-select"]';

/** Presentation of the optional exclusion filter; paging stays provider-owned. */
export function createCatalogHideWatched<C, I, S>(
    catalog: PortalCatalogFacade<C, I, S>,
    host: HTMLElement
) {
    const injector = inject(Injector);
    const supported = computed(
        () => catalog.contentType() === 'vod' && Boolean(catalog.hideWatched)
    );
    const active = computed(
        () => supported() && (catalog.hideWatched?.enabled() ?? false)
    );
    const ready = computed(
        () => supported() && (catalog.hideWatched?.hasSnapshot() ?? false)
    );
    const state = computed(() =>
        supported() ? (catalog.hideWatched?.loadState() ?? 'idle') : 'ready'
    );
    const paused = computed(
        () => active() && (catalog.hideWatched?.paused() ?? false)
    );
    const resumeVersion = computed(() =>
        active() ? (catalog.hideWatched?.resumeVersion() ?? 0) : 0
    );
    /**
     * The focus of a button that leaves with `change` goes to the first of
     * `targets` on the page.
     */
    const keepFocus = (
        leaving: string,
        targets: readonly string[],
        change: () => void
    ) => {
        const focused = host.ownerDocument.activeElement?.closest(leaving);
        change();
        if (focused && host.contains(focused))
            afterNextRender(
                () =>
                    targets
                        .map((target) =>
                            host.querySelector<HTMLElement>(target)
                        )
                        .find(Boolean)
                        ?.focus(),
                { injector }
            );
    };
    const titles = catalog.watchedTitles;
    const listOn = computed(
        () => (titles?.supported() ?? false) && (titles?.enabled() ?? false)
    );
    const emptied = computed(() => titles?.emptied() ?? false);
    /**
     * What the provider's own filter does to the grid: the server-paged one
     * where it has one, else the whole-list one (C109 1). No button turns
     * either on any more: « Masquer les vus » left Films, Series and every
     * other screen (Hugo, 29 Nov 2026 at 03:05: « je ne veux plus les voir,
     * que ce soit dans séries, films ou autre »).
     */
    const toolbar = {
        on: computed(() => (supported() ? active() : listOn())),
        /** Every title of the list is finished, and hidden for it. */
        emptied,
        /** What the grid says then, and its way back (Stalker's otherwise). */
        emptyKey: computed(() =>
            emptied()
                ? 'WORKSPACE.SHOWCASE_TOOLBAR.WATCHED_HIDDEN'
                : 'WORKSPACE.REFINE_HIDE_WATCHED_EMPTY'
        ),
        clearKey: computed(() =>
            emptied()
                ? 'WORKSPACE.SHOWCASE_TOOLBAR.WATCHED_SHOW'
                : 'WORKSPACE.REFINE_WATCH_RESET'
        ),
        /** The grid's button, which leaves with its empty list. */
        clear(): void {
            if (supported()) {
                api.set(false);
                return;
            }
            keepFocus('.grid-filter-clear', [SORT_SELECT], () =>
                titles?.setEnabled(false)
            );
        },
    };
    const api = {
        toolbar,
        supported,
        active,
        ready,
        paused,
        resumeVersion,
        error: computed(() => state() === 'error' || state() === 'retrying'),
        retrying: computed(() => state() === 'retrying'),
        loading: computed(() => state() === 'idle' || state() === 'loading'),
        set(value: boolean): void {
            if (!supported()) return;
            const change = () => catalog.hideWatched?.setEnabled(value);
            // The grid's clear button leaves with its empty list: focus goes
            // to the header's sort list (Affiner is gone, C170 a).
            if (value) change();
            else keepFocus('.grid-filter-clear', [SORT_SELECT], change);
        },
        retry(): void {
            catalog.hideWatched?.retryPositions();
        },
        pause(): void {
            catalog.hideWatched?.pauseAutomaticLoading();
        },
        continueLoading(): void {
            catalog.hideWatched?.continueLoading();
        },
    };
    return api;
}
