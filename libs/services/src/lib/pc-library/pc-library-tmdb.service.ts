import {
    computed,
    inject,
    Injectable,
    signal,
    type Signal,
} from '@angular/core';
import type { TmdbCollection, TmdbCollectionRef } from '@iptvnator/shared/tmdb';
import { TmdbCacheService } from '../tmdb/tmdb-cache.service';
import { TmdbCollectionService } from '../tmdb/tmdb-collection.service';
import { TmdbEnrichmentService } from '../tmdb/tmdb-enrichment.service';
import { PcLibraryFilmByLength } from './pc-library-film-by-length';
import { pcLibraryTitleForms } from './pc-library-title-forms';
import {
    type PcLibraryTmdb,
    type PcLibraryTmdbEpisodes,
    pcLibraryTmdbEpisodes,
    type PcLibraryTmdbPage,
    pcLibraryTmdbPage,
    type PcLibraryTmdbTitle,
} from './pc-library-tmdb-page';
import {
    PcLibraryTmdbQueue,
    type PcLibraryTmdbReader,
} from './pc-library-tmdb-queue';

/**
 * A title without an answer is asked again after this. TMDB's « not found »
 * is kept 7 days in the database, so most often nothing leaves the PC; a
 * failure (no internet, too many requests) is kept nowhere else.
 */
const MISS_KEPT_MS = 5 * 60 * 1000;
/** Answers that come together are drawn together. */
const TOLD_EVERY_MS = 50;

interface Kept<T> {
    readonly value: T | null;
    readonly at: number;
}

/**
 * The posters and the summaries of « Mes fichiers » (Hugo, 25 Dec 2026 at
 * 16:08), from TMDB: by the number of the `.nfo`, else by the title and the
 * year, else, for a film, by its length ({@link PcLibraryFilmByLength}). A
 * title TMDB cannot tell from another has none: no picture is better than
 * another film's.
 *
 * Read while drawn, its readings ask behind, a few at a time and only for
 * what is still drawn ({@link PcLibraryTmdbQueue}), and their reader
 * follows the answer. TMDB off, or no internet: `null`, the page is the same.
 * Pages are kept in the database by `TmdbEnrichmentService`, 30 days.
 */
@Injectable({ providedIn: 'root' })
export class PcLibraryTmdbService {
    private readonly tmdb = inject(TmdbEnrichmentService);
    private readonly cache = inject(TmdbCacheService);
    private readonly byLength = inject(PcLibraryFilmByLength);
    private readonly collections = inject(TmdbCollectionService);
    private readonly queue = new PcLibraryTmdbQueue();
    /** One more at each answer: what is drawn is read again. */
    private readonly answers = signal(0);
    private readonly pages = new Map<string, Kept<PcLibraryTmdbPage>>();
    private readonly seasons = new Map<string, Kept<PcLibraryTmdbEpisodes>>();
    private readonly sagas = new Map<string, Kept<TmdbCollection>>();
    /** A sheet's last reading, the same object while nothing new came. */
    private readonly sheets = new WeakMap<
        PcLibraryTmdbPage,
        {
            readonly seasons: readonly (PcLibraryTmdbEpisodes | null)[];
            readonly shown: PcLibraryTmdb;
        }
    >();
    private telling = false;

    constructor() {
        globalThis.addEventListener?.('online', () => this.forgetMisses());
    }

    /** For a card: read it when the card is drawn (`withPcLibraryPoster`). */
    poster(title: PcLibraryTmdbTitle): string | null {
        return this.page(title, 'card')?.shown.posterUrl ?? null;
    }

    /** TMDB is on: a title may have a page. */
    isEnabled(): boolean {
        return this.tmdb.isEnabled();
    }

    /**
     * A film's page: its number, and its saga when it is of one. « Sagas »
     * reads every film of the disk, behind the cards and the sheets.
     */
    film(title: PcLibraryTmdbTitle): PcLibraryTmdbPage | null {
        return this.page(title, 'saga');
    }

    /**
     * A saga whole, its films in the order they came out; `undefined` until
     * TMDB answers, `null` when it cannot.
     */
    saga(ref: TmdbCollectionRef): TmdbCollection | null | undefined {
        const what = ['saga', ref.id];
        const known = this.read(this.sagas, what, 'saga', () =>
            this.collections.getCollection(ref)
        );
        if (known || !this.isEnabled()) return known;
        return this.sagas.has(this.idOf(what)) ? null : undefined;
    }

    /** For a card too: the file's own year while TMDB says none. */
    year(title: PcLibraryTmdbTitle): number | undefined {
        return this.page(title, 'card')?.shown.year ?? title.year;
    }

    /**
     * Whether the title's page has had no answer yet: its sheet keeps the
     * place of what is coming.
     */
    waiting(title: PcLibraryTmdbTitle): boolean {
        this.answers();
        if (!this.tmdb.isEnabled()) return false;
        const named = this.pages.get(this.idOf(pageOf(title)));
        const measured = measuredOf(title);
        return (
            !named ||
            (!named.value && !!measured && !this.pages.has(this.idOf(measured)))
        );
    }

    /** What is already known of it: a card with its own picture asks nothing. */
    known(title: PcLibraryTmdbTitle): PcLibraryTmdb | null {
        this.answers();
        if (!this.tmdb.isEnabled()) return null;
        const measured = measuredOf(title);
        const page =
            this.pages.get(this.idOf(pageOf(title)))?.value ??
            (measured && this.pages.get(this.idOf(measured))?.value);
        return page?.shown ?? null;
    }

    /** For a sheet: the title's page, then its episodes, season by season. */
    detail(title: PcLibraryTmdbTitle): Signal<PcLibraryTmdb | null> {
        return computed(() => {
            const page = this.page(title, 'sheet');
            if (!page || title.kind === 'film') return page?.shown ?? null;
            const seasons = (title.seasons ?? page.seasons).map((season) =>
                this.episodes(page.tmdbId, season)
            );
            const last = this.sheets.get(page);
            if (
                last?.seasons.length === seasons.length &&
                last.seasons.every((season, at) => season === seasons[at])
            ) {
                return last.shown;
            }
            const episodes: PcLibraryTmdbEpisodes = Object.assign(
                {},
                ...seasons
            );
            const shown = { ...page.shown, episodes };
            this.sheets.set(page, { seasons, shown });
            return shown;
        });
    }

    private page(
        title: PcLibraryTmdbTitle,
        reader: PcLibraryTmdbReader
    ): PcLibraryTmdbPage | null {
        const named = this.named(title, reader);
        const measured = measuredOf(title);
        const { durationSeconds, title: name, year } = title;
        if (
            named ||
            !measured ||
            !durationSeconds ||
            !this.pages.has(this.idOf(pageOf(title)))
        ) {
            return named;
        }
        return this.read(this.pages, measured, reader, async () => {
            const details = await this.byLength.find({
                durationSeconds,
                title: name,
                year,
            });
            return details && pcLibraryTmdbPage('film', details);
        });
    }

    private named(
        title: PcLibraryTmdbTitle,
        reader: PcLibraryTmdbReader
    ): PcLibraryTmdbPage | null {
        const { kind, title: name, year, tmdbId } = title;
        return this.read(this.pages, pageOf(title), reader, async () => {
            const ask = (query: Omit<PcLibraryTmdbTitle, 'key' | 'kind'>) =>
                kind === 'film'
                    ? this.tmdb.enrichMovie(query)
                    : this.tmdb.enrichTv(query);
            let details = await ask({ tmdbId, title: name, year });
            for (const form of pcLibraryTitleForms(name, year)) {
                if (details) break;
                details = await ask({ title: form, year });
            }
            return details && pcLibraryTmdbPage(kind, details);
        });
    }

    private episodes(
        tmdbId: number,
        season: number
    ): PcLibraryTmdbEpisodes | null {
        const what = [tmdbId, season];
        return this.read(this.seasons, what, 'sheet', async () => {
            const details = await this.tmdb.getSeason(tmdbId, season);
            return details && pcLibraryTmdbEpisodes(season, details);
        });
    }

    /** « Vider le cache TMDB » and another language start anew. */
    private idOf(what: readonly unknown[]): string {
        const language = this.tmdb.language();
        return JSON.stringify([this.cache.clears(), language, ...what]);
    }

    /** What is known of it, asked behind when nothing is. */
    private read<T>(
        kept: Map<string, Kept<T>>,
        what: readonly unknown[],
        reader: PcLibraryTmdbReader,
        ask: () => Promise<T | null>
    ): T | null {
        this.answers();
        if (!this.tmdb.isEnabled()) return null;
        const id = this.idOf(what);
        const known = kept.get(id);
        if (known?.value) return known.value;
        if (!known || Date.now() - known.at >= MISS_KEPT_MS) {
            this.queue.want(id, reader, async () => {
                const value = await ask().catch(() => null);
                kept.set(id, { value, at: Date.now() });
                this.tell();
            });
        }
        return null;
    }

    private tell(): void {
        if (this.telling) return;
        this.telling = true;
        setTimeout(() => {
            this.telling = false;
            this.queue.readAgain();
            this.answers.update((count) => count + 1);
        }, TOLD_EVERY_MS);
    }

    /** The internet is back: what is drawn without an answer asks again. */
    private forgetMisses(): void {
        const forget = <T>(kept: Map<string, Kept<T>>) => {
            for (const [id, { value }] of kept) if (!value) kept.delete(id);
        };
        forget(this.pages);
        forget(this.seasons);
        forget(this.sagas);
        this.tell();
    }
}

/** Not its key: two files of one film are one question. */
function pageOf({
    kind,
    title,
    tmdbId,
    year,
}: PcLibraryTmdbTitle): readonly unknown[] {
    return [kind, title, year, tmdbId];
}

/**
 * Another question, asked once the name has found nothing: a length that
 * comes later takes no poster away. The number of the `.nfo` tells the film:
 * its length would only find another.
 */
function measuredOf(title: PcLibraryTmdbTitle): readonly unknown[] | null {
    return title.kind === 'film' && title.durationSeconds && !title.tmdbId
        ? [...pageOf(title), title.durationSeconds]
        : null;
}

/**
 * A grid's card whose poster is read when the grid draws it, never when the
 * list is made: a thousand cards are made, some forty are drawn. `poster`
 * gives the picture beside the file first, then `PcLibraryTmdbService.poster`.
 */
export function withPcLibraryPoster<T extends object>(
    card: T,
    poster: () => string | null | undefined
): T & { readonly poster_url: string | undefined } {
    return Object.defineProperty(card, 'poster_url', {
        enumerable: true,
        get: () => poster() ?? undefined,
    }) as T & { readonly poster_url: string | undefined };
}
