import { TmdbApiClient } from './tmdb-api-client';
import { TmdbClientCache, TmdbClientRuntime } from './tmdb-client-contracts';
import { TMDB_DETAILS_CACHE_TTL_MS } from './tmdb-config';
import { TmdbPersonWithBiography } from './tmdb-person';
import { TmdbPersonDetails } from './tmdb.types';

/**
 * The language asked for a biography TMDB lacks in the app's: the one its
 * contributors write first, so the one most people have.
 */
const BIOGRAPHY_FALLBACK_LANGUAGE = 'en-US';
const ENGLISH = /^en(-|$)/i;

/** The people asked ahead and not taken yet, kept at most. */
const PEOPLE_AHEAD_KEPT = 5;

/** Shared, opt-in person/combined-credits lookup with sanitized failures. */
export class TmdbPersonClient {
    /** The people asked ahead, each taken once by `getPersonDetails`. */
    private readonly ahead = new Map<
        string,
        Promise<TmdbPersonDetails | null>
    >();

    constructor(
        private readonly runtime: TmdbClientRuntime,
        private readonly api: TmdbApiClient,
        private readonly cache: TmdbClientCache,
        private readonly report: (message: string) => void = () => undefined
    ) {}

    /**
     * 5-FICHES-ACTEUR-AVANT-LE-CLIC-F4: a person asked before the click that
     * opens their page. The next `getPersonDetails` takes this answer, on its
     * way or here, biography included; one that failed is forgotten.
     */
    askAhead(personId: number): void {
        if (!this.canAsk(personId)) return;
        const language = this.runtime.language();
        const key = `${personId}|${language}`;
        if (this.ahead.has(key)) return;
        const asked = this.fetchPerson(personId, language);
        this.ahead.set(key, asked);
        void asked.then((person) => {
            if (!person && this.ahead.get(key) === asked)
                this.ahead.delete(key);
        });
        if (this.ahead.size <= PEOPLE_AHEAD_KEPT) return;
        const oldest = this.ahead.keys().next().value;
        if (oldest !== undefined) this.ahead.delete(oldest);
    }

    async getPersonDetails(
        personId: number
    ): Promise<TmdbPersonDetails | null> {
        if (!this.canAsk(personId)) return null;
        const language = this.runtime.language();
        const key = `${personId}|${language}`;
        const ahead = this.ahead.get(key);
        this.ahead.delete(key);
        // One taken on its way that fails is asked again: the click still
        // has the request of its own it always had.
        return (await ahead) ?? this.fetchPerson(personId, language);
    }

    private canAsk(personId: number): boolean {
        return (
            this.runtime.isEnabled() &&
            Number.isInteger(personId) &&
            personId > 0
        );
    }

    private async fetchPerson(
        personId: number,
        language: string
    ): Promise<TmdbPersonDetails | null> {
        try {
            const lookupKey = `person:${personId}`;
            const remember = (person: TmdbPersonWithBiography) =>
                this.cache.set({
                    mediaType: 'person',
                    lookupKey,
                    language,
                    tmdbId: personId,
                    payload: JSON.stringify(person),
                });
            const cached = await this.cache.get('person', lookupKey, language);
            if (
                this.cache.isFresh(cached, TMDB_DETAILS_CACHE_TTL_MS) &&
                cached?.payload
            ) {
                let kept: TmdbPersonWithBiography | null = null;
                try {
                    kept = JSON.parse(
                        cached.payload
                    ) as TmdbPersonWithBiography;
                } catch {
                    /* Refetch corrupt cache rows. */
                }
                if (kept) {
                    // A row kept before the fallback existed is filled once;
                    // keeping it may fail, the person read is shown anyway.
                    const filled = await this.fillBiography(kept, language);
                    if (filled !== kept) {
                        await remember(filled).catch(() => undefined);
                    }
                    return filled;
                }
            }
            const person = await this.fillBiography(
                await this.api.getPersonDetails(
                    personId,
                    language,
                    this.runtime.apiKey()
                ),
                language
            );
            await remember(person);
            return person;
        } catch {
            this.report('TMDB person enrichment failed.');
            return null;
        }
    }

    /**
     * Hugo, TESTS.md, 20 Nov 2026: « certain ont rien » — TMDB writes '' when
     * it has no biography in the language asked, so the sheet showed none.
     * Then the English one stands in, marked with its language; when English
     * has none either, the mark says so and nothing is asked again. Asking
     * fails: the person stays as it was, and the next look asks again.
     */
    private async fillBiography(
        person: TmdbPersonWithBiography,
        language: string
    ): Promise<TmdbPersonWithBiography> {
        if (
            ENGLISH.test(language) ||
            typeof person.biography !== 'string' ||
            person.biography.trim() ||
            person.aurora_biography_language !== undefined
        ) {
            return person;
        }
        try {
            const english = await this.api.getPersonBiography(
                person.id,
                BIOGRAPHY_FALLBACK_LANGUAGE,
                this.runtime.apiKey()
            );
            const biography = english.biography?.trim()
                ? english.biography
                : '';
            return {
                ...person,
                ...(biography ? { biography } : {}),
                aurora_biography_language: biography ? 'en' : '',
            };
        } catch {
            return person;
        }
    }
}
