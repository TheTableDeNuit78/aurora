import { Injectable } from '@angular/core';
import Hls, { type HlsConfig } from 'hls.js';
import { hlsWorkerConfig } from './hls-worker-config';

/** How long a player left keeps the worker for a channel to come. */
const HLS_WORKER_KEPT_MS = 5_000;

/**
 * 5-DIRECT-DECOUPE-HORS-DE-L-AFFICHAGE-F3 (Hugo's idea 170, « Le Direct ne
 * pèse plus sur l'écran »): hls.js cuts every channel up in one worker, shared
 * by its players and ended with the last of them. Destroyed before the next
 * one had cut anything, each channel left took the worker with it, and the
 * next channel started a cold one: 20 ms, and its first picture came later
 * than without a worker (236 ms against 220, 23 Dec 2026).
 *
 * So the player he leaves is stopped and taken off the video at once — it asks
 * its provider for nothing more, whose account has room for one stream — and
 * destroyed once the next one has the worker: 215 ms.
 *
 * The app's own, not a player's: each channel has a player component of its
 * own (`web-player-view`), and the one before is gone 170 ms before the next
 * one starts. Kept there, the worker ended with it.
 */
@Injectable({ providedIn: 'root' })
export class HlsWorkerHandover {
    /** Stopped and off the video; it only keeps the worker alive. */
    private kept: Hls | null = null;
    private timer: ReturnType<typeof setTimeout> | undefined;

    /** The player he leaves, in place of `destroy()`. */
    leave(hls: Hls): void {
        // No worker: nothing to keep.
        if (!hls.config.workerPath) {
            hls.destroy();
            return;
        }
        // One is still kept: this player never cut a piece (a channel skipped,
        // a dead one), the worker is not its own.
        if (this.kept) {
            hls.destroy();
        } else {
            hls.stopLoad();
            hls.detachMedia();
            this.kept = hls;
        }
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.release(), HLS_WORKER_KEPT_MS);
    }

    /** The next player: it has the worker once its first piece is cut. */
    start(config: Partial<HlsConfig>): Hls {
        // However slow its channel is, the worker waits for it.
        clearTimeout(this.timer);
        const next = new Hls({ ...hlsWorkerConfig(), ...config });
        if (this.kept) {
            next.once(Hls.Events.FRAG_PARSED, () => this.release());
        }
        return next;
    }

    /** No hls.js player follows: the worker ends with the one kept. */
    release(): void {
        clearTimeout(this.timer);
        this.kept?.destroy();
        this.kept = null;
    }
}
