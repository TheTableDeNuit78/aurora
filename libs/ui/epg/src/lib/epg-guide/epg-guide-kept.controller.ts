import { ViewportRuler } from '@angular/cdk/scrolling';
import {
    effect,
    inject,
    type Signal,
    untracked,
    type WritableSignal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { debounceTime } from 'rxjs';
import type { EpgGuideDialogController } from './epg-guide-dialog.controller';
import type { EpgGuideFocus } from './epg-guide-keyboard.controller';
import type { EpgGuideProgramsService } from './epg-guide-programs.service';
import type { createEpgGuideRowActivation } from './epg-guide-row-activation';
import type { EpgGuideSearchController } from './epg-guide-search.controller';
import { EPG_GUIDE_SOURCE } from './epg-guide-source';
import type { EpgGuideViewState } from './epg-guide-view-state';
import type { EpgGuideViewportController } from './epg-guide-viewport.controller';

/** Once the window stands still: its rows are drawn again, unseen. */
const RESIZED_MS = 300;

interface KeptEpgGuide {
    /** Whether it is on the page; always, where nothing keeps it. */
    shown: Signal<boolean>;
    view: EpgGuideViewState;
    search: EpgGuideSearchController;
    focus: WritableSignal<EpgGuideFocus | null>;
}

interface KeptEpgGuideParts {
    programs: EpgGuideProgramsService;
    viewport: EpgGuideViewportController;
    dialogs: EpgGuideDialogController;
    activation: Pick<ReturnType<typeof createEpgGuideRowActivation>, 'leave'>;
}

/**
 * 5-GUIDE-ROUVRIR-PLEIN-F5: a guide kept after its closing opens again as a new
 * one would. What a new one starts with is set as it leaves, while nobody
 * waits; what the time and the playing channel moved, as it comes back. Call
 * it last in the constructor: its effect runs after the guide's own, in the
 * same render.
 */
export function keepEpgGuide(
    guide: KeptEpgGuide,
    parts: KeptEpgGuideParts
): void {
    guide.view.atMidnight = () => {
        if (guide.shown()) goOnToToday(guide, parts);
    };
    let wasShown = true;
    effect(() => {
        const shown = guide.shown();
        untracked(() => {
            if (shown === wasShown) return;
            wasShown = shown;
            if (shown) comeBack(guide, parts);
            else rest(guide, parts);
        });
    });
    // 5-GUIDE-OUVERT-CHAINE-JOUE-88MS-F5: another channel opened in Direct while
    // it was closed. It waits there, or its next opening would draw it again.
    const { held } = inject(EPG_GUIDE_SOURCE);
    if (held)
        effect(() => {
            held();
            untracked(() => parts.viewport.resting.redraw());
        });
    // The window resized (full screen and back too), the CDK measures its list
    // again: off the page it finds nothing and goes back to the first rows.
    inject(ViewportRuler)
        .change(0)
        .pipe(debounceTime(RESIZED_MS), takeUntilDestroyed())
        .subscribe(() => parts.viewport.resting.draw());
}

function rest(
    { view, search, focus }: KeptEpgGuide,
    { programs, viewport, dialogs, activation }: KeptEpgGuideParts
): void {
    dialogs.close();
    activation.leave();
    search.setQuery('');
    focus.set(null);
    view.openAnew();
    programs.setCoverageRequested(view.onlyWithEpg());
    programs.rest();
    viewport.rest();
}

function comeBack(
    { view }: KeptEpgGuide,
    { programs, viewport }: KeptEpgGuideParts
): void {
    programs.resume();
    view.goToToday();
    viewport.comeBack();
}

/**
 * DEFAUT-GUIDE-RESTE-SUR-LA-VEILLE-F8: left open on now past midnight, the
 * guide goes on with it, on the rows it shows. Closed, it does as it comes back.
 */
function goOnToToday(
    { view }: KeptEpgGuide,
    { viewport }: KeptEpgGuideParts
): void {
    view.goToToday();
    viewport.showNewList();
    viewport.scrollToNow(view.nowLeftPx(), false, false);
}
