import {
    classifyNativePlaybackStall,
    createPlaybackSourceMetadata,
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
    PlaybackSourceKind,
    resolvePlaybackUrlSourceKind,
} from '@iptvnator/playback/util';
import { type Channel, isLocalFilmUrl } from '@iptvnator/shared/interfaces';
import type { HtmlVideoMpegTsConfig } from '../html-video-player/html-video-mpegts';
import { emitChannelNotReopened } from '../html-video-player/html-video-player-diagnostics';
import { wasSourceRead } from '../html-video-player/html-video-read-sources';
import type { PlayerWantedSound } from '../html-video-player/html-video-wanted-sound';
import { segmentsEnd } from '../player-controls/controls-timeline';
import type { PlayerTimelineSegment } from '../player-controls/player-controls.model';
import type { AskPlaceBeforeRestart } from '../web-video-support/place-before-restart';
import { HtmlVideoPhone } from './html-video-phone';
import { PhoneFilmSounds } from './phone-film-sounds';
import { headersOf, PhoneFilms, wantsHeaders } from './phone-films';
import type {
    FilmHeaders,
    PhoneVideoFilm,
    PhoneVideoSession,
} from './phone-video.model';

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
    readonly controlsAdapter: { refresh(): void };
    playChannel(channel: Channel, at?: number): void;
}

/** The address a channel or a film is asked at. */
function addressOf(channel: Channel | undefined): string | null {
    return channel?.url ? channel.url + (channel.epgParams ?? '') : null;
}

/** One stream (`.ts`), a list of pieces (`.m3u8`), or a file; null: nothing. */
function kindOf(channel: Channel | undefined) {
    return channel?.url ? resolvePlaybackUrlSourceKind(channel.url) : null;
}

/** What its provider wants with each request; a downloaded film has none. */
function headersFor(channel: Channel | undefined): FilmHeaders {
    return isLocalFilmUrl(channel?.url) ? {} : headersOf(channel?.http);
}

/**
 * Android's player and what it takes (4.19, 4.24), as the HTML5 player has
 * it. Kept out of `html-video-player.component.ts` (its 400 lines of
 * `max-lines`).
 */
export class HtmlVideoPhoneFilms {
    readonly films: PhoneFilms;
    /** Of a film the page plays itself, read for it by the app. */
    readonly sounds: PhoneFilmSounds;
    private readonly phone: HtmlVideoPhone;

    constructor(
        config: HtmlVideoMpegTsConfig,
        private readonly player: PhoneFilmsPlayer,
        private readonly wanted: PlayerWantedSound | null,
        /** Its tracks go to our menus, before anything is asked of Android. */
        private readonly bind: (session: PhoneVideoSession) => void
    ) {
        this.phone = new HtmlVideoPhone(config);
        this.films = new PhoneFilms({
            phone: this.phone,
            video: config.video,
            film: () => this.reachable(),
            headers: () => headersFor(player.channel),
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
        this.sounds = new PhoneFilmSounds({
            video: config.video,
            audioCodec: () => player.audioCodec(),
            wanted: () => this.wanted?.sound() ?? null,
            startsAt: (seconds) => this.films.opens(seconds),
            play: config.play,
            changed: () => player.controlsAdapter.refresh(),
            countsFirst: (patience) => this.films.countsFirst(patience),
            playElsewhere: () => this.films.playWhole('languages'),
            anotherVersion: () => config.anotherVersion?.() ?? false,
            silent: (seconds) => {
                const url = addressOf(player.channel) ?? '';
                config.emitPlaybackIssue(
                    classifyNativePlaybackStall(
                        createPlaybackSourceMetadata({
                            url,
                            player: InlinePlaybackPlayer.Html5,
                        }),
                        seconds,
                        wasSourceRead(player.channel?.url)
                    )
                );
            },
        });
    }

    /** True: Android has the film, and the page is to load nothing. */
    start(url: string): boolean {
        if (!this.films.takes()) return false;
        const at = this.films.startTime();
        const language = this.wanted?.languages?.audio() ?? '';
        const handedOver = this.films.changedHands();
        const length = this.length();
        const { channel } = this.player;
        const kind = kindOf(channel);
        const headers = headersFor(channel);
        const film: PhoneVideoFilm = {
            ...{ url, at, length, language },
            ...(wantsHeaders(headers) && { headers }),
            ...(kind === PlaybackSourceKind.Hls && { list: true }),
            ...(kind === PlaybackSourceKind.Dash && {
                dash: true,
                keys: channel?.drm?.clearKeys,
            }),
        };
        this.phone.start(film, this.bind, handedOver);
        return true;
    }

    /** What is open, where Android's player may have it; null: the page's. */
    private reachable(): string | null {
        const { channel } = this.player;
        const kind = kindOf(channel);
        const isDash = kind === PlaybackSourceKind.Dash;
        // Protected by another than ClearKey: the page says by which (4.23).
        if (isDash && channel?.drm?.supported === false) return null;
        // A channel in pieces is the page's, unless it cannot ask for it (4.22):
        // in DASH, it only knows once it tried (`neverAnswered`).
        const isPages =
            this.player.isLive() &&
            kind !== PlaybackSourceKind.MpegTs &&
            !isDash &&
            !wantsHeaders(headersFor(channel));
        return isPages ? null : addressOf(channel);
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
        this.sounds.reset();
        this.phone.stop();
    }

    /** The player goes: no answer about a place opens anything any more. */
    destroy(): void {
        this.films.opens();
        this.stop();
    }
}
