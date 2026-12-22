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
    return pickTextlessBackdrops(backdrops, 1)[0] ?? null;
}

/**
 * The second-best backdrop with no text on it, by the same ranking, never
 * the first one's file (C261, Hugo, 1 Dec 2026 at 03:36: « Et la deuxième
 * image, oui »: Films' and Series' showcase fades to it at half time).
 */
export function pickSecondTextlessBackdrop(
    backdrops: readonly TmdbBackdropImage[] | undefined
): string | null {
    return pickTextlessBackdrops(backdrops, 2)[1] ?? null;
}

/**
 * The best `count` textless backdrops, best first, each file once. The sort
 * is stable, so TMDB's own order still breaks a tie.
 */
function pickTextlessBackdrops(
    backdrops: readonly TmdbBackdropImage[] | undefined,
    count: number
): string[] {
    const ranked = (backdrops ?? [])
        .filter((image) => image.iso_639_1 == null && image.file_path?.trim())
        .sort((a, b) => (ranksAbove(a, b) ? -1 : ranksAbove(b, a) ? 1 : 0));
    const paths: string[] = [];
    for (const image of ranked) {
        const path = image.file_path as string;
        if (!paths.includes(path)) {
            paths.push(path);
        }
        if (paths.length >= count) {
            break;
        }
    }
    return paths;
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
 * Keeps the two textless backdrops the app shows and drops the appended
 * `images` list, which would otherwise be cached with every title. Both keys
 * are always set (`null` when there is none), so a payload fetched this way
 * is told apart from one cached before.
 */
export function withTextlessBackdrop<T extends TmdbDetails>(
    details: TmdbDetailsWithImages<T>
): T {
    if (!details || typeof details !== 'object') {
        return details;
    }
    const { images, ...rest } = details;
    const [first = null, second = null] = pickTextlessBackdrops(
        images?.backdrops,
        2
    );
    return {
        ...rest,
        textless_backdrop_path: first,
        textless_backdrop_path_2: second,
    } as unknown as T;
}
