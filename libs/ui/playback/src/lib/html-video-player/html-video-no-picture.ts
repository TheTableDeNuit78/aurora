/**
 * C367 C — a film whose picture never comes.
 *
 * Hugo, 3 Dec 2026 at 14:18: « Si tu peux aussi convertir aussi l'image
 * comme il le fait, déjà pour le son ». Dragon Ball Z, episode 1, stayed
 * black at 0:00 for ever: Chromium picked the graphics card's decoder
 * (D3D11) for its H.264 Baseline picture, which takes the film and gives no
 * frame back, without an error. Without that decoder the picture came in
 * 3 s; with the relay's picture copied, it stayed black too.
 *
 * The watch reads the element from its metadata on: once the film has been
 * arriving for {@link NO_PICTURE_GRACE_MS} — 1 s of it buffered past the
 * current second, or its decoder taking more bytes — and not one frame was
 * decoded, the picture will not come, and the relay restarts the film at
 * the same second with its picture converted (`convertVideo`). No fixed
 * wait (Hugo, 7 Dec at 02:41: « si on peut être rapide, c'est bien aussi
 * »): a film there from its metadata on is restarted 1.75 s after it, not 4.
 * A working decoder gives its first frame within a few hundred ms of its
 * first bytes, so 1.5 s of film without one is no slow start. A film that
 * does not arrive is the network's, never the decoder's: it is never
 * converted; a stream without a picture (a radio) is never watched.
 */

import {
    classifyNativePlaybackIssue,
    createPlaybackSourceMetadata,
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import { elementPlace } from './html-video-audio-relay-element';

/** How often the watch reads the element. */
export const NO_PICTURE_POLL_MS = 250;

/** The film arriving this long without a frame: the decoder gives none. */
export const NO_PICTURE_GRACE_MS = 1500;

/** A film that has still not arrived by then is left to the network. */
export const NO_PICTURE_WATCH_MS = 30000;

/** Seconds of film past the current one that tell the film arrives. */
const FILM_ARRIVED_SECONDS = 1;

interface DecoderCounters {
    readonly webkitVideoDecodedByteCount?: number;
    readonly webkitDecodedFrameCount?: number;
}

/** Frames the element decoded; null when it cannot tell. */
function decodedFrames(video: HTMLVideoElement): number | null {
    if (typeof video.getVideoPlaybackQuality === 'function') {
        return video.getVideoPlaybackQuality().totalVideoFrames;
    }
    const count = (video as DecoderCounters).webkitDecodedFrameCount;
    return typeof count === 'number' ? count : null;
}

/** Bytes the picture's decoder took (Chromium's own counter). */
function decoderBytes(video: HTMLVideoElement): number {
    const bytes = (video as DecoderCounters).webkitVideoDecodedByteCount;
    return typeof bytes === 'number' ? bytes : 0;
}

/** Seconds of film the element holds past its current second. */
function bufferedAhead(video: HTMLVideoElement): number {
    const ranges = video.buffered;
    const time = video.currentTime;
    let ahead = 0;
    for (let i = 0; i < (ranges?.length ?? 0); i += 1) {
        const start = ranges.start(i);
        const end = ranges.end(i);
        if (start <= time + FILM_ARRIVED_SECONDS && end > time) {
            ahead = Math.max(ahead, end - Math.max(start, time));
        }
    }
    return ahead;
}

/** How many such films the session keeps, the oldest forgotten. */
export const NO_PICTURE_FILMS_KEPT = 40;

/**
 * The films seen without a picture this session: their next start goes to
 * the converting relay at once, without the watch's wait. In memory only:
 * the URL carries the account's password.
 */
const noPictureFilms: string[] = [];

export function rememberNoPictureFilm(url: string): void {
    const known = noPictureFilms.indexOf(url);
    if (known >= 0) noPictureFilms.splice(known, 1);
    noPictureFilms.push(url);
    if (noPictureFilms.length > NO_PICTURE_FILMS_KEPT) noPictureFilms.shift();
}

export function isNoPictureFilm(url: string): boolean {
    return noPictureFilms.includes(url);
}

/** The tests empty the session's memory after each of theirs. */
export function forgetNoPictureFilms(): void {
    noPictureFilms.length = 0;
}

/**
 * No converted picture either (no ffmpeg, or it failed): today's notice of
 * a stream the browser could not decode (MEDIA_ERR_DECODE) — what happened,
 * where the film used to stay black at 0:00 without a word.
 */
export function noPictureNotice(url: string | undefined): PlaybackDiagnostic {
    return classifyNativePlaybackIssue(
        { code: 3 },
        createPlaybackSourceMetadata({
            url: url ?? '',
            player: InlinePlaybackPlayer.Html5,
        })
    );
}

/**
 * The relay's place to restart a film at: its second, and its length.
 * Relayed, the element's 0 is the relay's start second; played as it is,
 * the session may not have put it at its resume point yet.
 */
export function noPictureRestart(
    video: HTMLVideoElement,
    relayed: { offsetSeconds: number; durationSeconds: number } | null,
    resumeAt: number
): { start: number; durationSeconds: number } {
    const place = elementPlace(video);
    return relayed
        ? {
              start: relayed.offsetSeconds + place.start,
              durationSeconds: relayed.durationSeconds,
          }
        : { ...place, start: Math.max(place.start, resumeAt || 0) };
}

/** Watches one load of the element for a picture that never comes. */
export class HtmlVideoNoPicture {
    private timer: ReturnType<typeof setTimeout> | null = null;
    private elapsedMs = 0;
    private arrivingSinceMs: number | null = null;
    private bytes = 0;

    constructor(
        private readonly video: HTMLVideoElement,
        private readonly onNoPicture: () => void
    ) {}

    /** At the metadata of a load: a picture announced, none decoded yet. */
    start(): void {
        this.stop();
        if (!(this.video.videoWidth > 0) || decodedFrames(this.video) !== 0)
            return;
        this.elapsedMs = 0;
        this.arrivingSinceMs = null;
        this.bytes = decoderBytes(this.video);
        this.next();
    }

    stop(): void {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
    }

    private next(): void {
        this.timer = setTimeout(() => this.check(), NO_PICTURE_POLL_MS);
    }

    private check(): void {
        this.timer = null;
        const video = this.video;
        // A frame came, or the element let go of the film (another load).
        if (!(video.videoWidth > 0) || decodedFrames(video) !== 0) return;
        this.elapsedMs += NO_PICTURE_POLL_MS;
        const bytes = decoderBytes(video);
        const arriving =
            bufferedAhead(video) >= FILM_ARRIVED_SECONDS || bytes > this.bytes;
        this.bytes = bytes;
        // Hidden, Chromium may stop decoding the picture of a playing film.
        if (!arriving || document.visibilityState === 'hidden') {
            this.arrivingSinceMs = null;
        } else {
            this.arrivingSinceMs ??= this.elapsedMs;
        }
        if (
            this.arrivingSinceMs !== null &&
            this.elapsedMs - this.arrivingSinceMs >= NO_PICTURE_GRACE_MS
        ) {
            this.onNoPicture();
            return;
        }
        if (this.elapsedMs < NO_PICTURE_WATCH_MS) this.next();
    }
}
