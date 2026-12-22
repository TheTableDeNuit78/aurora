import { OverlayKeyboardDispatcher } from '@angular/cdk/overlay';
import { DestroyRef, effect, inject } from '@angular/core';
import { WorkspaceShellContextDrawerService } from '@iptvnator/workspace/shell/util';
import { EscapePastTooltipsDispatcher } from './escape-past-tooltips';

/** What we use of `CloseWatcher`, not in TypeScript's DOM types yet. */
interface CloseRequestWatcher {
    onclose: (() => void) | null;
    destroy(): void;
}

/**
 * 3R-TEL-RETOUR-FEUILLE-QUITTE-LA-PAGE-F8: on a phone, Android's back closes
 * what is open over the page (« Trier », a ⋮ menu, a list, the Catégories
 * page) and nothing else. None of them has a history entry, so back left the
 * page under them, and they went with it.
 *
 * `CloseWatcher` is the platform's own answer: while one waits, back is a
 * request to close, not a step in the history. An entry pushed for each sheet
 * was the other way: `history.back()` lands late, and a choice that changes
 * page could be undone by it.
 *
 * Overlays already close on Escape, the topmost first, so back becomes that
 * Escape; the Catégories page is under them all. One watcher at a time: the
 * browser always grants the first, and a dialog that refuses to close (it is
 * saving) gets a new one, so back still does not leave the page under it.
 *
 * Without `CloseWatcher` (Chrome before 126), back does as before. Call from
 * an injection context; a phone alone does (`PhoneTurnBackComponent`).
 */
export function startPhoneBackCloses(): void {
    const Watcher = (
        globalThis as { CloseWatcher?: new () => CloseRequestWatcher }
    ).CloseWatcher;
    const overlays = inject(OverlayKeyboardDispatcher);
    if (!Watcher || !(overlays instanceof EscapePastTooltipsDispatcher)) {
        return;
    }
    const drawer = inject(WorkspaceShellContextDrawerService);
    let watcher: CloseRequestWatcher | null = null;
    let due = false;

    const follow = (): void => {
        due = false;
        const open = drawer.isOpen() || overlays.closesOnEscape();
        if (!open) {
            watcher?.destroy();
            watcher = null;
        } else if (!watcher) {
            watcher = new Watcher();
            watcher.onclose = () => {
                watcher = null;
                if (overlays.closesOnEscape()) {
                    document.body.dispatchEvent(escapeKey());
                } else {
                    drawer.close();
                }
                followSoon();
            };
        }
    };
    // Once the overlay that comes has its listeners, or the one that goes left.
    const followSoon = (): void => {
        if (!due) {
            due = true;
            queueMicrotask(follow);
        }
    };

    overlays.changed = followSoon;
    effect(() => {
        drawer.isOpen();
        followSoon();
    });
    inject(DestroyRef).onDestroy(() => {
        overlays.changed = null;
        watcher?.destroy();
        watcher = null;
    });
}

/**
 * For the overlays alone, which listen on the body: it does not bubble. The
 * page under a dialog that stays open (it is saving) has an Escape of its
 * own, which stops its film or leaves Settings.
 */
function escapeKey(): KeyboardEvent {
    return new KeyboardEvent('keydown', {
        key: 'Escape',
        keyCode: 27,
        cancelable: true,
    });
}
