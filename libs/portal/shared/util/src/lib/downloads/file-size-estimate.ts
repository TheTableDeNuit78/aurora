import { parseDurationSeconds } from '../detail/playback-progress';

/**
 * Above this, a bitrate cannot be kb/s (a UHD Blu-ray peaks near 128 Mb/s):
 * a panel sending bits per second there is not read as a fact.
 */
export const MAX_PLAUSIBLE_KBPS = 200_000;

/** A clock (« 00:42:10 ») shorter than this says nothing of an episode. */
const SHORTEST_CLOCK_SECONDS = 60;
/** Under this, `duration_secs` may be minutes sent as seconds (« 42 »). */
const SHORTEST_BARE_SECONDS = 300;

/**
 * Ideas 133 and 141: a file's size before it is downloaded, from the bitrate
 * and the length its provider gives. Measured on 23 Dec 2026 on three real
 * files of Hugo's: within 0.1 % of their size. His provider refuses to say it
 * when asked without reading the file, and reading takes the account's place:
 * nothing is asked. `null` when either is missing: no size beats a wrong one.
 */
export function fileBytes(kbps: unknown, seconds: number): number | null {
    const rate =
        typeof kbps === 'string' && kbps.trim() !== '' ? Number(kbps) : kbps;
    if (
        typeof rate !== 'number' ||
        !(rate > 0 && rate <= MAX_PLAUSIBLE_KBPS) ||
        !(seconds > 0)
    ) {
        return null;
    }
    return Math.round(rate * 125 * seconds);
}

interface ScannedEpisodeInfo {
    readonly bitrate?: unknown;
    readonly duration?: unknown;
    readonly duration_secs?: unknown;
}

/** An episode's, from its own `info`; panels send `[]` when they have none. */
export function episodeFileBytes(episode: {
    readonly info?: unknown;
}): number | null {
    const { info } = episode;
    if (!info || typeof info !== 'object' || Array.isArray(info)) {
        return null;
    }
    const { bitrate, duration, duration_secs } = info as ScannedEpisodeInfo;
    const clock =
        typeof duration === 'string' ? parseDurationSeconds(duration) : 0;
    const bare = Number(duration_secs);
    if (clock >= SHORTEST_CLOCK_SECONDS) return fileBytes(bitrate, clock);
    return bare >= SHORTEST_BARE_SECONDS ? fileBytes(bitrate, bare) : null;
}

/**
 * Several files together. Those without a size count as the others do on
 * average; `null` when fewer than half of them have one.
 */
export function batchFileBytes(
    sizes: readonly (number | null)[]
): number | null {
    let total = 0;
    let known = 0;
    for (const size of sizes) {
        if (size === null) continue;
        total += size;
        known += 1;
    }
    return known === 0 || known * 2 < sizes.length
        ? null
        : Math.round((total * sizes.length) / known);
}
