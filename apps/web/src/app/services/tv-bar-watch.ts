import { DestroyRef, inject } from '@angular/core';
import { TvBarGate } from '@iptvnator/services';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';

/**
 * When the page asks whether the TV already plays: only one opened again (F5)
 * finds it so, an app just started never does. Past the first screen, which
 * this question used to share its start with.
 */
export const TV_ALREADY_PLAYING_ASK_MS = 3_000;

/**
 * Brings the TV's bar when it has something to show (`TvBarGate`). In the
 * desktop app: a film the phone sends to the TV through this PC (C249 b), or
 * one the TV already plays when the page opens again; one sent from its own
 * page asks for the bar itself (`TvCastService`). On the phone joined to the
 * PC the bar is what reads the TV, so it still comes once the page is idle.
 * Nothing here reaches the TV. Call from an injection context.
 */
export function startTvBarWatch(): void {
    const gate = inject(TvBarGate);
    const lifetime = inject(DestroyRef);
    const bridge = window.electron;
    if (!bridge) {
        if (!sourceConnection()?.instanceId) return;
        const ask = () => gate.ask();
        // Safari on a phone has no `requestIdleCallback`.
        if (typeof requestIdleCallback === 'function') {
            const idle = requestIdleCallback(ask);
            lifetime.onDestroy(() => cancelIdleCallback(idle));
        } else {
            const next = setTimeout(ask);
            lifetime.onDestroy(() => clearTimeout(next));
        }
        return;
    }
    const unsubscribe = bridge.onCastStatus?.((status) => {
        if (status && status.state !== 'stopped') gate.ask();
    });
    const later = setTimeout(() => {
        void bridge
            .castState?.()
            .then((status) => {
                if (status && status.state !== 'stopped') gate.ask();
            })
            .catch(() => undefined);
    }, TV_ALREADY_PLAYING_ASK_MS);
    lifetime.onDestroy(() => {
        clearTimeout(later);
        unsubscribe?.();
    });
}
