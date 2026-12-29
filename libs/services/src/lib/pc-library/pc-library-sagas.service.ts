import { inject, Injectable, signal } from '@angular/core';
import type { TmdbRecommendation } from '@iptvnator/shared/interfaces';
import {
    sagaNameShown,
    type TmdbCollection,
    type TmdbCollectionRef,
} from '@iptvnator/shared/tmdb';
import { contentLanguageRevision } from '../content-language-changes';
import { CrossPortalSimilarService } from '../cross-portal-similar.service';
import { pcLibraryMayBe, type ProposedFilm } from './pc-library-title-kin';
import type {
    PcLibraryTmdbPage,
    PcLibraryTmdbTitle,
} from './pc-library-tmdb-page';
import {
    PcLibraryTmdbQueue,
    type PcLibraryTmdbReader,
} from './pc-library-tmdb-queue';
import { PcLibraryTmdbService } from './pc-library-tmdb.service';

/** An account may list the missing film later: it is looked for again. */
const OFFERS_KEPT_MS = 5 * 60 * 1000;

/** A film he has no file of, in one of his accounts. */
export interface PcLibrarySagaOffer {
    readonly account: string;
    /** Its sheet there. */
    readonly link: readonly string[];
}

export interface PcLibrarySagaFilm {
    readonly tmdbId: number;
    readonly title: string;
    readonly year: number | null;
    readonly posterUrl: string | null;
    /** He has it: its key among his films. */
    readonly key?: string;
    /** Else, where he has it; `null`: nowhere. Absent: not known yet. */
    readonly offer?: PcLibrarySagaOffer | null;
}

export interface PcLibrarySaga {
    readonly id: number;
    /** Without TMDB's closing « - Saga »; `null`: it gives none. */
    readonly name: string | null;
    /** In the order they came out. */
    readonly films: readonly PcLibrarySagaFilm[];
}

export interface PcLibrarySagas {
    readonly sagas: readonly PcLibrarySaga[];
    /** Something is still to come from TMDB or from his accounts. */
    readonly sorting: boolean;
}

/** The films he has, whatever put them on his disk. */
export interface PcLibraryHisFilms {
    readonly films: readonly PcLibraryTmdbTitle[];
    /** None is still to come. */
    readonly listed: boolean;
}

/** A film hidden by hand is not proposed. */
export type PcLibraryHiddenFilm = (film: TmdbRecommendation) => boolean;

interface Group {
    readonly ref: TmdbCollectionRef;
    /** His films of it, by TMDB's number: a film kept twice is one. */
    readonly own: Map<number, OwnFilm>;
}

interface OwnFilm {
    readonly title: PcLibraryTmdbTitle;
    readonly page: PcLibraryTmdbPage;
}

/** His films, as TMDB tells them. */
interface Disk {
    readonly groups: ReadonlyMap<number, Group>;
    /** Every film is known, and TMDB has answered for each. */
    readonly told: boolean;
    /** Those it has no page of: each may be any film of its name. */
    readonly unknown: readonly PcLibraryTmdbTitle[];
}

type MayBe = ReturnType<
    typeof pcLibraryMayBe<ProposedFilm & { readonly tmdbId: number }>
>;
type Offers = ReadonlyMap<number, PcLibrarySagaOffer>;

const alphabet = new Intl.Collator('fr', {
    numeric: true,
    sensitivity: 'base',
});

/**
 * « Mes fichiers » by saga, and the film that is missing from one when his
 * provider has it (Hugo, 25 Dec 2026 at 20:04: « me proposer […] la suite
 * […] pareil avoir les sagas ect dedans? »).
 *
 * To read while drawn, as `PcLibraryTmdbService`. A film is his by TMDB's
 * number, never by its name alone; so his accounts are searched only once
 * every film of the disk is told, or one he has would be proposed to him. And
 * TMDB cannot tell them all: the film « Godzilla 1 » may be is not shown, he
 * may have it.
 */
@Injectable({ providedIn: 'root' })
export class PcLibrarySagasService {
    private readonly tmdb = inject(PcLibraryTmdbService);
    private readonly accounts = inject(CrossPortalSimilarService);
    /** One saga at a time: the database answers one request at a time. */
    private readonly queue = new PcLibraryTmdbQueue(1);
    private readonly answers = signal(0);
    private readonly offers = new Map<
        string,
        { readonly at: number; readonly found: Offers }
    >();
    private readonly doubts = new WeakMap<TmdbCollection, MayBe>();

    /** The sagas come from TMDB: without it, there are none to show. */
    isAvailable(): boolean {
        return this.tmdb.isEnabled();
    }

    /**
     * Those he has two films of, or one and another to get: one film alone,
     * with nothing to add to it, is already in « Films ».
     */
    all(his: PcLibraryHisFilms, isHidden: PcLibraryHiddenFilm): PcLibrarySagas {
        const disk = this.diskOf(his);
        let sorting = !disk.told;
        const sagas: PcLibrarySaga[] = [];
        for (const group of disk.groups.values()) {
            const { known, saga } = this.whole(group, disk, isHidden, 'saga');
            if (!known) sorting = true;
            if (group.own.size > 1 || saga.films.some(({ offer }) => offer)) {
                sagas.push(saga);
            }
        }
        sagas.sort((a, b) => alphabet.compare(a.name ?? '', b.name ?? ''));
        return { sagas, sorting };
    }

    /** The other films of one film's saga, for its sheet. */
    around(
        key: string,
        his: PcLibraryHisFilms,
        isHidden: PcLibraryHiddenFilm
    ): PcLibrarySaga | null {
        const open = his.films.find((film) => film.key === key);
        const page = open && this.tmdb.film(open);
        if (!page?.saga) return null;
        const disk = this.diskOf(his);
        const group = disk.groups.get(page.saga.id);
        if (!group) return null;
        const { saga } = this.whole(group, disk, isHidden, 'sheet');
        return {
            ...saga,
            films: saga.films.filter(({ tmdbId }) => tmdbId !== page.tmdbId),
        };
    }

    private diskOf({ films, listed }: PcLibraryHisFilms): Disk {
        const groups = new Map<number, Group>();
        const unknown: PcLibraryTmdbTitle[] = [];
        let told = listed;
        for (const title of films) {
            const page = this.tmdb.film(title);
            if (!page) {
                if (this.tmdb.waiting(title)) told = false;
                else unknown.push(title);
                continue;
            }
            if (!page.saga) continue;
            const group = groups.get(page.saga.id) ?? {
                own: new Map<number, OwnFilm>(),
                ref: page.saga,
            };
            groups.set(page.saga.id, group);
            if (!group.own.has(page.tmdbId)) {
                group.own.set(page.tmdbId, { page, title });
            }
        }
        return { groups, told, unknown };
    }

    private whole(
        { own, ref }: Group,
        { told, unknown }: Disk,
        isHidden: PcLibraryHiddenFilm,
        reader: PcLibraryTmdbReader
    ): { readonly known: boolean; readonly saga: PcLibrarySaga } {
        const collection = this.tmdb.saga(ref);
        const parts = collection?.parts ?? [];
        const maybeHis = this.maybeHis(collection, unknown);
        const thisYear = new Date().getFullYear();
        // Not out yet, there is nothing to get; and where no account can be
        // searched, nobody can say what he lacks.
        const missing = parts.filter(
            (part) =>
                this.accounts.isAvailable &&
                !own.has(part.tmdbId) &&
                !maybeHis.has(part.tmdbId) &&
                part.year !== null &&
                part.year <= thisYear &&
                !isHidden(part)
        );
        const offers =
            missing.length > 0 && told
                ? this.offersOf(missing, reader)
                : undefined;
        const films: PcLibrarySagaFilm[] = [];
        for (const part of parts) {
            const { posterUrl, title, tmdbId, year } = part;
            const film = { posterUrl, title, tmdbId, year };
            const key = own.get(tmdbId)?.title.key;
            if (key !== undefined) {
                films.push({ ...film, key });
            } else if (missing.includes(part)) {
                films.push(
                    offers
                        ? { ...film, offer: offers.get(tmdbId) ?? null }
                        : film
                );
            }
        }
        // TMDB did not list the saga (no internet): his films, all the same.
        const listed = new Set(parts.map(({ tmdbId }) => tmdbId));
        const others = [...own]
            .filter(([tmdbId]) => !listed.has(tmdbId))
            .map(([tmdbId, { page, title }]) => ({
                key: title.key,
                posterUrl: page.shown.posterUrl ?? null,
                title: page.shown.title ?? title.title,
                tmdbId,
                year: page.shown.year ?? title.year ?? null,
            }))
            .sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity));
        return {
            known: collection !== undefined && (!missing.length || !!offers),
            saga: {
                films: [...films, ...others],
                id: ref.id,
                name: sagaNameShown(collection?.name ?? ref.name),
            },
        };
    }

    /** The films of a saga that those TMDB could not tell may be. */
    private maybeHis(
        collection: TmdbCollection | null | undefined,
        unknown: readonly PcLibraryTmdbTitle[]
    ): ReadonlySet<number> {
        const films = new Set<number>();
        if (!collection) return films;
        const mayBe =
            this.doubts.get(collection) ??
            pcLibraryMayBe(
                collection.parts.map((part) => ({
                    original_title: part.originalTitle,
                    release_date: String(part.year),
                    title: part.title,
                    tmdbId: part.tmdbId,
                })),
                collection.name ?? ''
            );
        this.doubts.set(collection, mayBe);
        for (const file of unknown) {
            for (const { tmdbId } of mayBe(file)) films.add(tmdbId);
        }
        return films;
    }

    /** `undefined` until his accounts have been searched for these films. */
    private offersOf(
        missing: readonly TmdbRecommendation[],
        reader: PcLibraryTmdbReader
    ): Offers | undefined {
        this.answers();
        const id = JSON.stringify([
            contentLanguageRevision(),
            ...missing.map(({ title, tmdbId }) => [tmdbId, title]),
        ]);
        const kept = this.offers.get(id);
        if (!kept || Date.now() - kept.at >= OFFERS_KEPT_MS) {
            this.queue.want(id, reader, async () => {
                const found = await this.search(missing);
                this.offers.set(id, { at: Date.now(), found });
                this.queue.readAgain();
                this.answers.update((count) => count + 1);
            });
        }
        return kept?.found;
    }

    private async search(
        missing: readonly TmdbRecommendation[]
    ): Promise<Offers> {
        const items = await this.accounts
            .matchRecommendations(missing, 'movie', { limit: missing.length })
            .catch(() => []);
        const offers = new Map<number, PcLibrarySagaOffer>();
        for (const item of items) {
            const film = missing.find(
                ({ title, year }) => title === item.title && year === item.year
            );
            if (film) {
                offers.set(film.tmdbId, {
                    account: item.match.playlistName,
                    link: this.accounts.buildLink(item),
                });
            }
        }
        return offers;
    }
}
