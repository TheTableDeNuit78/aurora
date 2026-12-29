/** TMDB's widths between a card and a phone's whole screen: each serves a poster and a wide picture. */
const TMDB_WIDTHS = [342, 500, 780, 1280];
const TMDB_PICTURE =
    /^(https?:\/\/image\.tmdb\.org\/t\/p\/)(?:w(\d+)\w*|original)(\/[^/?#]+)$/i;

/** Home's posters on a phone (`$phone-poster-width`, `_dashboard-rail-geometry.scss`). */
const RAIL_POSTER = 112;
/**
 * Films' grid on a phone (`grid-list-phone.scss`): columns of 104px at the
 * least, 10px apart, 16px on each side of the page.
 */
const GRID = { column: 104, gap: 10, sides: 32 };

/**
 * The widest a phone draws a poster card, in CSS pixels: one size for all its
 * screens, so that a poster seen on one is already there on the next.
 */
export function phonePosterWidth(screen: number): number {
    const room = screen - GRID.sides + GRID.gap;
    const columns = Math.max(1, Math.floor(room / (GRID.column + GRID.gap)));
    return Math.max(RAIL_POSTER, room / columns - GRID.gap);
}

/**
 * The widest a PC draws a poster card, in CSS pixels: the largest cover size
 * (220px, `_cover-size.scss`), three columns of it sharing the room of a
 * fourth that does not fit, 16px apart (`grid-list-aurora.scss`). « Reprendre »
 * (254px) and the sheet's poster (220px) are narrower. One size for all the
 * PC's screens too: a poster seen on one is already there on the next.
 */
const PC_COVER = { widest: 220, gap: 16, columns: 3 };
export const PC_POSTER_WIDTH =
    ((PC_COVER.widest + PC_COVER.gap) * (PC_COVER.columns + 1)) /
        PC_COVER.columns -
    PC_COVER.gap;

/**
 * The same TMDB picture at its smallest size sharp over `pixels` device
 * pixels, or null: `url` is that size already, or is not TMDB's.
 */
export function tmdbPictureOver(url: string, pixels: number): string | null {
    const tmdb = TMDB_PICTURE.exec(url.trim());
    const width = TMDB_WIDTHS.find((one) => one >= pixels);
    if (!tmdb || !width) return null;
    const given = Number(tmdb[2] ?? Infinity);
    if (given >= pixels && given <= width) return null;
    return `${tmdb[1]}w${width}${tmdb[3]}`;
}
