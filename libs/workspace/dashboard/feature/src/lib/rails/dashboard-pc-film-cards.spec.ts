import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PcFilmsService } from '@iptvnator/services/pc-films';
import type { AuroraPcFilm } from '@iptvnator/shared/interfaces';
import { injectPcFilmCards } from './dashboard-pc-film-cards';

const film = (id: number, extra: Partial<AuroraPcFilm> = {}): AuroraPcFilm => ({
    id,
    playlistId: 'remote-1',
    contentType: 'vod',
    xtreamId: id,
    categoryId: 101,
    title: `Film ${id}`,
    ...extra,
});
const episode = (id: number, series: number) =>
    film(id, {
        contentType: 'episode',
        categoryId: 103,
        title: `Episode ${id}`,
        posterUrl: `http://synthetic.invalid/${series}.jpg`,
        series: { xtreamId: series, title: `Series ${series}` },
    });

describe('« Sur ton PC » (idea 137)', () => {
    const films = signal<readonly AuroraPcFilm[]>([]);
    const refresh = jest.fn(() => Promise.resolve());

    beforeEach(() => refresh.mockClear());

    function cards() {
        TestBed.configureTestingModule({
            providers: [
                { provide: PcFilmsService, useValue: { films, refresh } },
            ],
        });
        return TestBed.runInInjectionContext(injectPcFilmCards);
    }

    it('asks the PC when the Home opens, and shows what it has as it comes', () => {
        films.set([]);
        const row = cards();
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(row()).toEqual([]);

        // A film and a series may have the same number, two accounts too.
        films.set([
            episode(40, 7),
            film(7, { posterUrl: 'http://synthetic.invalid/film.jpg' }),
            episode(41, 7),
            film(7, { playlistId: 'remote-2' }),
        ]);
        expect(row()).toEqual([
            {
                id: 'pc:remote-1/series/7',
                title: 'Series 7',
                imageUrl: 'http://synthetic.invalid/7.jpg',
                icon: 'tv',
                contentType: 'series',
                link: [
                    '/workspace',
                    'xtreams',
                    'remote-1',
                    'series',
                    '103',
                    '7',
                ],
            },
            {
                id: 'pc:remote-1/movie/7',
                title: 'Film 7',
                imageUrl: 'http://synthetic.invalid/film.jpg',
                icon: 'movie',
                contentType: 'movie',
                link: ['/workspace', 'xtreams', 'remote-1', 'vod', '101', '7'],
            },
            expect.objectContaining({ id: 'pc:remote-2/movie/7' }),
        ]);
    });

    it('stops at 24 cards, as every other row', () => {
        films.set(Array.from({ length: 30 }, (_, i) => film(i + 1)));

        expect(cards()().map(({ title }) => title)).toEqual(
            Array.from({ length: 24 }, (_, i) => `Film ${i + 1}`)
        );
    });
});
