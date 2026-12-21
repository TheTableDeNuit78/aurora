import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TmdbMemoryCache } from '@iptvnator/shared/tmdb';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbAiringService } from './tmdb-airing.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';

// Idea 9: the series sheet asks the app's TMDB settings and cache, through
// one `/tv/{id}` the service keeps six hours.
describe('TmdbAiringService', () => {
    const setUp = (enabled: boolean) => {
        const getTvAiring = jest.fn().mockResolvedValue({
            id: 1399,
            next_episode_to_air: {
                season_number: 2,
                episode_number: 3,
                air_date: '2026-11-23',
            },
            origin_country: ['GB'],
        });
        const cache = Object.assign(new TmdbMemoryCache(), {
            clears: signal(0),
        });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => enabled,
                        apiKey: () => 'fixture',
                        language: () => 'fr-FR',
                        appLanguage: () => 'fr',
                    },
                },
                { provide: TmdbApiService, useValue: { getTvAiring } },
                { provide: TmdbCacheService, useValue: cache },
            ],
        });
        return {
            service: TestBed.inject(TmdbAiringService),
            getTvAiring,
            cache,
        };
    };

    it("reads the show's next episode with the app's key and language, once", async () => {
        const { service, getTvAiring } = setUp(true);

        expect(await service.getAiring(1399)).toEqual({
            next: { season: 2, episode: 3, date: '2026-11-23' },
            country: 'GB',
        });
        await service.getAiring(1399);
        expect(getTvAiring).toHaveBeenCalledTimes(1);
        expect(getTvAiring).toHaveBeenCalledWith(1399, 'fr-FR', 'fixture');
    });

    // C145 d2: the session keeps its answers in memory; clearing the TMDB
    // cache in the settings forgets them too.
    it('asks afresh once the TMDB cache is cleared in the settings', async () => {
        const { service, cache } = setUp(true);
        await service.getAiring(1399);
        TestBed.tick();
        const read = jest.spyOn(cache, 'get');
        await service.getAiring(1399);
        expect(read).not.toHaveBeenCalled();

        cache.clears.set(1);
        TestBed.tick();
        await service.getAiring(1399);
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('asks nothing while TMDB is off', async () => {
        const { service, getTvAiring } = setUp(false);
        expect(await service.getAiring(1399)).toBeNull();
        expect(getTvAiring).not.toHaveBeenCalled();
    });
});
