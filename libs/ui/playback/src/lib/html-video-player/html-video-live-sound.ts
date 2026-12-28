import type { Channel, StreamProbeHeaders } from '@iptvnator/shared/interfaces';
import { secondsPlayed } from '../web-video-support/hls-fatal-recovery';
import { AUDIO_RELAY_SILENCE_SECONDS } from './html-video-audio-relay';
import {
    type AudioRelayBridge,
    readAudioRelayBridge,
} from './html-video-audio-relay-bridge';
import { decodedPictureWithoutSound } from './html-video-audio-relay-sound';
import { relayHeaders } from './html-video-relay-source';

/**
 * DEFAUT-CHAINE-SON-AC3-F7: a channel whose sound Chromium has no decoder for
 * (AC-3, E-AC-3). It takes the track, then plays the picture alone, without an
 * error: the channel was mute, and nothing said why. This PC's ffmpeg reads the
 * channel in the page's place and gives it back, its picture untouched, its
 * sound in AAC.
 */

/** The sounds Chromium drops: waiting longer for them brings nothing. */
const DROPPED_SOUND = /^[ae]c-3$/;
const DROPPED_SOUND_SECONDS = 0.5;
/** DVB's descriptors of such a track (EN 300 468): AC-3, E-AC-3, DTS. */
const DVB_DROPPED_SOUNDS = [0x6a, 0x7a, 0x7b];
const REGISTRATION = 0x05;
const REGISTERED_DROPPED_SOUNDS = ['AC-3', 'EAC3'];

/** What mpegts.js tells of the sound of the channel it reads. */
export interface ToldSound {
    /** Its media info: never told of a channel without a sound it knows. */
    info?: { readonly hasAudio?: boolean; readonly audioCodec?: string };
    /** A private track of it {@link isDroppedSound}. */
    leftOut?: boolean;
}

/**
 * True when a private track's descriptors name a sound Chromium drops: how
 * European broadcasts carry it. mpegts.js leaves that track out without a
 * word, as if the channel had no sound.
 */
export function isDroppedSound(descriptors: Uint8Array): boolean {
    for (
        let at = 0;
        at + 1 < descriptors.length;
        at += 2 + descriptors[at + 1]
    ) {
        if (DVB_DROPPED_SOUNDS.includes(descriptors[at])) return true;
        const name = String.fromCharCode(
            ...descriptors.subarray(at + 2, at + 6)
        );
        if (
            descriptors[at] === REGISTRATION &&
            REGISTERED_DROPPED_SOUNDS.includes(name)
        )
            return true;
    }
    return false;
}

/** After how much picture a sound not heard is one the browser drops. */
function patience({ info, leftOut }: ToldSound): number {
    if (info?.hasAudio && !DROPPED_SOUND.test(info.audioCodec ?? ''))
        return AUDIO_RELAY_SILENCE_SECONDS;
    // Without a sound at all, a channel is as its provider sends it.
    return info?.hasAudio || leftOut ? DROPPED_SOUND_SECONDS : Infinity;
}

/**
 * Calls `dropped`, once, when the picture plays and not a byte of the sound
 * the channel has was decoded: a sound that plays is decoded before the first
 * second of picture. Gives back what stops watching.
 */
export function watchDroppedSound(
    video: HTMLVideoElement,
    told: ToldSound,
    dropped: () => void
): () => void {
    const stop = () => video.removeEventListener('timeupdate', moved);
    const moved = () => {
        if (secondsPlayed(video) < patience(told)) return;
        stop();
        if (decodedPictureWithoutSound(video)) dropped();
    };
    video.addEventListener('timeupdate', moved);
    return stop;
}

/** The relay of the channel being played: one at a time. */
export class LiveSoundRelay {
    /** Where the channel is read; null: at its own address. */
    address: string | null = null;
    private token: string | null = null;
    /** Moves at each opening and closing: a late answer sees it is late. */
    private turn = 0;
    /** The channel's media came by it. */
    private proven = false;
    /** The engines in a row it gave nothing. */
    private failures = 0;
    private gaveNothing = false;

    constructor(
        private readonly bridge: () => AudioRelayBridge | null,
        private readonly headers: () => StreamProbeHeaders
    ) {}

    /** False in a browser: only the PC's window reaches the relay so. */
    get available(): boolean {
        return !this.gaveNothing && this.reachable;
    }

    /** The same, whatever it gave of this channel before. */
    get reachable(): boolean {
        return this.bridge() !== null;
    }

    /**
     * Connects nobody: ffmpeg starts when its address is read. `convertVideo`:
     * a channel in MPEG-2, its picture converted as well.
     */
    async open(url: string, convertVideo = false): Promise<boolean> {
        this.close();
        const { turn } = this;
        const opened = await this.bridge()
            ?.openAudioRelay({
                ...this.headers(),
                url,
                live: true,
                ...(convertVideo ? { convertVideo } : {}),
            })
            .catch(() => null);
        if (!opened?.ok) return false;
        if (turn !== this.turn) {
            this.release(opened.token);
            return false;
        }
        this.token = opened.token;
        this.address = opened.url;
        return true;
    }

    /** The channel's media came. */
    prove(): void {
        this.proven = this.address !== null;
        this.failures = 0;
    }

    /**
     * An engine got none of the channel's media. True when the channel is to
     * be read at its own address again: ffmpeg tells no reason, the provider's
     * own answer does. The relay is asked once more for a channel that was
     * playing (`shown`): the place it just gave back may still be refused for
     * a moment. One that gave the channel before may give it again, once the
     * channel plays: only the line may have been down.
     */
    fails(shown: boolean): boolean {
        if (!this.address) return false;
        this.failures += 1;
        if (shown && this.failures < 2) return false;
        const { proven } = this;
        this.close();
        this.gaveNothing = !proven;
        return true;
    }

    /** Another channel, or none. */
    close(): void {
        this.turn += 1;
        const { token } = this;
        this.token = null;
        this.address = null;
        this.proven = false;
        this.failures = 0;
        this.gaveNothing = false;
        if (token) this.release(token);
    }

    private release(token: string): void {
        void this.bridge()
            ?.closeAudioRelay(token)
            .catch(() => undefined);
    }
}

/** The relay of the channel an HTML5 player shows, with its headers. */
export function liveSoundOf(channel: () => Channel): LiveSoundRelay {
    return new LiveSoundRelay(readAudioRelayBridge, () =>
        relayHeaders(channel())
    );
}
