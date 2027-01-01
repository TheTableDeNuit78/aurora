import { isLocalFilmUrl } from '@iptvnator/shared/interfaces';
import {
    HEARD_FROM_ANDROID,
    PLAYED_BY_ANDROID,
} from '../phone-player/phone-video.model';
import { SilentStream } from '../web-video-support/silent-stream';
import { wasSourceRead } from './html-video-read-sources';

export interface HtmlVideoOpeningWatchConfig {
    readonly video: HTMLVideoElement;
    /** The film's own address. */
    readonly filmUrl: () => string;
    /** A film or an episode, attached, none of whose pictures came yet. */
    readonly opens: () => boolean;
    /** Another copy may follow it: left sooner. */
    readonly anotherVersion: () => boolean;
    /** Nothing came for `seconds`; `readBefore`: before this opening. */
    readonly silent: (seconds: number, readBefore: boolean) => void;
}

/**
 * BASCULE-AUTO-4 (Hugo, 31 Dec 2026): a server that takes a film's request,
 * then sends nothing, was never a failure. Chromium waits for ever, and so do
 * the sound relay and mpegts.js: the wheel turned without end, and no other
 * copy was tried. Watched from its `loadstart` to its first picture, as a
 * channel is ({@link SilentStream}); each `progress` is a sign of life,
 * whatever reads.
 */
export class HtmlVideoOpeningWatch {
    private watch: SilentStream | null = null;
    /** The times bytes came since that `loadstart`. */
    private arrivals = 0;

    constructor(private readonly config: HtmlVideoOpeningWatchConfig) {}

    started(): void {
        this.stop();
        if (!this.opens()) return;
        const readBefore = wasSourceRead(this.config.filmUrl());
        this.arrivals = 0;
        const watch = new SilentStream({
            video: this.config.video,
            received: () => this.arrivals,
            soon: this.config.anotherVersion,
            silent: () => {
                if (this.isAndroidsToSay()) return;
                this.stop();
                if (!this.opens()) return;
                this.config.silent(watch.quietMs / 1_000, readBefore);
            },
        });
        this.watch = watch;
    }

    received(): void {
        this.arrivals += 1;
    }

    stop(): void {
        this.watch?.stop();
        this.watch = null;
    }

    /**
     * Android's player gives up by itself after 30 s (`PhonePlayer`): left
     * sooner for another copy alone, and never with an app from before, which
     * says nothing of what comes — its provider may only be slow.
     */
    private isAndroidsToSay(): boolean {
        const { video, anotherVersion } = this.config;
        if (!PLAYED_BY_ANDROID.has(video)) return false;
        return !HEARD_FROM_ANDROID.has(video) || !anotherVersion();
    }

    /** Not a film of this PC, which waits for its own download. */
    private opens(): boolean {
        const { video, filmUrl, opens } = this.config;
        return opens() && !video.error && !isLocalFilmUrl(filmUrl());
    }
}
