import Hls, { type HlsConfig } from 'hls.js';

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

/** `timeupdate` comes every quarter of a second: never past the last picture. */
const LAST_PICTURES = 0.3;
/** Less than this is no hole: two pieces that hardly miss each other. */
const HOLE = 1;

/**
 * DEFAUT-CHAINE-LOURDE-PAUSE-IMAGE-FIGEE: a heavy channel left in pause fills
 * the memory the browser gives it (150 MB: 45 s of 26 Mb/s), hls.js stops
 * loading, and the list drops the pieces that follow. Played again, hls.js
 * loads the broadcast, behind a hole, and jumps there once the browser says it
 * waits. Chromium says it three seconds late, the sound going on over a still
 * picture (3150 ms, 25 Dec 2026): the jump is made at the last picture.
 * Returns what stops the watch.
 */
export function jumpWhatTheListDropped(
    hls: Hls,
    video: HTMLVideoElement
): () => void {
    const jump = (): void => {
        const { buffered, currentTime, paused, seeking } = video;
        const listed = hls.latestLevelDetails?.fragmentStart ?? 0;
        // Still in the list: hls.js loads what follows.
        if (paused || seeking || currentTime >= listed) return;
        for (let i = 0; i < buffered.length; i++) {
            if (buffered.end(i) - currentTime < LAST_PICTURES) continue;
            const next = buffered.start(i);
            if (next - currentTime > HOLE) video.currentTime = next;
            return;
        }
    };
    video.addEventListener('timeupdate', jump);
    // What is behind the hole may come once the picture stopped already.
    hls.on(Hls.Events.FRAG_BUFFERED, jump);
    return () => {
        video.removeEventListener('timeupdate', jump);
        hls.off(Hls.Events.FRAG_BUFFERED, jump);
    };
}
