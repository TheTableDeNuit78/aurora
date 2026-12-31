import { inject } from '@angular/core';
import {
    AccountFullCheckService,
    type AccountFullPlaylist,
    type StartWanted,
} from './account-full-check.service';

/**
 * « Compte plein » for a start that must stay synchronous when nothing is
 * asked (an episode: its history and its player are set in the same tick).
 * Built in an injection context, with the page's visit token.
 */
export class AccountPlaceGate {
    private readonly check = inject(AccountFullCheckService);
    /** Bumped by every start: only the newest one's answer may start. */
    private latest = 0;
    /** The stream « Lancer quand même » lets through, for `again`'s call. */
    private allowed: string | null = null;

    constructor(private readonly pageToken: () => string) {}

    /**
     * `null`: go on now — nothing to ask, or `again` coming back after
     * « Lancer quand même ». Otherwise the sheet's promise: on « Lancer quand
     * même » it runs `again` (the same start, which then passes), unless a
     * newer start came meanwhile or the page shows another visit. `wanted`:
     * what more its caller knows of it (another copy that follows a failure).
     */
    ask<R>(
        playlist: AccountFullPlaylist | null | undefined,
        streamUrl: string,
        again: () => R | PromiseLike<R>,
        wanted?: StartWanted
    ): Promise<R | undefined> | null {
        const allowed = this.allowed === streamUrl;
        this.allowed = null;
        const mine = ++this.latest;
        if (allowed) return null;
        const token = this.pageToken();
        const still = () =>
            mine === this.latest &&
            this.pageToken() === token &&
            wanted?.still() !== false;
        // 3R-ROND-ATTENTE-MOT-QUITTE: a wait for the provider ends as soon as
        // its answer would be dropped below (no word left up, no sheet).
        const place = this.check.beforeStart(playlist, streamUrl, {
            ...wanted,
            still,
        });
        if (place === true) return null;
        return place.then((go) => {
            if (!go || !still()) return undefined;
            // Open for `again`'s own call only, made in this same tick.
            this.allowed = streamUrl;
            try {
                return again();
            } finally {
                this.allowed = null;
            }
        });
    }
}
