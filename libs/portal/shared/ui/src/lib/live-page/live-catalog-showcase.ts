import {
    DestroyRef,
    effect,
    ElementRef,
    inject,
    Signal,
    untracked,
} from '@angular/core';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';

/**
 * The old Aurora's Direct layout (T12 D3, `notes/ecrans-ancien/direct.md`
 * § 0-1, capture `125224.png`): the header « Direct » across the page, then
 * Films' categories column (260px, « Catégories… », « Tout », the names) at
 * the gutter below it, and the grid on its right. The shell lays the column
 * out (`CatalogShowcaseLayoutService`, as for Films and Series); unlike them
 * the page never scrolls — only the grid and the column, each in its own box
 * (« Fixe / défile ») — so the column stays under the header (`fixedLead`).
 * Called in the page's injection context.
 */
export function createLiveCatalogShowcase(page: {
    /** The channels' grid shows, its header measured (not while loading). */
    shown: Signal<boolean>;
    /** The header: the column starts under it. */
    lead: Signal<ElementRef<HTMLElement> | undefined>;
}) {
    const layout = inject(CatalogShowcaseLayoutService);
    const mode = page.shown;
    const tell = (active: boolean) => {
        layout.fixedLead.set(active);
        layout.active.set(active);
    };

    // Told as the page is created (V): the router destroys the page left and
    // creates this one with no detection between, so the shell's column,
    // kept, is not built twice at each tab (a plain one, then Films' again).
    untracked(() => tell(mode()));
    effect(() => {
        const active = mode();
        untracked(() => tell(active));
    });
    effect((onCleanup) => {
        const lead = mode() ? page.lead()?.nativeElement : undefined;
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
    inject(DestroyRef).onDestroy(() => {
        layout.active.set(false);
        layout.fixedLead.set(false);
        layout.leadHeight.set(0);
    });

    return { mode };
}
