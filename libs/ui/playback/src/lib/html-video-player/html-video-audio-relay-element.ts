import { readRelayStartName } from '@iptvnator/shared/interfaces';
import { setNativeVideoSource } from '../web-video-support/web-video-native-source.util';
import type { AudioRelayBridge } from './html-video-audio-relay-bridge';
import type {
    ActiveRelay,
    HtmlVideoAudioRelayConfig,
} from './html-video-audio-relay.types';

/**
 * What the audio relay does to the <video> element: read where it stands,
 * give it the film back as it is, put the relay's stream on it. Moved out
 * of `html-video-audio-relay.ts` as they were (C367 C brought that file
 * past its 400 lines).
 */

/**
 * C658 B: a jump on the bar further than this may land on the keyframe before
 * the second asked, some seconds short of it. Closer, the viewer looks for a
 * scene: it lands exactly.
 */
export const RELAY_NEAR_JUMP_SECONDS = 30;

/** Chromium's `AudioVideoTracks` feature: the picture's track and its name. */
function pictureTracks(
    video: HTMLVideoElement
): ArrayLike<{ readonly label?: string }> | undefined {
    return (video as { videoTracks?: ArrayLike<{ readonly label?: string }> })
        .videoTracks;
}

/**
 * Whether a stream of `bridge` may start near a second: this element can read
 * where it really starts ({@link relayStartSaid}).
 */
export function canStartNear(
    video: HTMLVideoElement,
    bridge: AudioRelayBridge
): boolean {
    return (
        bridge.startsNear === true &&
        typeof pictureTracks(video)?.length === 'number'
    );
}

/** Whether a jump to `target` may land on the keyframe before it (C658 B). */
export function jumpsNear(
    video: HTMLVideoElement,
    active: ActiveRelay,
    target: number
): boolean {
    const jump = target - (active.offsetSeconds + video.currentTime);
    return (
        Math.abs(jump) > RELAY_NEAR_JUMP_SECONDS &&
        canStartNear(video, active.bridge)
    );
}

/**
 * The film's second the stream loaded, asked near another, says it starts at;
 * null: it says none, or the one already known.
 */
export function relayStartSaid(
    video: HTMLVideoElement,
    active: ActiveRelay
): number | null {
    if (!active.near) return null;
    const said = readRelayStartName(pictureTracks(video)?.[0]?.label);
    return said === active.offsetSeconds ? null : said;
}

/** The element's second, and the film's length it read (0: none). */
export function elementPlace(video: HTMLVideoElement): {
    start: number;
    durationSeconds: number;
} {
    const { currentTime, duration } = video;
    return {
        start: Number.isFinite(currentTime) ? currentTime : 0,
        durationSeconds:
            Number.isFinite(duration) && duration > 0 ? duration : 0,
    };
}

/** Where the relay's 0 is, for the controls and the progress; null: none. */
export function relayTimeline(
    active: RelayTimeline | null
): RelayTimeline | null {
    return active
        ? {
              offsetSeconds: active.offsetSeconds,
              durationSeconds: active.durationSeconds,
              ...(active.audioCodec ? { audioCodec: active.audioCodec } : {}),
              ...(active.resumedSeconds === undefined
                  ? {}
                  : { resumedSeconds: active.resumedSeconds }),
              ...(active.jumpsBlocked ? { jumpsBlocked: true } : {}),
          }
        : null;
}

/** The film's clock while relayed, and the sound its resume row keeps. */
export interface RelayTimeline {
    readonly offsetSeconds: number;
    readonly durationSeconds: number;
    readonly audioCodec?: string;
    /** Where its resume really started, when not the second asked. */
    readonly resumedSeconds?: number;
    /** It can start nowhere else: no jump, and its end is believed. */
    readonly jumpsBlocked?: boolean;
}

/**
 * The second a jump restarts the relay at: within the film, and at most 1 s
 * before its end — at the very end ffmpeg has nothing left to write.
 */
export function relaySeekTarget(
    seconds: number,
    durationSeconds: number
): number {
    const last =
        durationSeconds > 1 ? durationSeconds - 1 : Number.POSITIVE_INFINITY;
    return Math.max(0, Math.min(seconds, last));
}

/**
 * The relay's film length, in seconds: the first finite one above 0 of
 * the element's, the relay's probe's, then the one measured at a viewing
 * before (the saved position's) — the probe gives none when it was cut,
 * failed or read no length (3R-REPRISE-BANDEAU-ABSENT). 0: none known.
 */
export function relayLength(
    elementSeconds: number,
    probedSeconds: number | null | undefined,
    knownSeconds: number | null | undefined
): number {
    for (const seconds of [elementSeconds, probedSeconds, knownSeconds]) {
        if (
            typeof seconds === 'number' &&
            Number.isFinite(seconds) &&
            seconds > 0
        )
            return seconds;
    }
    return 0;
}

/**
 * load(), and no subtitle line stays on the picture. At a load() Chromium
 * turns the lines shown off and leaves their boxes drawn (Blink's
 * `CueTimeline::OnReadyStateReset`, read in Electron 43.8.7's): the line of
 * a loaded file, or one of the film's a jump just moved under the time the
 * element still has, stayed over the next lines until its own second came
 * and went (3R-SOUS-TITRES-DEUX-A-LA-FOIS-APRES-SAUT-F5, « Bonjour 17 » and
 * « Bonjour 27 » at once). A track hidden takes its boxes away; shown again
 * on the emptied element, it draws nothing before the next stream plays.
 */
export function loadElement(video: HTMLVideoElement): void {
    const shown = Array.from(video.textTracks ?? []).filter(
        (track) => track.mode === 'showing'
    );
    for (const track of shown) track.mode = 'hidden';
    video.load();
    for (const track of shown) track.mode = 'showing';
}

/**
 * The film back on the element as it is, at `position` once its metadata
 * is read — unless `isCurrent` says another film came meanwhile.
 */
export function restoreElementSource(
    video: HTMLVideoElement,
    source: { readonly url: string; readonly mimeType?: string },
    position: number,
    isCurrent: () => boolean
): void {
    const resume = () => {
        video.removeEventListener('loadedmetadata', resume);
        // The session, heard first, may have put it there already: a
        // second write would be a second jump to the same second. 0 counts:
        // « Recommencer », its relay refused, went back to the resume point
        // the session had just written (3R-RECOMMENCER-PAS-A-ZERO-F1).
        if (!isCurrent() || video.currentTime === position) return;
        try {
            video.currentTime = position;
        } catch {
            // A source changing under the write keeps its own start.
        }
    };
    video.addEventListener('loadedmetadata', resume);
    setNativeVideoSource(video, source.url, source.mimeType);
    loadElement(video);
}

/**
 * 3R-SAUT-BLOQUE-RELAIS-F4: how long a failed relay waits for the server's
 * answer before giving the film back as before. A refused connection or an
 * unknown name answers in milliseconds; a server that answers nothing at
 * all is the stall's (10 s), not this.
 */
export const SOURCE_REACH_WAIT_MS = 2_000;

/** The answer to `ask`, false when it fails or takes longer than `waitMs`. */
function answerWithin(
    ask: () => Promise<boolean>,
    waitMs: number
): Promise<boolean> {
    return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), waitMs);
        const settle = (value: boolean) => {
            clearTimeout(timer);
            resolve(value);
        };
        new Promise<boolean>((answer) => answer(ask())).then(
            (value) => settle(value === true),
            () => settle(false)
        );
    });
}

/**
 * The film back on the element as it is ({@link restoreElementSource}),
 * played; its converted or re-wrapped picture failed: today's notice
 * (C367 C). After a failed relay (`failed`), 3R-SAUT-BLOQUE-RELAIS-F4: the
 * film's server is asked first — letting no connection in, the player says
 * so at once instead (`onSourceUnreachable`); answering, not answering
 * within {@link SOURCE_REACH_WAIT_MS}, or nobody to ask: as before.
 */
export function giveFilmBack(
    config: Pick<
        HtmlVideoAudioRelayConfig,
        | 'video'
        | 'play'
        | 'onPictureFailed'
        | 'sourceUnreachable'
        | 'onSourceUnreachable'
        | 'giveBack'
    >,
    source: { readonly url: string; readonly mimeType?: string },
    position: number,
    isCurrent: () => boolean,
    failed?: Pick<ActiveRelay, 'convertVideo' | 'rewrapVideo' | 'jumpsBlocked'>
): void {
    const giveBack = () => {
        if (!config.giveBack?.(source.url, position, failed?.jumpsBlocked)) {
            restoreElementSource(config.video, source, position, isCurrent);
            config.play();
        }
        if (failed?.convertVideo === true || failed?.rewrapVideo === true)
            config.onPictureFailed?.();
    };
    const { sourceUnreachable, onSourceUnreachable } = config;
    if (!failed || !sourceUnreachable || !onSourceUnreachable)
        return giveBack();
    void answerWithin(
        () => sourceUnreachable(source.url),
        SOURCE_REACH_WAIT_MS
    ).then((unreachable) => {
        // Another film came meanwhile: it says its own.
        if (!isCurrent()) return;
        if (unreachable) onSourceUnreachable(source.url);
        else giveBack();
    });
}

/** The relay's stream on the element; `onFail`: its <source> failed. */
export function loadRelayStream(
    video: HTMLVideoElement,
    url: string,
    onFail: () => void
): void {
    // load() puts the rate back to its default.
    const rate = video.playbackRate;
    setNativeVideoSource(video, url, 'video/mp4');
    // A <source> that cannot load raises its error on itself, never on
    // the element, whose `error` stays null (measured in Electron 43.8.7
    // on 17 Nov 2026, `notes/mesures-hooks/sonde-son/sonde-502.cjs`):
    // listening on the element alone left the film black at 0:00.
    video.lastElementChild?.addEventListener('error', onFail, { once: true });
    loadElement(video);
    video.playbackRate = rate;
}
