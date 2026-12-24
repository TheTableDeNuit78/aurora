/** Position report an engine emits on every media time update. */
export interface PlayerTimeUpdate {
    readonly currentTime: number;
    readonly duration: number;
    /**
     * Whether the media was actually playing — not paused and not seeking.
     * Seeks of paused media also move the position; only playing reports
     * count towards the "really played" history confirmation. Left undefined
     * by an engine that cannot tell.
     */
    readonly playing?: boolean;
    /**
     * 5-FILM-SON-RETENU-APRES-FERMETURE: the sound the relay read in the film
     * it plays, kept with its position.
     */
    readonly audioCodec?: string;
}

/**
 * Hears where the film is, about four times a second. Always handed down as
 * an input, never listened to as an output: a listener written in a template
 * checks its page, and every page above it, again at each report
 * (5-FILM-TEMPS-REVERIFIE-LA-FICHE-F1).
 */
export type HearPlayerTime = (event: PlayerTimeUpdate) => void;
