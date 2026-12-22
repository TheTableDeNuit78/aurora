import { EnvironmentInjector, Injectable, inject } from '@angular/core';
import { announceActivityChange } from '@iptvnator/services/activity-changes';
import type {
    HostedMirrorIncoming,
    HostedMirrorWatchedChanged,
} from '@iptvnator/shared/interfaces';

type HostedMirrorBridge = {
    onHostedMirrorIncoming?: (
        callback: (incoming: HostedMirrorIncoming) => void
    ) => () => void;
    hostedMirrorApplied?: (requestId: string, ids: string[]) => Promise<void>;
    onHostedMirrorWatchedChanged?: (
        callback: (changed: HostedMirrorWatchedChanged) => void
    ) => () => void;
};

/**
 * T3 step 3: what the PC's database took from the phone shows at once — the
 * same page events IPTVnator's own writes send (the dashboard, the Xtream
 * store, the sheets and the grids listen to them).
 */
export function announceHostedMirrorWatched(
    changed: HostedMirrorWatchedChanged
): void {
    if (changed?.favorites)
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
    if (changed?.history)
        window.dispatchEvent(new Event('iptvnator-history-changed'));
    if (changed?.positions) announceActivityChange();
}

/**
 * T3 (C245 b, Hugo, 30 Nov 2026 at 20:04): accounts added or changed on the
 * phone reach the PC through the PC's own server; the main process hands
 * them here, and the PC page writes them as IPTVnator's source sync does
 * (`materializeSource`), then answers with the ids it wrote — an id left out
 * is tried again on the server's next pass.
 *
 * Only the listener is eager: the writing code loads with the first account
 * that comes (nothing more on the startup path). Electron only; in the PWA
 * the bridge is absent and `start()` does nothing.
 */
@Injectable({ providedIn: 'root' })
export class HostedMirrorIncomingService {
    private readonly injector = inject(EnvironmentInjector);
    private started = false;
    /** One request after the other, in arrival order. */
    private chain: Promise<void> = Promise.resolve();

    loadApply = () =>
        import('./hosted-mirror-apply').then(
            ({ applyHostedMirrorIncoming }) => applyHostedMirrorIncoming
        );

    start(): void {
        if (this.started) return;
        const bridge = (window as { electron?: HostedMirrorBridge }).electron;
        if (!bridge?.onHostedMirrorIncoming || !bridge.hostedMirrorApplied)
            return;
        this.started = true;
        bridge.onHostedMirrorWatchedChanged?.(announceHostedMirrorWatched);
        const answer = bridge.hostedMirrorApplied;
        bridge.onHostedMirrorIncoming((incoming) => {
            this.chain = this.chain.then(() => this.handle(answer, incoming));
        });
    }

    private async handle(
        answer: (requestId: string, ids: string[]) => Promise<void>,
        incoming: HostedMirrorIncoming
    ): Promise<void> {
        let written: string[] = [];
        try {
            const apply = await this.loadApply();
            written = await apply(this.injector, incoming.sources);
        } catch {
            written = [];
        }
        await answer(incoming.requestId, written).catch(() => undefined);
    }
}
