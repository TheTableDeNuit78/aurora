import {
    DestroyRef,
    DOCUMENT,
    inject,
    signal,
    type Signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
    NavigationCancel,
    NavigationCancellationCode,
    NavigationEnd,
    NavigationError,
    NavigationSkipped,
    Router,
    type Event as RouterEvent,
} from '@angular/router';
import type { WorkspaceBackTarget } from '@iptvnator/portal/shared/util';
import { onceDrawn } from '@iptvnator/workspace/shell/util';
import { filter } from 'rxjs';

export interface PhoneSearchAhead {
    /** The search page's bar is drawn, its page on the way. */
    readonly ahead: Signal<boolean>;
    /** Typed in its field meanwhile: the page takes it on arriving. */
    readonly typed: Signal<string>;
    /** Its Back until the history has one: it gives the opening up. */
    readonly back: WorkspaceBackTarget;
    open(): void;
    type(value: string): void;
}

/** Nothing else is on its way: a step that another one follows is not it. */
function isSettled(event: RouterEvent): boolean {
    if (event instanceof NavigationCancel) {
        return (
            event.code !== NavigationCancellationCode.Redirect &&
            event.code !== NavigationCancellationCode.SupersededByNewNavigation
        );
    }
    return (
        event instanceof NavigationEnd ||
        event instanceof NavigationError ||
        event instanceof NavigationSkipped
    );
}

/**
 * The phone's magnifier (5-TEL-OUVRIR-RECHERCHE-LENT-F5): the search page's
 * bar, Back and the open field, is drawn at the touch, and its page built once
 * that is seen. Built in the same go, the page held the field back 117 ms on a
 * slowed phone. As a tab is lit before its page (`WorkspaceBarService`).
 *
 * Called in an injection context.
 */
export function phoneSearchAhead(shell: {
    /** Asks for the search page, without a term. */
    ask: () => void;
    /** That page is open. */
    isOpen: Signal<boolean>;
    /** A term typed there. */
    type: (value: string) => void;
}): PhoneSearchAhead {
    const view = inject(DOCUMENT).defaultView;
    const router = inject(Router);
    const ahead = signal(false);
    const typed = signal('');
    let callOff: (() => void) | null = null;
    const end = () => {
        callOff?.();
        callOff = null;
        ahead.set(false);
        typed.set('');
    };
    inject(DestroyRef).onDestroy(end);
    router.events
        .pipe(filter(isSettled), takeUntilDestroyed())
        .subscribe(() => {
            // Not asked for yet: an earlier page's step has just ended.
            if (!ahead() || callOff) return;
            const word = typed();
            end();
            // Another page may have come instead.
            if (word && shell.isOpen()) shell.type(word);
        });
    return {
        ahead: ahead.asReadonly(),
        typed: typed.asReadonly(),
        back: {
            label: signal(null),
            escapeShortcut: signal(false),
            run: () => {
                if (!callOff) router.currentNavigation()?.abort();
                end();
            },
        },
        open: () => {
            if (ahead()) return;
            if (!view) {
                shell.ask();
                return;
            }
            ahead.set(true);
            callOff = onceDrawn(view, () => {
                callOff = null;
                shell.ask();
            });
        },
        type: (value) => typed.set(value),
    };
}
