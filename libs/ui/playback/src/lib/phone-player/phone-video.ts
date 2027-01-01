import { AURORA_PLAYING_STOPPED_MS } from '@iptvnator/shared/interfaces';
import {
    HEARD_FROM_ANDROID,
    NEEDED_BY_ANDROID,
    NO_TRACKS,
    PLAYED_BY_ANDROID,
    type PhoneVideoConfig,
    type PhoneVideoFailure,
    type PhoneVideoFilm,
    type PhoneVideoOrder,
    type PhoneVideoReport,
    type PhoneVideoTracks,
    timeRanges,
} from './phone-video.model';
import { PhoneVideoClock } from './phone-video-clock';
import { PhoneVideoPlays } from './phone-video-plays';
import * as fromReport from './phone-video-read';
import type { SubtitleCuePicture } from '../web-video-support/web-video-subtitle-pictures';

/**
 * APK-MOBILE.md, 4.19: a film Android plays, under the page's own `<video>`.
 *
 * Our controls, the resume point, the next episode, the small player, the
 * locked screen and Android's small window all speak to the `<video>`. So the
 * element keeps its face: on this one element, what they read and write is
 * answered by Android's player, and its events leave as a browser's would.
 * {@link PhoneVideo.remove} gives the real ones back.
 *
 * Page to app: an order each time, numbered. App to page: a whole
 * {@link PhoneVideoReport} after each order and at each change. Nothing hangs
 * on one of them being heard: the next one says everything again.
 */

/** `MediaError.MEDIA_ERR_NETWORK`: its connection was cut. */
const CUT = 2;

/** The resume point, asked for again by the page: the film was opened there. */
const SAME_PLACE_SECONDS = 0.5;

/** One player in the app, several elements in the page: a number is one film. */
let films = 0;

export class PhoneVideo {
    /** 0: no film. */
    private film = 0;
    private order = 0;
    private url = '';
    /** Its length as the page knows it (`PhoneVideoFilm.length`). */
    private known = 0;
    private report: PhoneVideoReport | null = null;
    /** Its length and its picture are known (`loadedmetadata`). */
    private read = false;
    private paused = true;
    private seeking = false;
    private error: PhoneVideoFailure | null = null;
    /**
     * A channel without a connection any more, that whoever opened it opens
     * again: until then nothing of Android's is heard, and the page only waits.
     */
    private cut = false;
    /** Of the film's own subtitles, in seconds: later, or sooner below 0. */
    private delay = 0;
    private readonly clock = new PhoneVideoClock(() => this.say('timeupdate'));
    /** What the page was told of this film, for each event to leave once. */
    private readonly told = new Map<string, unknown>();
    private readonly plays = new PhoneVideoPlays();
    private readonly face: PropertyDescriptorMap;

    constructor(private readonly config: PhoneVideoConfig) {
        this.face = {
            // As behind mpegts.js: a channel's engine says its own failures,
            // and the session is not to read them here (`readsItself`).
            currentSrc: {
                get: () =>
                    this.config.stopped && this.url
                        ? `blob:${this.film}`
                        : this.url,
            },
            currentTime: {
                get: () => this.clock.now(),
                set: (seconds: number) => this.seek(seconds),
            },
            duration: { get: () => this.duration() },
            paused: { get: () => this.paused },
            ended: { get: () => this.ended() },
            seeking: { get: () => this.seeking },
            error: { get: () => this.error },
            readyState: { get: () => this.readyState() },
            networkState: {
                get: () =>
                    fromReport.networkStateOf(
                        this.film,
                        !!this.error,
                        this.opened()
                    ),
            },
            videoWidth: { get: () => this.opened()?.width ?? 0 },
            videoHeight: { get: () => this.opened()?.height ?? 0 },
            buffered: { get: () => fromReport.bufferedOf(this.opened()) },
            played: { get: () => this.played() },
            seekable: {
                get: () => fromReport.seekableOf(this.opened(), this.known),
            },
            play: { value: () => this.play() },
            pause: { value: () => this.pause() },
            // Its source taken away, as `clearNativeVideoSources` does.
            load: { value: () => this.empty() },
            // No frame of it goes through the page (`observe-seen-picture.ts`).
            requestVideoFrameCallback: { value: undefined },
        };
        const { video } = config;
        PLAYED_BY_ANDROID.add(video);
        NEEDED_BY_ANDROID.set(video, () =>
            fromReport.neededOf(this.opened(), !!config.stopped)
        );
        for (const [name, descriptor] of Object.entries(this.face)) {
            Object.defineProperty(video, name, {
                ...descriptor,
                configurable: true,
            });
        }
        // Both stay the element's own: they are kept from one film to the next.
        video.addEventListener('volumechange', this.tellVolume);
        video.addEventListener('ratechange', this.tellSpeed);
    }

    /** Not playing yet: `play()` follows, as after any `load()`. */
    open(film: PhoneVideoFilm): void {
        const { url, at, length, language, headers, list, dash, keys } = film;
        this.empty();
        this.film = films += 1;
        this.url = url;
        this.known = length;
        const speed = this.config.video.playbackRate;
        this.clock.changeSpeed(speed);
        this.clock.moveTo(Math.max(0, at));
        this.ask('open', {
            url,
            at: this.clock.now(),
            speed,
            volume: this.volume(),
            language,
            ...(headers && { headers }),
            ...(list && { list }),
            ...(dash && { dash }),
            ...(keys && { keys }),
            ...(this.config.stopped && { live: true }),
            delay: this.delay,
            // Hidden for longer, Android asks for nothing by itself.
            kept: AURORA_PLAYING_STOPPED_MS / 1000,
        });
        this.sayLater('loadstart');
    }

    hear(report: PhoneVideoReport): void {
        // Another film's, or written before our last order was carried out.
        if (report.film !== this.film || report.order !== this.order) return;
        // A film that failed is over: only another `open` changes that.
        if (this.error || this.cut) return;
        this.report = report;
        this.clock.moveTo(
            report.at,
            report.moving,
            report.duration ?? Infinity
        );
        if (report.state === 'failed') return this.fail(report);
        if (!this.sayArrivals(report)) return;
        if (report.state !== 'opening') this.sayWhatChanged(report);
    }

    /**
     * As a browser says each arrival, before there is anything to show: a film
     * that opens is left only once nothing comes (`HtmlVideoOpeningWatch`).
     */
    private sayArrivals({ heard }: PhoneVideoReport): boolean {
        if (heard === undefined) return true;
        HEARD_FROM_ANDROID.add(this.config.video);
        if (!heard || this.told.has('shown')) return true;
        return !this.isNew('heard', heard) || this.say('progress');
    }

    /** None before the film is read. */
    tracks(): PhoneVideoTracks {
        return this.opened() ?? NO_TRACKS;
    }

    /** The lines Android shows now of the subtitle picked. */
    lines(): readonly string[] {
        return this.opened()?.lines ?? [];
    }

    pictures(): readonly SubtitleCuePicture[] {
        return this.opened()?.pictures ?? [];
    }

    setDelay(seconds: number): void {
        if (seconds === this.delay) return;
        this.delay = seconds;
        this.ask('delay', { delay: seconds });
    }

    /** It failed with nothing shown, and not for its connection. */
    refused(): boolean {
        return (
            !!this.error && this.error.code !== CUT && !this.told.has('shown')
        );
    }

    /** Its place may be somebody else's by now (`HtmlVideoCutWatch`). */
    closedLongAgo(): boolean {
        return !this.error && this.opened()?.resting === true;
    }

    /** Its connection goes now, and its picture stays, until {@link open}. */
    letGo(): void {
        if (!this.film || this.cut) return;
        this.ask('close');
        this.cut = true;
        this.clock.moveTo(this.clock.now());
    }

    pick(kind: 'sound' | 'caption', id: number): void {
        if (this.opened() && !this.error) this.ask(kind, { id });
    }

    /** The element is a plain one again; nothing plays any more. */
    remove(): void {
        this.empty();
        const { video } = this.config;
        PLAYED_BY_ANDROID.delete(video);
        HEARD_FROM_ANDROID.delete(video);
        NEEDED_BY_ANDROID.delete(video);
        video.removeEventListener('volumechange', this.tellVolume);
        video.removeEventListener('ratechange', this.tellSpeed);
        for (const name of Object.keys(this.face)) {
            Reflect.deleteProperty(video, name);
        }
    }

    /**
     * In a browser's own order. What hears one may ask for something else (the
     * resume point is asked for at `loadedmetadata`): the rest is then said by
     * the report that answers it.
     */
    private sayWhatChanged(report: PhoneVideoReport): void {
        const { state, wanted, moving, width, height } = report;
        const ready = state === 'ready' || state === 'ended';
        this.read = true;
        const length = this.duration();
        if (this.isNew('duration', length) && !this.say('durationchange')) {
            return;
        }
        if (
            this.isNew('size', `${width}x${height}`) &&
            width > 0 &&
            !this.say('resize')
        ) {
            return;
        }
        if (this.isNew('opened', true) && !this.say('loadedmetadata')) return;
        const { sounds, captions, unheard, onProcessor } = report;
        const tracks = JSON.stringify([sounds, captions, unheard, onProcessor]);
        if (
            this.isNew('tracks', tracks) &&
            !this.goesOnAfter(this.config.tracksChanged)
        ) {
            return;
        }
        if (this.isNew('held', report.heldTo) && !this.say('progress')) return;
        if (ready && this.seeking) {
            this.seeking = false;
            if (!this.say('timeupdate') || !this.say('seeked')) return;
        }
        if (ready && this.isNew('shown', true) && !this.say('loadeddata')) {
            return;
        }
        if (this.isNew('ready', ready) && ready && !this.say('canplay')) return;
        if (state === 'ended') {
            if (this.isNew('ended', true)) this.sayEnded();
            return;
        }
        if (wanted === this.paused) {
            this.paused = !wanted;
            if (!wanted) this.plays.drop('AbortError');
            if (!this.say(wanted ? 'play' : 'pause')) return;
        }
        const waits = state === 'waiting' && !this.paused;
        if (this.isNew('waiting', waits) && waits && !this.say('waiting')) {
            return;
        }
        if (this.isNew('moving', moving) && moving) {
            this.plays.keep();
            this.say('playing');
        }
    }

    /** At its end a film is paused: Android too, or a jump back would play it. */
    private sayEnded(): void {
        if (this.isDealtWith(null)) return;
        const played = !this.paused;
        this.paused = true;
        this.plays.keep();
        if (played) this.ask('pause');
        if (!this.say('timeupdate')) return;
        if (played && !this.say('pause')) return;
        this.say('ended');
    }

    private fail({ error }: PhoneVideoReport): void {
        const why = error ?? { code: 4, message: '' };
        if (this.isDealtWith(why)) return;
        this.error = why;
        this.plays.drop('NotSupportedError');
        this.say('error');
    }

    private isDealtWith(why: PhoneVideoFailure | null): boolean {
        const { film } = this;
        // Before it is told: what it reads of the page is a channel that waits.
        this.cut = !!this.config.stopped;
        const dealt = this.config.stopped?.(why) ?? false;
        // Another one may have opened meanwhile, or none.
        if (this.film !== film) return true;
        this.cut = dealt;
        return dealt;
    }

    private play(): Promise<void> {
        if (!this.film || (this.error && this.error.code !== CUT)) {
            return Promise.reject(
                new DOMException('Nothing to play', 'NotSupportedError')
            );
        }
        if (this.clock.moves) return Promise.resolve();
        const played = this.plays.wait();
        if (this.error) {
            // Cut in his pause: wanted again, as Chromium says it. What hears
            // it asks for the place, then opens the film again
            // (`WebPlayerCutRestart.resumed`): nothing here can go on.
            if (this.paused) this.sayLater('play');
            this.paused = false;
            return played;
        }
        // From its beginning, even when its server lets it jump nowhere.
        if (this.ended()) this.jump(0);
        if (this.paused) {
            this.paused = false;
            this.ask('play');
            this.sayLater('play');
            if (this.readyState() < fromReport.HAVE_FUTURE_DATA) {
                this.sayLater('waiting');
            }
        }
        return played;
    }

    private pause(): void {
        if (this.paused) return;
        this.paused = true;
        this.clock.moveTo(this.clock.now());
        this.told.delete('moving');
        this.plays.drop('AbortError');
        this.ask('pause');
        this.sayLater('timeupdate');
        this.sayLater('pause');
    }

    private seek(seconds: number): void {
        if (!Number.isFinite(seconds)) {
            throw new TypeError('The place of a film is a finite number');
        }
        if (!this.film || this.error) return;
        const report = this.opened();
        // Its length not known yet: where it will start.
        if (!report) {
            const to = Math.max(0, seconds);
            this.clock.moveTo(to);
            this.ask('seek', { to });
            return;
        }
        // A channel, or a film its server lets jump nowhere: it stays.
        if (!report.seekable || report.duration === null) return;
        const to = Math.max(0, Math.min(seconds, report.duration));
        if (
            !this.told.has('shown') &&
            !this.seeking &&
            Math.abs(to - this.clock.now()) < SAME_PLACE_SECONDS
        ) {
            return;
        }
        this.jump(to);
    }

    private jump(to: number): void {
        this.seeking = true;
        this.clock.moveTo(to);
        ['ready', 'waiting', 'moving', 'ended'].forEach((name) =>
            this.told.delete(name)
        );
        this.ask('seek', { to });
        this.sayLater('seeking');
    }

    private empty(): void {
        if (!this.film) return;
        this.ask('close');
        this.film = 0;
        this.order = 0;
        this.url = '';
        this.report = null;
        this.read = false;
        this.paused = true;
        this.seeking = false;
        this.error = null;
        this.cut = false;
        this.told.clear();
        this.clock.restart();
        this.plays.drop('AbortError');
        this.say('emptied');
    }

    private readonly tellVolume = (): void =>
        this.ask('volume', { volume: this.volume() });

    private readonly tellSpeed = (): void => {
        const speed = this.config.video.playbackRate;
        this.clock.changeSpeed(speed);
        this.ask('speed', { speed });
    };

    private volume(): number {
        const { muted, volume } = this.config.video;
        return muted ? 0 : volume;
    }

    /** What was read of the film; null before it. */
    private opened(): PhoneVideoReport | null {
        return this.read ? this.report : null;
    }

    private duration(): number {
        return fromReport.durationOf(this.opened(), this.known);
    }

    private ended(): boolean {
        return this.report?.state === 'ended' && !this.seeking && !this.cut;
    }

    private readyState(): number {
        const shown = !this.seeking && this.told.has('shown');
        return fromReport.readyStateOf(this.opened(), shown, this.cut);
    }

    /** One range, from 0: only its length is read (`secondsPlayed`). */
    private played(): TimeRanges {
        const seconds = this.clock.played();
        return timeRanges(0, seconds > 0 ? seconds : null);
    }

    private ask(
        order: PhoneVideoOrder,
        details: Record<string, unknown> = {}
    ): void {
        if (!this.film) return;
        this.order += 1;
        this.config.tell(order, {
            ...details,
            film: this.film,
            order: this.order,
        });
    }

    private isNew(name: string, value: unknown): boolean {
        if (this.told.has(name) && this.told.get(name) === value) return false;
        this.told.set(name, value);
        return true;
    }

    /** False once what heard it asked for something else. */
    private say(type: string): boolean {
        return this.goesOnAfter(() =>
            this.config.video.dispatchEvent(new Event(type))
        );
    }

    private goesOnAfter(tell: () => void): boolean {
        const { film, order } = this;
        tell();
        return this.film === film && this.order === order;
    }

    /** What the page asked for itself is said after it, as in a browser. */
    private sayLater(type: string): void {
        const { film } = this;
        queueMicrotask(() => {
            if (this.film === film) this.say(type);
        });
    }
}
