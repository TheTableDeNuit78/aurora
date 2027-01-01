import { phoneApp } from '@iptvnator/shared/interfaces';
import { loadElement } from '../html-video-player/html-video-audio-relay-element';
import type { HtmlVideoMpegTsConfig } from '../html-video-player/html-video-mpegts';
import { clearNativeVideoSources } from '../web-video-support/web-video-native-source.util';
import { PhoneLiveRecovery } from './phone-live-recovery';
import { PhoneVideo } from './phone-video';
import {
    NO_TRACKS,
    type PhoneVideoFailure,
    type PhoneVideoFilm,
    type PhoneVideoReport,
    type PhoneVideoSession,
    type PhoneVideoTracks,
} from './phone-video.model';
import { PhoneVideoLines } from './phone-video-lines';
import { PhoneVideoWindow } from './phone-video-window';

/**
 * What the page itself still has of a film, before Android's player covers its
 * `load` and its `pause`. Without its address alone, Chromium plays on under
 * it: its provider counts two places, and both players ask Android for the
 * sound, which it takes back from the first (a film in pause at 0:00).
 */
function letGoOfFilm(video: HTMLVideoElement): void {
    // load() puts the rate back to its default.
    const { playbackRate } = video;
    // Asked in the click (`FilmAhead`), it still has its address.
    clearNativeVideoSources(video);
    loadElement(video);
    video.playbackRate = playbackRate;
}

/**
 * The HTML5 player's engine in the phone app: Android's own player (4.19),
 * which reads what Chromium cannot (DTS, TrueHD, AC-3), under the page's
 * `<video>` ({@link PhoneVideo}). One film at a time, as Android has it; a
 * channel comes back by itself ({@link PhoneLiveRecovery}).
 */
export class HtmlVideoPhone implements PhoneVideoSession {
    private film: PhoneVideo | null = null;
    private live: PhoneLiveRecovery | null = null;
    /** Its first sound's, then the one picked: a channel opens again with it. */
    private language = '';
    private readonly listeners = new Set<() => void>();
    private readonly view: PhoneVideoWindow;
    private readonly lines: PhoneVideoLines;

    constructor(private readonly config: HtmlVideoMpegTsConfig) {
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

    /** « Revenir au direct » on a channel; null: nothing here, or a film. */
    toPresent(): (() => void) | null {
        const { live } = this;
        return live && (() => live.toPresent());
    }

    /**
     * `beforeLoad` runs before anything is asked of Android. `handedOver`: the
     * page had it until now ({@link PhoneLiveRecovery.start}).
     */
    start(
        film: PhoneVideoFilm,
        beforeLoad: (session: PhoneVideoSession) => void,
        handedOver = false
    ): void {
        this.stop();
        const video = this.config.video();
        letGoOfFilm(video);
        const stopped = (why: PhoneVideoFailure | null) =>
            this.live?.stopped(why) ?? false;
        const playing = new PhoneVideo({
            video,
            tell: (order, details) =>
                phoneApp()?.tell('engine', order, details),
            tracksChanged: () =>
                this.listeners.forEach((listener) => listener()),
            ...(this.config.isLive() ? { stopped } : {}),
        });
        this.film = playing;
        window.addEventListener('aurora:app', this.onApp);
        this.lines.open();
        if (phoneApp()?.small === true) {
            // The next episode, in Android's small window: never the page there.
            this.setAlone(true);
            this.view.open();
        }
        this.language = film.language;
        beforeLoad(this);
        const open = () => {
            playing.open({ ...film, language: this.language });
            this.config.play();
        };
        if (!this.config.isLive()) return open();
        this.live = new PhoneLiveRecovery(this.config, film.url, {
            open,
            letGo: () => playing.letGo(),
        });
        this.live.start(handedOver);
    }

    /** The element is a plain one again. */
    stop(): void {
        window.removeEventListener('aurora:app', this.onApp);
        this.live?.stop();
        this.live = null;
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

    closedLongAgo(): boolean {
        return this.film?.closedLongAgo() ?? false;
    }

    tracks(): PhoneVideoTracks {
        return this.film?.tracks() ?? NO_TRACKS;
    }

    pick(kind: 'sound' | 'caption', id: number): void {
        if (kind === 'sound') {
            const { sounds } = this.tracks();
            const picked = sounds.find((sound) => sound.id === id);
            this.language = picked?.language ?? this.language;
        }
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
