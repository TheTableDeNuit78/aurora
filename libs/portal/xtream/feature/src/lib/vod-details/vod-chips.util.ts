import { fileBytes, parseDurationSeconds } from '@iptvnator/portal/shared/util';

/** The fields of a movie's info that tell its length, as providers send them. */
export interface VodLengthFields {
    readonly duration_secs?: number | string | null;
    readonly duration?: string | null;
    readonly episode_run_time?: number | string | null;
}

/** A film shorter than this is a stub, a trailer or minutes sent as seconds. */
const SHORTEST_FILM_SECONDS = 600;

/**
 * A movie's length in seconds, from the three fields its info may carry:
 * `duration_secs`, read as a number even when it comes as text (« 5040 »:
 * every one of twelve recent films of Hugo's provider, which the sheet
 * then showed with no length at all — window 5, 22 Nov 2026); the clock
 * `duration` (« 02:01:00 »); and `episode_run_time`, in minutes, where the
 * TMDB merge puts the runtime the provider lacks (`tmdb-merge.ts:178`). The
 * first that lasts ten minutes wins: four of those twelve sent their
 * minutes as seconds (« 121 » beside « 02:01:00 »), which the old sheet
 * also stepped over (`MovieDetailPage.tsx:272-273`: the provider's length
 * from ten minutes, else TMDB's). A real short film keeps its own.
 */
export function vodLengthSeconds(
    info: VodLengthFields | null | undefined
): number {
    const minutes = Number(info?.episode_run_time);
    const candidates = [
        Number(info?.duration_secs),
        parseDurationSeconds(info?.duration ?? undefined),
        Number.isFinite(minutes) ? Math.round(minutes * 60) : 0,
    ].map((seconds) => (Number.isFinite(seconds) && seconds > 0 ? seconds : 0));
    return (
        candidates.find((seconds) => seconds >= SHORTEST_FILM_SECONDS) ??
        candidates.find((seconds) => seconds > 0) ??
        0
    );
}

/**
 * Idea 133: the film's file, from the bitrate and the length its provider
 * scanned. Never with TMDB's length (`episode_run_time`): another cut of the
 * film would say another size.
 */
export function vodFileBytes(
    info: (VodLengthFields & { readonly bitrate?: unknown }) | null | undefined
): number | null {
    const seconds = vodLengthSeconds({
        duration_secs: info?.duration_secs,
        duration: info?.duration,
    });
    return seconds >= SHORTEST_FILM_SECONDS
        ? fileBytes(info?.bitrate, seconds)
        : null;
}

const FILE_EXTENSION = /^\.?([a-z0-9]{1,6})$/i;

/** « .mkv »: the file's format at the provider, with its dot. */
export function fileExtensionChipLabel(
    extension: string | null | undefined
): string | null {
    const match = extension?.trim().match(FILE_EXTENSION);
    return match ? `.${match[1]}` : null;
}
