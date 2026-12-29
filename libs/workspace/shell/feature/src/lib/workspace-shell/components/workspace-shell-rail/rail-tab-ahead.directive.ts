import {
    DestroyRef,
    Directive,
    ElementRef,
    inject,
    input,
} from '@angular/core';
import {
    BAR_PAGE_AHEAD,
    type BarPageAhead,
} from '@iptvnator/workspace/shell/util';
import type { WorkspaceBarTabKey } from '../../services/helpers/workspace-bar-tabs';

const PAGES_AHEAD: Partial<Record<WorkspaceBarTabKey, BarPageAhead>> = {
    movies: 'catalog',
    series: 'catalog',
    live: 'catalog',
    favorites: 'favorites',
    history: 'recent',
};

/**
 * Asks for a tab's page as the pointer or the keyboard frame reaches it: the
 * time to click is enough to read Favoris or Historique
 * (5-FAVORIS-HISTORIQUE-DES-LE-SURVOL-F3). No wait, unlike a card's sheet: the
 * base of this PC answers, never the provider, and once per change at most.
 *
 * The listeners are the element's own, not Angular's, which would mark the
 * whole bar dirty each time the pointer crosses it (`SheetPrefetchDirective`).
 */
@Directive({ selector: '[appRailTabAhead]' })
export class RailTabAheadDirective {
    /** The tab, or null when a click on it would open nothing. */
    readonly appRailTabAhead = input.required<WorkspaceBarTabKey | null>();

    constructor() {
        const link = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
        const ask = inject(BAR_PAGE_AHEAD);
        const reached = () => {
            const key = this.appRailTabAhead();
            const page = key && PAGES_AHEAD[key];
            if (page) ask(page);
        };
        // A click focuses the link too: the pointer has asked already.
        const focused = () => {
            if (link.matches(':focus-visible')) reached();
        };
        // What a catalog's tab asks is good for a moment: once more as the
        // button goes down, a pointer may have rested there.
        const pressed = () => {
            const key = this.appRailTabAhead();
            if (key && PAGES_AHEAD[key] === 'catalog') ask('catalog');
        };
        link.addEventListener('pointerenter', reached);
        link.addEventListener('pointerdown', pressed);
        link.addEventListener('focus', focused);
        inject(DestroyRef).onDestroy(() => {
            link.removeEventListener('pointerenter', reached);
            link.removeEventListener('pointerdown', pressed);
            link.removeEventListener('focus', focused);
        });
    }
}
