import { computed, inject, Injectable, signal, untracked } from '@angular/core';
import { VodSourceResolverService } from '@iptvnator/portal/shared/data-access';
import {
    type PcLibraryFilm,
    pcLibraryTitles,
} from '@iptvnator/portal/shared/util';
import {
    CatalogTitleMatchService,
    contentLanguageRevision,
    DownloadsService,
} from '@iptvnator/services';
import {
    PcLibraryService,
    type PcLibraryTmdb,
    PcLibraryTmdbService,
    pcLibraryTmdbTitle,
} from '@iptvnator/services/pc-library';
import {
    announcedPcLibraryQuality,
    bestPcLibraryCopy,
    type IsDownloadedCopy,
    type PcLibraryBetter,
    pcLibraryCopies,
    type PcLibraryCopy,
    pcLibraryFilmName,
    pcLibraryKeptLines,
    pcLibraryWanted,
    type PcLibraryWanted,
    pcLibraryWantedAbove,
} from './pc-library-better-quality';
import { injectPcLibraryHiddenFilms } from './pc-library-hidden-films';

/** His catalogue moves once a day; a provider that was away is asked again. */
const KEPT_MS = 5 * 60 * 1000;
/** The cards drawn together ask together. */
const TOGETHER_MS = 50;
/** Three titles each at most, under `TITLE_MATCH_TITLE_LIMIT` (200). */
const FILMS_PER_SEARCH = 60;

interface Answer {
    readonly better: PcLibraryBetter | null;
    /** What was compared, and those of them he had downloaded then. */
    readonly copies: readonly PcLibraryCopy[];
    readonly downloaded: ReadonlySet<PcLibraryCopy>;
}

interface Offer {
    readonly at: number;
    readonly asked: Promise<Answer>;
    /** Undefined while on its way. */
    answer?: Answer;
}

/**
 * « Mes fichiers »: a film his provider has in a better picture than his file
 * (Hugo, 25 Dec 2026 at 20:04: « me proposer sur ceux que j'ai dl si
 * meilleure qualité dans l'app »). The file's own picture is read on the
 * disk; his provider is asked for the film whose sheet is open, never for a
 * grid. Nothing is downloaded: the sheet only offers. A film he hid by hand,
 * or keeps in 4K in another file, is not proposed; nor is a copy Aurora has
 * already downloaded. The same for a film Aurora downloaded (« Sur le
 * disque »), on its own sheet.
 */
@Injectable({ providedIn: 'root' })
export class PcLibraryBetterQualityService {
    private readonly catalog = inject(CatalogTitleMatchService);
    private readonly accounts = inject(VodSourceResolverService);
    private readonly downloads = inject(DownloadsService);
    private readonly library = inject(PcLibraryService);
    private readonly tmdb = inject(PcLibraryTmdbService);
    private readonly isHidden = injectPcLibraryHiddenFilms();
    /** Named once: TMDB answers film after film, and `kept` starts again. */
    private readonly films = computed(() => {
        const files = this.library.contents()?.files ?? [];
        return new Map(
            pcLibraryTitles(files).films.map((film) => [
                film,
                pcLibraryFilmName(film),
            ])
        );
    });
    /** Only what TMDB already told: none is asked for it. */
    private readonly kept = computed(() =>
        pcLibraryKeptLines(this.films(), (film) =>
            this.tmdb.known(pcLibraryTmdbTitle(film))
        )
    );
    /** One more at each answer: what is drawn is read again. */
    private readonly answers = signal(0);
    private readonly found = new Map<
        string,
        { readonly at: number; readonly copies: readonly PcLibraryCopy[] }
    >();
    private readonly offers = new Map<string, Offer>();
    private readonly searched = new Map<string, PcLibraryWanted>();
    private readonly isDownloaded: IsDownloadedCopy = (copy) =>
        this.downloads.isDownloaded(copy.xtreamId, copy.playlistId, 'vod');

    /**
     * A card's mark, « 4K », or null: read it when the card is drawn, it asks
     * his catalogue behind. Once the film's sheet was opened, it says what
     * the provider answered there.
     */
    badge(film: PcLibraryFilm, tmdb: PcLibraryTmdb | null): string | null {
        if (!this.catalog.isAvailable) return null;
        const wanted = this.lookedFor(pcLibraryWanted(film, tmdb));
        if (!wanted) return null;
        this.answers();
        const id = idOf(wanted);
        const answer = this.offers.get(id)?.answer;
        if (answer && this.holds(answer)) return answer.better?.quality ?? null;
        const found = this.found.get(id);
        if (!found || Date.now() - found.at >= KEPT_MS) this.search(id, wanted);
        return (
            (found &&
                announcedPcLibraryQuality(
                    wanted,
                    found.copies,
                    this.isDownloaded
                )) ??
            null
        );
    }

    /** For a film's sheet: the copy to offer, or null. */
    async offer(file: PcLibraryWanted): Promise<PcLibraryBetter | null> {
        // From « Sur le disque », « Mes fichiers » may not have been read yet.
        if (!untracked(this.library.contents)) await this.library.load();
        const wanted = untracked(() => this.lookedFor(file));
        if (!wanted) return null;
        const id = untracked(() => idOf(wanted));
        let offer = this.offers.get(id);
        if (!offer || !untracked(() => this.stands(offer as Offer))) {
            const asked = this.ask(wanted);
            const fresh: Offer = { asked, at: Date.now() };
            offer = fresh;
            this.offers.set(id, fresh);
            void asked.then((answer) => {
                fresh.answer = answer;
                this.answers.update((count) => count + 1);
            });
        }
        return (await offer.asked).better;
    }

    private stands({ answer, at }: Offer): boolean {
        return Date.now() - at < KEPT_MS && (!answer || this.holds(answer));
    }

    /** One of its copies downloaded since, or deleted: it is asked again. */
    private holds({ copies, downloaded }: Answer): boolean {
        return copies.every(
            (copy) => this.isDownloaded(copy.match) === downloaded.has(copy)
        );
    }

    private lookedFor(file: PcLibraryWanted | null): PcLibraryWanted | null {
        if (!file) return null;
        const isHidden = this.isHidden();
        return file.titles.some((title) => isHidden({ ...file, title }))
            ? null
            : pcLibraryWantedAbove(file, this.kept());
    }

    private async ask(wanted: PcLibraryWanted): Promise<Answer> {
        const matches = await this.catalog.matchTitles([...wanted.titles]);
        const copies = pcLibraryCopies(wanted, matches);
        const downloaded = new Set(
            copies.filter(({ match }) => this.isDownloaded(match))
        );
        const better = await bestPcLibraryCopy(
            wanted,
            copies,
            ({ playlistId, xtreamId }) =>
                this.accounts.stated({ contentId: xtreamId, playlistId }),
            this.isDownloaded
        );
        return { better, copies, downloaded };
    }

    private search(id: string, wanted: PcLibraryWanted): void {
        if (this.searched.has(id)) return;
        this.searched.set(id, wanted);
        // Not the first of them: its search is on its way.
        if (this.searched.size > 1) return;
        setTimeout(() => void this.searchAll(), TOGETHER_MS);
    }

    private async searchAll(): Promise<void> {
        while (this.searched.size > 0) {
            const films = [...this.searched].slice(0, FILMS_PER_SEARCH);
            const titles: string[] = [];
            for (const [, wanted] of films) titles.push(...wanted.titles);
            const matches = await this.catalog.matchTitles(titles);
            const at = Date.now();
            for (const [id, wanted] of films) {
                this.found.set(id, {
                    at,
                    copies: pcLibraryCopies(wanted, matches),
                });
                this.searched.delete(id);
            }
            this.answers.update((count) => count + 1);
        }
    }
}

/** « N'afficher que le français » hides copies: another value, another answer. */
function idOf(wanted: PcLibraryWanted): string {
    return JSON.stringify([contentLanguageRevision(), wanted]);
}
