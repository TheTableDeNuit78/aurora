import { DestroyRef, Injectable, inject } from '@angular/core';
import {
    ActivatedRouteSnapshot,
    NavigationEnd,
    NavigationStart,
    Router,
} from '@angular/router';

/**
 * Route data flag: a Back (or a Forward) to this page puts it where it was
 * left. Opt-in, one page at a time: the home page first (Hugo, 18 Nov 2026 at
 * 02:13: « quand je clique sur une fiche de film et que je fais retour je
 * retourne pas au j'y etais mais pas loin »).
 */
export const WORKSPACE_KEEP_SCROLL_ON_BACK = 'workspaceKeepScrollOnBack';

/**
 * Names a sideways scroller inside the page (a rail's track) whose place a
 * Back keeps too. The name must be stable from one visit to the next.
 */
export const WORKSPACE_SCROLL_KEY_ATTRIBUTE = 'data-workspace-scroll-key';

/** How long a Back waits for the page to grow tall (or wide) enough. */
export const WORKSPACE_SCROLL_RESTORE_MS = 5000;

/**
 * Once every part is back, how long it is held after the last correction: a
 * page that still fills up (a rail whose cards change goes to its start) must
 * not undo the Back.
 */
export const WORKSPACE_SCROLL_HOLD_MS = 1000;

/** History entries whose place is kept; the oldest goes first. */
const KEPT_ENTRIES = 50;

/** What ends a restore at once: the user moving the page, or acting on it. */
const USER_GESTURES = [
    'wheel',
    'touchstart',
    'keydown',
    'pointerdown',
] as const;

export type WorkspaceScrollPosition = {
    top: number;
    sideways: Readonly<Record<string, number>>;
};

/** A Back under way. */
interface Restore {
    stop(): void;
    holdsRail(key: string): boolean;
}

/**
 * The shell's scroller (`.workspace-content`) stays from one page to the
 * next: opening a detail page, whose own panel scrolls, brings it back to 0,
 * and the page a Back returns to opened at the top, its rails at their
 * start. As Angular's `RouterScroller` does for the window, each history
 * entry keeps the place it was left at (saved on `NavigationStart`, under the
 * id of the navigation that showed it), and a popstate navigation to a
 * flagged page puts it back. The rails load after the page: the place is put
 * back frame by frame, each part as soon as the page can hold it, then held
 * 1 s after the last correction, for 5 s at most, and never against the user
 * — a wheel, a touch, a key or a press ends it. A new navigation to a flagged
 * page opens it at the top.
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceScrollMemoryService {
    private readonly router = inject(Router);
    private readonly positions = new Map<number, WorkspaceScrollPosition>();
    private lastId = 0;
    /**
     * Whether a navigation started since the shell listens. The one that ends
     * before rendered the shell: its scroller is new, at its top already.
     */
    private startHeard = false;
    private popstate = false;
    private restoredId = 0;
    private restoring: Restore | null = null;

    /**
     * Called once by the shell. `container` is read at each navigation: the
     * scroller exists only once the shell has rendered.
     */
    attach(container: () => HTMLElement | null, destroyRef: DestroyRef): void {
        const subscription = this.router.events.subscribe((event) => {
            if (event instanceof NavigationStart) {
                this.startHeard = true;
                this.restoring?.stop();
                const element = container();
                if (element) this.remember(this.lastId, snapshot(element));
                this.popstate = event.navigationTrigger === 'popstate';
                this.restoredId = event.restoredState?.navigationId ?? 0;
            } else if (event instanceof NavigationEnd) {
                // The router writes the new id into the entry it shows, a
                // popstate navigation's included: it is the next save's key.
                this.lastId = event.id;
                const saved = this.popstate
                    ? this.positions.get(this.restoredId)
                    : undefined;
                const element = container();
                if (!element || !this.keepsScrollOnBack()) return;
                if (saved) {
                    this.restoring = restore(element, saved);
                } else if (!this.popstate) {
                    // A new visit opens at the top, as the window's own
                    // restoration does: never where another page left the
                    // shared scroller. Not a scroller just rendered: set, it
                    // had the app laid out at once, then again with its page
                    // (13 ms of a launch, traced on 23 Dec 2026).
                    if (this.startHeard) element.scrollTop = 0;
                }
            }
        });
        destroyRef.onDestroy(() => {
            this.restoring?.stop();
            subscription.unsubscribe();
        });
    }

    /**
     * Whether a Back holds this rail at the place it was left; if so, for 1 s
     * more. A rail whose cards changed asks before it goes to its start: put
     * back at the next frame only, it showed its first cards for one (30 ms,
     * the packaged app, 22 Dec 2026).
     */
    holdsRail(key: string | null): boolean {
        return key !== null && (this.restoring?.holdsRail(key) ?? false);
    }

    /**
     * How far down the page being opened will stand: where a Back puts it, or
     * its top. Known from the navigation's start, so a page can tell what its
     * window will show before anything is laid out.
     */
    openingTop(): number {
        return this.popstate
            ? (this.positions.get(this.restoredId)?.top ?? 0)
            : 0;
    }

    private remember(id: number, position: WorkspaceScrollPosition): void {
        this.positions.delete(id);
        this.positions.set(id, position);
        if (this.positions.size > KEPT_ENTRIES) {
            const oldest = this.positions.keys().next().value;
            if (oldest !== undefined) this.positions.delete(oldest);
        }
    }

    private keepsScrollOnBack(): boolean {
        let route: ActivatedRouteSnapshot =
            this.router.routerState.snapshot.root;
        while (route.firstChild) route = route.firstChild;
        return route.data[WORKSPACE_KEEP_SCROLL_ON_BACK] === true;
    }
}

function sidewaysScrollers(container: HTMLElement): HTMLElement[] {
    return Array.from(
        container.querySelectorAll<HTMLElement>(
            `[${WORKSPACE_SCROLL_KEY_ATTRIBUTE}]`
        )
    );
}

function snapshot(container: HTMLElement): WorkspaceScrollPosition {
    const sideways: Record<string, number> = {};
    for (const scroller of sidewaysScrollers(container)) {
        const key = scroller.getAttribute(WORKSPACE_SCROLL_KEY_ATTRIBUTE);
        if (key && scroller.scrollLeft > 0) sideways[key] = scroller.scrollLeft;
    }
    return { top: container.scrollTop, sideways };
}

/** Puts `position` back, frame by frame. */
function restore(
    container: HTMLElement,
    position: WorkspaceScrollPosition
): Restore | null {
    const view = container.ownerDocument.defaultView;
    if (!view) return null;
    const until = view.performance.now() + WORKSPACE_SCROLL_RESTORE_MS;
    let holdUntil = 0;
    const sideways = Object.entries(position.sideways);
    let frame = 0;
    let stopped = false;
    const stop = () => {
        if (stopped) return;
        stopped = true;
        view.cancelAnimationFrame(frame);
        for (const type of USER_GESTURES) {
            view.removeEventListener(type, stop, true);
        }
    };
    for (const type of USER_GESTURES) {
        view.addEventListener(type, stop, { capture: true, passive: true });
    }
    const step = () => {
        // Each part is set again whenever it is off: as close as the page
        // allows while it grows, and back after the page's own first scroll.
        let corrected = false;
        if (Math.abs(container.scrollTop - position.top) > 1) {
            container.scrollTop = position.top;
            corrected = true;
        }
        let reached =
            container.scrollHeight - container.clientHeight >= position.top - 1;
        for (const [key, left] of sideways) {
            const scroller = sidewaysScrollers(container).find(
                (candidate) =>
                    candidate.getAttribute(WORKSPACE_SCROLL_KEY_ATTRIBUTE) ===
                    key
            );
            if (!scroller) {
                reached = false;
                continue;
            }
            if (Math.abs(scroller.scrollLeft - left) > 1) {
                scroller.scrollLeft = left;
                corrected = true;
            }
            if (scroller.scrollWidth - scroller.clientWidth < left - 1) {
                reached = false;
            }
        }
        const now = view.performance.now();
        if (corrected) holdUntil = now + WORKSPACE_SCROLL_HOLD_MS;
        if ((reached && now >= holdUntil) || now >= until) {
            stop();
            return;
        }
        frame = view.requestAnimationFrame(step);
    };
    frame = view.requestAnimationFrame(step);
    return {
        stop,
        holdsRail: (key) => {
            if (stopped || !(key in position.sideways)) return false;
            holdUntil = view.performance.now() + WORKSPACE_SCROLL_HOLD_MS;
            return true;
        },
    };
}
