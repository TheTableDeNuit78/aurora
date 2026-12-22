import { Signal, computed, effect, untracked } from '@angular/core';
import type {
    EmbeddedMpvSessionStatus,
    ElectronBridgeApi,
} from '@iptvnator/shared/interfaces';
import { ControlsMediaKeys } from '../player-controls/controls-media-keys';

/** A session in these states plays, or is about to: the keys are its own. */
const HOLDING_STATUSES: ReadonlySet<EmbeddedMpvSessionStatus> = new Set([
    'loading',
    'playing',
    'paused',
]);

type MediaKeysBridge = Pick<ElectronBridgeApi, 'holdMediaKeys' | 'onMediaKey'>;

/**
 * The keyboard's media keys for the embedded mpv (idea 38, part B).
 *
 * mpv draws outside the page: no media element plays there, so Windows sends
 * ⏯ ⏭ ⏮ to no media session of ours. While a session is open (loading,
 * playing or paused), the desktop takes the three keys from the system, as
 * the old player did, and hands each press back here; the shared controls
 * answer it as they answer the page's media session. Ended, failed or closed,
 * the keys go back to the system.
 */
export class EmbeddedMpvMediaKeys {
    readonly holding: Signal<boolean>;

    constructor(
        status: () => EmbeddedMpvSessionStatus | null,
        bridge: () => MediaKeysBridge | undefined = () => window.electron
    ) {
        this.holding = computed(() => {
            const current = status();
            return current !== null && HOLDING_STATUSES.has(current);
        });
        effect((onCleanup) => {
            if (!this.holding()) {
                return;
            }
            const electron = untracked(bridge);
            if (!electron?.holdMediaKeys || !electron.onMediaKey) {
                return;
            }
            const stop = electron.onMediaKey((key) =>
                ControlsMediaKeys.press(key)
            );
            void electron.holdMediaKeys(true).catch(() => undefined);
            onCleanup(() => {
                stop();
                void electron.holdMediaKeys?.(false).catch(() => undefined);
            });
        });
    }
}
