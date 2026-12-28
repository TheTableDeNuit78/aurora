import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { tellTmdbTitleChoice, tmdbMatchTitleKey } from '@iptvnator/services';
import type { GlobalRecentItem } from '@iptvnator/workspace/dashboard/data-access';
import { DashboardHeroTmdbService } from './dashboard-hero-tmdb.service';
import {
    HERO_VIGNETTE_CSS_WIDTH,
    dashboardHeroBackdropUrl,
    dashboardHeroVignetteUrl,
    dashboardPosterUrl,
    dashboardWideCardImages,
} from './dashboard-image-quality';
import { injectDashboardWideCards } from './dashboard-wide-cards';

const tmdb = (size: string, file = '/3zVHaUphvyc3O5dDEkzJe9Faf3P.jpg') =>
    `https://image.tmdb.org/t/p/${size}${file}`;

// Hugo, 17 Nov 2026 at 20:30: « si on peut avoir de meilleurs images en
// bonnes qualites tout le temps , bien cadre ».
describe('dashboardPosterUrl', () => {
    // C403 C (Hugo, 8 Dec 2026 at 08:18: « 403 c »): every small size of the
    // list, w45 and w300 included — Stryker saw them never tried.
    it.each(['w45', 'w92', 'w154', 'w185', 'w300', 'w342'])(
        'asks TMDB for the same poster at w500 instead of its %s rendition',
        (size) => {
            expect(dashboardPosterUrl(tmdb(size))).toBe(tmdb('w500'));
        }
    );

    it('keeps a poster that is already sharp, and any other host', () => {
        for (const url of [
            tmdb('w600_and_h900_bestv2'),
            tmdb('w500'),
            tmdb('original'),
            'https://m.media-amazon.com/images/M/poster.jpg',
            'http://90.118.1.2/covers/42.png',
        ]) {
            expect(dashboardPosterUrl(url)).toBe(url);
        }
    });

    it('gives no picture for a TMDB size with no file, which always fails', () => {
        expect(dashboardPosterUrl(tmdb('w600_and_h900_bestv2', ''))).toBe(
            undefined
        );
        expect(dashboardPosterUrl(tmdb('w600_and_h900_bestv2', '/'))).toBe(
            undefined
        );
    });

    it('gives no picture for an empty address, and trims the others', () => {
        expect(dashboardPosterUrl(undefined)).toBeUndefined();
        expect(dashboardPosterUrl(null)).toBeUndefined();
        expect(dashboardPosterUrl('   ')).toBeUndefined();
        expect(dashboardPosterUrl(`  ${tmdb('w154')} `)).toBe(tmdb('w500'));
    });

    // C403 C: the TMDB address is read whole — from its start to its end,
    // over http as over https.
    it('reads a TMDB address in http:// too', () => {
        expect(
            dashboardPosterUrl(tmdb('w154').replace('https:', 'http:'))
        ).toBe(tmdb('w500').replace('https:', 'http:'));
    });

    it('keeps a TMDB address behind a relay, or with a path piece too many, as it is', () => {
        for (const url of [
            `https://relay.example/${tmdb('w154')}`,
            `${tmdb('w154')}/extra`,
        ]) {
            expect(dashboardPosterUrl(url)).toBe(url);
        }
    });
});

describe('dashboardWideCardImages', () => {
    it('frames a 16:9 card with the wide image, the poster kept as its fallback', () => {
        expect(
            dashboardWideCardImages({
                backdrop_url: tmdb('w1280', '/wide.jpg'),
                poster_url: tmdb('w154'),
            })
        ).toEqual({
            imageUrl: tmdb('w1280', '/wide.jpg'),
            fallbackImageUrl: tmdb('w500'),
        });
    });

    it('draws the poster when the title has no wide image', () => {
        expect(
            dashboardWideCardImages({
                backdrop_url: null,
                poster_url: tmdb('w600_and_h900_bestv2'),
            })
        ).toEqual({ imageUrl: tmdb('w600_and_h900_bestv2') });
        expect(dashboardWideCardImages({})).toEqual({ imageUrl: undefined });
    });

    // C403 C: a fallback that is the wide image itself would load it twice.
    it('gives no fallback when the poster is the wide image itself', () => {
        const same = tmdb('w1280', '/same.jpg');
        const images = dashboardWideCardImages({
            backdrop_url: same,
            poster_url: same,
        });
        expect(images.imageUrl).toBe(same);
        expect(images.fallbackImageUrl).toBeUndefined();
    });

    // DEFAUT-VITRINE-IMAGE-DE-L-ANCIEN-FILM-F7
    it('asks TMDB for a film chosen on its sheet alone, its poster shown meanwhile', async () => {
        const film = (title: string) =>
            ({
                title,
                type: 'movie',
                source: 'xtream',
                poster_url: `https://p/${title}.jpg`,
                backdrop_url: `https://p/${title}-wide.jpg`,
            }) as GlobalRecentItem;
        const heat = film('Heat');
        const answers = new Map<string, { backdropUrl: string }>();
        const enabled = signal(true);
        const getExtras = jest.fn(async ({ title }: GlobalRecentItem) => {
            answers.set(title, { backdropUrl: 'https://tmdb/chosen.jpg' });
        });
        const useValue = {
            answers,
            getExtras,
            isEnabled: enabled,
            keyFor: ({ title }: GlobalRecentItem) => title,
        };
        TestBed.configureTestingModule({
            providers: [{ provide: DashboardHeroTmdbService, useValue }],
        });
        const imagesOf = TestBed.runInInjectionContext(() =>
            injectDashboardWideCards(() => [film('Alien'), heat])
        );
        TestBed.tick();
        expect(imagesOf(heat).imageUrl).toBe('https://p/Heat-wide.jpg');
        expect(getExtras).not.toHaveBeenCalled();

        const shown = computed(() => imagesOf(heat));
        const key = tmdbMatchTitleKey('movie', 'Heat') as string;
        const choice = { mode: 'manual', tmdbId: 2, title: 'Heat' } as const;
        localStorage.setItem(key, JSON.stringify(choice));
        tellTmdbTitleChoice({ mediaType: 'movie', title: 'Heat', choice });
        expect(shown()).toEqual({ imageUrl: 'https://p/Heat.jpg' });
        TestBed.tick();
        await Promise.resolve();
        expect(getExtras.mock.calls).toEqual([[heat]]);
        expect(shown()).toEqual({
            imageUrl: 'https://tmdb/chosen.jpg',
            fallbackImageUrl: 'https://p/Heat.jpg',
        });

        // TMDB turned off in the settings: nothing of it stays.
        enabled.set(false);
        expect(shown()).toEqual({ imageUrl: 'https://p/Heat.jpg' });
        localStorage.removeItem(key);
        tellTmdbTitleChoice({
            mediaType: 'movie',
            title: 'Heat',
            choice: null,
        });
    });
});

// Hugo, 17 Nov 2026 at 22:12: « en bonne qualité et bien cadrée » — on his
// 2560-px screen the showcase drew TMDB's w1280 rendition enlarged 2.1×.
describe('dashboardHeroBackdropUrl', () => {
    it.each(['w300', 'w780', 'w1280', 'original'])(
        'asks TMDB for its original backdrop instead of %s on a screen wider than 1280 px',
        (size) => {
            expect(dashboardHeroBackdropUrl(tmdb(size), 2560)).toBe(
                tmdb('original')
            );
        }
    );

    it('asks for w1280 at least on a screen of 1280 px or less, and keeps an original', () => {
        expect(dashboardHeroBackdropUrl(tmdb('w780'), 1280)).toBe(
            tmdb('w1280')
        );
        expect(dashboardHeroBackdropUrl(tmdb('w1280'), 0)).toBe(tmdb('w1280'));
        expect(dashboardHeroBackdropUrl(tmdb('original'), 1024)).toBe(
            tmdb('original')
        );
    });

    it('keeps any other host, and its query', () => {
        expect(
            dashboardHeroBackdropUrl(' https://provider.test/wide.jpg ', 2560)
        ).toBe('https://provider.test/wide.jpg');
        expect(dashboardHeroBackdropUrl(`${tmdb('w1280')}?lang=fr`, 2560)).toBe(
            `${tmdb('original')}?lang=fr`
        );
    });

    it('gives nothing for a TMDB size with no file, or an empty address', () => {
        expect(
            dashboardHeroBackdropUrl('https://image.tmdb.org/t/p/w1280', 2560)
        ).toBeUndefined();
        expect(dashboardHeroBackdropUrl('', 2560)).toBeUndefined();
        expect(dashboardHeroBackdropUrl(null, 2560)).toBeUndefined();
    });
});

// The showcase's thumbnails drew TMDB's 2880- to 3840-px originals at 116 px
// at most (`notes/fenetre-5-travail/s2-14/sonde-2.json`, 29 Nov 2026).
describe('dashboardHeroVignetteUrl', () => {
    it('asks TMDB for the same file at w300 up to 300 / 116 ≈ 2.586×, at w780 beyond', () => {
        expect(dashboardHeroVignetteUrl(tmdb('original'), 1)).toBe(
            tmdb('w300')
        );
        expect(dashboardHeroVignetteUrl(tmdb('w1280'), 2)).toBe(tmdb('w300'));
        expect(dashboardHeroVignetteUrl(tmdb('w780'), 1)).toBe(tmdb('w300'));
        expect(dashboardHeroVignetteUrl(tmdb('original'), 2.5)).toBe(
            tmdb('w300')
        );
        expect(dashboardHeroVignetteUrl(tmdb('original'), 2.58)).toBe(
            tmdb('w300')
        );
        // 116 CSS px × (300 / 116) = exactly 300 device px: w300 is still sharp.
        expect(
            dashboardHeroVignetteUrl(
                tmdb('original'),
                300 / HERO_VIGNETTE_CSS_WIDTH
            )
        ).toBe(tmdb('w300'));
        expect(dashboardHeroVignetteUrl(tmdb('original'), 2.59)).toBe(
            tmdb('w780')
        );
        expect(dashboardHeroVignetteUrl(tmdb('original'), 2.6)).toBe(
            tmdb('w780')
        );
        expect(dashboardHeroVignetteUrl(tmdb('original'), 3)).toBe(
            tmdb('w780')
        );
    });

    it('keeps the query, and any other host as it is', () => {
        expect(
            dashboardHeroVignetteUrl(tmdb('original') + '?language=fr', 1)
        ).toBe(tmdb('w300') + '?language=fr');
        expect(dashboardHeroVignetteUrl('https://cdn.example/b.jpg', 1)).toBe(
            'https://cdn.example/b.jpg'
        );
    });

    it('gives nothing for a TMDB size with no file, or an empty address', () => {
        expect(
            dashboardHeroVignetteUrl('https://image.tmdb.org/t/p/w1280', 1)
        ).toBeUndefined();
        expect(dashboardHeroVignetteUrl('', 1)).toBeUndefined();
        // C403 C: no address at all, as for the poster and the backdrop.
        expect(dashboardHeroVignetteUrl(null, 1)).toBeUndefined();
        expect(dashboardHeroVignetteUrl(undefined, 1)).toBeUndefined();
    });

    // C403 C: an address wrapped in spaces is trimmed first.
    it('trims an address wrapped in spaces', () => {
        expect(dashboardHeroVignetteUrl(`  ${tmdb('original')} `, 1)).toBe(
            tmdb('w300')
        );
        expect(dashboardHeroVignetteUrl(' https://cdn.example/b.jpg ', 1)).toBe(
            'https://cdn.example/b.jpg'
        );
    });

    it('counts an absurd pixel ratio as 1', () => {
        expect(dashboardHeroVignetteUrl(tmdb('original'), 0)).toBe(
            tmdb('w300')
        );
        expect(dashboardHeroVignetteUrl(tmdb('original'), NaN)).toBe(
            tmdb('w300')
        );
        expect(dashboardHeroVignetteUrl(tmdb('original'), Infinity)).toBe(
            tmdb('w300')
        );
    });
});
