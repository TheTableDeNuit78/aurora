import Hls from 'hls.js';
import { HLS_LIVE_FIRST_PIECE } from './hls-live-first-piece';
import { HLS_LIVE_HELD } from './hls-live-held';
import { hlsWorkerConfig } from './hls-worker-config';

/**
 * 5-TEL-OUVRIR-CHAINE-LENT-F5: the first channel of a session also built
 * hls.js's engine for the first time, in the very image he waits for: 47 ms
 * against 8 for the next channel, on a processor slowed four times (GitHub run
 * 53094423216, 1 Jan 2027). Built once at rest instead, as a channel's, on a
 * video that is on no page, and thrown away. No address is given to it:
 * nothing is asked of his provider, and the worker, which starts with a first
 * piece, never does.
 */
export function rehearseHls(page: Document): void {
    if (!Hls.isSupported()) return;
    const hls = new Hls({
        ...hlsWorkerConfig(),
        ...HLS_LIVE_HELD,
        ...HLS_LIVE_FIRST_PIECE,
    });
    hls.attachMedia(page.createElement('video'));
    hls.destroy();
}
