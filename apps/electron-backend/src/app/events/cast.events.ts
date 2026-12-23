import { ipcMain } from 'electron';
import type {
    CastControl,
    CastPlaybackStatus,
    CastStartPayload,
    PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import App from '../app';
import { AudioRelayServer } from '../services/audio-relay/audio-relay.server';
import { resolveBundledFfmpeg } from '../services/audio-relay/audio-relay-binary';
import { CastChannel } from '../services/cast/cast-channel';
import { discoverCastDevices } from '../services/cast/cast-discovery';
import { createDlnaControl } from '../services/cast/dlna-control';
import { discoverDlnaDevices } from '../services/cast/dlna-discovery';
import { CastService, type CastServiceDeps } from '../services/cast/cast.service';
import { tvFacingAddress } from '../services/cast/tv-address';
import { databaseWorkerClient } from '../services/database-worker-client';
import { pcPositionSaved } from '../services/hosted-mirror-signal';
import { pictureAddress } from '../services/moved-pictures';
import { UnsafeUrlError, validateRemoteUrl } from './url-safety';

/**
 * Sending a film or an episode to a Cast TV (C228 d). Nothing leaves for
 * the TV without Hugo's click (30 Nov 2026 at 18:28: « n'envoie pas auto
 * des trucs a la tele »): the only calls that reach it are CAST_START and
 * CAST_CONTROL, which the page sends on a click; CAST_DISCOVER only listens
 * to the home network.
 */

export const CAST_DISCOVER = 'CAST_DISCOVER';
export const CAST_START = 'CAST_START';
export const CAST_CONTROL = 'CAST_CONTROL';
export const CAST_STATE = 'CAST_STATE';

let bundledFfmpeg: string | null | undefined;
const relays = new Map<string, AudioRelayServer>();

/** One relay per address of this PC: each listens on that address alone. */
function relayFor(address: string): AudioRelayServer {
    let relay = relays.get(address);
    if (!relay) {
        relay = new AudioRelayServer({
            binary: () => (bundledFfmpeg ??= resolveBundledFfmpeg()),
            warn: (message) => console.warn(message),
            host: address,
        });
        relays.set(address, relay);
    }
    return relay;
}

/** The provider's stream, checked like any URL the main process fetches. */
export async function castValidateUrl(raw: string): Promise<string | null> {
    try {
        return (
            await validateRemoteUrl(raw, { allowPrivateNetworks: true })
        ).url.toString();
    } catch (error) {
        if (error instanceof UnsafeUrlError) return null;
        throw error;
    }
}

let statusListener: ((status: CastPlaybackStatus) => void) | null = null;

/** Who follows what the TV does besides the page (the phone's bar, C249 b). */
export function onCastStatus(
    listener: ((status: CastPlaybackStatus) => void) | null
): void {
    statusListener = listener;
}

export const castDeps: CastServiceDeps = {
    discover: () => discoverCastDevices(),
    // The Edenwood « TV Chambre » has no Cast (C273 a).
    discoverDlna: () => discoverDlnaDevices(),
    dlnaControl: (controlUrl) => createDlnaControl(controlUrl),
    openChannel: (host, port) => CastChannel.open(host, port),
    relayFor,
    // The cable before the Wi-Fi when both are on the TV's network (16:16).
    localAddressFor: (tvHost) => tvFacingAddress(tvHost),
    validateUrl: castValidateUrl,
    pictureAddress,
    sendToPage: (channel, payload) => {
        const window = App.mainWindow;
        if (!window || window.isDestroyed()) return false;
        window.webContents.send(channel, payload);
        return true;
    },
    saveDirect: async (playlistId: string, data: PlaybackPositionData) => {
        await databaseWorkerClient.request('DB_SAVE_PLAYBACK_POSITION', {
            playlistId,
            data,
        });
    },
    positionSaved: pcPositionSaved,
    statusChanged: (status) => statusListener?.(status),
};

export const castService = new CastService(castDeps);

export function registerCastEvents(service: CastService = castService): void {
    ipcMain.handle(CAST_DISCOVER, () => service.discover());
    ipcMain.handle(CAST_START, (_event, payload: CastStartPayload) =>
        service.start(payload)
    );
    ipcMain.handle(CAST_CONTROL, (_event, command: CastControl) =>
        service.control(command)
    );
    ipcMain.handle(CAST_STATE, () => service.status);
}

/**
 * Aurora is closing while a film plays on the TV: what the quit waits for —
 * the TV's last second, written (3 s at most for its answer). Null when the
 * TV plays nothing.
 */
export function stopCastBeforeQuit(
    service: CastService = castService
): Promise<void> | null {
    return service.stopBeforeQuit();
}

/** No relay outlives Aurora (a running ffmpeg would, on Windows). */
export function shutdownCast(service: CastService = castService): void {
    void service.stop(0);
    for (const relay of relays.values()) relay.shutdown();
    relays.clear();
}
