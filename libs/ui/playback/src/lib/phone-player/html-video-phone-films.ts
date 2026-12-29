import {
    type PlaybackDiagnostic,
    PlaybackSourceKind,
    resolvePlaybackUrlSourceKind,
} from '@iptvnator/playback/util';
import type { Channel } from '@iptvnator/shared/interfaces';
import type { HtmlVideoMpegTsConfig } from '../html-video-player/html-video-mpegts';
import { emitChannelNotReopened } from '../html-video-player/html-video-player-diagnostics';
import { segmentsEnd } from '../player-controls/controls-timeline';
import type { PlayerTimelineSegment } from '../player-controls/player-controls.model';
import type { PlayerPreferredLanguages } from '../player-controls/preferred-language';
import type { AskPlaceBeforeRestart } from '../web-video-support/place-before-restart';
import { HtmlVideoPhone } from './html-video-phone';
import { PhoneFilms } from './phone-films';
import type { PhoneVideoSession } from './phone-video.model';

/** What is read of the HTML5 player, as it is. */
export interface PhoneFilmsPlayer {
    readonly channel: Channel | undefined;
    readonly startTime: () => number;
    readonly isLive: () => boolean;
    readonly audioCodec: () => string | null;
    readonly videoNalLengthSize: () => number | null;
    readonly knownDurationSeconds: () => number | null;
    readonly timelineSegments: () => readonly PlayerTimelineSegment[] | null;
    readonly askPlace: () => AskPlaceBeforeRestart | null;
    readonly playbackIssue: { emit(issue: PlaybackDiagnostic): void };
    playChannel(channel: Channel, at?: number): void;
}

/** The address a channel or a film is asked at. */
function addressOf(channel: Channel | undefined): string | null {
    return channel?.url ? channel.url + (channel.epgParams ?? '') : null;
}

/** A channel its provider gives as one stream (`.ts`), not as a list. */
function isOneStream(channel: Channel | undefined): boolean {
    const kind = channel?.url && resolvePlaybackUrlSourceKind(channel.url);
    return kind === PlaybackSourceKind.MpegTs;
}

/**
 * Android's player and what it takes (4.19, 4.24), as the HTML5 player has
 * it. Kept out of `html-video-player.component.ts` (its 400 lines of
 * `max-lines`).
 */
export class HtmlVideoPhoneFilms {
    readonly films: PhoneFilms;
    private readonly phone: HtmlVideoPhone;

    constructor(
        config: HtmlVideoMpegTsConfig,
        private readonly player: PhoneFilmsPlayer,
        private readonly languages: PlayerPreferredLanguages | null,
        /** Its tracks go to our menus, before anything is asked of Android. */
        private readonly bind: (session: PhoneVideoSession) => void
    ) {
        this.phone = new HtmlVideoPhone(config);
        this.films = new PhoneFilms({
            phone: this.phone,
            video: config.video,
            film: () =>
                player.isLive() && !isOneStream(player.channel)
                    ? null
                    : addressOf(player.channel),
            isLive: () => player.isLive(),
            audioCodec: () => player.audioCodec(),
            videoNalLengthSize: () => player.videoNalLengthSize(),
            startTime: () => player.startTime(),
            askPlace: () => player.askPlace(),
            play: (at) => {
                if (player.channel) player.playChannel(player.channel, at);
            },
            say: (issue) => player.playbackIssue.emit(issue),
        });
    }

    /** True: Android has the film, and the page is to load nothing. */
    start(url: string): boolean {
        if (!this.films.takes()) return false;
        const at = this.films.startTime();
        const language = this.languages?.audio() ?? '';
        const handedOver = this.films.changedHands();
        const length = this.length();
        this.phone.start({ url, at, length, language }, this.bind, handedOver);
        return true;
    }

    /** The programme's, watched again, or the one measured at a viewing before. */
    private length(): number {
        const { player } = this;
        if (player.isLive()) return 0;
        return (
            segmentsEnd(player.timelineSegments()) ||
            (player.knownDurationSeconds() ?? 0)
        );
    }

    /** The film Android has gave its connection back long ago. */
    closedLongAgo(): boolean {
        return this.phone.closedLongAgo();
    }

    /** A channel let go while the app was hidden, and that stays cut. */
    sayNotReopened(): void {
        emitChannelNotReopened(addressOf(this.player.channel) ?? '', (issue) =>
            this.player.playbackIssue.emit(issue)
        );
    }

    stop(): void {
        this.phone.stop();
    }

    /** The player goes: no answer about a place opens anything any more. */
    destroy(): void {
        this.films.opens();
        this.stop();
    }
}
