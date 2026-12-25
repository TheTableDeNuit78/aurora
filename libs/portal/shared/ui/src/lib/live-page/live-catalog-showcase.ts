import {
    computed,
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
    /**
     * The grid shows, its column folded or not (`shown` without the fold);
     * `shown` when absent.
     */
    tiles?: Signal<boolean>;
}) {
    const layout = inject(CatalogShowcaseLayoutService);
    // The account's warning strip stays in view, IPTVnator's layout kept.
    const mode = computed(() => page.shown() && !layout.noticeAbove());
    // The old toolbar heads the grid whenever it shows (direct.md § 6): the
    // old app never folded its column, so a folded one keeps the sort,
    // « Rafraîchir », « Catégories » and the count (20 Nov 2026). Under an
    // account's notice the field alone heads it (C70 A).
    const tiles = page.tiles ?? page.shown;
    const toolbar = computed(() => tiles() && !layout.noticeAbove());
    const tell = (active: boolean) => {
        layout.fixedLead.set(active);
        layout.active.set(active);
    };

    // Told as the page is created (V): the router destroys the page left and
    // creates this one with no detection between, so the shell's column,
    // kept, is not built twice at each tab (a plain one, then Films' again).
    const holder = {};
    layout.hold(holder);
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
        const observer = new ResizeObserver(() => {
            // Left, out of the document, not destroyed yet: it measures nothing.
            if (lead.isConnected) layout.measureLead(lead.offsetHeight);
        });
        observer.observe(lead);
        onCleanup(() => observer.disconnect());
    });
    inject(DestroyRef).onDestroy(() => layout.release(holder));

    return { mode, toolbar };
}
