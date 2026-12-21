/**
 * The Xtream sheets kept on disk (C145 d1, Hugo, 25 Nov 2026 at 21:00:
 * « C145 fait le meilleur possible ect »): what the renderer writes when a
 * sheet opens or gets a fresh answer or TMDB merge, and what it reads back
 * when a playlist opens, to draw a sheet opened again whole at once.
 */
export type XtreamDetailAnswerKind = 'vod' | 'series';

/**
 * One write: with `answer`, the provider's fresh answer (and its opening);
 * with `merge` only, the TMDB merge drawn with the answer kept; with
 * neither, an opening of a kept sheet.
 */
export interface XtreamDetailAnswerWrite {
    readonly playlistId: string;
    readonly kind: XtreamDetailAnswerKind;
    readonly itemId: string;
    readonly answer?: string;
    readonly merge?: string;
}

/** One kept sheet, as read back. */
export interface KeptXtreamDetailAnswer {
    readonly kind: XtreamDetailAnswerKind;
    readonly itemId: string;
    readonly answer: string;
    readonly merge: string | null;
}
