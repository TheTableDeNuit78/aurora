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
import { PhoneVideoLines } from './phone-video-lines';
import { PhoneVideoWindow } from './phone-video-window';

/**
 * The HTML5 player's engine in the phone app: Android's own player (4.19),
 * which reads what Chromium cannot (DTS, TrueHD, AC-3), under the page's
 * `<video>` ({@link PhoneVideo}). One film at a time, as Android has it.
 */
export class HtmlVideoPhone implements PhoneVideoSession {
    private film: PhoneVideo | null = null;
    private readonly listeners = new Set<() => void>();
    private readonly view: PhoneVideoWindow;
    private readonly lines: PhoneVideoLines;

    constructor(
        private readonly config: Pick<HtmlVideoMpegTsConfig, 'video' | 'play'>
    ) {
        this.view = new PhoneVideoWindow(config.video);
        this.lines = new PhoneVideoLines(config.video);
    }

    /**
     * The app says it has one, and the page can be seen through here; nothing
     * says so in a browser.
     */
    isThere(): boolean {
        return phoneApp()?.player === true && this.view.canOpen();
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
        this.lines.open();
        if (phoneApp()?.small === true) {
            // The next episode, in Android's small window: never the page there.
            this.setAlone(true);
            this.view.open();
        }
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
        this.lines.close();
        this.view.close();
    }

    /** A film is open here, failed or not. */
    plays(): boolean {
        return this.film !== null;
    }

    /** Android could not open it: the page's own player may. */
    refused(): boolean {
        return this.film?.refused() ?? false;
    }

    tracks(): PhoneVideoTracks {
        return this.film?.tracks() ?? NO_TRACKS;
    }

    pick(kind: 'sound' | 'caption', id: number): void {
        this.film?.pick(kind, id);
    }

    setLines(delay: number, dialogueOnly: boolean): void {
        this.film?.setDelay(delay);
        this.lines.change(dialogueOnly);
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => void this.listeners.delete(listener);
    }

    private readonly onApp = (event: Event): void => {
        const { order, args } = (
            event as CustomEvent<{ order: string; args: unknown[] }>
        ).detail;
        if (order === 'smallWindow') this.setAlone(args[0] === true);
        if (order !== 'engine') return;
        this.film?.hear(args[0] as PhoneVideoReport);
        this.lines.say(this.film?.lines() ?? [], this.film?.pictures() ?? []);
        // Until then the box keeps its black; a film without picture, all along.
        if (this.config.video().videoWidth > 0) this.view.open();
    };

    private setAlone(alone: boolean): void {
        this.view.setAlone(alone);
        this.lines.setAlone(alone);
    }
}
