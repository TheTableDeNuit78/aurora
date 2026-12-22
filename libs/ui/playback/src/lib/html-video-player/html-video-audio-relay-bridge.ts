import type {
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
    /** The film's subtitle lines since `after`; missing in older preloads. */
    readAudioRelaySubtitles?: (
        token: string,
        after: number
    ) => Promise<AudioRelaySubtitlesUpdate | null>;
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
    };
    const read = api?.readAudioRelaySubtitles;
    if (typeof read === 'function') {
        bridge.readAudioRelaySubtitles = (token, after) =>
            read.call(api, token, after);
    }
    return bridge;
}
