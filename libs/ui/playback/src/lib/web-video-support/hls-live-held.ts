import type { HlsConfig } from 'hls.js';

/**
 * Idea 43: what hls.js keeps of a live channel, to go back in. Three minutes
 * behind the picture, as mpegts.js does by itself. Ahead, all that comes: by
 * default it stops loading 30 s ahead, so a picture taken further back would
 * wait there until the playlist had dropped its next segment, then jump to
 * the broadcast. At the broadcast nothing changes: there is never that much
 * to load.
 */
export const HLS_LIVE_HELD: Partial<HlsConfig> = {
    backBufferLength: 180,
    maxBufferLength: 600,
};
