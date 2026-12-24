import {
    inject,
    Injectable,
    linkedSignal,
    untracked,
    type WritableSignal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';

/**
 * Render window for the account's search, which receives its complete result
 * set in one response. The window grows via the layout's `nearEnd` scroll
 * hook.
 */
export const IN_PORTAL_RESULTS_CHUNK = 60;

/** The account's titles, in their order: never the other groups' cards. */
const DRAWN_TITLES = '[data-search-titles] > *';

/** By question: the titles it takes down to where its page was left. */
@Injectable({ providedIn: 'root' })
class SearchDrawnMemory {
    readonly down = new Map<string, number>();
}

/**
 * How many of the account's titles are drawn: the first chunk for each
 * question asked, more as the end comes near. The same question answered
 * again (Back, the catalog refreshed) keeps them.
 *
 * DEFAUT-RECHERCHE-PLACE: a Back draws at once the titles down to where the
 * page was left, so the shell's memory (`WorkspaceScrollMemoryService`) finds
 * its place in the first image. Chunk by chunk, the page went down in jumps,
 * and « À la télé », under the titles, passed for the place. Never more than
 * it takes: 600 titles gone through, then the page left at its top, open
 * again on the first 60.
 *
 * Built in the page's injection context; `page` holds the results and ends
 * where they stop showing.
 */
export function injectDrawnResults(
    question: () => string,
    page: () => HTMLElement | undefined
): WritableSignal<number> {
    const { down } = inject(SearchDrawnMemory);
    const router = inject(Router);
    let back = router.currentNavigation?.()?.trigger === 'popstate';
    const drawn = linkedSignal({
        source: question,
        computation: (asked) =>
            (back && down.get(asked)) || IN_PORTAL_RESULTS_CHUNK,
    });

    /** Called while the page is still there. */
    const note = () => {
        const asked = question();
        const count = drawn();
        const element = page();
        down.delete(asked);
        if (!element || count <= IN_PORTAL_RESULTS_CHUNK) return;
        const bottom = element.getBoundingClientRect().bottom;
        const under = Array.from(
            element.querySelectorAll(DRAWN_TITLES)
        ).findIndex((title) => title.getBoundingClientRect().top >= bottom);
        const chunks = (under < 0 ? count : under) / IN_PORTAL_RESULTS_CHUNK;
        down.set(asked, Math.ceil(chunks) * IN_PORTAL_RESULTS_CHUNK);
    };
    router.events?.pipe(takeUntilDestroyed()).subscribe((event) => {
        if (!(event instanceof NavigationStart)) return;
        untracked(note);
        back = event.navigationTrigger === 'popstate';
    });
    return drawn;
}
