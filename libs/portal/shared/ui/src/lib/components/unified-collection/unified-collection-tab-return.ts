import { DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
    NavigationEnd,
    NavigationSkipped,
    NavigationSkippedCode,
    Router,
} from '@angular/router';
import { getOpenCollectionDetailItemState } from '@iptvnator/portal/shared/util';
import { CollectionDetailState } from './unified-collection-detail-state';
import { isCollectionDetailOverList } from './unified-collection-history';

/**
 * A click on the collection's own tab (« Historique », « Favoris ») while a
 * title is open in place of the list gives the list back. The title keeps
 * the list's address, so the router skips that navigation, or, when a filter
 * was typed (`?q=`), changes the address alone: neither closed the title.
 *
 * `isOnScreen`: the page the mini-player keeps aside stays alive and hears
 * the router too; its title holds the picture that plays. Who brings it back
 * says what it shows (`pageBack`): its title for « Agrandir », the list for
 * this same tab, the entry's own view and title for Back.
 *
 * Back and Forward on the page itself show their entry's view and title.
 *
 * Must run in an injection context.
 */
export function setupListOnSameTab(
    detail: Pick<
        CollectionDetailState,
        'item' | 'clear' | 'pageBack' | 'syncFromHistory'
    >,
    page: { isOnScreen(): boolean; restoreView(): void }
): void {
    const router = inject(Router);
    let aside = false;

    if (typeof window !== 'undefined') {
        const onPopState = () => {
            if (!page.isOnScreen()) return;
            page.restoreView();
            detail.syncFromHistory();
        };
        window.addEventListener('popstate', onPopState);
        inject(DestroyRef).onDestroy(() => {
            window.removeEventListener('popstate', onPopState);
        });
    }

    router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
        if (event instanceof NavigationEnd) {
            const back = aside && page.isOnScreen();
            aside = !page.isOnScreen();
            if (back) {
                page.restoreView();
                detail.pageBack();
                return;
            }
        }
        const navigation = router.currentNavigation();
        if (
            !detail.item() ||
            !page.isOnScreen() ||
            // Back and Forward say their own entry (`syncFromHistory`).
            navigation?.trigger !== 'imperative' ||
            getOpenCollectionDetailItemState(navigation.extras.state)
        ) {
            return;
        }

        if (
            event instanceof NavigationSkipped &&
            event.code === NavigationSkippedCode.IgnoredSameUrlNavigation
        ) {
            // One step back is the list as it was left; a title opened from
            // elsewhere (the home) has no list behind it.
            if (isCollectionDetailOverList(window.history.state)) {
                window.history.back();
            } else {
                detail.clear();
            }
        } else if (
            event instanceof NavigationEnd &&
            // The filter's own field rewrites the entry it is in.
            !navigation.extras.replaceUrl
        ) {
            detail.clear();
        }
    });
}
