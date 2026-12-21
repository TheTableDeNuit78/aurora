import { Injectable, effect, inject, untracked } from '@angular/core';
import { TmdbAiring, TmdbAiringClient } from '@iptvnator/shared/tmdb';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';

/** Angular facade for a show's next episode (idea 9, the series sheet). */
@Injectable({ providedIn: 'root' })
export class TmdbAiringService {
    private readonly cache = inject(TmdbCacheService);
    private readonly client = new TmdbAiringClient(
        inject(TmdbRuntimeService),
        inject(TmdbApiService),
        this.cache,
        (message) => console.warn(message)
    );

    constructor() {
        // The TMDB cache cleared in the settings: the session's answers too
        // (C145 d2 keeps them in memory, `TmdbAiringClient.recent`).
        effect(() => {
            if (this.cache.clears() === 0) return;
            untracked(() => this.client.forget());
        });
    }

    getAiring(tmdbId: number | null | undefined): Promise<TmdbAiring | null> {
        return this.client.getAiring(tmdbId);
    }

    /** The answer held already, at once (`TmdbAiringClient.peek`). */
    peek(tmdbId: number | null | undefined): TmdbAiring | null | undefined {
        return this.client.peek(tmdbId);
    }
}
