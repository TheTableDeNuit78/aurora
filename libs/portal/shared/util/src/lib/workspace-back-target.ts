import { Signal } from '@angular/core';

/**
 * How Back shares the phone header (≤640 px) with the context drawer toggle
 * on routes that have one.
 *
 * - `replace` (default): Back takes the toggle's slot. The drawer belongs to
 *   the list Back returns to (detail pages), which shows the toggle again.
 * - `beside`: both stay. The drawer holds the page's own navigation
 *   (settings sections), so hiding its toggle would strand it.
 * - `yield`: Back hides while the toggle shows. Used by the history
 *   fallback, so a category list never loses its drawer to it.
 */
export type WorkspaceBackPhoneSlot = 'replace' | 'beside' | 'yield';

/** A page's Back action, rendered in the workspace header's leading slot. */
export interface WorkspaceBackTarget {
    /** Accessible name and tooltip; null falls back to the generic "Back". */
    readonly label: Signal<string | null>;
    /** True while Escape on the page runs the same action. */
    readonly escapeShortcut: Signal<boolean>;
    /** Phone-width placement beside the drawer toggle; `replace` if unset. */
    readonly phoneDrawerToggle?: WorkspaceBackPhoneSlot;
    /**
     * The generic history Back, not a page's own. The old Aurora's bar shows
     * no Back on its own screens (barre.md § 2.1): the shell hides this one
     * there, the mouse's Back button and Alt+← still go back.
     */
    readonly fromHistory?: boolean;
    /**
     * S2-3a (Hugo, 28 Nov 2026 at 20:32): a step a bar screen takes on its
     * own (a channel playing in Direct). The mouse's Back button and Alt+←
     * run it; on the bar's screens no pill shows, as for the history Back.
     */
    readonly gesturesOnly?: boolean;
    /**
     * 4b-1 — the page that offers it (its host element). While the router
     * keeps that page aside, out of the document (a PC's sheet or Direct
     * whose player went on as the mini), its Back stands aside too: the page
     * shown offers its own, or the history's.
     */
    readonly element?: Element;
    run(): void;
}
