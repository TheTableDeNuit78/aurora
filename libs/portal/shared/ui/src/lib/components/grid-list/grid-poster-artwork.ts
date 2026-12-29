import { signal } from '@angular/core';
import type { TmdbCardPostersService } from '@iptvnator/services';
import type { PosterTwins } from '@iptvnator/ui/components';

/**
 * C161 c: a film's or a series' TMDB poster, by its provider's name; none in
 * a channels' grid, nor for a card that asks TMDB itself (`ownPosterOnly`,
 * « Mes fichiers »). Out of the component, whose lines are counted (eslint
 * max-lines, 400).
 */
export function tmdbPosterOf(
    posters: Pick<TmdbCardPostersService, 'posterOf'>,
    item: {
        title?: string;
        o_name?: string;
        name?: string;
        ownPosterOnly?: boolean;
    },
    type: string
): string | undefined {
    const kind =
        type === 'series'
            ? 'series'
            : type === 'vod' || type === 'movie'
              ? 'movie'
              : undefined;
    return kind && !item.ownPosterOnly
        ? posters.posterOf(item.title ?? item.o_name ?? item.name, kind)
        : undefined;
}

/**
 * The picture a grid's card draws, and what broke. A failed address is
 * remembered so the template re-renders the next one, then the fallback
 * branch (placeholder, default poster or letters) — and the posters-only
 * overlay can pin the title, since a default poster identifies nothing.
 *
 * C160 b (Hugo, 27 Nov 2026 at 16:55: « C160 B »): a poster that breaks under
 * a TMDB file name is asked of image.tmdb.org next, or first once its site is
 * dead for the session ({@link PosterTwins}); a channel's logo keeps its one
 * address.
 *
 * C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): a film's or a series' card
 * whose addresses all broke, or that has none, draws last the poster TMDB
 * gave its name (`last`), before its letters — asked only then.
 */
export class GridPosterArtwork {
    private readonly failedUrls = signal<ReadonlySet<string>>(new Set());

    constructor(private readonly twins: PosterTwins) {}

    /**
     * The address to draw for `poster`: the first not broken — its own, then
     * its TMDB twin unless `ownOnly`, then `last` (not for a logo) —, none
     * once every one broke.
     */
    shown(
        poster: string | undefined,
        ownOnly: boolean,
        last?: () => string | undefined
    ): string | undefined {
        const failed = this.failedUrls();
        if (ownOnly) return poster && !failed.has(poster) ? poster : undefined;
        const alive = (url: string | undefined) =>
            this.twins
                .cardAddresses(url)
                .find((address) => !failed.has(address));
        return alive(poster) ?? alive(last?.());
    }

    hasFailed(address: string): boolean {
        return this.failedUrls().has(address);
    }

    /** An image's `error`: its address is remembered, told, and hidden. */
    broke(event: Event, address: string): void {
        this.failedUrls.update((failedUrls) => {
            const nextFailedUrls = new Set(failedUrls);
            nextFailedUrls.add(address);

            return nextFailedUrls;
        });
        this.twins.broke(address);
        (event.target as HTMLImageElement | null)?.style.setProperty(
            'display',
            'none'
        );
    }

    /** A poster's `load`: its site is alive. */
    drew(address: string): void {
        this.twins.drew(address);
    }
}
