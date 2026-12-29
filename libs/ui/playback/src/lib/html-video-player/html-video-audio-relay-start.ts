import type {
    AudioRelayAudioTrack,
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
} from '@iptvnator/shared/interfaces';
import type { AudioRelayBridge } from './html-video-audio-relay-bridge';
import * as relayElement from './html-video-audio-relay-element';
import {
    announcedSoundIsDropped,
    isSoundlessFilm,
    soundToKeep,
} from './html-video-audio-relay-sound';
import {
    filmPayload,
    listsOwnAudioTracks,
} from './html-video-audio-relay-tracks';
import type {
    ActiveRelay,
    AudioRelaySourceRequest,
    EmptiedStart,
} from './html-video-audio-relay.types';
import * as noPicture from './html-video-no-picture';
import { type WantedSound, wantedRelayTrack } from './html-video-wanted-sound';

/**
 * Why a film goes to the relay before its file loads
 * (`HtmlVideoAudioRelay.openBeforeLoad`), kept apart from the relay itself
 * (its file stays under the lines' cap). `forSound`: only for the wanted
 * sound (C423 B) — the film's first wanted, the file is given back.
 */
export interface RelayBeforeLoad {
    readonly convertVideo: boolean;
    readonly forSound?: true;
}

/**
 * Null: the file loads as it is. C329 a: a sound its provider announces
 * this browser drops, or none Chromium played earlier this session
 * (3R-FILM-SANS-SON-UN-DEPART); C367 C: a film seen without a picture, its
 * picture converted; 3R-DBZ-NAL-3-OCTETS: a picture announced with 3-byte
 * NAL lengths; C416 A: a language chosen for it this session (`choice`);
 * C423 B: on the phone, a sound wanted for it.
 */
export function relayBeforeLoad(
    source: AudioRelaySourceRequest,
    video: HTMLVideoElement,
    choice: number,
    wanted: WantedSound | null | undefined
): RelayBeforeLoad | null {
    const convertVideo = noPicture.isNoPictureFilm(source.url);
    if (
        convertVideo ||
        noPicture.pictureNeedsRewrap(source.videoNalLengthSize) ||
        announcedSoundIsDropped(source.audioCodec, video) ||
        isSoundlessFilm(source.url) ||
        choice > 0
    )
        return { convertVideo };
    return phoneWantsSound(video, wanted)
        ? { convertVideo, forSound: true }
        : null;
}

/** C423 B: the phone (no sound listed by the element), a sound wanted. */
export function phoneWantsSound(
    video: HTMLVideoElement,
    wanted: WantedSound | null | undefined
): boolean {
    if (listsOwnAudioTracks(video)) return false;
    return !!wanted && (!!wanted.label || !!wanted.language);
}

/**
 * The `-map 0:a:N` the relay plays: the sound chosen this session
 * (`choice`), else on the phone the wanted one (C423 B); 0: the film's first.
 */
export function relaySoundTrack(
    choice: number,
    video: HTMLVideoElement,
    listed: readonly AudioRelayAudioTrack[] | undefined,
    wanted: WantedSound | null | undefined
): number {
    if (choice > 0) return choice;
    if (listsOwnAudioTracks(video)) return 0;
    return wantedRelayTrack(listed, wanted);
}

/**
 * The relay the bridge opened, where it takes the film over: at the second
 * the element was emptied at (`emptied`), else at the one it reached.
 */
export function openedRelay(
    source: AudioRelaySourceRequest,
    video: HTMLVideoElement,
    bridge: AudioRelayBridge,
    result: Extract<AudioRelayOpenResult, { ok: true }>,
    how: {
        readonly emptied?: EmptiedStart;
        readonly rewrapVideo: boolean;
        readonly track: number;
    }
): ActiveRelay {
    const { emptied, rewrapVideo, track } = how;
    const place = emptied ?? relayElement.elementPlace(video);
    // Asked at another second, its provider sends the first byte all the same.
    const onlyFromZero = source.rawTs && !result.durationSeconds;
    return {
        token: result.token,
        url: result.url,
        bridge,
        durationSeconds: relayElement.relayLength(
            place.durationSeconds,
            result.durationSeconds,
            source.knownDurationSeconds
        ),
        offsetSeconds: onlyFromZero ? 0 : place.start,
        near: !!emptied?.near && relayElement.canStartNear(video, bridge),
        convertVideo: emptied?.convertVideo,
        ...(rewrapVideo ? { rewrapVideo: true } : {}),
        ...(onlyFromZero ? { jumpsBlocked: true as const } : {}),
        // C416 A: the sound chosen on the phone, alone; C423 B: else the
        // one wanted for the film, from its first frame.
        ...(track > 0 ? { audioTrack: track } : {}),
        ...soundToKeep(source, video, result.audioCodecs),
        ...(result.fromKept ? { fromKept: true } : {}),
    };
}

/**
 * What the bridge is asked.
 * 5-REPRISE-RELAYEE-PISTES-RELUES-F4: a resume says its second — the film,
 * relayed before, then opens from what the PC kept of it. From 0, or once
 * that did not start it, the film is listed first.
 */
export function relayPayload(
    source: AudioRelaySourceRequest,
    emptied: EmptiedStart | undefined,
    rewrapVideo: boolean
): AudioRelayOpenPayload {
    const resumes = emptied && emptied.start > 0 && !emptied.readAnew;
    return {
        ...filmPayload(source),
        ...(emptied?.convertVideo ? { convertVideo: true } : {}),
        ...(rewrapVideo ? { rewrapVideo: true } : {}),
        ...(resumes ? { startSeconds: emptied.start } : {}),
    };
}

/**
 * The same start, the film listed again by its provider — its length too: what
 * did not start may be another file, at the same address.
 */
export function startReadAnew(active: ActiveRelay): EmptiedStart {
    const { bridge, offsetSeconds, near, convertVideo } = active;
    return {
        bridge,
        start: offsetSeconds,
        durationSeconds: 0,
        near,
        convertVideo,
        readAnew: true,
    };
}
