import { inject, Injectable, type OnDestroy, signal } from '@angular/core';
import {
    type Event as RouterEvent,
    NavigationCancel,
    NavigationEnd,
    NavigationError,
    NavigationStart,
    Router,
} from '@angular/router';
import type { Subscription } from 'rxjs';

/**
 * D604 without its flight — C150 c (Hugo, 27 Nov 2026 at 02:12: « le fait
 * que la fiche glisse vers sa position, je kiffais pas trop »). A film card
 * hands the sheet it opens the poster it painted (`arrival`): the sheet shows
 * it in its place from its first frame, loading or loaded, and enters without
 * its rise (`content-hero`). Nothing flies, neither to the sheet nor back to
 * the card; the grid comes back at its place on its own (`category-content-
 * view`). Under « reduce motion » too: nothing moves, the poster is there.
 *
 * Adapted to IPTVnator: the router's own events say when the handed poster
 * stops being the sheet's — the sheet left, by any way back (the header's
 * Back, Escape, the mouse's back button), or a click that opened no page.
 */

/** The sheet a card opened: the poster it handed over, for the loading sheet. */
export interface PosterFlightArrival {
    readonly src: string | null;
}

/**
 * A click that started no navigation within this hands nothing over: a
 * sheet opened later another way keeps its own loading look.
 */
export const POSTER_HANDOVER_WAIT_MS = 300;

/** A sheet opened by a card, until it is left. */
interface Stay {
    /** The navigation the click started, once the router has. */
    navigation: number | null;
    /** The sheet's path, once that navigation has ended. */
    sheet: string | null;
    readonly timer: ReturnType<typeof setTimeout>;
}

const pathOf = (url: string): string => url.split(/[?#]/u, 1)[0];

@Injectable({ providedIn: 'root' })
export class PosterFlight implements OnDestroy {
    private readonly router = inject(Router, { optional: true });

    /** The sheet a card opened, until it is left; null otherwise. */
    readonly arrival = signal<PosterFlightArrival | null>(null);

    private stay: Stay | null = null;
    private navigation: Subscription | null = null;

    /** Its app (or test) torn down: no timer left behind. */
    ngOnDestroy(): void {
        this.navigation?.unsubscribe();
        this.forget();
    }

    /**
     * A film card was opened: the poster it painted (or null, none painted
     * yet) goes to its sheet, before the page changes.
     */
    handOver(src: string | null): void {
        this.forget();
        if (!this.follow()) return;
        const stay: Stay = {
            navigation: null,
            sheet: null,
            timer: setTimeout(() => {
                // The click opened no page: no sheet waits for the poster.
                if (this.stay === stay && stay.navigation === null)
                    this.forget();
            }, POSTER_HANDOVER_WAIT_MS),
        };
        this.stay = stay;
        this.arrival.set({ src });
    }

    /**
     * Follows the router from the first hand-over only. Every sheet's hero
     * injects this service: a host that never opens a film from a card — a
     * sheet reached otherwise, a spec with a stub router — is left alone.
     */
    private follow(): Router | null {
        const router = this.router;
        if (!router?.events) return null;
        this.navigation ??= router.events.subscribe((event) =>
            this.onRouterEvent(event)
        );
        return router;
    }

    private onRouterEvent(event: RouterEvent): void {
        const stay = this.stay;
        if (!stay) return;
        if (event instanceof NavigationStart) {
            if (stay.navigation === null) {
                stay.navigation = event.id;
                return;
            }
            // The sheet is left, for the page it came from or another one:
            // what it was handed goes with it.
            if (
                stay.sheet !== null &&
                pathOf(this.router?.url ?? '') === stay.sheet
            )
                this.forget();
        } else if (event instanceof NavigationEnd) {
            if (stay.navigation === event.id)
                stay.sheet = pathOf(event.urlAfterRedirects);
        } else if (
            (event instanceof NavigationCancel ||
                event instanceof NavigationError) &&
            stay.navigation === event.id
        ) {
            // The card's page never came: nothing is handed.
            this.forget();
        }
    }

    private forget(): void {
        if (this.stay) clearTimeout(this.stay.timer);
        this.stay = null;
        this.arrival.set(null);
    }
}
