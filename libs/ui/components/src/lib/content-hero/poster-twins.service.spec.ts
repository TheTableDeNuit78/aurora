import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PHONE_UPRIGHT_MEDIA } from '../season-container/phone-upright';
import { PC_POSTER_WIDTH, phonePosterWidth } from './phone-picture';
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

// 3.23: a phone keeps 100 MB of posters. At the size its cards draw, they are
// 3 128; at the size the provider gives, 1 297.
describe('PosterTwins.cardAddresses (3.23)', () => {
    const tmdb = (size: string) =>
        `https://image.tmdb.org/t/p/${size}/4eovOD3B1W4EpPGFdLezjYesVfz.jpg`;
    const GIVEN = tmdb('w600_and_h900_bestv2');
    const real = {
        matchMedia: window.matchMedia,
        width: Object.getOwnPropertyDescriptor(window.screen, 'width'),
        dots: window.devicePixelRatio,
    };
    function device(width: number, dots: number, phone = true): PosterTwins {
        window.matchMedia = ((query: string) => ({
            matches: phone && query === PHONE_UPRIGHT_MEDIA,
        })) as unknown as typeof window.matchMedia;
        Object.defineProperty(window.screen, 'width', {
            configurable: true,
            value: width,
        });
        window.devicePixelRatio = dots;
        return new PosterTwins();
    }
    /** Hugo's Galaxy A55. */
    const a55 = () => device(384, 2.8125);

    afterEach(() => {
        window.matchMedia = real.matchMedia;
        if (real.width)
            Object.defineProperty(window.screen, 'width', real.width);
        else delete (window.screen as { width?: number }).width;
        window.devicePixelRatio = real.dots;
    });

    it('asks TMDB for the size of the card first, then as given', () => {
        const twins = a55();
        expect(twins.cardAddresses(GIVEN)).toEqual([tmdb('w342'), GIVEN]);
        // The app's own size: one try, at the card's.
        expect(twins.cardAddresses(tmdb('w500'))).toEqual([tmdb('w342')]);
        expect(twins.cardAddresses(tmdb('original'))).toEqual([
            tmdb('w342'),
            tmdb('original'),
        ]);
        // 6 103 series are given narrower than the card: blurred.
        expect(twins.cardAddresses(tmdb('w154'))).toEqual([
            tmdb('w342'),
            tmdb('w154'),
        ]);
    });

    it('asks once when the given size is the right one, and touches no other site', () => {
        const twins = a55();
        expect(twins.cardAddresses(tmdb('w342'))).toEqual([tmdb('w342')]);
        const other = 'http://example.org/t/p/w500/poster.jpg';
        expect(twins.cardAddresses(other)).toEqual([other]);
        expect(twins.cardAddresses(' ')).toEqual([]);
        expect(twins.cardAddresses(undefined)).toEqual([]);
    });

    it('sizes the twin of a dead site too', () => {
        const twins = a55();
        expect(twins.cardAddresses(DEAD)).toEqual([DEAD, tmdb('w342')]);
        for (const dead of [DEAD, DEAD_2, DEAD_3]) twins.broke(dead);
        expect(twins.cardAddresses(DEAD)).toEqual([tmdb('w342'), DEAD]);
    });

    it('stays sharp on a phone with wider cards, and on a wide card', () => {
        // 360 points wide: two columns of 159, 477 dots.
        expect(device(360, 3).cardAddresses(GIVEN)).toEqual([
            tmdb('w500'),
            GIVEN,
        ]);
        // Given sharp enough, and lighter than TMDB's next size: kept.
        expect(device(360, 3.5).cardAddresses(GIVEN)).toEqual([GIVEN]);
        // « Reprendre »: 252 points, 709 dots.
        expect(a55().cardAddresses(tmdb('w1280'), 252)).toEqual([
            tmdb('w780'),
            tmdb('w1280'),
        ]);
    });

    // 5-AFFICHES-TAILLE-CARTE-PC-F8: a PC drew 600x900 posters on cards of
    // 112 to 220 px.
    it('asks for one size for all the cards of a PC, then as given', () => {
        const pc = device(1920, 1, false);
        expect(pc.cardAddresses(GIVEN)).toEqual([tmdb('w342'), GIVEN]);
        expect(pc.cardAddresses(tmdb('w154'))).toEqual([
            tmdb('w342'),
            tmdb('w154'),
        ]);
        expect(pc.cardAddresses(DEAD)).toEqual([DEAD, tmdb('w342')]);
        // « Reprendre », whose width is a phone's: the same picture.
        expect(pc.cardAddresses(tmdb('w1280'), 252)).toEqual([
            tmdb('w342'),
            tmdb('w1280'),
        ]);
        const other = 'http://example.org/t/p/w500/poster.jpg';
        expect(pc.cardAddresses(other)).toEqual([other]);
    });

    it('stays sharp on a PC whose screen is scaled, never above the given size', () => {
        const at = (dots: number) =>
            device(1920, dots, false).cardAddresses(GIVEN);
        expect(at(1.25)).toEqual([tmdb('w500'), GIVEN]);
        expect(at(1.5)).toEqual([tmdb('w500'), GIVEN]);
        expect(at(2)).toEqual([GIVEN]);
    });

    it('knows the widest card the sheets of a PC draw', () => {
        const sheet = (path: string) =>
            readFileSync(resolve(process.cwd(), path), 'utf8');
        const sizes = [
            ...sheet('apps/web/src/_cover-size.scss').matchAll(
                /--cover-rail-width: (\d+)px;/g
            ),
        ].map(([, px]) => Number(px));
        expect(sizes.length).toBeGreaterThan(3);
        const widest = Math.max(...sizes);
        const grid = sheet(
            'libs/portal/shared/ui/src/lib/components/grid-list/grid-list-aurora.scss'
        );
        const gap = 16;
        expect(grid).toMatch(
            /minmax\(var\(--cover-rail-width, 172px\), 1fr\)[\s\S]{0,200}?gap: 16px;/
        );
        // Three columns, a hair short of a fourth.
        expect(PC_POSTER_WIDTH).toBeCloseTo(((widest + gap) * 4) / 3 - gap);
        for (const [path, width] of [
            [
                'libs/workspace/dashboard/feature/src/lib/rails/dashboard-rail.component.scss',
                /\.rail--resume \{\s*--rail-card-width: (\d+)px;/,
            ],
            [
                'libs/ui/components/src/lib/content-hero/content-hero.component.scss',
                /--poster-width: (\d+)px;/,
            ],
        ] as const) {
            const px = Number(width.exec(sheet(path))?.[1]);
            expect(px).toBeGreaterThan(0);
            expect(px).toBeLessThanOrEqual(PC_POSTER_WIDTH);
        }
    });

    it('counts the columns as the sheets draw them', () => {
        expect(phonePosterWidth(412)).toBe((412 - 32 - 2 * 10) / 3);
        expect(phonePosterWidth(360)).toBe((360 - 32 - 10) / 2);
        // Home's poster, wider than the grid's 110.7 and 104.5.
        expect(phonePosterWidth(384)).toBe(112);
        expect(phonePosterWidth(480)).toBe(112);
        // From the workspace root: the ESM runner has no `__dirname`.
        const sheet = (path: string) =>
            readFileSync(resolve(process.cwd(), path), 'utf8');
        for (const grid of [
            'libs/portal/shared/ui/src/lib/components/grid-list/grid-list-phone.scss',
            'libs/portal/shared/ui/src/lib/components/unified-collection/unified-favorites-families-phone.scss',
        ]) {
            expect(sheet(grid)).toMatch(
                /repeat\(auto-fill, minmax\(104px, 1fr\)\);\s*gap: 14px 10px;/
            );
        }
        expect(
            sheet(
                'libs/workspace/dashboard/feature/src/lib/rails/_dashboard-rail-geometry.scss'
            )
        ).toContain('$phone-poster-width: 112px;');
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

    // 5-TEL-ONGLET-ACCUEIL-LENT-F5: home asks for each card's at every drawing.
    it('takes an address apart once, however often its card is drawn, and keeps so many', () => {
        const real = globalThis.URL;
        let taken = 0;
        globalThis.URL = class extends real {
            constructor(url: string | URL) {
                super(url);
                taken++;
            }
        };
        try {
            const twins = new PosterTwins();
            const other = 'http://example.org/poster.jpg';
            for (let drawing = 0; drawing < 3; drawing++) {
                expect(twins.addresses(DEAD)).toEqual([DEAD, TWIN]);
                expect(twins.addresses(other)).toEqual([other]);
            }
            expect(taken).toBe(2);
            for (let i = 0; i < 2500; i++)
                twins.addresses(`http://example.org/${i}.jpg`);
            expect(twins.addresses(DEAD)).toEqual([DEAD, TWIN]);
            expect(taken).toBe(2503);
        } finally {
            globalThis.URL = real;
        }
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

    // DEFAUT-IMAGES-PAS-REVENUES-AVEC-INTERNET-F7: a cut said every site dead.
    it('counts no poster broken while the device has no network', () => {
        const onLine = jest
            .spyOn(navigator, 'onLine', 'get')
            .mockReturnValue(false);
        const twins = new PosterTwins();
        for (const url of [DEAD, DEAD_2, DEAD_3]) twins.broke(url);
        onLine.mockRestore();
        expect(twins.addresses(DEAD_4)).toEqual([DEAD_4, TWIN_4]);
    });

    it('puts the twin first at the 3rd broken poster of a site, counting neither those without a twin, nor TMDB drawing, nor another site', () => {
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
        expect(twins.addresses(DEAD_4)).toEqual([DEAD_4, TWIN_4]);
        twins.broke(DEAD_3);
        // The twin first, the poster's own address still after it.
        expect(twins.addresses(DEAD_4)).toEqual([TWIN_4, DEAD_4]);
    });
});
