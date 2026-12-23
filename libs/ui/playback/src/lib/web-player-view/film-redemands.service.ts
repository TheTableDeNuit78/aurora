import { DestroyRef, inject, Injectable } from '@angular/core';

interface FollowedFilm {
    /** The addresses its player may be reading. */
    readonly urls: () => readonly string[];
    readonly mayGoOn: (cut: boolean) => Promise<boolean>;
}

/**
 * 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1: answers the PC when Chromium asks by
 * itself for the rest of a film whose connection was cut, or closed long ago
 * (`media-redemand-gate.ts`). One for the page: the main process waits for
 * one answer, while the mini player and a sheet may both be there. An address
 * nobody follows (a trailer, the sound's relay) goes on as before.
 */
@Injectable({ providedIn: 'root' })
export class FilmRedemandsService {
    private readonly films = new Set<FollowedFilm>();

    constructor() {
        window.electron?.onFilmRedemand?.((url, cut) => this.mayGoOn(url, cut));
    }

    /** IDEE-160: asleep, it asks here before its next request, however soon. */
    rested(film: Pick<FollowedFilm, 'urls'>): void {
        window.electron?.filmsRested?.(film.urls().map(asRequested));
    }

    follow(film: FollowedFilm): () => void {
        this.films.add(film);
        return () => this.films.delete(film);
    }

    private async mayGoOn(url: string, cut: boolean): Promise<boolean> {
        const asked = asRequested(url);
        const answers = await Promise.all(
            [...this.films]
                .filter((film) =>
                    film.urls().some((mine) => asRequested(mine) === asked)
                )
                .map((film) => film.mayGoOn(cut))
        );
        return answers.every(Boolean);
    }
}

/**
 * Follows the film of the player being built, until it is destroyed. What it
 * returns says that this film fell asleep.
 */
export function followFilmRedemands(
    urls: FollowedFilm['urls'],
    mayGoOn: FollowedFilm['mayGoOn']
): () => void {
    const redemands = inject(FilmRedemandsService);
    const stop = redemands.follow({ urls, mayGoOn });
    inject(DestroyRef).onDestroy(stop);
    return () => redemands.rested({ urls });
}

/** An address as the network layer writes it. */
function asRequested(url: string): string {
    try {
        const { href, hash } = new URL(url);
        return hash ? href.slice(0, -hash.length) : href;
    } catch {
        return url;
    }
}
