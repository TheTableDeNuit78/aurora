import { PosterTwins, tmdbPosterTwin } from './poster-twins.service';

const DEAD =
    'http://dino.proxytx.cloud:80/images/movies//4eovOD3B1W4EpPGFdLezjYesVfz.jpg';
const DEAD_2 =
    'http://dino.proxytx.cloud:80/images/movies//r7YyenJwtDcl6pgnHrxadnuX6b.jpg';
const DEAD_3 =
    'http://dino.proxytx.cloud:80/images/movies//2swHH3kVPxULb7A5pfM8qsVEt.jpg';
const DEAD_4 =
    'http://dino.proxytx.cloud:80/images/movies//iLE2YOmeboeTDC7GlOp1dzh1VFo.jpg';
const TWIN = 'https://image.tmdb.org/t/p/w500/4eovOD3B1W4EpPGFdLezjYesVfz.jpg';
const TWIN_4 =
    'https://image.tmdb.org/t/p/w500/iLE2YOmeboeTDC7GlOp1dzh1VFo.jpg';

describe('tmdbPosterTwin (C160 b)', () => {
    it('gives the TMDB address of a poster another site serves under a TMDB file name', () => {
        expect(tmdbPosterTwin(DEAD)).toBe(TWIN);
        // 26 and 25 letters: 2 268 and 41 of Hugo's TMDB posters.
        expect(tmdbPosterTwin(DEAD_2)).toBe(
            'https://image.tmdb.org/t/p/w500/r7YyenJwtDcl6pgnHrxadnuX6b.jpg'
        );
        expect(tmdbPosterTwin(DEAD_3)).toBe(
            'https://image.tmdb.org/t/p/w500/2swHH3kVPxULb7A5pfM8qsVEt.jpg'
        );
    });

    it('gives none for TMDB itself, another file name, a blank or what is not a web address', () => {
        expect(
            tmdbPosterTwin(
                'https://image.tmdb.org/t/p/w600_and_h900_bestv2/iLE2YOmeboeTDC7GlOp1dzh1VFo.jpg'
            )
        ).toBeNull();
        // A 32-letter hash (bunnycdn, 2flix…), a short name, a png, a query.
        expect(
            tmdbPosterTwin(
                'https://static.bunnycdn.ru/i/cache/images/0a1b2c3d4e5f60718293a4b5c6d7e8f9.jpg'
            )
        ).toBeNull();
        expect(tmdbPosterTwin('http://example.org/poster.jpg')).toBeNull();
        expect(
            tmdbPosterTwin('http://example.org/4eovOD3B1W4EpPGFdLezjYesVfz.png')
        ).toBeNull();
        expect(
            tmdbPosterTwin(
                'http://example.org/4eovOD3B1W4EpPGFdLezjYesVfz.jpg/'
            )
        ).toBe(TWIN);
        expect(tmdbPosterTwin('')).toBeNull();
        expect(tmdbPosterTwin(null)).toBeNull();
        expect(tmdbPosterTwin('not an address')).toBeNull();
        expect(
            tmdbPosterTwin(
                'data:image/jpeg;base64,4eovOD3B1W4EpPGFdLezjYesVfz.jpg'
            )
        ).toBeNull();
    });
});

describe('PosterTwins (C160 b)', () => {
    it('tries the poster first, then its twin; a poster without twin alone; a blank none', () => {
        const twins = new PosterTwins();
        expect(twins.addresses(DEAD)).toEqual([DEAD, TWIN]);
        expect(twins.addresses('http://example.org/poster.jpg')).toEqual([
            'http://example.org/poster.jpg',
        ]);
        expect(twins.addresses('  ')).toEqual([]);
        expect(twins.addresses(undefined)).toEqual([]);
    });

    it('puts the twin first once a site had 3 broken posters and none drawn', () => {
        const twins = new PosterTwins();
        twins.broke(DEAD);
        twins.broke(DEAD_2);
        expect(twins.addresses(DEAD_4)).toEqual([DEAD_4, TWIN_4]);
        twins.broke(DEAD_3);
        // The twin first, the poster's own address still after it.
        expect(twins.addresses(DEAD_4)).toEqual([TWIN_4, DEAD_4]);
    });

    it('keeps a site alive once one of its posters was drawn', () => {
        const twins = new PosterTwins();
        twins.drew(
            'http://dino.proxytx.cloud:80/images/movies//aaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg'
        );
        twins.broke(DEAD);
        twins.broke(DEAD_2);
        twins.broke(DEAD_3);
        expect(twins.addresses(DEAD_4)).toEqual([DEAD_4, TWIN_4]);
    });

    it('counts neither posters without a twin, nor TMDB drawing, nor another site', () => {
        const twins = new PosterTwins();
        for (let i = 0; i < 5; i++)
            twins.broke(`http://dino.proxytx.cloud:80/p${i}.jpg`);
        twins.broke(
            'http://other.example:80/images/4eovOD3B1W4EpPGFdLezjYesVfz.jpg'
        );
        twins.broke(
            'http://other.example:80/images/r7YyenJwtDcl6pgnHrxadnuX6b.jpg'
        );
        twins.broke(
            'http://other.example:80/images/2swHH3kVPxULb7A5pfM8qsVEt.jpg'
        );
        expect(twins.addresses(DEAD_4)).toEqual([DEAD_4, TWIN_4]);
        // TMDB drawing a twin says nothing of the dead site.
        twins.drew(TWIN);
        twins.broke(DEAD);
        twins.broke(DEAD_2);
        twins.broke(DEAD_3);
        expect(twins.addresses(DEAD_4)).toEqual([TWIN_4, DEAD_4]);
    });
});
