import { hostedAudioRelayBridge } from '@iptvnator/services';
import type { Channel } from '@iptvnator/shared/interfaces';
import type { PlayerTimelineSegment } from '../player-controls';
import { segmentsEnd } from '../player-controls/controls-timeline';
import type { HtmlVideoAudioRelay } from './html-video-audio-relay';
import { readAudioRelayBridge } from './html-video-audio-relay-bridge';
import {
    forgetSoundlessFilm,
    isSoundlessFilm,
} from './html-video-audio-relay-sound';
import type { HtmlVideoAudioRelayConfig } from './html-video-audio-relay.types';
import type { HtmlVideoMpegTs } from './html-video-mpegts';
import type { HtmlVideoControlsSource } from './html-video-player-controls.bridge';
import { filmForRelay, type relaySourceReach } from './html-video-relay-source';

/** What {@link FileSound} reads of the player: what plays, and from where. */
export type FileSoundPlayer = Parameters<typeof filmForRelay>[3] & {
    readonly channel: Channel;
    readonly isLive: () => boolean;
    /** Where it starts, in seconds. */
    readonly startTime: () => number;
    readonly timelineSegments: () => readonly PlayerTimelineSegment[] | null;
};

/** What reads a file, one at a time. */
export interface FileSoundEngines {
    readonly mpegTs: HtmlVideoMpegTs;
    readonly relay: () => HtmlVideoAudioRelay;
    readonly reach: ReturnType<typeof relaySourceReach>;
    /** The controls follow what reads it. */
    readonly bind: (source: HtmlVideoControlsSource) => void;
}

/** The films' relay: this PC's, or the phone's through its server (C329 a). */
const filmRelayBridge = () =>
    readAudioRelayBridge() ?? hostedAudioRelayBridge();

/**
 * DEFAUT-REPLAY-SON-AC3-F7: a programme watched again, or a film, in a raw
 * `.ts` whose sound Chromium has no decoder for: mpegts.js plays its picture
 * alone. The films' relay reads it instead, not the channels': mpegts.js closes
 * a file's connection three minutes ahead, or in a long pause, and asks the
 * rest from a byte — the channels' relay knows none, and would start again.
 */
export class FileSound {
    /** What the films' relay is given to reach its films, and give these back. */
    readonly relayConfig: Partial<HtmlVideoAudioRelayConfig>;
    /** Where its relay was asked to start it; null: not sent there. */
    private sentAt: number | null = null;

    constructor(
        private readonly player: FileSoundPlayer,
        private readonly engines: FileSoundEngines
    ) {
        this.relayConfig = {
            bridge: filmRelayBridge,
            ...engines.reach,
            giveBack: (...back) => this.giveBack(...back),
        };
    }

    /** Another source, or none. */
    reset(): void {
        this.sentAt = null;
    }

    /** What mpegts.js reads starts, a file known to be mute by its relay. */
    start(url: string): void {
        if (!this.relay(url)) this.read(url);
    }

    /** True when its relay reads a file known to be mute; asked once. */
    relay(url: string): boolean {
        const { player, engines } = this;
        if (
            this.sentAt !== null ||
            player.isLive() ||
            !isSoundlessFilm(url) ||
            !filmRelayBridge()
        )
            return false;
        this.sentAt = Math.max(0, player.startTime() || 0);
        // One connection: the account may have one place.
        engines.mpegTs.stop();
        engines.bind({ kind: 'native' });
        const relay = engines.relay();
        relay.watch({
            ...filmForRelay(url, undefined, player.channel, player),
            knownDurationSeconds:
                segmentsEnd(player.timelineSegments()) ||
                player.knownDurationSeconds(),
            rawTs: true,
        });
        return relay.openBeforeLoad();
    }

    private read(url: string): void {
        const { mpegTs, bind } = this.engines;
        mpegTs.start(url, () => bind({ kind: 'mpegts' }));
    }

    /**
     * Its relay gave nothing, or broke at `second`. Chromium reads no raw
     * `.ts` by itself: mpegts.js does, mute as before. Past its start, it says
     * it was cut: mpegts.js could only start it again.
     */
    private giveBack(url: string, second: number, fromZero = false): boolean {
        if (this.sentAt === null) return false;
        if (second > (fromZero ? 0 : this.sentAt)) {
            this.engines.reach.onCut?.(url);
            return true;
        }
        forgetSoundlessFilm(url);
        this.engines.relay().reset();
        this.read(url);
        return true;
    }
}
