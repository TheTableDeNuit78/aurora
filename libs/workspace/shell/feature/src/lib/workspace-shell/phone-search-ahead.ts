import {
    afterNextRender,
    DestroyRef,
    DOCUMENT,
    inject,
    Injector,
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
    RouteConfigLoadEnd,
    Router,
    type Event as RouterEvent,
} from '@angular/router';
import type { WorkspaceBackTarget } from '@iptvnator/portal/shared/util';
import { onceDrawn } from '@iptvnator/workspace/shell/util';

/** How long the search page last took to build here, in ms. */
export const SEARCH_PAGE_MS_KEY = 'phone-search:page-ms';
/** From there on, a page built at the touch holds its field back. */
const SLOW_PAGE_MS = 60;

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

/** Never timed yet, or not readable: not slow. */
function isSlow(view: Window): boolean {
    try {
        const ms = view.localStorage.getItem(SEARCH_PAGE_MS_KEY);
        return Number(ms) >= SLOW_PAGE_MS;
    } catch {
        return false;
    }
}

function keepMs(view: Window, ms: number): void {
    try {
        view.localStorage.setItem(SEARCH_PAGE_MS_KEY, String(Math.round(ms)));
    } catch {
        // Not kept: the page is built at the touch.
    }
}

/**
 * The phone's magnifier (5-TEL-OUVRIR-RECHERCHE-LENT-F5). On a phone slow to
 * build the search page, its bar, Back and the open field, is drawn at the
 * touch, and the page built once that is seen: in the same go, it held the
 * field back 117 ms. A faster phone shows both at once, sooner than in two
 * steps. Each opening is timed, for the next one.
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
    const injector = inject(Injector);
    const ahead = signal(false);
    const typed = signal('');
    let callOff: (() => void) | null = null;
    /** When the page on its way was asked for. */
    let asked: number | null = null;
    const ask = () => {
        asked = performance.now();
        shell.ask();
    };
    const time = (view: Window, since: number) =>
        afterNextRender(
            () => {
                const ms = performance.now() - since;
                view.setTimeout(() => keepMs(view, ms));
            },
            { injector }
        );
    const end = () => {
        callOff?.();
        callOff = null;
        ahead.set(false);
        typed.set('');
    };
    inject(DestroyRef).onDestroy(end);
    router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
        // Its code, fetched once, says nothing of the phone.
        if (event instanceof RouteConfigLoadEnd) asked = null;
        // Not asked for yet: an earlier page's step has just ended.
        if (!isSettled(event) || callOff) return;
        if (view && asked !== null && shell.isOpen()) time(view, asked);
        asked = null;
        if (!ahead()) return;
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
            if (!view || !isSlow(view)) {
                ask();
                return;
            }
            ahead.set(true);
            callOff = onceDrawn(view, () => {
                callOff = null;
                ask();
            });
        },
        type: (value) => typed.set(value),
    };
}
