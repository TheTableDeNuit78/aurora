import type { PlaybackDiagnostic } from '@iptvnator/playback/util';

/** Heard on the `<video>` and above it; `preventDefault` holds the film. */
export const FILM_WANTED = 'filmwanted';

export interface FilmWanted {
    /** What was asked of the film. */
    readonly go: () => void;
    /** Written by its session: its place may be somebody else's by now. */
    closed?: PlaybackDiagnostic;
}

/**
 * 3R-LECTURE-APRES-PAUSE-PREND-LA-PLACE-F1: each « Lecture » and each jump of
 * the app's own buttons passes here. On the phone, a film whose connection
 * closed long ago in a pause asks for its rest as soon as it moves, before any
 * event says so: the account must be asked before the film is
 * (`WebPlayerCutRestart.wanted`). On the PC, Electron holds that request.
 */
export function wantFilm(video: HTMLVideoElement, go: () => void): void {
    const wanted = new CustomEvent<FilmWanted>(FILM_WANTED, {
        bubbles: true,
        cancelable: true,
        detail: { go },
    });
    if (video.dispatchEvent(wanted)) go();
}
