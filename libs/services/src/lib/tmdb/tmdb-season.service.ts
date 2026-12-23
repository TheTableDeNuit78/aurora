import { Injectable, inject } from '@angular/core';
import { TmdbSeasonClient } from '@iptvnator/shared/tmdb/season';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';

/** Angular facade for the shared lazy, cached season metadata client. */
@Injectable({ providedIn: 'root' })
export class TmdbSeasonService {
    private readonly client = new TmdbSeasonClient(
        inject(TmdbRuntimeService),
        inject(TmdbApiService),
        inject(TmdbCacheService),
        (message) => console.warn(message)
    );
    getSeason(tmdbId: number, seasonNumber: number) {
        return this.client.getSeason(tmdbId, seasonNumber);
    }
    askAhead(tmdbId: number, seasonNumber: number): void {
        this.client.askAhead(tmdbId, seasonNumber);
    }
}
