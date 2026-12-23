import { phoneApp } from '@iptvnator/shared/interfaces';
import type { HtmlVideoMpegTsConfig } from '../html-video-player/html-video-mpegts';
import { PhoneVideo } from './phone-video';
import {
    NO_TRACKS,
    type PhoneVideoFilm,
    type PhoneVideoReport,
    type PhoneVideoSession,
    type PhoneVideoTracks,
} from './phone-video.model';

/**
 * The HTML5 player's engine in the phone app: Android's own player (4.19),
 * which reads what Chromium cannot (DTS, TrueHD, AC-3), under the page's
 * `<video>` ({@link PhoneVideo}). One film at a time, as Android has it.
 */
export class HtmlVideoPhone implements PhoneVideoSession {
    private film: PhoneVideo | null = null;
    private readonly listeners = new Set<() => void>();

    constructor(
        private readonly config: Pick<HtmlVideoMpegTsConfig, 'video' | 'play'>
    ) {}

    /** The app says it has one; nothing says so in a browser. */
    isThere(): boolean {
        return phoneApp()?.player === true;
    }

    /** `beforeLoad` runs before anything is asked of Android. */
    start(
        film: PhoneVideoFilm,
        beforeLoad: (session: PhoneVideoSession) => void
    ): void {
        this.stop();
        const playing = new PhoneVideo({
            video: this.config.video(),
            tell: (order, details) =>
                phoneApp()?.tell('engine', order, details),
            tracksChanged: () =>
                this.listeners.forEach((listener) => listener()),
        });
        this.film = playing;
        window.addEventListener('aurora:app', this.onApp);
        beforeLoad(this);
        playing.open(film);
        this.config.play();
    }

    /** The element is a plain one again. */
    stop(): void {
        window.removeEventListener('aurora:app', this.onApp);
        const film = this.film;
        this.film = null;
        film?.remove();
    }

    tracks(): PhoneVideoTracks {
        return this.film?.tracks() ?? NO_TRACKS;
    }

    pick(kind: 'sound' | 'caption', id: number): void {
        this.film?.pick(kind, id);
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => void this.listeners.delete(listener);
    }

    private readonly onApp = (event: Event): void => {
        const { order, args } = (
            event as CustomEvent<{ order: string; args: unknown[] }>
        ).detail;
        if (order === 'engine') this.film?.hear(args[0] as PhoneVideoReport);
    };
}
