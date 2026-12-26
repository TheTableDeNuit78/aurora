import { join } from 'node:path';
import { app, ipcMain, type IpcMainInvokeEvent } from 'electron';
import type {
    AudioRelayAudioTrack,
    AudioRelayFilmTracks,
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
    AudioRelaySubtitleTrack,
} from '@iptvnator/shared/interfaces';
import type { AudioRelaySource } from '../services/audio-relay/audio-relay-args';
import {
    type AudioRelayInspection,
    AudioRelayServer,
} from '../services/audio-relay/audio-relay.server';
import { resolveBundledFfmpeg } from '../services/audio-relay/audio-relay-binary';
import { AudioRelayFilms } from '../services/audio-relay/audio-relay-films';
import { reachSource } from '../services/audio-relay/audio-relay-reach';
import { RelaySources } from '../services/audio-relay/audio-relay-source';
import { HostedAudioRelay } from '../services/audio-relay/hosted-audio-relay';
import { runStreamProbe } from './stream-probe';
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
    // 3R-SAUT-BLOQUE-RELAIS-F4: a provider that refuses is told at once.
    reach: (url) => reachSource(url),
    // 5-LECTEUR-GESTES-F5: a jump inside what is converted restarts nothing.
    keepConverted: true,
    // 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1: cut on a shared account, the
    // player asks for the place; ffmpeg alone would take it from a parent.
    endsWhenCut: true,
    // 5-REPRISE-RELAYEE-TROIS-DEMANDES-F3: a film's table is read once.
    sources: new RelaySources(),
    // 5-REPRISE-RELAYEE-PISTES-RELUES-F4: nor its tracks at each resume.
    films: new AudioRelayFilms(() =>
        join(app.getPath('userData'), 'relay-films')
    ),
});

/** « Mes fichiers »: read from this PC, under another address each time. */
function isOnThisPc(url: string): boolean {
    return /^(?:localhost|127\.|\[::1\])/.test(new URL(url).hostname);
}

function text(value: unknown): string | null {
    return typeof value === 'string' ? value : null;
}

/**
 * The film a relay reads, its address checked like any URL the main process
 * fetches for the renderer — http(s), no embedded credentials — with private
 * networks allowed, since a panel on the home network plays in the player
 * too. Null: the address is refused.
 */
async function relaySource(
    payload: AudioRelayOpenPayload
): Promise<AudioRelaySource | null> {
    const raw = text(payload?.url);
    if (!raw) return null;
    let url: URL;
    try {
        url = (await validateRemoteUrl(raw, { allowPrivateNetworks: true }))
            .url;
    } catch (error) {
        if (error instanceof UnsafeUrlError) return null;
        throw error;
    }
    return {
        url: url.toString(),
        userAgent: text(payload.userAgent),
        referer: text(payload.referer),
        origin: text(payload.origin),
    };
}

/**
 * C416 A: the sound tracks to name, when there is a choice — the phone's
 * browser lists none of a file's own.
 */
function choiceOfSounds(tracks: readonly AudioRelayAudioTrack[] | undefined): {
    audioTracks?: AudioRelayAudioTrack[];
} {
    return tracks && tracks.length > 1 ? { audioTracks: [...tracks] } : {};
}

/**
 * 3R-TEL-SOUS-TITRES-EMBLEE-F5: the text subtitles the listing read — the
 * phone's ⚙ names them before the film goes to the relay — or that it only
 * has picture ones. Unread: nothing.
 */
function listedSubtitleTracks({
    subtitles,
    pictureSubtitlesOnly,
}: AudioRelayInspection): {
    subtitleTracks?: AudioRelaySubtitleTrack[];
    pictureSubtitlesOnly?: true;
} {
    if (!subtitles) return {};
    return {
        subtitleTracks: [...subtitles],
        ...(pictureSubtitlesOnly ? { pictureSubtitlesOnly } : {}),
    };
}

/**
 * C416 A: a film's sound tracks, read by the same listing as a relay's
 * opening, without opening one — the phone's menu « Langue ». Null when the
 * address is refused or the film could not be read in time.
 */
export async function listAudioRelayTracks(
    payload: AudioRelayOpenPayload,
    relay: AudioRelayServer = audioRelay
): Promise<AudioRelayFilmTracks | null> {
    const source = await relaySource(payload);
    if (!source) return null;
    const inspection = await relay.inspectDetails(source);
    if (!inspection.audioTracks) return null;
    return {
        audioTracks: [...inspection.audioTracks],
        ...listedSubtitleTracks(inspection),
    };
}

/**
 * Opens a relay for a film or an episode whose sound Chromium cannot decode
 * (its address checked by {@link relaySource}).
 */
export async function openAudioRelay(
    payload: AudioRelayOpenPayload,
    owner: number,
    relay: AudioRelayServer = audioRelay
): Promise<AudioRelayOpenResult> {
    const checked = await relaySource(payload);
    if (!checked) return { ok: false, reason: 'invalid-url' };
    // DEFAUT-CHAINE-SON-AC3-F7: listed first, a channel would take a second
    // connection of its account; it has no length nor choice to tell.
    if (payload.live === true) {
        const live = await relay.open(checked, owner, { live: true });
        return live
            ? { ok: true, token: live.token, url: live.url }
            : { ok: false, reason: 'unavailable' };
    }
    // C367 C: `true` only — anything else keeps the picture copied.
    const convertVideo = payload.convertVideo === true;
    const source = convertVideo ? { ...checked, convertVideo: true } : checked;
    // A silent film shows no track either: nothing to give it, and a
    // picture the MP4 cannot carry would turn it black — unless the relay
    // converts it, a picture alone being something to give then.
    // 5-REPRISE-RELAYEE-PISTES-RELUES-F4: a resume of a film relayed before.
    // From 0 it is listed: what is kept would play before a provider that lets
    // nobody in is heard of.
    const keeps = !isOnThisPc(checked.url);
    const resumes = keeps && Number(payload.startSeconds) > 0;
    const kept = resumes ? await relay.recall(source) : null;
    const inspection = kept ?? (await relay.inspectDetails(source));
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
        if (!pictureToGive || (verdict === 'no-audio' && !inspection.video)) {
            // Opened again, it is asked of its provider: listed from what was
            // kept, one that lets nobody in since then went unseen, and the
            // player said « cut » for « your provider is not answering ».
            relay.forget(source);
            return { ok: false, reason: verdict };
        }
    }
    // Its subtitle tracks; null when unread: the first request lists them.
    const subtitles = listedSubtitleTracks(inspection);
    const opened = await relay.open(
        rewrapVideo ? { ...source, rewrapVideo: true } : source,
        owner,
        { subtitleTracks: null, ...subtitles }
    );
    if (!opened) return { ok: false, reason: 'unavailable' };
    if (keeps) relay.remember(opened.token, inspection);
    const duration = inspection.durationSeconds;
    return {
        ok: true,
        token: opened.token,
        url: opened.url,
        ...(kept ? { fromKept: true as const } : {}),
        // A relay opened before the file loaded has no other length (C329 a).
        ...(typeof duration === 'number' &&
        Number.isFinite(duration) &&
        duration > 0
            ? { durationSeconds: duration }
            : {}),
        ...choiceOfSounds(inspection.audioTracks),
        ...(inspection.audioCodecs?.length
            ? { audioCodecs: [...inspection.audioCodecs] }
            : {}),
        ...subtitles,
    };
}

/**
 * C329 a: the phone's relays, asked through its server — the same relay and
 * the same checks as the PC's player (`hosted-server.service` attaches it).
 * C510 B: and the phone's probe, the PC page's own (`STREAM_PROBE_URL`).
 */
export const hostedAudioRelay = new HostedAudioRelay({
    relay: audioRelay,
    open: openAudioRelay,
    list: listAudioRelayTracks,
    probe: runStreamProbe,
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
    // Its answer tells the page that the account's place is free again.
    ipcMain.handle(AUDIO_RELAY_CLOSE, (_event, token: unknown) =>
        typeof token === 'string' ? relay.close(token) : undefined
    );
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
