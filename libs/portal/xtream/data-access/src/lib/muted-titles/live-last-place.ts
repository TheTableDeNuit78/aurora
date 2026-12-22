import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject } from '@angular/core';
import type { LiveAccountRead } from './live-account-guards';
import type { LiveCheckAccountState } from './live-check-types';

/**
 * C484 C (Hugo, 10 Dec 2026 at 15:12: « il vérifie qu'en arrière-plan »):
 * the ⚠ rechecks that take an account's last free place — one place, or one
 * free — run only while Aurora is hidden (minimised or behind another
 * window, as Films' recheck, C425), and Aurora back in front cuts the ask
 * under way at once (the channel keeps its place in the line). Made in an
 * injection context: it listens to the page's `visibilitychange` until its
 * injector is destroyed.
 */
export class LiveLastPlaceRechecks {
    private readonly document = inject(DOCUMENT);
    /** The accounts whose recheck under way took their last free place. */
    private readonly onLastPlace = new Set<LiveCheckAccountState>();

    constructor() {
        const shown = () => {
            if (!this.behind())
                for (const state of this.onLastPlace) state.recheckAsk?.abort();
        };
        this.document.addEventListener('visibilitychange', shown);
        inject(DestroyRef).onDestroy(() =>
            this.document.removeEventListener('visibilitychange', shown)
        );
    }

    /** Aurora minimised or behind another window. */
    behind(): boolean {
        return this.document.visibilityState === 'hidden';
    }

    /**
     * Whether the recheck may ask, its account just read: always with a
     * place beside the player's; on the last free one, only Aurora hidden —
     * then held until `leave`, so her return cuts it.
     */
    enter(state: LiveCheckAccountState, read: LiveAccountRead): boolean {
        if (read.roomBesidePlayer) return true;
        if (!read.room || !this.behind()) return false;
        this.onLastPlace.add(state);
        return true;
    }

    /** The recheck ended (or never asked): her return has nothing to cut. */
    leave(state: LiveCheckAccountState): void {
        this.onLastPlace.delete(state);
    }
}
