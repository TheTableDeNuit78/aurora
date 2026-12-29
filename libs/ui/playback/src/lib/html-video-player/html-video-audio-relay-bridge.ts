import type {
    AudioRelayFilmTracks,
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
    AudioRelaySubtitlesUpdate,
} from '@iptvnator/shared/interfaces';

/** The main process's audio relay, as the window reaches it. */
export interface AudioRelayBridge {
    openAudioRelay(
        payload: AudioRelayOpenPayload
    ): Promise<AudioRelayOpenResult>;
    closeAudioRelay(token: string): Promise<void>;
    /**
     * C658 B: its streams may start on the keyframe before the second asked,
     * and say which (`relay-start-name`). The PC's own only: the phone's
     * browser does not read that name.
     */
    readonly startsNear?: boolean;
    /** The film's subtitle lines since `after`; missing in older preloads. */
    readAudioRelaySubtitles?: (
        token: string,
        after: number
    ) => Promise<AudioRelaySubtitlesUpdate | null>;
    /**
     * C416 A: the film's sound tracks, read by the PC for the phone (its
     * Chrome lists none); missing on the PC, whose element lists them.
     */
    listAudioRelayTracks?: (
        payload: AudioRelayOpenPayload
    ) => Promise<AudioRelayFilmTracks | null>;
}

/** The Electron bridge, or null on the web build and in older preloads. */
export function readAudioRelayBridge(): AudioRelayBridge | null {
    const api =
        typeof window === 'undefined'
            ? undefined
            : (window as { electron?: Partial<AudioRelayBridge> }).electron;
    const open = api?.openAudioRelay;
    const close = api?.closeAudioRelay;
    if (typeof open !== 'function' || typeof close !== 'function') {
        return null;
    }
    const bridge: AudioRelayBridge = {
        openAudioRelay: (payload) => open.call(api, payload),
        closeAudioRelay: (token) => close.call(api, token),
        startsNear: true,
    };
    const read = api?.readAudioRelaySubtitles;
    if (typeof read === 'function') {
        bridge.readAudioRelaySubtitles = (token, after) =>
            read.call(api, token, after);
    }
    return bridge;
}
