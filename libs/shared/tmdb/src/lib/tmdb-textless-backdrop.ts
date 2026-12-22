import type { TmdbDetails } from './tmdb.types';

/** One entry of TMDB's appended `images.backdrops`. */
export interface TmdbBackdropImage {
    readonly file_path?: string | null;
    /** `null`: no text on the image (TMDB's "no language"). */
    readonly iso_639_1?: string | null;
    readonly vote_average?: number;
    readonly vote_count?: number;
    readonly width?: number;
}

/** A details payload as TMDB sends it with `images` appended. */
export type TmdbDetailsWithImages<T extends TmdbDetails> = T & {
    images?: { backdrops?: readonly TmdbBackdropImage[] };
};

/**
 * The best backdrop with no text on it: the highest vote average, then the
 * most votes, then the widest; TMDB's own order breaks a tie. A backdrop with
 * a title written on it would fight the title the app writes over it (Hugo's
 * order of images, 17 Nov 2026: the best wide image without text first).
 */
export function pickTextlessBackdrop(
    backdrops: readonly TmdbBackdropImage[] | undefined
): string | null {
    let best: TmdbBackdropImage | null = null;
    for (const image of backdrops ?? []) {
        if (image.iso_639_1 != null || !image.file_path?.trim()) {
            continue;
        }
        if (!best || ranksAbove(image, best)) {
            best = image;
        }
    }
    return best?.file_path ?? null;
}

function ranksAbove(a: TmdbBackdropImage, b: TmdbBackdropImage): boolean {
    const keys = (image: TmdbBackdropImage) => [
        image.vote_average ?? 0,
        image.vote_count ?? 0,
        image.width ?? 0,
    ];
    const [left, right] = [keys(a), keys(b)];
    for (let i = 0; i < left.length; i++) {
        if (left[i] !== right[i]) {
            return left[i] > right[i];
        }
    }
    return false;
}

/**
 * Keeps the one textless backdrop the app shows and drops the appended
 * `images` list, which would otherwise be cached with every title. The key
 * is always set (`null` when there is none), so a payload fetched this way
 * is told apart from one cached before.
 */
export function withTextlessBackdrop<T extends TmdbDetails>(
    details: TmdbDetailsWithImages<T>
): T {
    if (!details || typeof details !== 'object') {
        return details;
    }
    const { images, ...rest } = details;
    return {
        ...rest,
        textless_backdrop_path: pickTextlessBackdrop(images?.backdrops),
    } as unknown as T;
}
