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

/** A relay closed is waited for no longer: it takes a few ms. */
export const RELAY_CLOSING_MS = 300;

let closing: Promise<void> | null = null;

/**
 * DEFAUT-REPLAY-SON-AC3-F7: until the relay closed last is over; null: none
 * is closing. Its ffmpeg holds the account's place until then: a stream the
 * page asked its provider for in the meantime was a second one.
 */
export function relayClosing(): Promise<void> | null {
    return closing;
}

function followClosing(asked: Promise<void>): Promise<void> {
    const over: Promise<void> = new Promise<void>((resolve) => {
        const late = setTimeout(resolve, RELAY_CLOSING_MS);
        const closed = () => {
            clearTimeout(late);
            resolve();
        };
        asked.then(closed, closed);
    }).then(() => {
        if (closing === over) closing = null;
    });
    closing = over;
    return asked;
}

/** Whether the page's bridge reads the subtitles inside a film. */
export function readsFilmSubtitles(
    bridge: () => AudioRelayBridge | null = readAudioRelayBridge
): boolean {
    return typeof bridge()?.readAudioRelaySubtitles === 'function';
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
        closeAudioRelay: (token) => followClosing(close.call(api, token)),
        startsNear: true,
    };
    const read = api?.readAudioRelaySubtitles;
    if (typeof read === 'function') {
        bridge.readAudioRelaySubtitles = (token, after) =>
            read.call(api, token, after);
    }
    return bridge;
}
