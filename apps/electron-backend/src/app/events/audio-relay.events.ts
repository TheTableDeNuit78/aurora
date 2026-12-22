import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import type {
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
} from '@iptvnator/shared/interfaces';
import { AudioRelayServer } from '../services/audio-relay/audio-relay.server';
import { resolveBundledFfmpeg } from '../services/audio-relay/audio-relay-binary';
import { HostedAudioRelay } from '../services/audio-relay/hosted-audio-relay';
import { UnsafeUrlError, validateRemoteUrl } from './url-safety';

export const AUDIO_RELAY_OPEN = 'AUDIO_RELAY_OPEN';
export const AUDIO_RELAY_CLOSE = 'AUDIO_RELAY_CLOSE';
export const AUDIO_RELAY_SUBTITLES = 'AUDIO_RELAY_SUBTITLES';

let bundledFfmpeg: string | null | undefined;

export const audioRelay = new AudioRelayServer({
    binary: () => (bundledFfmpeg ??= resolveBundledFfmpeg()),
    warn: (message) => console.warn(message),
    // C288: the player lists every sound track and switches between them.
    everyAudioTrack: true,
    // C291 b: and the film's own text subtitles, which <video> never shows.
    filmSubtitles: true,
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
    // C367 C: `true` only — anything else keeps the picture copied.
    const convertVideo = payload.convertVideo === true;
    const source = {
        url: url.toString(),
        userAgent: text(payload.userAgent),
        referer: text(payload.referer),
        origin: text(payload.origin),
        ...(convertVideo ? { convertVideo: true } : {}),
    };
    // A silent film shows no track either: nothing to give it, and a
    // picture the MP4 cannot carry would turn it black — unless the relay
    // converts it, a picture alone being something to give then.
    const inspection = await relay.inspectDetails(source);
    const verdict = inspection.verdict;
    // 3R-DBZ-NAL-3-OCTETS: `true` only, and an H.264 picture by the listing
    // (unread: the provider's scan is trusted) — `h264_mp4toannexb` takes
    // nothing else. A re-wrapped picture is something to give too.
    const rewrapVideo =
        payload.rewrapVideo === true &&
        !convertVideo &&
        (inspection.video ?? 'h264') === 'h264';
    const pictureToGive = convertVideo || rewrapVideo;
    if (verdict === 'no-audio' || verdict === 'unsupported-video') {
        if (!pictureToGive || (verdict === 'no-audio' && !inspection.video))
            return { ok: false, reason: verdict };
    }
    // Its subtitle tracks; null when unread: the first request lists them.
    const opened = await relay.open(
        rewrapVideo ? { ...source, rewrapVideo: true } : source,
        owner,
        { subtitleTracks: inspection.subtitles ?? null }
    );
    if (!opened) return { ok: false, reason: 'unavailable' };
    const duration = inspection.durationSeconds;
    return {
        ok: true,
        token: opened.token,
        url: opened.url,
        // A relay opened before the file loaded has no other length (C329 a).
        ...(typeof duration === 'number' &&
        Number.isFinite(duration) &&
        duration > 0
            ? { durationSeconds: duration }
            : {}),
    };
}

/**
 * C329 a: the phone's relays, asked through its server — the same relay and
 * the same checks as the PC's player (`hosted-server.service` attaches it).
 */
export const hostedAudioRelay = new HostedAudioRelay({
    relay: audioRelay,
    open: openAudioRelay,
});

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
    // C291 b: the lines read since `after`, for the page that opened it only.
    ipcMain.handle(
        AUDIO_RELAY_SUBTITLES,
        (event, token: unknown, after: unknown) =>
            typeof token === 'string'
                ? relay.readSubtitles(
                      token,
                      event.sender.id,
                      typeof after === 'number' ? after : 0
                  )
                : null
    );
}

export function shutdownAudioRelay(relay: AudioRelayServer = audioRelay): void {
    relay.shutdown();
}
