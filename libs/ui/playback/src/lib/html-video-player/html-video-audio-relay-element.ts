import { setNativeVideoSource } from '../web-video-support/web-video-native-source.util';

/**
 * What the audio relay does to the <video> element: read where it stands,
 * give it the film back as it is, put the relay's stream on it. Moved out
 * of `html-video-audio-relay.ts` as they were (C367 C brought that file
 * past its 400 lines).
 */

/** The element's second, and the film's length it read (0: none). */
export function elementPlace(video: HTMLVideoElement): {
    start: number;
    durationSeconds: number;
} {
    const { currentTime, duration } = video;
    return {
        start: Number.isFinite(currentTime) ? currentTime : 0,
        durationSeconds:
            Number.isFinite(duration) && duration > 0 ? duration : 0,
    };
}

/** Where the relay's 0 is, for the controls and the progress; null: none. */
export function relayTimeline(
    active: { offsetSeconds: number; durationSeconds: number } | null
): { offsetSeconds: number; durationSeconds: number } | null {
    return active
        ? {
              offsetSeconds: active.offsetSeconds,
              durationSeconds: active.durationSeconds,
          }
        : null;
}

/**
 * The second a jump restarts the relay at: within the film, and at most 1 s
 * before its end — at the very end ffmpeg has nothing left to write.
 */
export function relaySeekTarget(
    seconds: number,
    durationSeconds: number
): number {
    const last =
        durationSeconds > 1 ? durationSeconds - 1 : Number.POSITIVE_INFINITY;
    return Math.max(0, Math.min(seconds, last));
}

/**
 * The relay's film length, in seconds: the first finite one above 0 of
 * the element's, the relay's probe's, then the one measured at a viewing
 * before (the saved position's) — the probe gives none when it was cut,
 * failed or read no length (3R-REPRISE-BANDEAU-ABSENT). 0: none known.
 */
export function relayLength(
    elementSeconds: number,
    probedSeconds: number | null | undefined,
    knownSeconds: number | null | undefined
): number {
    for (const seconds of [elementSeconds, probedSeconds, knownSeconds]) {
        if (
            typeof seconds === 'number' &&
            Number.isFinite(seconds) &&
            seconds > 0
        )
            return seconds;
    }
    return 0;
}

/**
 * The film back on the element as it is, at `position` once its metadata
 * is read — unless `isCurrent` says another film came meanwhile.
 */
export function restoreElementSource(
    video: HTMLVideoElement,
    source: { readonly url: string; readonly mimeType?: string },
    position: number,
    isCurrent: () => boolean
): void {
    const resume = () => {
        video.removeEventListener('loadedmetadata', resume);
        // The session, heard first, may have put it there already: a
        // second write would be a second jump to the same second.
        if (!isCurrent() || position <= 0 || video.currentTime === position)
            return;
        try {
            video.currentTime = position;
        } catch {
            // A source changing under the write keeps its own start.
        }
    };
    video.addEventListener('loadedmetadata', resume);
    setNativeVideoSource(video, source.url, source.mimeType);
    video.load();
}

/** The relay's stream on the element; `onFail`: its <source> failed. */
export function loadRelayStream(
    video: HTMLVideoElement,
    url: string,
    onFail: () => void
): void {
    // load() puts the rate back to its default.
    const rate = video.playbackRate;
    setNativeVideoSource(video, url, 'video/mp4');
    // A <source> that cannot load raises its error on itself, never on
    // the element, whose `error` stays null (measured in Electron 43.8.7
    // on 17 Nov 2026, `notes/mesures-hooks/sonde-son/sonde-502.cjs`):
    // listening on the element alone left the film black at 0:00.
    video.lastElementChild?.addEventListener('error', onFail, { once: true });
    video.load();
    video.playbackRate = rate;
}
