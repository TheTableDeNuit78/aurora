import { wantFilm } from './film-wanted';
import type { PlayerLiveHeld, PlayerStatus } from './player-controls.model';
import { isCutInPause } from './web-video-cut-in-pause';

const HAVE_FUTURE_DATA = 3;
const NETWORK_EMPTY = 0;

export interface WebVideoMetadataOptions {
    isLive?: () => boolean;
    /**
     * Optional corrected duration source. Some engines (mpegts.js on raw-TS
     * VOD) report the real duration on the player, not on the `<video>`
     * element — whose `duration` stays `Infinity` and would be misread as live.
     * Every returned value except `NaN` is authoritative; `NaN` falls back to
     * `video.duration`.
     */
    getDuration?: () => number;
}

export const WEB_VIDEO_EVENTS = [
    'loadstart',
    'emptied',
    'progress',
    'stalled',
    'seeking',
    'seeked',
    'play',
    'pause',
    'timeupdate',
    'durationchange',
    'volumechange',
    'ratechange',
    'loadedmetadata',
    // The picture's own size changed on the way (a live channel, a quality).
    'resize',
    'loadeddata',
    'canplay',
    'ended',
    'waiting',
    'playing',
    'error',
    'enterpictureinpicture',
    'leavepictureinpicture',
] as const;

export function toggleVideoPlay(video: HTMLVideoElement | null): void {
    if (!video) {
        return;
    }
    if (video.paused || video.ended) {
        wantFilm(video, () => void video.play().catch(() => undefined));
    } else {
        video.pause();
    }
}

export function applyVideoCurrentTime(
    video: HTMLVideoElement | null,
    seconds: number,
    getDuration: () => number
): void {
    // A film its server lets jump nowhere would go back to 0: it stays.
    if (!video || !Number.isFinite(seconds) || canJumpNowhere(video)) {
        return;
    }
    const duration = getDuration();
    const upperBound = Number.isFinite(duration) ? duration : seconds;
    wantFilm(video, () => {
        try {
            video.currentTime = Math.max(0, Math.min(seconds, upperBound));
        } catch {
            // Some media implementations reject writes while changing source.
        }
    });
}

export function applyVideoVolume(
    video: HTMLVideoElement | null,
    value: number
): void {
    if (!video || !Number.isFinite(value)) {
        return;
    }
    const clamped = Math.max(0, Math.min(1, value));
    try {
        video.volume = clamped;
        video.muted = clamped <= 0;
    } catch {
        // Ignore transient native media setter failures.
    }
}

export function applyVideoSpeed(
    video: HTMLVideoElement | null,
    speed: number
): void {
    if (video && Number.isFinite(speed) && speed > 0) {
        try {
            video.playbackRate = speed;
        } catch {
            // Ignore transient native media setter failures.
        }
    }
}

/**
 * APK-MOBILE.md, 4.24: watched faster than it comes in, a channel catches up
 * with its present, runs dry, stops, and would start again as fast, without
 * end. Dry, it goes on at 1x. A jump empties it for a moment too: that one
 * keeps its speed.
 */
export function slowDryChannel(
    video: HTMLVideoElement,
    event: Event | undefined,
    options: WebVideoMetadataOptions
): void {
    if (
        event?.type === 'waiting' &&
        video.playbackRate > 1 &&
        !video.seeking &&
        readVideoIsLive(video, options)
    ) {
        applyVideoSpeed(video, 1);
    }
}

export function applyTrackSelection<T = number>(
    setter: ((value: T) => void | Promise<void>) | undefined,
    id: T,
    refresh: () => void
): void {
    if (!setter) {
        return;
    }
    try {
        const result = setter(id);
        if (result) {
            void result.then(refresh, () => undefined);
            return;
        }
        refresh();
    } catch {
        // Engine adapters may reject selection while changing source.
    }
}

export function isVideoStalled(video: HTMLVideoElement | null): boolean {
    if (!video || video.readyState === undefined) {
        return false;
    }
    return !video.paused && !video.ended && video.readyState < HAVE_FUTURE_DATA;
}

export function normalizeVideoDuration(
    duration: number,
    isLive: boolean
): number | null {
    if (isLive || !Number.isFinite(duration) || duration <= 0) {
        return null;
    }
    return duration;
}

/** Kept between the jump and the newest data, so playback does not stall. */
export const LIVE_EDGE_MARGIN_SECONDS = 1;

/**
 * « Revenir au direct » on a `<video>`: ahead by the measured delay, never
 * past the newest data the element holds (its seekable end, else its
 * buffered end — what mpegts.js has received while paused), then playing.
 */
export function jumpVideoTowardLive(
    video: HTMLVideoElement | null,
    behindSeconds: number
): void {
    if (!video) {
        return;
    }
    const edge =
        lastRangeEnd(video.seekable) ?? lastRangeEnd(video.buffered) ?? null;
    if (edge !== null && Number.isFinite(behindSeconds) && behindSeconds > 0) {
        const target = Math.min(
            video.currentTime + behindSeconds,
            edge - LIVE_EDGE_MARGIN_SECONDS
        );
        if (target > video.currentTime) {
            try {
                video.currentTime = target;
            } catch {
                // A source that refuses the seek just resumes where it is.
            }
        }
    }
    if (video.paused) {
        void video.play().catch(() => undefined);
    }
}

/**
 * Left alone at the old end of what a live channel holds. The browser, its
 * memory full, only frees what is behind the picture: from the very end it
 * would find nothing, and the channel would stop coming in.
 */
export const LIVE_HELD_MARGIN_SECONDS = 15;

/** Idea 43: the unbroken stretch of a live channel held around the picture. */
export function readLiveHeld(
    video: HTMLVideoElement | null
): PlayerLiveHeld | null {
    try {
        const ranges = video?.buffered;
        const place = video?.currentTime ?? NaN;
        for (let at = 0; at < (ranges?.length ?? 0); at += 1) {
            const start = ranges?.start(at) ?? NaN;
            const end = ranges?.end(at) ?? NaN;
            if (start <= place && place <= end) {
                return {
                    behindSeconds: Math.max(
                        0,
                        place - start - LIVE_HELD_MARGIN_SECONDS
                    ),
                    aheadSeconds: Math.max(
                        0,
                        end - place - LIVE_EDGE_MARGIN_SECONDS
                    ),
                };
            }
        }
    } catch {
        // The source is changing: nothing is held.
    }
    return null;
}

/** ±10 s on a live channel, never out of what is held. */
export function jumpInsideLive(
    video: HTMLVideoElement | null,
    deltaSeconds: number
): void {
    const held = readLiveHeld(video);
    if (!video || !held || !Number.isFinite(deltaSeconds)) {
        return;
    }
    const step = Math.max(
        -held.behindSeconds,
        Math.min(deltaSeconds, held.aheadSeconds)
    );
    if (step !== 0) {
        try {
            video.currentTime += step;
        } catch {
            // A source that refuses the jump stays where it is.
        }
    }
}

function lastRangeEnd(ranges: TimeRanges | null | undefined): number | null {
    try {
        const count = ranges?.length ?? 0;
        if (!ranges || count === 0) {
            return null;
        }
        const end = ranges.end(count - 1);
        return Number.isFinite(end) && end > 0 ? end : null;
    } catch {
        return null;
    }
}

export function hasSeekableRange(video: HTMLVideoElement | null): boolean {
    try {
        return (video?.seekable?.length ?? 0) > 0;
    } catch {
        return false;
    }
}

/**
 * 3R-SAUT-SANS-RANGE-RETOUR-A-0-F4: a film whose server answers without
 * `Range` (nor a length) is a stream to Chromium, which then lets it jump
 * nowhere: its one seekable range is [0, 0], the whole film long. Any jump —
 * ±10 s, the bar, the resume point — lands on 0. Measured on 10 Dec 2026 in
 * Electron (`notes/fenetre-4-travail/apres-nuit-10dec/reprise-saut-ignore/
 * sonde-2135.txt`): +10 s at 0:24 went to 0:00 at once; the same film with
 * `Range` went from 1:24 to 1:34.
 */
export function canJumpNowhere(video: HTMLVideoElement | null): boolean {
    try {
        const ranges = video?.seekable;
        return ranges?.length === 1 && ranges.end(0) <= ranges.start(0);
    } catch {
        return false;
    }
}

export function readVideoVolume(video: HTMLVideoElement | null): number {
    if (!video) {
        return 1;
    }
    return video.muted ? 0 : video.volume;
}

export function readVideoDuration(
    video: HTMLVideoElement | null,
    options: WebVideoMetadataOptions
): number {
    if (options.getDuration) {
        const duration = options.getDuration();
        if (!Number.isNaN(duration)) {
            return duration;
        }
    }
    return video?.duration ?? NaN;
}

export function readVideoIsLive(
    video: HTMLVideoElement | null,
    options: WebVideoMetadataOptions
): boolean {
    return options.isLive
        ? options.isLive()
        : readVideoDuration(video, options) === Number.POSITIVE_INFINITY;
}

export function mapVideoStatus(video: HTMLVideoElement | null): PlayerStatus {
    if (!video) {
        return 'idle';
    }
    if (isCutInPause(video)) {
        return 'paused';
    }
    if (video.error) {
        return 'error';
    }
    if (video.ended) {
        return 'ended';
    }
    if (video.networkState === NETWORK_EMPTY) {
        return 'idle';
    }
    if (video.paused) {
        return 'paused';
    }
    return video.readyState < HAVE_FUTURE_DATA ? 'loading' : 'playing';
}
