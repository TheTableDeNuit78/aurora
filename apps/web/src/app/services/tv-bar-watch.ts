import { DestroyRef, inject } from '@angular/core';
import { TvBarGate } from '@iptvnator/services';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';

/**
 * Brings the TV's bar when it has something to show (`TvBarGate`). In the
 * desktop app: a film the phone sends to the TV through this PC (C249 b), or
 * one the TV already plays when the page opens again; one sent from its own
 * page asks for the bar itself (`TvCastService`). Listening is enough: while
 * a TV plays or is paused, the PC tells the page its state every second, the
 * same one again too (`CastSession`, `DlnaSession`). Asking for it cost every
 * launch a call, for an answer that was always « no TV ». On the phone joined
 * to the PC the bar is what reads the TV, so it still comes once the page is
 * idle. Nothing here reaches the TV. Call from an injection context.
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
    lifetime.onDestroy(() => unsubscribe?.());
}
