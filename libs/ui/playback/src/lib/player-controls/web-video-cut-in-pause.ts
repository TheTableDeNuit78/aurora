/** `MediaError.MEDIA_ERR_NETWORK`: the film's connection was cut. */
const NETWORK_FAILURE = 2;

/**
 * 3R-FILM-COUPE-EN-PAUSE-SANS-PANNEAU-F1: a film cut while he had it paused is
 * still a paused film. Taken for a failed one, its « Lecture » button was off,
 * and leaving its page closed it. Pressed, that button asks for the film again
 * (`WebPlayerCutRestart.resumed`).
 */
export function isCutInPause(video: HTMLVideoElement): boolean {
    return video.paused && video.error?.code === NETWORK_FAILURE;
}
