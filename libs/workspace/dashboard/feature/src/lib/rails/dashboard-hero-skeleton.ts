import { computed, linkedSignal, type Signal } from '@angular/core';

/** What the showcase's skeleton reads; each one is read as a signal. */
export interface DashboardHeroSkeletonInput {
    /** Nothing to feature yet: no slide on screen. */
    readonly empty: () => boolean;
    /** A source that can feature a title is still loading. */
    readonly sourcesLoading: () => boolean;
    /** A title is known, its wide image is not yet. */
    readonly titleWaiting: () => boolean;
}

/**
 * Whether the showcase shows its skeleton: during the first load, or while a
 * title still waits for TMDB to say whether it has a wide image — the
 * showcase appears with its first real backdrop, never with a poster swapped
 * a moment later.
 *
 * Once the first load is over it does not come back: a later reload, which
 * may bring nothing, must not shift the page. A title that waits holds the
 * showcase's place even then: the home page opened without an account, then
 * with its first one, drew « Nouveautés » at the top, and the showcase pushed
 * it 386 px down half a second later, from under the pointer
 * (3R-E2E-SHEET-HOVER-796-INSTABLE-F2, 22 Dec 2026). Its place now comes with
 * the rows, in the same frame.
 */
export function dashboardHeroSkeleton(
    input: DashboardHeroSkeletonInput
): Signal<boolean> {
    const firstLoad = linkedSignal<boolean, boolean>({
        source: () => input.empty() && input.sourcesLoading(),
        computation: (loading, previous) =>
            previous?.value === false ? false : loading,
    });
    return computed(() => {
        // Read first, slides or not: it must see the first load end.
        const loading = firstLoad();
        return input.empty() && (loading || input.titleWaiting());
    });
}
