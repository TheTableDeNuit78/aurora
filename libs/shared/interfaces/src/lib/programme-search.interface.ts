/**
 * Idea 57 (Hugo's list of December 2026): « tu tapes « Koh-Lanta » dans la
 * Recherche : en plus des films et des séries, « À la télé », avec la chaîne
 * et l'heure ». Asked of the guide already on the PC, never of the provider.
 */
export interface ProgrammeSearchRequest {
    readonly playlistId: string;
    readonly term: string;
    /** Now, at the provider's clock (`epgProviderClockMs`). */
    readonly nowMs: number;
    /** « Sans ce que tu as caché »: the hidden categories stay out. */
    readonly excludeHidden: boolean;
    /** The channels looked at, in the guide: theirs come before the others'. */
    readonly ahead?: readonly number[];
}

/** A channel of the account that shows the programme. */
export interface ProgrammeSearchChannel {
    readonly xtreamId: number;
    readonly categoryId: number;
    readonly title: string;
    readonly posterUrl: string | null;
}

/** A programme on now or to come, as the guide holds it. */
export interface ProgrammeSearchHit {
    readonly title: string;
    readonly description: string | null;
    /** ISO dates at the provider's clock (`epgDisplayTimeMs` to show them). */
    readonly start: string;
    readonly stop: string;
    /** The account's channels that show it, in its own order; one at least. */
    readonly channels: readonly ProgrammeSearchChannel[];
}
