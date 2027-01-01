import { DestroyRef, Injectable, inject } from '@angular/core';
import {
    ActivatedRouteSnapshot,
    NavigationEnd,
    NavigationStart,
    Router,
} from '@angular/router';
import {
    keepPhoneAppPlace,
    phoneApp,
    phoneAppPlaceIn,
    WORKSPACE_KEEP_SCROLL_ON_BACK,
} from '@iptvnator/shared/interfaces';

export { WORKSPACE_KEEP_SCROLL_ON_BACK };

/**
 * Names a scroller inside the page whose place a Back keeps too: a rail's
 * track, or the box the page itself scrolls in (the search's results). The
 * name must be stable from one visit to the next.
 */
export const WORKSPACE_SCROLL_KEY_ATTRIBUTE = 'data-workspace-scroll-key';

/** How long a Back waits for the page to grow tall (or wide) enough. */
export const WORKSPACE_SCROLL_RESTORE_MS = 5000;

/** The same for a page the phone app opens again: the shell itself comes first. */
export const WORKSPACE_SCROLL_REOPEN_MS = 15000;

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
    /** How far down each named box was; none in a phone's older entries. */
    down?: Readonly<Record<string, number>>;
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
 *
 * A page that scrolls in a box of its own, which goes with its route, names
 * it (`WORKSPACE_SCROLL_KEY_ATTRIBUTE`): the box is put back the same way
 * (DEFAUT-RECHERCHE-PLACE).
 *
 * In the phone app, the place is kept with the history entry itself, each time
 * a scroll ends: Android may close the app at any time, and its entries come
 * back in a new page (`Reopen.java`), where navigation ids start again at 1.
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceScrollMemoryService {
    private readonly router = inject(Router);
    private readonly positions = new Map<number, WorkspaceScrollPosition>();
    private lastId = 0;
    private popstate = false;
    private restoredId = 0;
    /** The phone app's: the place kept with the entry being shown. */
    private entryPlace: WorkspaceScrollPosition | null = null;
    private restoring: Restore | null = null;
    /** The shell's scroller, at its top as the navigation started. */
    private top: TopWatch | null = null;
    private container: () => HTMLElement | null = () => null;

    /**
     * Called once by the shell. `container` is read at each navigation: the
     * scroller exists only once the shell has rendered.
     */
    attach(container: () => HTMLElement | null, destroyRef: DestroyRef): void {
        this.container = container;
        // The first navigation started before the shell: opened again by the
        // phone app, its entry says where the page was.
        let wait = WORKSPACE_SCROLL_REOPEN_MS;
        this.entryPlace = phoneAppPlaceIn(window.history.state, 'shell');
        const keepWithEntry = () => {
            const element = container();
            if (element && !this.restoring && this.keepsScrollOnBack()) {
                keepPhoneAppPlace('shell', snapshot(element));
            }
        };
        const onScrollEnd = (event: Event) => {
            if (container()?.contains(event.target as Node)) keepWithEntry();
        };
        if (phoneApp()) {
            document.addEventListener('scrollend', onScrollEnd, true);
        }
        const subscription = this.router.events.subscribe((event) => {
            if (event instanceof NavigationStart) {
                this.restoring?.stop();
                this.top?.stop();
                this.top = null;
                const element = container();
                if (element) {
                    const place = snapshot(element);
                    this.remember(this.lastId, place);
                    if (place.top === 0) this.top = watchTop(element);
                }
                this.popstate = event.navigationTrigger === 'popstate';
                this.restoredId = event.restoredState?.navigationId ?? 0;
                // A Back is already on the entry it shows.
                if (!this.popstate) keepWithEntry();
                this.entryPlace = phoneAppPlaceIn(event.restoredState, 'shell');
                wait = WORKSPACE_SCROLL_RESTORE_MS;
            } else if (event instanceof NavigationEnd) {
                // The router writes the new id into the entry it shows, a
                // popstate navigation's included: it is the next save's key.
                this.lastId = event.id;
                this.top?.stop();
                const saved = phoneApp()
                    ? this.entryPlace
                    : this.popstate
                      ? this.positions.get(this.restoredId)
                      : undefined;
                if (!this.keepsScrollOnBack()) return;
                const element = container();
                if (saved) {
                    this.restoring = restore(container, saved, wait, () => {
                        this.restoring = null;
                    });
                } else if (element && !this.popstate) {
                    // A new visit opens at the top, as the window's own
                    // restoration does: never where another page left the
                    // shared scroller.
                    if (!this.top?.holds(element)) element.scrollTop = 0;
                }
            }
        });
        destroyRef.onDestroy(() => {
            this.restoring?.stop();
            this.top?.stop();
            document.removeEventListener('scrollend', onScrollEnd, true);
            subscription.unsubscribe();
            this.container = () => null;
        });
    }

    /**
     * Idea 106 (Hugo, 23 Dec 2026 at 00:18: « serie 3 puis 5 puis les 62
     * idees »): the tab of the screen already open, clicked again, brings the
     * page to its top, at once. Most pages scroll in a box of their own (the
     * covers' grid, Historique's days), not in the shell's: whatever went
     * down inside goes up. A rail pushed sideways stays.
     */
    toTop(): void {
        this.restoring?.stop();
        const page = this.container();
        if (!page) return;
        for (const box of [page, ...Array.from(page.querySelectorAll('*'))]) {
            if (box.scrollTop > 0) box.scrollTop = 0;
        }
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

function namedScrollers(container: HTMLElement): HTMLElement[] {
    return Array.from(
        container.querySelectorAll<HTMLElement>(
            `[${WORKSPACE_SCROLL_KEY_ATTRIBUTE}]`
        )
    );
}

function snapshot(container: HTMLElement): WorkspaceScrollPosition {
    const sideways: Record<string, number> = {};
    const down: Record<string, number> = {};
    for (const scroller of namedScrollers(container)) {
        const key = scroller.getAttribute(WORKSPACE_SCROLL_KEY_ATTRIBUTE);
        if (!key) continue;
        if (scroller.scrollLeft > 0) sideways[key] = scroller.scrollLeft;
        if (scroller.scrollTop > 0) down[key] = scroller.scrollTop;
    }
    return { top: container.scrollTop, sideways, down };
}

interface TopWatch {
    stop(): void;
    holds(element: HTMLElement): boolean;
}

/**
 * Whether a scroller at its top as a navigation starts is still there at its
 * end, without asking it: read or written once the new page is in, `scrollTop`
 * has a browser style and lay out that page at once, still empty, then again
 * for its image (5-TEL-ONGLET-ACCUEIL-LENT-F5: 13 ms of home's opening on a
 * phone). The page learns of a finger's scroll by its event: none is missed.
 */
function watchTop(scroller: HTMLElement): TopWatch {
    let still = true;
    const moved = () => {
        still = false;
    };
    scroller.addEventListener('scroll', moved, { passive: true });
    return {
        stop: () => scroller.removeEventListener('scroll', moved),
        holds: (element) => still && element === scroller,
    };
}

/** Puts `position` back, frame by frame, for `wait` ms at most. */
function restore(
    scroller: () => HTMLElement | null,
    position: WorkspaceScrollPosition,
    wait: number,
    done: () => void
): Restore {
    const view = window;
    const until = view.performance.now() + wait;
    let holdUntil = 0;
    const sideways = Object.entries(position.sideways);
    const down = Object.entries(position.down ?? {});
    let frame = 0;
    let stopped = false;
    const stop = () => {
        if (stopped) return;
        stopped = true;
        view.cancelAnimationFrame(frame);
        for (const type of USER_GESTURES) {
            view.removeEventListener(type, stop, true);
        }
        done();
    };
    for (const type of USER_GESTURES) {
        view.addEventListener(type, stop, { capture: true, passive: true });
    }
    const step = () => {
        const container = scroller();
        if (!container) {
            // The shell is not drawn yet.
            if (view.performance.now() >= until) stop();
            else frame = view.requestAnimationFrame(step);
            return;
        }
        // Each part is set again whenever it is off: as close as the page
        // allows while it grows, and back after the page's own first scroll.
        let corrected = false;
        let reached = true;
        const putDown = (box: HTMLElement, top: number) => {
            if (Math.abs(box.scrollTop - top) > 1) {
                box.scrollTop = top;
                corrected = true;
            }
            if (box.scrollHeight - box.clientHeight < top - 1) reached = false;
        };
        const named = (key: string) =>
            namedScrollers(container).find(
                (candidate) =>
                    candidate.getAttribute(WORKSPACE_SCROLL_KEY_ATTRIBUTE) ===
                    key
            );
        putDown(container, position.top);
        for (const [key, top] of down) {
            const box = named(key);
            if (box) putDown(box, top);
            else reached = false;
        }
        for (const [key, left] of sideways) {
            const scroller = named(key);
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
