import type { AudioRelayAudioTrack } from '@iptvnator/shared/interfaces';
import {
    announcedSoundIsDropped,
    isSoundlessFilm,
} from './html-video-audio-relay-sound';
import { listsOwnAudioTracks } from './html-video-audio-relay-tracks';
import type { AudioRelaySourceRequest } from './html-video-audio-relay.types';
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
