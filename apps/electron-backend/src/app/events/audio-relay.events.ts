import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import type {
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
} from '@iptvnator/shared/interfaces';
import { AudioRelayServer } from '../services/audio-relay/audio-relay.server';
import { resolveBundledFfmpeg } from '../services/audio-relay/audio-relay-binary';
import { UnsafeUrlError, validateRemoteUrl } from './url-safety';

export const AUDIO_RELAY_OPEN = 'AUDIO_RELAY_OPEN';
export const AUDIO_RELAY_CLOSE = 'AUDIO_RELAY_CLOSE';

let bundledFfmpeg: string | null | undefined;

export const audioRelay = new AudioRelayServer({
    binary: () => (bundledFfmpeg ??= resolveBundledFfmpeg()),
    warn: (message) => console.warn(message),
});

function text(value: unknown): string | null {
    return typeof value === 'string' ? value : null;
}

/**
 * Opens a relay for a film or an episode whose sound Chromium cannot decode.
 * The source is checked like any URL the main process fetches for the
 * renderer — http(s), no embedded credentials — with private networks
 * allowed, since a panel on the home network plays in the player too.
 */
export async function openAudioRelay(
    payload: AudioRelayOpenPayload,
    owner: number,
    relay: AudioRelayServer = audioRelay
): Promise<AudioRelayOpenResult> {
    const raw = text(payload?.url);
    if (!raw) return { ok: false, reason: 'invalid-url' };
    let url: URL;
    try {
        url = (await validateRemoteUrl(raw, { allowPrivateNetworks: true }))
            .url;
    } catch (error) {
        if (error instanceof UnsafeUrlError) {
            return { ok: false, reason: 'invalid-url' };
        }
        throw error;
    }
    const source = {
        url: url.toString(),
        userAgent: text(payload.userAgent),
        referer: text(payload.referer),
        origin: text(payload.origin),
    };
    // A silent film shows no track either: nothing to give it, and a
    // picture the MP4 cannot carry would turn it black.
    const verdict = await relay.inspect(source);
    if (verdict === 'no-audio' || verdict === 'unsupported-video') {
        return { ok: false, reason: verdict };
    }
    const opened = await relay.open(source, owner);
    return opened
        ? { ok: true, token: opened.token, url: opened.url }
        : { ok: false, reason: 'unavailable' };
}

export function registerAudioRelayEvents(
    relay: AudioRelayServer = audioRelay
): void {
    const watched = new Set<number>();
    const watchOwner = (event: IpcMainInvokeEvent): number => {
        const sender = event.sender;
        if (!watched.has(sender.id)) {
            watched.add(sender.id);
            // A reload or a closed window leaves no <video> to read it.
            sender.once('destroyed', () => {
                watched.delete(sender.id);
                relay.closeOwner(sender.id);
            });
        }
        return sender.id;
    };

    ipcMain.handle(AUDIO_RELAY_OPEN, (event, payload: AudioRelayOpenPayload) =>
        openAudioRelay(payload, watchOwner(event), relay)
    );
    ipcMain.handle(AUDIO_RELAY_CLOSE, (_event, token: unknown) => {
        if (typeof token === 'string') relay.close(token);
    });
}

export function shutdownAudioRelay(relay: AudioRelayServer = audioRelay): void {
    relay.shutdown();
}
