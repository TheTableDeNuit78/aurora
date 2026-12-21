import { TestBed } from '@angular/core/testing';
import { TmdbMemoryCache } from '@iptvnator/shared/tmdb';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbCollectionService } from './tmdb-collection.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';

// Idea 20: the film sheet asks the app's TMDB settings and cache for a
// film's saga, through one `/collection/{id}` the service keeps seven days.
describe('TmdbCollectionService', () => {
    const setUp = (enabled: boolean) => {
        const getCollection = jest.fn().mockResolvedValue({
            id: 10,
            name: 'Star Wars - Saga',
            parts: [
                {
                    id: 1,
                    title: 'La Guerre des étoiles',
                    release_date: '1977-05-25',
                },
            ],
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
                { provide: TmdbApiService, useValue: { getCollection } },
                { provide: TmdbCacheService, useValue: new TmdbMemoryCache() },
            ],
        });
        return {
            service: TestBed.inject(TmdbCollectionService),
            getCollection,
        };
    };

    it("reads the film's saga with the app's key and language, once", async () => {
        const { service, getCollection } = setUp(true);

        expect(await service.getCollection({ id: 10 })).toEqual({
            id: 10,
            name: 'Star Wars - Saga',
            parts: [
                {
                    tmdbId: 1,
                    title: 'La Guerre des étoiles',
                    year: 1977,
                    posterUrl: null,
                },
            ],
        });
        await service.getCollection({ id: 10 });
        expect(getCollection).toHaveBeenCalledTimes(1);
        expect(getCollection).toHaveBeenCalledWith(10, 'fr-FR', 'fixture');
    });

    it('asks nothing while TMDB is off', async () => {
        const { service, getCollection } = setUp(false);
        expect(await service.getCollection({ id: 10 })).toBeNull();
        expect(getCollection).not.toHaveBeenCalled();
    });
});
