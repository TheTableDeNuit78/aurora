import { TMDB_POSTER_SIZE } from '@iptvnator/shared/tmdb';

/**
 * The Home screen's pictures, sharp and never broken (Hugo, 17 Nov 2026 at
 * 20:30: « si on peut avoir de meilleurs images en bonnes qualites tout le
 * temps , bien cadre »).
 *
 * Measured on Hugo's catalogue that evening (131,619 films and series,
 * `notes/mesures-hooks/tailles-images.cjs`): 87.9 % of the posters are
 * TMDB's 600×900, but 6,103 (4.6 %) are its 154-px rendition — blurred once
 * a card or the showcase draws them larger — and 145 name a TMDB size with
 * no file, which TMDB always answers with a 404 (the old Aurora's
 * `hebergeurs-morts.ts` had met the same dead address).
 */
const TMDB_IMAGE =
    /^(https?:\/\/(?:image\.tmdb\.org|127\.0\.0\.1:\d+)\/t\/p\/)([^/?#]+)(\/[^/?#]{2,})?\/?([?#].*)?$/i;

/** Whether TMDB serves this picture. */
export const isTmdbImage = (url: string) => TMDB_IMAGE.test(url);

/** TMDB renditions narrower than a sharp poster card or showcase needs. */
const SMALL_TMDB_SIZES = new Set([
    'w45',
    'w92',
    'w154',
    'w185',
    'w300',
    'w342',
]);

/**
 * A poster address to draw: a small TMDB rendition asks for the same file at
 * the poster size the rest of the app uses; a TMDB size with no file, or an
 * empty address, gives no picture at all (the card shows its fallback at
 * once instead of a request bound to fail). Any other address is kept.
 */
export function dashboardPosterUrl(
    url: string | null | undefined
): string | undefined {
    const trimmed = url?.trim();
    if (!trimmed) return undefined;
    const tmdb = TMDB_IMAGE.exec(trimmed);
    if (!tmdb) return trimmed;
    const [, base, size, file, query = ''] = tmdb;
    if (!file) return undefined;
    return SMALL_TMDB_SIZES.has(size.toLowerCase())
        ? `${base}${TMDB_POSTER_SIZE}${file}${query}`
        : trimmed;
}

/** The widest TMDB backdrop below `original` (its sizes: w300, w780, w1280, original). */
export const TMDB_SHARP_BACKDROP_WIDTH = 1280;

/**
 * A showcase backdrop sharp on the screen it is drawn on (Hugo, 17 Nov 2026
 * at 22:12: « en bonne qualité et bien cadrée »). Measured that evening on
 * his 2560-px screen: the showcase is 2554 px wide and drew TMDB's w1280
 * rendition at 2707 px — enlarged 2.1×, blurred —, while the `original` of
 * the same four titles is 2876 to 3840 px wide. So a TMDB address asks for
 * `original` once the screen is wider than w1280, and for w1280 at least
 * otherwise; a TMDB size with no file, or an empty address, gives nothing;
 * any other address is kept.
 */
export function dashboardHeroBackdropUrl(
    url: string | null | undefined,
    screenPixels: number
): string | undefined {
    const trimmed = url?.trim();
    if (!trimmed) return undefined;
    const tmdb = TMDB_IMAGE.exec(trimmed);
    if (!tmdb) return trimmed;
    const [, base, size, file, query = ''] = tmdb;
    if (!file) return undefined;
    const wanted =
        screenPixels > TMDB_SHARP_BACKDROP_WIDTH ||
        size.toLowerCase() === 'original'
            ? 'original'
            : `w${TMDB_SHARP_BACKDROP_WIDTH}`;
    return `${base}${wanted}${file}${query}`;
}

/**
 * The widest a showcase thumbnail is drawn, in CSS pixels
 * (`--vignette: clamp(84px, 7vw, 116px)`, `dashboard-hero.component.scss`;
 * `dashboard-hero-styles.spec.ts` keeps the two equal).
 */
export const HERO_VIGNETTE_CSS_WIDTH = 116;

/** TMDB's smallest backdrop rendition, sharp up to its own 300 px. */
const TMDB_VIGNETTE_WIDTH = 300;

/**
 * A showcase thumbnail's picture: the showcase drew TMDB's 2880- to 3840-px
 * `original` backdrops at 116 px at most (29 Nov 2026,
 * `notes/fenetre-5-travail/s2-14/sonde-2.json`). So a TMDB address asks for
 * the same file at w300 — sharp up to 300 / 116 ≈ 2.586 device pixels per
 * CSS pixel —, at
 * w780 on a denser screen; a TMDB size with no file, or an empty address,
 * gives nothing; any other address is kept. A pixel ratio that is not a
 * finite positive number counts as 1.
 *
 * For a wide (backdrop) picture only: w300 is a TMDB backdrop size, not a
 * poster size — the caller keeps a poster as it is (`libHeroVignetteWide` of
 * `DashboardHeroVignetteDirective`).
 */
export function dashboardHeroVignetteUrl(
    url: string | null | undefined,
    devicePixelRatio: number
): string | undefined {
    const trimmed = url?.trim();
    if (!trimmed) return undefined;
    const tmdb = TMDB_IMAGE.exec(trimmed);
    if (!tmdb) return trimmed;
    const [, base, , file, query = ''] = tmdb;
    if (!file) return undefined;
    const ratio =
        Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
            ? devicePixelRatio
            : 1;
    const wanted =
        HERO_VIGNETTE_CSS_WIDTH * ratio > TMDB_VIGNETTE_WIDTH ? 'w780' : 'w300';
    return `${base}${wanted}${file}${query}`;
}

/**
 * A wide (16:9) card's picture: the title's wide image when it has one —
 * framed for that shape —, else its poster; with the poster kept as the
 * fallback should the wide image fail to load.
 */
export function dashboardWideCardImages(item: {
    backdrop_url?: string | null;
    poster_url?: string | null;
}): { imageUrl?: string; fallbackImageUrl?: string } {
    const wide = dashboardPosterUrl(item.backdrop_url);
    const poster = dashboardPosterUrl(item.poster_url);
    if (!wide) return { imageUrl: poster };
    return {
        imageUrl: wide,
        fallbackImageUrl: poster && poster !== wide ? poster : undefined,
    };
}
