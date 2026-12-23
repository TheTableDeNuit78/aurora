import { Injectable, inject } from '@angular/core';
import { searchPerson } from '@iptvnator/shared/tmdb/people-and-platforms';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import type { TmdbPersonSearchResult } from './tmdb.types';

/** The names answered and kept: the letters taken back, Back from a page. */
const ANSWERS_KEPT = 20;

/**
 * Idea 116: the people TMDB finds under a name typed in the search. Kept in
 * memory only, while the app is open: a name is asked once, and one that
 * failed is asked again.
 */
@Injectable({ providedIn: 'root' })
export class TmdbPeopleService {
    private readonly runtime = inject(TmdbRuntimeService);
    private readonly api = inject(TmdbApiService);
    private readonly answers = new Map<
        string,
        Promise<TmdbPersonSearchResult[]>
    >();

    findPeople(name: string): Promise<TmdbPersonSearchResult[]> {
        const language = this.runtime.language();
        const key = `${language}|${name.trim().toLowerCase()}`;
        const kept = this.answers.get(key);
        if (kept) return kept;
        const asked = searchPerson(
            this.api,
            name.trim(),
            language,
            this.runtime.apiKey()
        ).catch(() => {
            this.answers.delete(key);
            return [];
        });
        this.answers.set(key, asked);
        if (this.answers.size > ANSWERS_KEPT) {
            this.answers.delete([...this.answers.keys()][0]);
        }
        return asked;
    }
}
