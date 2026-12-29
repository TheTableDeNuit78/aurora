import { Injectable } from '@angular/core';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';

function getHeaderValue(
    headers: ResolvedPortalPlayback['headers'] | undefined,
    name: string
): string | undefined {
    if (!headers) {
        return undefined;
    }

    const matchingKey = Object.keys(headers).find(
        (key) => key.toLowerCase() === name.toLowerCase()
    );
    return matchingKey ? headers[matchingKey] : undefined;
}

/** The headers a playback asks for: each its own field, else the map's. */
function requestHeaders(playback: ResolvedPortalPlayback) {
    const { headers } = playback;
    return {
        userAgent: playback.userAgent ?? getHeaderValue(headers, 'User-Agent'),
        referer: playback.referer ?? getHeaderValue(headers, 'Referer'),
        origin: playback.origin ?? getHeaderValue(headers, 'Origin'),
        cookie: getHeaderValue(headers, 'Cookie'),
        authorization: getHeaderValue(headers, 'Authorization'),
    };
}

/**
 * Single owner of the scoped Electron request-header override for built-in
 * playback. There is exactly one scoped override slot in the main process, so
 * every surface that plays a stream inline goes through this service, by way
 * of `WebPlayerViewComponent` (Aurora has no radio, so no audio-only surface
 * owns the slot any more).
 *
 * `apply()` extracts the full header set from the resolved playback —
 * including the portal Cookie/Authorization that auth-gated streams require —
 * and hands it to the main process scoped to the stream's URL. A playback
 * without custom headers deliberately clears the previous scoped override so
 * stale headers never leak onto the next stream. `clear()` releases the slot
 * only while its caller still owns it, so a consumer being destroyed cannot
 * wipe the override a newer consumer just configured — by the consumer
 * itself, never by its address: the PC's mini-player (4b-1) and the same
 * channel started again from Favorites play one address, and the mini going
 * away left the new player without its headers nor its source (a black
 * screen, 18 Dec 2026).
 */
@Injectable({ providedIn: 'root' })
export class ElectronStreamHeadersService {
    /** Guards against a superseded apply resolving its header IPC late. */
    private syncSequence = 0;
    /** The consumer the currently configured override belongs to. */
    private currentOwner: object | null = null;
    /** The stream URL it is scoped to. */
    private currentScopeUrl: string | null = null;
    /** The last playback had no header to set; unknown before the first one. */
    private slotIsEmpty = false;

    /**
     * Configures the scoped override for this playback. Resolves `true` when
     * this apply is still the newest one at the time the main process
     * acknowledged it — callers must only hand the source to a player on
     * `true`, so the first media request already carries the headers. Returns
     * null when there is nothing to wait for, and the source applies
     * synchronously: no Electron bridge (PWA), or no header for this playback
     * and none left by the one before (5-DIRECT-F5: each channel waited for
     * that answer, then for one more render). `owner`: the player itself, the
     * one `clear()` answers to.
     */
    apply(
        playback: ResolvedPortalPlayback,
        owner: object
    ): Promise<boolean> | null {
        // Feature-detect the bridge method rather than the bridge object:
        // partial bridges (tests, older preloads) must behave like the PWA
        // instead of throwing inside a playback flow.
        if (typeof window.electron?.setUserAgent !== 'function') {
            return null;
        }

        const sequence = ++this.syncSequence;
        const headers = requestHeaders(playback);
        const { userAgent, referer, origin, cookie, authorization } = headers;

        const wasEmpty = this.slotIsEmpty;
        this.slotIsEmpty = !Object.values(headers).some(Boolean);
        this.currentOwner = owner;
        this.currentScopeUrl = playback.streamUrl;
        const configured = window.electron
            .setUserAgent(
                userAgent,
                referer,
                playback.streamUrl,
                cookie || authorization ? { authorization, cookie } : undefined,
                origin
            )
            .catch((error: unknown) => {
                console.warn(
                    '[ElectronStreamHeaders] Failed to configure request headers:',
                    error
                );
                return true;
            })
            .then(() => sequence === this.syncSequence);
        return wasEmpty && this.slotIsEmpty ? null : configured;
    }

    /**
     * Before the first playback of the session, for a page that asks for its
     * film ahead (`FilmAhead`): the slot is emptied, as `clear()` does it, and
     * known to be. A playback that came meanwhile says itself what it holds.
     */
    prepare(): void {
        if (
            typeof window.electron?.setUserAgent !== 'function' ||
            this.syncSequence > 0
        ) {
            return;
        }

        const sequence = ++this.syncSequence;
        void window.electron
            .setUserAgent(undefined, undefined, '')
            .then(() => {
                if (sequence === this.syncSequence) this.slotIsEmpty = true;
            })
            .catch(() => undefined);
    }

    /** No header to set for `playback`, none to take away: what `apply()` answers null to. */
    needsNothing(playback: ResolvedPortalPlayback): boolean {
        if (typeof window.electron?.setUserAgent !== 'function') return true;
        return (
            this.slotIsEmpty &&
            !Object.values(requestHeaders(playback)).some(Boolean)
        );
    }

    /**
     * Clears the scoped override — portal credentials must not outlive the
     * playback session that needed them. No-ops when another player has taken
     * ownership of the slot since, and always in the PWA.
     */
    clear(owner: object): void {
        const streamUrl = this.currentScopeUrl;
        if (
            typeof window.electron?.setUserAgent !== 'function' ||
            streamUrl === null ||
            this.currentOwner !== owner
        ) {
            return;
        }

        this.syncSequence += 1;
        this.currentOwner = null;
        this.currentScopeUrl = null;
        void window.electron
            .setUserAgent(undefined, undefined, streamUrl)
            .catch(() => undefined);
    }
}
