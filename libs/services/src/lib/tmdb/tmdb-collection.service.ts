import { Injectable, inject } from '@angular/core';
import {
    TmdbCollection,
    TmdbCollectionClient,
    TmdbCollectionRef,
} from '@iptvnator/shared/tmdb';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';

/** Angular facade for a film's saga (idea 20, the film sheet). */
@Injectable({ providedIn: 'root' })
export class TmdbCollectionService {
    private readonly client = new TmdbCollectionClient(
        inject(TmdbRuntimeService),
        inject(TmdbApiService),
        inject(TmdbCacheService),
        (message) => console.warn(message)
    );

    /** A saga asked before the click; `getCollection` takes the answer. */
    askAhead(ref: TmdbCollectionRef | null | undefined): void {
        this.client.askAhead(ref);
    }

    getCollection(
        ref: TmdbCollectionRef | null | undefined
    ): Promise<TmdbCollection | null> {
        return this.client.getCollection(ref);
    }
}
