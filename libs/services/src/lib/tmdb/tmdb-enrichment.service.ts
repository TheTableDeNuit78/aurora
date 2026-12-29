import { Injectable, Injector, inject } from '@angular/core';
import {
    TmdbMetadataClient,
    type TmdbCollectionRef,
} from '@iptvnator/shared/tmdb';
import { TmdbCollectionService } from './tmdb-collection.service';
import type { TmdbMatchService, TmdbMatchIdentity } from './tmdb-match.service';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbIdResolverService } from './tmdb-id-resolver.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import { TmdbPersonService } from './tmdb-person.service';
import { tellTmdbSheetName } from './tmdb-sheet-names';
import { TmdbTrendingService } from './tmdb-trending.service';
import {
    TmdbPersonDetails,
    TmdbPersonSearchResult,
    TmdbSeasonDetails,
    TmdbTrendingEntry,
    TmdbEnrichmentQuery,
    TmdbMovieDetails,
    TmdbTvDetails,
} from './tmdb.types';

export interface TmdbSelectionQuery extends TmdbEnrichmentQuery {
    matchIdentity?: TmdbMatchIdentity;
}
@Injectable({ providedIn: 'root' })
export class TmdbEnrichmentService extends TmdbMetadataClient {
    private readonly injector = inject(Injector);
    private readonly person = inject(TmdbPersonService);
    private readonly trending = inject(TmdbTrendingService);
    constructor() {
        super(
            inject(TmdbRuntimeService),
            inject(TmdbApiService),
            inject(TmdbCacheService),
            inject(TmdbIdResolverService)
        );
    }

    /** Item choices are detail-only; keep their storage service off startup. */
    getMatches(): Promise<TmdbMatchService | null> {
        return import('./tmdb-match.service')
            .then(({ TmdbMatchService }) =>
                this.injector.get(TmdbMatchService, null)
            )
            .catch(() => null);
    }
    /**
     * C419 A: a sheet's page, read in the app's language, is told to the
     * cards' pass with the sheet's list name (`tellTmdbSheetName`).
     */
    override async enrichMovie(
        query: TmdbSelectionQuery
    ): Promise<TmdbMovieDetails | null> {
        const language = this.language();
        const details = await this.movieDetails(query);
        tellTmdbSheetName(
            'movie',
            query.matchIdentity?.title,
            details,
            language
        );
        return details;
    }

    override async enrichTv(
        query: TmdbSelectionQuery
    ): Promise<TmdbTvDetails | null> {
        const language = this.language();
        const details = await this.tvDetails(query);
        tellTmdbSheetName('tv', query.matchIdentity?.title, details, language);
        return details;
    }

    private async movieDetails(
        query: TmdbSelectionQuery
    ): Promise<TmdbMovieDetails | null> {
        if (!this.isEnabled()) return null;
        const matches = query.matchIdentity ? await this.getMatches() : null;
        if (query.matchIdentity && !matches) return null;
        const choice =
            query.matchIdentity && matches?.read(query.matchIdentity);
        if (choice?.mode === 'provider') return null;
        if (choice?.mode !== 'manual') return super.enrichMovie(query);
        return this.getDetailsForMatch('movie', choice.tmdbId).catch(
            () => null
        ) as Promise<TmdbMovieDetails | null>;
    }

    private async tvDetails(
        query: TmdbSelectionQuery
    ): Promise<TmdbTvDetails | null> {
        if (!this.isEnabled()) return null;
        const matches = query.matchIdentity ? await this.getMatches() : null;
        if (query.matchIdentity && !matches) return null;
        const choice =
            query.matchIdentity && matches?.read(query.matchIdentity);
        if (choice?.mode === 'provider') return null;
        if (choice?.mode !== 'manual') return super.enrichTv(query);
        query.onShowMatched?.(choice.tmdbId);
        return this.getDetailsForMatch('tv', choice.tmdbId).catch(
            () => null
        ) as Promise<TmdbTvDetails | null>;
    }

    /**
     * Full season payload (overview + episodes) in the app language, cached.
     * Returns `null` when enrichment is off or the request fails.
     */
    async getSeason(
        tmdbId: number,
        seasonNumber: number
    ): Promise<TmdbSeasonDetails | null> {
        return (await this.getSeasonClient()).getSeason(tmdbId, seasonNumber);
    }

    /** 5-FICHES-F4: a season asked beside its show; `getSeason` takes it. */
    askSeasonAhead(tmdbId: number, seasonNumber: number): void {
        void this.getSeasonClient()
            .then((seasons) => seasons.askAhead(tmdbId, seasonNumber))
            .catch(() => undefined);
    }

    private async getSeasonClient() {
        const { TmdbSeasonService } = await import('./tmdb-season.service');
        return this.injector.get(TmdbSeasonService);
    }

    /** Weekly trending titles (movies + series merged by popularity) */
    async getTrendingWeek(limit?: number): Promise<TmdbTrendingEntry[]> {
        return this.trending.getTrendingWeek(limit);
    }

    /** A film's saga asked before the click; its sheet's row takes it. */
    askSagaAhead(ref: TmdbCollectionRef | null | undefined): void {
        this.injector.get(TmdbCollectionService).askAhead(ref);
    }

    /** A person asked before the click; `getPersonDetails` takes the answer. */
    askPersonAhead(personId: number): void {
        this.person.askAhead(personId);
    }

    async getPersonDetails(
        personId: number
    ): Promise<TmdbPersonDetails | null> {
        return this.person.getPersonDetails(personId);
    }

    /**
     * Idea 116: the people of a name typed in the search, nobody without
     * TMDB; the code that asks comes with the first name, off startup.
     */
    async findPeople(name: string): Promise<TmdbPersonSearchResult[]> {
        if (!this.isEnabled()) return [];
        const { TmdbPeopleService } = await import('./tmdb-people.service');
        return this.injector.get(TmdbPeopleService).findPeople(name);
    }
}
