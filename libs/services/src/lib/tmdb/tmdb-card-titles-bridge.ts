type Desktop = NonNullable<Window['electron']>;

/**
 * Where the cards' names are kept, and which cards are to name: the PC's
 * database, through its worker, or the phone app itself (`PhoneCardNames`).
 */
export type CardTitlesBridge = Required<
    Pick<
        Desktop,
        | 'dbGetTmdbCardTitles'
        | 'dbGetTmdbCardTitleCandidates'
        | 'dbSetTmdbCardTitles'
    >
> &
    Pick<
        Desktop,
        | 'tmdbCardTitlesStartMs'
        | 'onTmdbCardTitlesKick'
        // C161 c: optional, an older main has no such call.
        | 'dbGetTmdbCardPosters'
        // C204 d: optional too (the copies without a name, their posters).
        | 'dbGetTmdbCardTitlesUnnamed'
        | 'dbGetTmdbCardProviderPosters'
        // C204 c: optional too (a tied film's provider sheet).
        | 'dbGetTmdbCardProviderSheet'
        // C419 A: optional too (a match's unnamed copies, a sheet's name).
        | 'dbGetTmdbCardTitlesOfMatch'
    > & {
        /** From a kick to its pass, when it is not the PC's own delay. */
        readonly afterKickMs?: number;
        /** Between two TMDB requests, when it is not the PC's own pause. */
        readonly pauseMs?: number;
        /** The names learnt never sort a grid again under his finger. */
        readonly keepsOrder?: boolean;
    };

export type CardPostersBridge = CardTitlesBridge &
    Required<Pick<Desktop, 'dbGetTmdbCardPosters'>>;

/** Null on the web, in the phone app, and under an older main. */
export function desktopCardTitles(): CardTitlesBridge | null {
    const electron =
        typeof window !== 'undefined' ? window.electron : undefined;
    return electron?.dbGetTmdbCardTitles &&
        electron.dbGetTmdbCardTitleCandidates &&
        electron.dbSetTmdbCardTitles
        ? (electron as CardTitlesBridge)
        : null;
}
