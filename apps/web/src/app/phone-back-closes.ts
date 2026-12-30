import { OverlayKeyboardDispatcher } from '@angular/cdk/overlay';
import { DestroyRef, effect, inject } from '@angular/core';
import { phoneApp, takePhoneBack } from '@iptvnator/shared/interfaces';
import {
    WorkspaceModalCoverService,
    WorkspaceShellContextDrawerService,
} from '@iptvnator/workspace/shell/util';
import { EscapePastTooltipsDispatcher } from './escape-past-tooltips';

/** What we use of `CloseWatcher`, not in TypeScript's DOM types yet. */
interface CloseRequestWatcher {
    onclose: (() => void) | null;
    destroy(): void;
}

/**
 * 3R-TEL-RETOUR-FEUILLE-QUITTE-LA-PAGE-F8: on a phone, Android's back closes
 * what is open over the page (« Trier », a ⋮ menu, a list, the loading screen,
 * the Catégories page) and nothing else. None of them has a history entry, so
 * back left the page under them, and they went with it.
 *
 * `CloseWatcher` is the platform's own answer: while one waits, back is a
 * request to close, not a step in the history. An entry pushed for each sheet
 * was the other way: `history.back()` lands late, and a choice that changes
 * page could be undone by it.
 *
 * Overlays already close on Escape, the topmost first, so back becomes that
 * Escape; the loading screen is under them, the Catégories page under them
 * all. One watcher at a time: the browser always grants the first, and a
 * dialog that refuses to close (it is saving) gets a new one, so back still
 * does not leave the page under it.
 *
 * Without `CloseWatcher` (Chrome before 126), back does as before. In the
 * phone app no watcher ever hears of it: the app asks the page itself
 * (`takePhoneBack`). Call from an injection context; a phone alone does
 * (`PhoneTurnBackComponent`).
 */
export function startPhoneBackCloses(): void {
    const askBack = backAsker();
    const overlays = inject(OverlayKeyboardDispatcher);
    if (!askBack || !(overlays instanceof EscapePastTooltipsDispatcher)) {
        return;
    }
    const drawer = inject(WorkspaceShellContextDrawerService);
    const cover = inject(WorkspaceModalCoverService);
    let stop: (() => void) | null = null;
    let due = false;

    const close = (): void => {
        if (overlays.closesOnEscape()) {
            document.body.dispatchEvent(escapeKey());
        } else if (cover.held()) {
            cover.closeTop();
        } else {
            drawer.close();
        }
        // What stays open asks for the next back.
        followSoon();
    };
    const follow = (): void => {
        due = false;
        if (cover.covered() || overlays.closesOnEscape()) {
            stop ??= askBack(close, () => (stop = null));
        } else {
            stop?.();
            stop = null;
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
        cover.covered();
        followSoon();
    });
    inject(DestroyRef).onDestroy(() => {
        overlays.changed = null;
        stop?.();
        stop = null;
    });
}

/** Asks for back until the returned stop; `spent` says it is over already. */
type BackAsker = (close: () => void, spent: () => void) => () => void;

/**
 * How this phone hands its back over; null: never. The app does at each back,
 * a watcher only once.
 */
function backAsker(): BackAsker | null {
    if (phoneApp()) {
        return takePhoneBack;
    }
    const Watcher = (
        globalThis as { CloseWatcher?: new () => CloseRequestWatcher }
    ).CloseWatcher;
    if (!Watcher) {
        return null;
    }
    return (close, spent) => {
        const watcher = new Watcher();
        watcher.onclose = () => {
            spent();
            close();
        };
        return () => watcher.destroy();
    };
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
