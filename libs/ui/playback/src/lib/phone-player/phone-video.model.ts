import type { ChannelDrmClearKeys } from '@iptvnator/shared/interfaces';
import type { PlayerDecoding } from '../player-controls/player-controls.model';
import type { SubtitleCuePicture } from '../web-video-support/web-video-subtitle-pictures';

/** A sound or a subtitle the film carries. */
export interface PhoneVideoTrack {
    /** The same for the whole film. */
    readonly id: number;
    /** Its title in the film, '' when it has none. */
    readonly label: string;
    /** Its language tag (`fr`), '' when the film does not say. */
    readonly language: string;
    /** Played or shown; the one just picked, at once. */
    readonly on: boolean;
    /** A subtitle the film marks as forced. */
    readonly forced?: boolean;
    /** A subtitle whose lines are pictures (a Blu-ray's, a DVD's). */
    readonly picture?: boolean;
}

export interface PhoneVideoTracks {
    readonly sounds: readonly PhoneVideoTrack[];
    /** None is shown before the page picks one. */
    readonly captions: readonly PhoneVideoTrack[];
    /** The sound nothing in the phone reads, by its name (« MP2 »). */
    readonly unheard?: string | null;
    /** Its picture is decoded by the processor, not by the video chip. */
    readonly onProcessor?: boolean;
}

/** The same, as the controls say it. */
export function decodingOf(tracks: PhoneVideoTracks): PlayerDecoding {
    return {
        ...(tracks.unheard ? { unheardSound: tracks.unheard } : {}),
        ...(tracks.onProcessor ? { pictureOnProcessor: true } : {}),
    };
}

export const NO_TRACKS: PhoneVideoTracks = { sounds: [], captions: [] };

/** The elements whose film Android plays: they show nothing themselves. */
export const PLAYED_BY_ANDROID = new WeakSet<HTMLVideoElement>();

/**
 * Those of them whose app says what comes ({@link PhoneVideoReport.heard}): a
 * silent provider is told from a slow one. One older than the page does not.
 */
export const HEARD_FROM_ANDROID = new WeakSet<HTMLVideoElement>();

/**
 * What each asks of the line, in megabits a second; null: not known. Decoded
 * out of the page's sight, it leaves the element's own counters at nothing.
 */
export const NEEDED_BY_ANDROID = new WeakMap<
    HTMLVideoElement,
    () => number | null
>();

/** What the menus ask of the film (`WebVideoPhoneControls`). */
export interface PhoneVideoSession {
    readonly tracks: () => PhoneVideoTracks;
    /** -1, for a subtitle: none. */
    readonly pick: (kind: 'sound' | 'caption', id: number) => void;
    /**
     * The panel's delay, in seconds, and « dialogue only », for the lines of
     * the film; said again when those of a loaded file moved.
     */
    readonly setLines: (delay: number, dialogueOnly: boolean) => void;
    readonly subscribe: (listener: () => void) => () => void;
    /** A channel's: see `WebVideoControlsOptions.toPresent`. */
    readonly toPresent?: () => (() => void) | null;
}

/** What Android's player is doing, all of it. */
export interface PhoneVideoReport extends PhoneVideoTracks {
    /** Which film: the number its `open` order carried. */
    readonly film: number;
    /** The last order carried out. Older than ours, it knows nothing of it. */
    readonly order: number;
    /** `opening`: nothing read yet; `waiting`: read, without enough to go on. */
    readonly state: 'opening' | 'waiting' | 'ready' | 'ended' | 'failed';
    /** Asked to play; false too when Android paused it itself (a call). */
    readonly wanted: boolean;
    /** The picture and the sound move, right now. */
    readonly moving: boolean;
    /** Seconds. */
    readonly at: number;
    /** Seconds; null: no end known (a channel). */
    readonly duration: number | null;
    /** Its server lets it start anywhere. */
    readonly seekable: boolean;
    /** What the player holds around its place, in seconds. */
    readonly heldFrom: number;
    readonly heldTo: number;
    /**
     * What a film weighs, all of it, or what came of a channel since it opened.
     * 0: nobody says; an app older than the page says nothing of it.
     */
    readonly bytes?: number;
    /**
     * It rises each time the provider sends anything of the film, from its
     * first answer on. An app older than the page does not say it.
     */
    readonly heard?: number;
    /** 0: no picture. */
    readonly width: number;
    readonly height: number;
    /**
     * The lines on now of the subtitle picked, as WebVTT writes them: `<i>`,
     * `<b>` and `<u>`. An app older than the page says none.
     */
    readonly lines?: readonly string[];
    /** Those that are pictures, ready to be drawn. */
    readonly pictures?: readonly SubtitleCuePicture[];
    /**
     * Its connection was closed for longer than `kept`: nothing is asked of its
     * provider before « Lecture » or a jump. An app older than the page says
     * nothing of it, and opens it again by itself.
     */
    readonly resting?: boolean;
    /** `failed` only: 2, its connection was cut; 3 and 4, it cannot be read. */
    readonly error?: { readonly code: 2 | 3 | 4; readonly message: string };
}

export type PhoneVideoFailure = NonNullable<PhoneVideoReport['error']>;

/** What a provider wants with each request, by the name of its header (4.22). */
export type FilmHeaders = Readonly<Record<string, string>>;

export interface PhoneVideoFilm {
    readonly url: string;
    /** Sent with all that is asked of it, its pieces and its subtitles too. */
    readonly headers?: FilmHeaders;
    /** In pieces behind a list (`.m3u8`), whatever its address ends with. */
    readonly list?: boolean;
    /** The same, behind a DASH one (`.mpd`, 4.23). */
    readonly dash?: boolean;
    /** What opens a protected one (ClearKey), as its channel's list says it. */
    readonly keys?: ChannelDrmClearKeys;
    /** Seconds: opened there at once, never at 0 and then moved. */
    readonly at: number;
    /** Seconds, as the page knows it, for when its server says none; 0: no. */
    readonly length: number;
    /**
     * The sound to start with (ISO 639-1), '' for the film's first: asked for
     * once it plays, another sound may load the film again.
     */
    readonly language: string;
}

export type PhoneVideoOrder =
    | 'open'
    | 'play'
    | 'pause'
    | 'seek'
    | 'speed'
    | 'volume'
    | 'sound'
    | 'caption'
    | 'delay'
    | 'close';

export interface PhoneVideoConfig {
    readonly video: HTMLVideoElement;
    readonly tell: (
        order: PhoneVideoOrder,
        details: { readonly film: number; readonly order: number } & Record<
            string,
            unknown
        >
    ) => void;
    /** Other tracks, or another one played or shown. */
    readonly tracksChanged: () => void;
    /**
     * A channel's alone (4.24): Android stopped; null: its provider closed it.
     * True: it opens again, or its failure is said already, and the page hears
     * neither « error » nor « ended ».
     */
    readonly stopped?: (why: PhoneVideoFailure | null) => boolean;
}

/** One range, or none (`end` null), as the element gives them. */
export function timeRanges(start: number, end: number | null): TimeRanges {
    const edge = (value: number) => (index: number) => {
        if (index !== 0 || end === null) {
            throw new DOMException('No such range', 'IndexSizeError');
        }
        return value;
    };
    return {
        length: end === null ? 0 : 1,
        start: edge(start),
        end: edge(end ?? 0),
    };
}
