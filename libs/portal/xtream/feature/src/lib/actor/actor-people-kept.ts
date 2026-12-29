import { inject, Injectable } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    type ActorFilmographyCredit,
    type ActorProfile,
    CatalogTitleMatchService,
    contentLanguageRevision,
    DatabaseService,
    mapPersonFilmography,
    mapPersonProfile,
    TmdbCacheService,
    TmdbEnrichmentService,
} from '@iptvnator/services';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { Store } from '@ngrx/store';

/** What the page draws of a person. */
export interface ActorPerson {
    readonly profile: ActorProfile;
    readonly filmography: ActorFilmographyCredit[];
}

/** The people kept; past it, the one shown longest ago leaves. */
const PEOPLE_KEPT = 5;

/** `value` as the one shown last; past five, the oldest leaves. */
function keep<T>(kept: Map<string, T>, key: string, value: T): T {
    kept.delete(key);
    kept.set(key, value);
    const [oldest] = kept.keys();
    if (kept.size > PEOPLE_KEPT) kept.delete(oldest);
    return value;
}

/** `last` if `answer` says the same: nothing is drawn again. */
function lastIfSame<T>(last: T | undefined, answer: T): T {
    return last && JSON.stringify(last) === JSON.stringify(answer)
        ? last
        : answer;
}

/**
 * The people whose page was shown last: opened again, it draws them in its
 * first picture, and reads TMDB's row all the same. It opened on its spinner
 * at each visit, a Back from a film too (5-ACTEUR-REVENU-DES-LA-1RE-IMAGE-F4).
 * So with what every account had of their titles, under « Tous les comptes »
 * (5-ACTEUR-RETOUR-EN-HAUT-F4).
 */
@Injectable({ providedIn: 'root' })
export class ActorPeopleKept {
    private readonly tmdb = inject(TmdbEnrichmentService);
    private readonly cache = inject(TmdbCacheService);
    private readonly titles = inject(CatalogTitleMatchService);
    private readonly db = inject(DatabaseService);
    private readonly accounts = toSignal(
        inject(Store).select(selectAllPlaylistsMeta),
        { initialValue: [] }
    );
    private readonly kept = new Map<string, ActorPerson>();
    private readonly found = new Map<string, CatalogTitleMatch[]>();

    /** Whether TMDB is asked at all: off, no person ever comes. */
    canAsk(): boolean {
        return this.tmdb.isEnabled();
    }

    /** Null without TMDB, in another language, or once its rows were cleared. */
    last(personId: number): ActorPerson | null {
        if (!this.tmdb.isEnabled()) return null;
        return this.kept.get(this.key(personId)) ?? null;
    }

    /** TMDB's answer; without one, the person shown last stays. */
    async read(personId: number): Promise<ActorPerson | null> {
        const key = this.key(personId);
        const person = await this.tmdb.getPersonDetails(personId);
        if (!person) return this.last(personId);
        const last = this.kept.get(key);
        const shown = {
            profile: lastIfSame(last?.profile, mapPersonProfile(person)),
            // « tout les films et series qu'il a fait » (Hugo, 17 Nov 2026 at
            // 13:22): every credit, not the 80 newest.
            filmography: lastIfSame(
                last?.filmography,
                mapPersonFilmography(person, Number.POSITIVE_INFINITY)
            ),
        };
        return keep(this.kept, key, shown);
    }

    /** What every account had of the person's titles, if they still have the same. */
    lastFound(personId: number): CatalogTitleMatch[] | null {
        return this.found.get(this.foundKey(personId)) ?? null;
    }

    /** What they have now. */
    async find(
        personId: number,
        titles: string[]
    ): Promise<CatalogTitleMatch[]> {
        const key = this.foundKey(personId);
        const found = await this.titles.matchTitles(titles);
        return keep(this.found, key, lastIfSame(this.found.get(key), found));
    }

    /** « Français seul », a category hidden, an account come or gone: another answer. */
    private foundKey(personId: number): string {
        const accounts = this.accounts().map(({ _id }) => _id);
        return `${this.key(personId)}|${contentLanguageRevision()}|${this.db.visibilityWrites}|${accounts}`;
    }

    private key(personId: number): string {
        return `${personId}|${this.tmdb.language()}|${this.cache.clears()}`;
    }
}
