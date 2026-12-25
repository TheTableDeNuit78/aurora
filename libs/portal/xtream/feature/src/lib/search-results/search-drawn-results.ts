import {
    afterRenderEffect,
    computed,
    DestroyRef,
    DOCUMENT,
    inject,
    Injectable,
    linkedSignal,
    type Signal,
    untracked,
    type WritableSignal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { oncePainted } from '@iptvnator/portal/shared/ui';

/**
 * Render window for the account's search, which receives its complete result
 * set in one response. The window grows via the layout's `nearEnd` scroll
 * hook.
 */
export const IN_PORTAL_RESULTS_CHUNK = 60;

/** The account's titles, in their order: never the other groups' cards. */
const DRAWN_TITLES = '[data-search-titles] > *';

/** How a question's page was left. */
interface LeftPage {
    /** The titles it takes down to there, by whole chunks. */
    readonly down: number;
    /** Those down to the bottom of the screen, no more. */
    readonly seen: number;
    /** The height their grid had, in px. */
    readonly height: number;
}

/** By question, how its page was left. */
@Injectable({ providedIn: 'root' })
class SearchDrawnMemory {
    readonly left = new Map<string, LeftPage>();
}

export interface DrawnResults {
    /** The window: whole chunks, more as the end comes near. */
    readonly count: WritableSignal<number>;
    /** The titles drawn now: on a Back's first picture, the screen's own. */
    readonly shown: Signal<number>;
    /** What the grid keeps of its height until the others are drawn, in px. */
    readonly height: Signal<number | null>;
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
 * 5-RECHERCHE-RETOUR-L-ECRAN-D-ABORD-F6: of those, a Back's first picture
 * draws the ones on screen, the others once it is painted (as Films,
 * `grid-first-screen.ts`). The grid keeps its height meanwhile: neither the
 * scrollbar nor what is under the titles moves. `whole` draws all at once.
 *
 * Built in the page's injection context; `page` holds the results and ends
 * where they stop showing.
 */
export function injectDrawnResults(
    question: () => string,
    page: () => HTMLElement | undefined,
    whole: () => boolean = () => false
): DrawnResults {
    const { left } = inject(SearchDrawnMemory);
    const router = inject(Router);
    const view = inject(DOCUMENT).defaultView;
    let back = router.currentNavigation?.()?.trigger === 'popstate';
    const drawn = linkedSignal({
        source: question,
        computation: (asked) =>
            (back && left.get(asked)?.down) || IN_PORTAL_RESULTS_CHUNK,
    });

    /**
     * The page come back to, until its first picture is painted. Read as it
     * is drawn, never as it is built: the question is not there yet.
     */
    const first = linkedSignal<string, LeftPage | undefined>({
        source: question,
        computation: (asked, before) =>
            !before && view && back && !untracked(whole)
                ? left.get(asked)
                : undefined,
    });
    let cancel: (() => void) | null = null;
    inject(DestroyRef).onDestroy(() => cancel?.());
    afterRenderEffect({
        read: () => {
            if (!view || !first() || !page() || cancel) return;
            cancel = oncePainted(view, () => first.set(undefined));
        },
    });

    /** Called while the page is still there. */
    const note = () => {
        const asked = question();
        const element = page();
        left.delete(asked);
        const titles = Array.from(
            element?.querySelectorAll<HTMLElement>(DRAWN_TITLES) ?? []
        );
        if (!element || titles.length === 0) return;
        const bottom = element.getBoundingClientRect().bottom;
        const under = titles.findIndex(
            (title) => title.getBoundingClientRect().top >= bottom
        );
        const seen = under < 0 ? drawn() : under;
        left.set(asked, {
            down:
                Math.ceil(seen / IN_PORTAL_RESULTS_CHUNK) *
                IN_PORTAL_RESULTS_CHUNK,
            seen,
            height: titles[0].parentElement?.offsetHeight ?? 0,
        });
    };
    router.events?.pipe(takeUntilDestroyed()).subscribe((event) => {
        if (!(event instanceof NavigationStart)) return;
        untracked(note);
        back = event.navigationTrigger === 'popstate';
    });
    return {
        count: drawn,
        shown: computed(() => {
            const page = first();
            // Grown meanwhile (« À la télé » gone down to): all of it.
            return page?.seen && drawn() <= page.down ? page.seen : drawn();
        }),
        height: computed(() => first()?.height || null),
    };
}
