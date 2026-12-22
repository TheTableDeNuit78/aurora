import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TmdbMemoryCache } from '@iptvnator/shared/tmdb';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import { TmdbTrendingService } from './tmdb-trending.service';
import type { TmdbSearchResult } from './tmdb.types';

// 3R-TENDANCES-TITRE-FR-EN-F5 (Hugo, 10 Dec 2026 at 15:00: « J'ai cliqué sur
// l'Odyssée et il ne trouve pas le film. Et quand je tape moi-même le nom en
// anglais, il le trouve. »): each trending card keeps TMDB's original title,
// which the library is searched under too.
describe('TmdbTrendingService', () => {
    const setUp = (movies: TmdbSearchResult[], tv: TmdbSearchResult[]) => {
        const getTrending = jest.fn((mediaType: 'movie' | 'tv') =>
            Promise.resolve(mediaType === 'movie' ? movies : tv)
        );
        const cache = Object.assign(new TmdbMemoryCache(), {
            clears: signal(0),
        });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => true,
                        apiKey: () => 'fixture',
                        language: () => 'fr-FR',
                    },
                },
                { provide: TmdbApiService, useValue: { getTrending } },
                { provide: TmdbCacheService, useValue: cache },
            ],
        });
        return {
            service: TestBed.inject(TmdbTrendingService),
            getTrending,
            cache,
        };
    };

    it('keeps the original title of a film and of a series when it differs', async () => {
        const { service } = setUp(
            [
                {
                    id: 1,
                    title: "L'Odyssée",
                    original_title: 'The Odyssey',
                    release_date: '2026-07-17',
                    popularity: 90,
                },
            ],
            [
                {
                    id: 2,
                    name: 'Dexter - Résurrection',
                    original_name: 'Dexter: Resurrection',
                    first_air_date: '2025-07-11',
                    popularity: 80,
                },
            ]
        );

        const entries = await service.getTrendingWeek();

        expect(
            entries.map(({ title, originalTitle, year }) => ({
                title,
                originalTitle,
                year,
            }))
        ).toEqual([
            {
                title: "L'Odyssée",
                originalTitle: 'The Odyssey',
                year: 2026,
            },
            {
                title: 'Dexter - Résurrection',
                originalTitle: 'Dexter: Resurrection',
                year: 2025,
            },
        ]);
    });

    it('adds no original title when it is the same, or missing', async () => {
        const { service, cache } = setUp(
            [
                {
                    id: 3,
                    title: 'Clayface',
                    original_title: 'Clayface',
                    popularity: 70,
                },
                { id: 4, title: 'Street Fighter', popularity: 60 },
            ],
            [{ id: 5, name: 'Bleach', original_name: '', popularity: 50 }]
        );
        // Shown while the base is still writing them.
        jest.spyOn(cache, 'set').mockReturnValue(
            new Promise<void>(() => undefined)
        );

        const entries = await service.getTrendingWeek();

        expect(entries.map((entry) => entry.title)).toEqual([
            'Clayface',
            'Street Fighter',
            'Bleach',
        ]);
        for (const entry of entries) {
            expect(entry).not.toHaveProperty('originalTitle');
        }
    });

    it('reads the original title from the cached list too', async () => {
        const { service, getTrending } = setUp(
            [
                {
                    id: 6,
                    title: 'Englouti',
                    original_title: 'Whalefall',
                    popularity: 40,
                },
            ],
            []
        );
        await service.getTrendingWeek();

        const again = await service.getTrendingWeek();

        expect(getTrending).toHaveBeenCalledTimes(2);
        expect(again[0].originalTitle).toBe('Whalefall');
    });
});
