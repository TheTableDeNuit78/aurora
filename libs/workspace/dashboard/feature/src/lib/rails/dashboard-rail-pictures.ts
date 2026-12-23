import { inject, signal } from '@angular/core';
import { TmdbCardPostersService } from '@iptvnator/services';
import { PosterTwins } from '@iptvnator/ui/components';
import type { DashboardRailCard } from './dashboard-rail.component';

/**
 * The pictures of a rail's cover cards, and what broke. Out of the component,
 * whose lines are counted (eslint max-lines, 400).
 *
 * A film's or a series' picture is asked for as Films' cards do
 * (`GridPosterArtwork`, whose library would put the web players on the first
 * route): each of its addresses, then the same file at TMDB
 * ({@link PosterTwins}), and last the poster TMDB gave its name. A favourite
 * of a dead site (« AR - An Easy Girl (2019) », 20 Dec 2026) showed an icon.
 */
export class DashboardRailPictures {
    private readonly twins = inject(PosterTwins);
    private readonly tmdbPosters = inject(TmdbCardPostersService);
    private readonly broken = signal<ReadonlySet<string>>(new Set());

    /**
     * The picture a card draws: its own; once that failed to load, its
     * fallback (a wide card's poster); else none, and the card's icon shows.
     */
    of(card: DashboardRailCard): string | null {
        const broken = this.broken();
        // A site another row found dead: this row's next cards skip it too.
        this.twins.deadSites();
        const type = card.contentType;
        const catalog = type === 'movie' || type === 'series';
        const addresses = catalog
            ? [
                  ...this.twins.addresses(card.imageUrl),
                  ...this.twins.addresses(card.fallbackImageUrl),
              ]
            : [card.imageUrl, card.fallbackImageUrl];
        const own = addresses.find((url) => url && !broken.has(url));
        if (own || !catalog) return own ?? null;
        const tmdb = this.tmdbPosters.posterOf(card.title, type);
        return tmdb && !broken.has(tmdb) ? tmdb : null;
    }

    /** An image's `error`: the card draws its next address. */
    broke(url: string): void {
        this.broken.update((broken) => new Set(broken).add(url));
        this.twins.broke(url);
    }

    /**
     * A picture drawn under `row`: its site is alive (`PosterTwins`). One
     * native listener for the row (`load` does not bubble, so captured): a
     * template `(load)` would redraw the row at each picture.
     */
    watch(row: HTMLElement): void {
        row.addEventListener(
            'load',
            ({ target }) =>
                this.twins.drew((target as Element).getAttribute('src')),
            true
        );
    }
}
