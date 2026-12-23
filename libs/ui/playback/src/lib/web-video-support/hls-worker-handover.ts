import Hls from 'hls.js';
import { hlsWorkerConfig } from './hls-worker-config';

/**
 * 5-DIRECT-DECOUPE-HORS-DE-L-AFFICHAGE-F3 (Hugo's idea 170, « Le Direct ne
 * pèse plus sur l'écran »): hls.js cuts every channel up in one worker, shared
 * by its players and ended with the last of them. Destroyed before the next
 * one had cut anything, each channel left took the worker with it, and the
 * next channel started a cold one: 20 ms, and its first picture came 16 ms
 * later than without a worker (236 ms against 220, 23 Dec 2026).
 *
 * So the player he leaves is stopped and taken off the video at once — it asks
 * its provider for nothing more, whose account has room for one stream — and
 * destroyed once the next one has the worker: 215 ms.
 */
export class HlsWorkerHandover {
    /** Stopped and off the video; it only keeps the worker alive. */
    private kept: Hls | null = null;

    /** The player he leaves, in place of `destroy()`. */
    leave(hls: Hls): void {
        // One is still kept: this player never cut a piece (a channel skipped,
        // a dead one), the worker is not its own. No worker: nothing to keep.
        if (this.kept || !hls.config.workerPath) {
            hls.destroy();
            return;
        }
        hls.stopLoad();
        hls.detachMedia();
        this.kept = hls;
    }

    /** The next player: it has the worker once its first piece is cut. */
    start(): Hls {
        const next = new Hls(hlsWorkerConfig());
        if (this.kept) {
            next.once(Hls.Events.FRAG_PARSED, () => this.release());
        }
        return next;
    }

    /** No hls.js player follows: the worker ends with the one kept. */
    release(): void {
        this.kept?.destroy();
        this.kept = null;
    }
}
