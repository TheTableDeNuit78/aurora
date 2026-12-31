/**
 * 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4: the films read before their
 * player is there (`FilmAhead.press`). The first player that begins one takes
 * it up: one place on the account all along, and one stop, that player's.
 */
export class PlayingAhead {
    private readonly waiting = new Set<{
        readonly url: string;
        readonly stop: () => void;
    }>();

    /**
     * `stop` says the stream stopped. The function returned says it stopped
     * with no player; nothing once taken up.
     */
    add(url: string, stop: () => void): () => void {
        const film = { url, stop };
        this.waiting.add(film);
        return () => {
            if (this.waiting.delete(film)) stop();
        };
    }

    /** Its player is there: the stop is that player's from here on. */
    takeUp(url: string): (() => void) | undefined {
        for (const film of this.waiting)
            if (film.url === url) {
                this.waiting.delete(film);
                return film.stop;
            }
        return undefined;
    }
}
