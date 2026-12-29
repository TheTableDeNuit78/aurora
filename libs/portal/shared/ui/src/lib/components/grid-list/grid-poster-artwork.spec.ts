import { TestBed } from '@angular/core/testing';
import type { PosterTwins } from '@iptvnator/ui/components';
import {
    drawnCardPoster,
    GridPosterArtwork,
    tmdbPosterOf,
} from './grid-poster-artwork';

// C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): a film's or a series' card
// whose addresses all broke draws last the poster TMDB gave its name — never a
// channel's logo, never before its own address and its TMDB twin.
describe('tmdbPosterOf', () => {
    const posters = () => ({
        posterOf: jest.fn(
            (title: string | null | undefined, type: 'movie' | 'series') =>
                `${type}:${title}`
        ),
    });

    it('asks a film by the provider name, as a movie', () => {
        const p = posters();
        expect(tmdbPosterOf(p, { title: 'FR - Jo (1972)' }, 'vod')).toBe(
            'movie:FR - Jo (1972)'
        );
        expect(tmdbPosterOf(p, { name: 'FR - Up (2009)' }, 'movie')).toBe(
            'movie:FR - Up (2009)'
        );
    });

    it('asks a series as a series', () => {
        const p = posters();
        expect(tmdbPosterOf(p, { name: 'FR - Dark' }, 'series')).toBe(
            'series:FR - Dark'
        );
    });

    it('takes the title, then the original name, then the name', () => {
        const p = posters();
        tmdbPosterOf(p, { title: 'T', o_name: 'O', name: 'N' }, 'vod');
        tmdbPosterOf(p, { o_name: 'O', name: 'N' }, 'vod');
        tmdbPosterOf(p, { name: 'N' }, 'vod');
        expect(p.posterOf.mock.calls.map(([title]) => title)).toEqual([
            'T',
            'O',
            'N',
        ]);
    });

    it('never asks for a channel, an unknown grid, nor a card that asks itself', () => {
        const p = posters();
        expect(
            tmdbPosterOf(p, { ownPosterOnly: true, title: 'Dune' }, 'vod')
        ).toBeUndefined();
        expect(tmdbPosterOf(p, { name: 'TF1' }, 'live')).toBeUndefined();
        expect(tmdbPosterOf(p, { name: 'TF1' }, '')).toBeUndefined();
        expect(p.posterOf).not.toHaveBeenCalled();
    });
});

describe('GridPosterArtwork.shown, the TMDB poster last', () => {
    const OWN = 'http://dead.example/poster.jpg';
    const TWIN = 'https://image.tmdb.org/t/p/w500/poster.jpg';
    const TMDB = 'https://image.tmdb.org/t/p/w500/fromPass.jpg';
    const SIZED = 'https://image.tmdb.org/t/p/w342/fromPass.jpg';
    const artwork = () =>
        TestBed.runInInjectionContext(
            () =>
                new GridPosterArtwork({
                    cardAddresses: (poster?: string) =>
                        poster === OWN
                            ? [OWN, TWIN]
                            : poster
                              ? [SIZED, poster]
                              : [],
                    broke: jest.fn(),
                    drew: jest.fn(),
                } as unknown as PosterTwins)
        );
    const broken = (a: GridPosterArtwork, ...addresses: string[]) => {
        for (const address of addresses) {
            a.broke({ target: null } as unknown as Event, address);
        }
    };

    it('keeps its own address, then its twin, before asking', () => {
        const a = artwork();
        const last = jest.fn(() => TMDB);
        expect(a.shown(OWN, false, last)).toBe(OWN);
        broken(a, OWN);
        expect(a.shown(OWN, false, last)).toBe(TWIN);
        expect(last).not.toHaveBeenCalled();
    });

    it('draws the TMDB poster once both broke, or with no address', () => {
        const a = artwork();
        broken(a, OWN, TWIN);
        expect(a.shown(OWN, false, () => TMDB)).toBe(SIZED);
        expect(a.shown(undefined, false, () => TMDB)).toBe(SIZED);
        broken(a, SIZED);
        expect(a.shown(OWN, false, () => TMDB)).toBe(TMDB);
    });

    it('falls to the letters when the TMDB poster breaks too, or is unknown', () => {
        const a = artwork();
        broken(a, OWN, TWIN);
        expect(a.shown(OWN, false, () => undefined)).toBeUndefined();
        broken(a, SIZED, TMDB);
        expect(a.shown(OWN, false, () => TMDB)).toBeUndefined();
    });

    // DEFAUT-IMAGES-PAS-REVENUES-AVEC-INTERNET-F7: seven posters of
    // nine stayed on their letters in Films.
    it('draws again, the network back, the poster and the logo its absence broke', () => {
        const onLine = jest.spyOn(navigator, 'onLine', 'get');
        const network = (there: boolean) => {
            onLine.mockReturnValue(there);
            window.dispatchEvent(new Event(there ? 'online' : 'offline'));
            TestBed.tick();
        };
        const a = artwork();
        network(false);
        broken(a, OWN, TWIN);
        const shown = () => [a.shown(OWN, false), a.shown(OWN, true)];
        expect(shown()).toEqual([undefined, undefined]);
        network(true);
        expect(shown()).toEqual([OWN, OWN]);
        expect(a.hasFailed(OWN)).toBe(false);
        onLine.mockRestore();
    });

    // The mobile app, 4.32: the phone app names the films and series it draws.
    it('tells each film and series drawn with its own address, never a channel nor a card that asks itself', () => {
        const a = artwork();
        const posters = { posterOf: jest.fn(() => TMDB), drawn: jest.fn() };
        const film = { name: 'FR - Up (2009)' };
        const channel = { name: 'TF1' };
        const file = { ownPosterOnly: true, title: 'Dune' };
        expect(drawnCardPoster(a, posters, file, 'vod', OWN, false)).toBe(OWN);
        expect(drawnCardPoster(a, posters, film, 'vod', OWN, false)).toBe(OWN);
        expect(
            drawnCardPoster(a, posters, film, 'series', undefined, false)
        ).toBe(SIZED);
        expect(drawnCardPoster(a, posters, channel, 'live', OWN, true)).toBe(
            OWN
        );
        expect(posters.drawn.mock.calls).toEqual([
            [film.name, 'movie', OWN],
            [film.name, 'series', undefined],
        ]);
    });

    it('never asks for a logo, which keeps its one address', () => {
        const a = artwork();
        const last = jest.fn(() => TMDB);
        broken(a, OWN);
        expect(a.shown(OWN, true, last)).toBeUndefined();
        expect(last).not.toHaveBeenCalled();
    });
});
