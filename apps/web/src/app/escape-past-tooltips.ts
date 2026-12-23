import { OverlayKeyboardDispatcher, OverlayRef } from '@angular/cdk/overlay';
import { Injectable } from '@angular/core';
import type { Subject } from 'rxjs';

/** The class MatTooltip gives its overlay. */
const TOOLTIP_PANEL = 'mat-mdc-tooltip-panel';

const isTooltip = (overlayRef: OverlayRef): boolean =>
    overlayRef.overlayElement.classList.contains(TOOLTIP_PANEL);

/**
 * One Escape closes a dialog or a menu, even with a tooltip shown over it.
 *
 * The CDK hands a key to the topmost overlay that wants it, and a shown
 * MatTooltip wants Escape, to hide itself: the dialog under it needed a
 * second press. A resting pointer is enough — the dialog opens, one of its
 * buttons lands under the mouse, the tooltip shows at once (« Épisodes
 * téléchargés » in a 620px window, 19 Dec 2026).
 *
 * Here the tooltip goes and the key goes on to the overlay under it. Alone
 * on the page, a tooltip still takes its Escape, as Material wrote it.
 */
@Injectable()
export class EscapePastTooltipsDispatcher extends OverlayKeyboardDispatcher {
    /** Told when an overlay comes or goes (the phone's back). */
    changed: (() => void) | null = null;

    override add(overlayRef: OverlayRef): void {
        super.add(overlayRef);
        this.changed?.();
    }

    override remove(overlayRef: OverlayRef): void {
        super.remove(overlayRef);
        this.changed?.();
    }

    /** Whether something open, no tooltip, waits for Escape. */
    closesOnEscape(): boolean {
        return this._attachedOverlays.some(
            (overlayRef) =>
                !isTooltip(overlayRef) && overlayRef._keydownEvents.observed
        );
    }

    protected override canReceiveEvent<T>(
        overlayRef: OverlayRef,
        event: Event,
        stream: Subject<T>
    ): boolean {
        if (!super.canReceiveEvent(overlayRef, event, stream)) {
            return false;
        }
        if (!isTooltip(overlayRef) || !this.isWantedUnder(overlayRef, event)) {
            return true;
        }
        overlayRef.detach();
        return false;
    }

    /** Whether an overlay under this tooltip, itself no tooltip, takes the key. */
    private isWantedUnder(tooltip: OverlayRef, event: Event): boolean {
        return this._attachedOverlays
            .slice(0, this._attachedOverlays.indexOf(tooltip))
            .some(
                (under) =>
                    !isTooltip(under) &&
                    super.canReceiveEvent(under, event, under._keydownEvents)
            );
    }
}
