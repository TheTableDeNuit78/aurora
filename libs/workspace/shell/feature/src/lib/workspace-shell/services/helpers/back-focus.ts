import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { GuardsCheckEnd, Router } from '@angular/router';
import { parseWorkspaceShellRoute } from '@iptvnator/workspace/shell/util';
import { BOTTOM_TAB_KEYS } from '../../components/workspace-shell-bottom-bar/workspace-shell-bottom-bar.component';
import { resolveActiveBarTab } from './workspace-bar-tabs';

/**
 * A tap leaves the focus on « Retour », and the bar drops that button once the
 * page it leads to is in, not styled yet: to take the focus away, the browser
 * first styles and lays out that whole page, then styles it again for its
 * first picture (5-TEL-RETOUR-DE-FICHE-LENT-F5). « Retour » lets go of it
 * while the old page is the only one there.
 *
 * On a phone only: a keyboard lives by its focus. That button only: a field
 * without it closes the phone's keyboard. Once the guards agree: a page that
 * holds the user back leaves everything in its place.
 */
export function letBackGoFirst(
    router: Router,
    document: Document,
    phone: () => boolean
): void {
    router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
        const held = document.activeElement;
        if (
            event instanceof GuardsCheckEnd &&
            event.shouldActivate &&
            phone() &&
            dropsBack(event.urlAfterRedirects) &&
            held instanceof HTMLElement &&
            held.classList.contains('header-back')
        ) {
            held.blur();
        }
    });
}

/**
 * The bottom bar's own pages are the only ones without « Retour »
 * (`WorkspaceBarService.pageBack`). Elsewhere the button stays, and so does
 * its focus: a sheet that finds it nowhere takes it at birth, which lays the
 * whole sheet out at once (`PortalDetailShellComponent`).
 */
function dropsBack(url: string): boolean {
    const {
        hidesContextPanel: sheet,
        kind,
        section,
    } = parseWorkspaceShellRoute(url);
    const tab = resolveActiveBarTab({ kind, section, sourcesType: '' });
    return !sheet && tab !== null && BOTTOM_TAB_KEYS.includes(tab);
}
