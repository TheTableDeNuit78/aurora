import {
    DestroyRef,
    inject,
    InjectionToken,
    signal,
    type Signal,
} from '@angular/core';
import { heavyWaits, phoneApp } from '@iptvnator/shared/interfaces';
import { downloadsOnPhone } from './downloader';

/** The words of what the phone's network keeps waiting; null: nothing. */
function networkWait(): string | null {
    if (!downloadsOnPhone()) return null;
    if (phoneApp()?.network?.state === 'none')
        return 'DOWNLOADS.WAITS_FOR.INTERNET';
    return heavyWaits() ? 'DOWNLOADS.WAITS_FOR.WIFI' : null;
}

/**
 * Why no film comes to the phone now, as the key of its words: no network, or
 * one he keeps for the rest (« Wi-Fi seulement », abroad, data saved), the rule
 * of `Films.java`. It follows the app's word; always null on the PC, whose
 * queue says its own reasons.
 */
export const DOWNLOADS_NETWORK_WAIT = new InjectionToken<Signal<string | null>>(
    'DOWNLOADS_NETWORK_WAIT',
    {
        providedIn: 'root',
        factory: () => {
            const wait = signal(networkWait());
            if (downloadsOnPhone()) {
                // `phone.js` keeps the state first, then says the order.
                const onApp = (event: Event) => {
                    if ((event as CustomEvent).detail?.order === 'network')
                        wait.set(networkWait());
                };
                window.addEventListener('aurora:app', onApp);
                inject(DestroyRef).onDestroy(() =>
                    window.removeEventListener('aurora:app', onApp)
                );
            }
            return wait.asReadonly();
        },
    }
);
