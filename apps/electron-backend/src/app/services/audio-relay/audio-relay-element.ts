import type { ServerResponse } from 'node:http';
import { playsOnAccount } from '@iptvnator/shared/interfaces';
import {
    type AudioRelaySource,
    type AudioRelaySounds,
    buildAudioRelayArgs,
    entersBetweenKeyframes,
    keyframeSeek,
} from './audio-relay-args';
import { KeptRelayRun, RELAY_KEPT_LIMITS } from './audio-relay-kept';
import { processOver } from './audio-relay-live';
import type { RelayReach } from './audio-relay-reach';
import type { RelayWay } from './audio-relay-source';
import type { AudioRelaySessionSubtitles } from './audio-relay-subtitles';
import type { RelayProcess, SpawnRelayProcess } from './audio-relay.server';

/** The stream is written as it is read: no length, no byte ranges. */
export const MP4_HEADERS = {
    'Content-Type': 'video/mp4',
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'none',
};

/** What runs the player's ffmpeg. */
export interface RelayElementRunner {
    readonly spawnProcess: SpawnRelayProcess;
    readonly warn?: (message: string) => void;
    /** `AudioRelayServerDeps.reach` (3R-SAUT-BLOQUE-RELAIS-F4). */
    readonly reach?: (url: string) => Promise<RelayReach>;
    /** `AudioRelayServerDeps.keepConverted` (5-LECTEUR-GESTES-F5). */
    readonly keepConverted?: boolean;
    /** `AudioRelayServerDeps.endsWhenCut`. */
    readonly endsWhenCut?: boolean;
    /** `AudioRelayServerDeps.sources`; null: straight to the film. */
    readonly through?: (
        source: AudioRelaySource,
        lost: () => void
    ) => RelayWay | null;
}

/** The film the player reads, and its one ffmpeg at a time. */
export interface RelayElementSession {
    readonly source: AudioRelaySource;
    /** Null without `filmSubtitles`: then nothing changes. */
    readonly subtitles: AudioRelaySessionSubtitles | null;
    process: RelayProcess | null;
    /** That ffmpeg's way to the film; null: straight to it. */
    way: RelayWay | null;
    /** {@link processOver} of its last ffmpeg. */
    over: Promise<void>;
    /** What its ffmpeg converted, with `keepConverted`; else null. */
    kept: KeptRelayRun | null;
}

/**
 * `…/audio-relay/<token>?start=<s>`, for the <video> element: one ffmpeg
 * from `start`; a newer request replaces it (the server stops the older) —
 * unless its second is in what this one converted (`session.kept`).
 * `near` (`&near=1`, C658 B): from the keyframe before `start`, told by the
 * stream itself; without `keepConverted`, which moves its 0 there, exact.
 */
export function serveRelayElement(
    runner: RelayElementRunner,
    session: RelayElementSession,
    start: number,
    sounds: AudioRelaySounds,
    binary: string,
    response: ServerResponse,
    near = false
): void {
    const tracks = session.subtitles?.tracks ?? [];
    const { source } = session;
    const fromKeyframe =
        near &&
        start > 0 &&
        runner.keepConverted === true &&
        !entersBetweenKeyframes(source.url);
    const readFrom = fromKeyframe ? keyframeSeek(start) : start;
    // A place refused past the film's head: as if ffmpeg had not opened it.
    const lost = () => {
        child.kill();
        fail();
    };
    const way = runner.through?.(source, lost) ?? null;
    session.way = way;
    // Its connection first, as in the server's `endRun`.
    const stop = () => {
        way?.close();
        child.kill();
    };
    const args = buildAudioRelayArgs(
        way?.source ?? source,
        start,
        sounds,
        tracks,
        runner.endsWhenCut && playsOnAccount(source.url),
        fromKeyframe
    );
    // Without subtitles, the call of before: two pipes, no more.
    const child =
        tracks.length > 0
            ? runner.spawnProcess(binary, args, tracks.length)
            : runner.spawnProcess(binary, args);
    session.process = child;
    session.over = processOver(child);
    session.subtitles?.readPipes(child, readFrom);
    const kept = runner.keepConverted
        ? new KeptRelayRun(
              child,
              readFrom,
              sounds,
              MP4_HEADERS,
              stop,
              RELAY_KEPT_LIMITS,
              fromKeyframe ? start : null
          )
        : null;
    session.kept = kept;
    // A jump inside what is kept brings another request for this ffmpeg.
    const asking = () => (kept ? kept.response : response);

    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-2000);
    });
    // No status before ffmpeg's first byte: a 200 that then ends empty
    // left the element waiting at 0:00 forever, without an error; a 502
    // raises one, and the player gives the film back as it was.
    const fail = () => {
        if (kept) return kept.finish();
        if (response.destroyed) return;
        if (!response.headersSent) response.writeHead(502);
        response.end();
    };
    child.once('error', (error) => {
        way?.close();
        runner.warn?.(`Audio relay could not start ffmpeg: ${error.message}`);
        fail();
    });
    child.once('close', (code) => {
        way?.close();
        if (session.process === child) session.process = null;
        if (code && asking()?.destroyed === false) {
            runner.warn?.(
                `Audio relay ffmpeg stopped (${code}): ${stderr.trim()}`
            );
        }
        fail();
    });
    if (!kept)
        response.once('close', () => {
            // The element let go (a jump, a new film, the player closed).
            if (session.process === child) session.process = null;
            stop();
        });
    // 3R-SAUT-BLOQUE-RELAIS-F4: a server that lets no connection in is
    // known in milliseconds; the element hears it at once, not 5.5 s on.
    // A newer jump (another process) or a film already flowing: untouched.
    void runner.reach?.(source.url).then(
        (reach) => {
            if (reach !== 'never' || session.process !== child) return;
            const asked = asking();
            if (!asked || asked.headersSent || asked.destroyed) return;
            runner.warn?.(
                'Audio relay: the source lets no connection in; ffmpeg stopped'
            );
            child.kill();
            fail();
        },
        () => undefined
    );

    if (kept) return kept.answer(response);
    child.stdout?.once('data', (first: Buffer) => {
        if (response.destroyed) return;
        response.writeHead(200, MP4_HEADERS);
        response.write(first);
        child.stdout?.pipe(response);
    });
}
