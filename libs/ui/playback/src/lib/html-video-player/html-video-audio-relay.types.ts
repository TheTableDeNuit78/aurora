import type { AudioRelayBridge } from './html-video-audio-relay-bridge';
import type { WantedSound } from './html-video-wanted-sound';

/**
 * The types of the audio relay (`html-video-audio-relay.ts`), kept apart
 * so its code stays under the 400 lines of `max-lines` (C416 A).
 */

export interface AudioRelaySourceRequest {
    /** The URL the element was given. */
    readonly url: string;
    readonly mimeType?: string;
    readonly userAgent?: string | null;
    readonly referer?: string | null;
    readonly origin?: string | null;
    /** The sound the provider announces (`eac3`…), when it says one. */
    readonly audioCodec?: string | null;
    /**
     * 3R-DBZ-NAL-3-OCTETS: the picture's NAL length size the provider's
     * scan states; 3 goes to the relay before the file loads, re-wrapped.
     */
    readonly videoNalLengthSize?: number | null;
    /**
     * The film's length measured at a viewing before (the saved position's):
     * the relay's last resort when neither the element nor the probe gives
     * one. Never sent to the main process.
     */
    readonly knownDurationSeconds?: number | null;
    /**
     * A raw `.ts`: ffmpeg reads its length at its end, so one without a
     * length can start nowhere but at its beginning. Never sent either.
     */
    readonly rawTs?: true;
}

export interface HtmlVideoAudioRelayConfig {
    readonly video: HTMLVideoElement;
    /** Resume point of the film being started. */
    readonly getStartTime: () => number;
    /** The relay took over, jumped or let go: the controls re-read. */
    readonly onChange: () => void;
    readonly play: () => void;
    readonly bridge?: () => AudioRelayBridge | null;
    readonly warn?: (...args: unknown[]) => void;
    /** 3R-ST-FILM-PREFERENCE: the film's subtitles follow « show subtitles ». */
    readonly showCaptions?: () => boolean;
    /** C367 C: the picture could not be converted: today's notice. */
    readonly onPictureFailed?: () => void;
    /**
     * C423 B: the sound wanted for the film — the line remembered for the
     * title, else the settings' language; null: none. Read on the phone only.
     */
    readonly wantedSound?: () => WantedSound | null;
    /**
     * 3R-SAUT-BLOQUE-RELAIS-F4: asked when the relay failed — whether the
     * film's server lets no connection in. True: `onSourceUnreachable` says
     * it, and the film is not given back mute (it would wait 10 s, then say
     * « La lecture s'est coupée »). Both, or neither.
     */
    readonly sourceUnreachable?: (url: string) => Promise<boolean>;
    readonly onSourceUnreachable?: (url: string) => void;
    /**
     * 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1: the stream of a film read on
     * an account was cut; nothing restarts before `resumeCut`.
     */
    readonly onCut?: (url: string) => void;
    /**
     * What the element cannot read by itself, back at `second`: true.
     * `fromZero`: its relay could only start it at its beginning.
     */
    readonly giveBack?: (
        url: string,
        second: number,
        fromZero?: boolean
    ) => boolean;
    /**
     * The film plays without its sound, or its picture. True: the phone app's
     * own player has it now (`PhoneFilms`), and no relay is to open.
     */
    readonly playElsewhere?: (missing: 'sound' | 'picture') => boolean;
}

export interface ActiveRelay {
    readonly token: string;
    readonly url: string;
    readonly bridge: AudioRelayBridge;
    readonly durationSeconds: number;
    offsetSeconds: number;
    /** C658 B: its next stream may start on the keyframe before that second. */
    near?: boolean;
    /** It jumped: where its next streams start is no longer the resume. */
    jumped?: boolean;
    /** The keyframe its resume really started on; missing: the second asked. */
    resumedSeconds?: number;
    readonly convertVideo?: boolean;
    /** 3R-DBZ-NAL-3-OCTETS: its picture re-wrapped. */
    readonly rewrapVideo?: boolean;
    /** C416 A: the one sound the phone chose (`-map 0:a:N`). */
    audioTrack?: number;
    /** The sound its resume row keeps (`soundToKeep`). */
    readonly audioCodec?: string;
    /** Opened from what the PC kept of the film, its first picture not here. */
    fromKept?: boolean;
    /** It can start nowhere else ({@link AudioRelaySourceRequest.rawTs}). */
    readonly jumpsBlocked?: true;
}

/**
 * The element was emptied before the bridge answered: what it held then.
 * A refused relay gives the film back at `start`.
 */
export interface EmptiedStart {
    readonly bridge: AudioRelayBridge;
    /** The film second the relay starts at. */
    readonly start: number;
    /** The film's length the element read; 0: the relay's own. */
    readonly durationSeconds: number;
    /** C658 B: a film that starts, not one restarted where it plays. */
    readonly near?: boolean;
    /** C367 C: its picture converted too. */
    readonly convertVideo?: boolean;
    /**
     * C423 B: opened only for the wanted sound; the film's first wanted,
     * the file is given back as it is, and its watch goes on.
     */
    readonly forSound?: boolean;
    /** What the PC kept of the film did not start it: listed again. */
    readonly readAnew?: boolean;
}

export interface DecodedByteCounters {
    readonly webkitAudioDecodedByteCount?: number;
    readonly webkitVideoDecodedByteCount?: number;
}
