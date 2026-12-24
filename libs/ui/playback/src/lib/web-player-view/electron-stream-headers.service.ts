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
    /** The slot was last asked to hold nothing; unknown before that. */
    private empty = false;

    /**
     * Configures the scoped override for this playback. Resolves `true` when
     * this apply is still the newest one at the time the main process
     * acknowledged it — callers must only hand the source to a player on
     * `true`, so the first media request already carries the headers. Returns
     * null when there is nothing to wait for, and sources apply
     * synchronously: no Electron bridge (PWA), or no header for this stream
     * and none left by the one before (5-DIRECT-F5: a channel waited for that
     * answer, then for another render). `owner`: the player itself, the one
     * `clear()` answers to.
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
        const userAgent =
            playback.userAgent ??
            getHeaderValue(playback.headers, 'User-Agent');
        const referer =
            playback.referer ?? getHeaderValue(playback.headers, 'Referer');
        const origin =
            playback.origin ?? getHeaderValue(playback.headers, 'Origin');
        const cookie = getHeaderValue(playback.headers, 'Cookie');
        const authorization = getHeaderValue(playback.headers, 'Authorization');

        const wasEmpty = this.empty;
        this.empty = !(
            userAgent ||
            referer ||
            origin ||
            cookie ||
            authorization
        );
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
        const essai = (globalThis as { __f5c?: number }).__f5c ?? 0;
        return essai > 0 && wasEmpty && this.empty ? null : configured;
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
        this.empty = true;
        void window.electron
            .setUserAgent(undefined, undefined, streamUrl)
            .catch(() => undefined);
    }
}
