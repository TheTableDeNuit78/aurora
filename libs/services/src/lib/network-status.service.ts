import { DOCUMENT } from '@angular/common';
import {
    computed,
    DestroyRef,
    Injectable,
    inject,
    signal,
} from '@angular/core';
import { lacksInternet, phoneApp } from '@iptvnator/shared/interfaces';

/**
 * 4-29 (idea 65; Hugo, 9 Dec 2026 at 20:50): whether the device has a
 * network, as the browser tells it — `navigator.onLine` and its `online` and
 * `offline` events, the old Aurora's `online` (store.ts). « false »: the
 * device says it has no network — a strong hint, not a proof (under Windows
 * it asks a Microsoft server, which a firewall or a VPN may block while the
 * internet works: MDN, read for 4-27), so its readers change what they say,
 * never what the app tries. « true » only says a network is there, not that
 * a provider answers; the pages say that themselves (Films' strip, the home
 * page's, a sheet's).
 * 4-26: moved here from the workspace shell, so the home page (which the
 * shell imports) reads the same signal without an import loop.
 * 4-27-RESEAU-UN-SEUL-SERVICE-F1: the app's one follower of the device's
 * network — the player's error panel and the Direct's word read it too, with
 * the time the network went (`offlineSince`).
 */
@Injectable({ providedIn: 'root' })
export class NetworkStatusService {
    private readonly view = inject(DOCUMENT).defaultView;
    private readonly since = signal<number | null>(null);
    /**
     * When the device went offline (`Date.now()`), `null` while it has a
     * network: an answer a server gave since proves the connection (4-27).
     */
    readonly offlineSince = this.since.asReadonly();
    private readonly signInFirst = signal(false);
    /**
     * No Internet until this Wi-Fi's own page is signed (a hotel): the phone
     * app alone can tell (4.37).
     */
    readonly signIn = this.signInFirst.asReadonly();
    /** False while the device has no network at all. */
    readonly online = computed(() => this.since() === null);
    /** `performance.now()`: the clock is often set right when it comes back. */
    private returnedAt = -Infinity;

    constructor() {
        const view = this.view;
        if (!view) return;
        const read = () => void this.check();
        read();
        view.addEventListener('online', read);
        view.addEventListener('offline', read);
        const heard = (event: Event) => {
            if ((event as CustomEvent).detail?.order === 'network') read();
        };
        view.addEventListener('aurora:app', heard);
        inject(DestroyRef).onDestroy(() => {
            view.removeEventListener('online', read);
            view.removeEventListener('offline', read);
            view.removeEventListener('aurora:app', heard);
        });
    }

    /**
     * Reads `navigator.onLine` now and returns it: what the events said, or
     * the one they missed — Chromium does not always send « online »
     * (detail-failure-watch.ts) —, so a reader that needs the device as it is
     * asks here, and every other reader sees the catch-up. An offline that
     * goes on keeps its first time. Never from a `computed`: it may write.
     */
    check(): boolean {
        const offline = lacksInternet();
        this.signInFirst.set(phoneApp()?.network?.state === 'signIn');
        this.since.update((since) => {
            if (offline) return since ?? Date.now();
            if (since !== null) this.returnedAt = performance.now();
            return null;
        });
        return !offline;
    }

    /**
     * How long ago (ms) the network came back, `Infinity` while it never left:
     * who starts listening just after « online » missed it, and asks here
     * (DEFAUT-FICHE-RETOUR-RESEAU-15-S-F1).
     */
    sinceReturn(): number {
        return performance.now() - this.returnedAt;
    }
}
