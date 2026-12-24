/** A jump closes the film's answer, then opens another one. */
export const FILM_LET_GO_MS = 30_000;

/** The answers open on each film. */
const reading = new Map<string, number>();
const letGoAt = new Map<string, number>();

/**
 * Idea 148: a film watched while it downloads (idea 131) is not held for a
 * game: it would stop on the other screen. Returns what lets it go.
 */
export function noteFilmWatched(filePath: string): () => void {
    reading.set(filePath, (reading.get(filePath) ?? 0) + 1);
    return () => {
        const left = (reading.get(filePath) ?? 1) - 1;
        if (left > 0) reading.set(filePath, left);
        else reading.delete(filePath);
        letGoAt.set(filePath, Date.now());
    };
}

export function isFilmWatched(filePath: string): boolean {
    const letGo = letGoAt.get(filePath);
    return (
        reading.has(filePath) ||
        (letGo !== undefined && Date.now() - letGo < FILM_LET_GO_MS)
    );
}
