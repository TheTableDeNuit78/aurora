import { signal } from '@angular/core';
import {
    clearNativeVideoSources,
    resolveNativeSourceMimeType,
    setNativeVideoSource,
} from '../web-video-support/web-video-native-source.util';
import {
    type FilmPicture,
    drawFilmPicture,
    dropFilmPicture,
} from './film-picture';

/** Past this, the picture of another moment goes: the time alone is true. */
export const LOCAL_FRAME_LATE_MS = 1500;
/** The film is closed this long after the pointer left the bar. */
export const LOCAL_FRAMES_REST_MS = 10_000;

/**
 * Idea 36, a film on this PC's disk: any moment of it. A second video, muted
 * and never on the page, reads the same file and goes to the hovered second.
 * Nothing is prepared, written or asked of the provider.
 */
export class LocalFilmFrames {
    readonly picture = signal<FilmPicture | null>(null);

    private video: HTMLVideoElement | null = null;
    private url = '';
    /** A file it could not read: not tried again. */
    private refused = '';
    /** The second under the pointer; null once it left. */
    private wanted: number | null = null;
    /** The second the video is going to; null when it goes nowhere. */
    private asked: number | null = null;
    /** Its first frame is there to draw. */
    private framed = false;
    /** It is where it was sent, and that first frame is not. */
    private frameless = false;
    /** It is long to get there: another second is asked for at once. */
    private late = false;
    private lateTimer: ReturnType<typeof setTimeout> | null = null;
    private restTimer: ReturnType<typeof setTimeout> | null = null;

    /**
     * The next second is asked for once the last one has come: a pointer that
     * moves without end would otherwise never let one arrive.
     */
    show(url: string, seconds: number): void {
        this.stopResting();
        if (url === this.refused) {
            return;
        }
        if (url !== this.url) {
            this.close();
            this.open(url);
        }
        const wanted = Math.floor(seconds);
        if (wanted === this.wanted) {
            return;
        }
        this.wanted = wanted;
        if (this.asked === null || this.late) {
            this.ask();
        }
    }

    /** The pointer left the bar. */
    rest(): void {
        if (!this.video || this.restTimer !== null) {
            return;
        }
        this.wanted = null;
        this.setPicture(null);
        this.restTimer = setTimeout(() => this.close(), LOCAL_FRAMES_REST_MS);
    }

    close(): void {
        this.stopResting();
        this.stopWaiting();
        this.wanted = null;
        this.asked = null;
        this.url = '';
        this.setPicture(null);
        const video = this.video;
        this.video = null;
        if (video) {
            clearNativeVideoSources(video);
            video.load();
        }
    }

    private open(url: string): void {
        const video = document.createElement('video');
        video.muted = true;
        video.preload = 'auto';
        // Its events after `close` are those of a film that is not here.
        const heard = (listen: () => void) => () => {
            if (video === this.video) {
                listen();
            }
        };
        video.addEventListener(
            'loadedmetadata',
            heard(() => this.ask())
        );
        video.addEventListener(
            'seeked',
            heard(() => this.arrived(video))
        );
        // A `<source>` that fails says it itself, and does not bubble.
        video.addEventListener(
            'error',
            heard(() => this.refuse()),
            true
        );
        this.frameless = false;
        this.framed = typeof video.requestVideoFrameCallback !== 'function';
        if (!this.framed) {
            video.requestVideoFrameCallback(heard(() => this.drawable(video)));
        }
        this.url = url;
        this.video = video;
        setNativeVideoSource(video, url, resolveNativeSourceMimeType(url));
        video.load();
    }

    private ask(): void {
        const video = this.video;
        if (!video || this.wanted === null) {
            return;
        }
        this.stopWaiting();
        this.lateTimer = setTimeout(() => {
            // The first frame never said it was there: drawn as it is.
            if (this.frameless) {
                this.drawable(video);
                return;
            }
            this.late = true;
            this.setPicture(null);
            // The pointer went on meanwhile: that picture is no longer its.
            if (this.asked !== null && this.asked !== this.wanted) {
                this.ask();
            }
        }, LOCAL_FRAME_LATE_MS);
        // Before its length is known the video goes nowhere: `loadedmetadata`.
        if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
            return;
        }
        this.asked = this.wanted;
        video.currentTime = this.asked;
    }

    private drawable(video: HTMLVideoElement): void {
        this.framed = true;
        if (this.frameless) {
            this.frameless = false;
            this.arrived(video);
        }
    }

    private arrived(video: HTMLVideoElement): void {
        // The end of a seek another one replaced: its own is still to come.
        if (video.seeking) {
            return;
        }
        // Chromium can say it is there before its first frame can be drawn:
        // the picture was an empty square, black as long as the pointer stayed.
        if (!this.framed) {
            this.frameless = true;
            return;
        }
        const asked = this.asked;
        this.stopWaiting();
        this.asked = null;
        if (this.wanted === null) {
            return;
        }
        this.setPicture(
            drawFilmPicture(video, Math.min(2, window.devicePixelRatio || 1))
        );
        if (asked !== this.wanted) {
            this.ask();
        }
    }

    private refuse(): void {
        this.refused = this.url;
        this.close();
    }

    private setPicture(picture: FilmPicture | null): void {
        const before = this.picture();
        this.picture.set(picture);
        if (before) {
            dropFilmPicture(before);
        }
    }

    private stopWaiting(): void {
        this.late = false;
        if (this.lateTimer !== null) {
            clearTimeout(this.lateTimer);
            this.lateTimer = null;
        }
    }

    private stopResting(): void {
        if (this.restTimer !== null) {
            clearTimeout(this.restTimer);
            this.restTimer = null;
        }
    }
}
