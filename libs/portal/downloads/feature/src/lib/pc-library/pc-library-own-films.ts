import { computed, DestroyRef, inject, signal } from '@angular/core';
import {
    buildXtreamItemLink,
    type PcLibraryFilm,
} from '@iptvnator/portal/shared/util';
import {
    DownloadsService,
    hasAvailableCompletedFile,
    keptImage,
} from '@iptvnator/services';
import { PcFilmsService } from '@iptvnator/services/pc-films';
import {
    pcLibraryTmdbTitle,
    type PcLibraryTmdbTitle,
} from '@iptvnator/services/pc-library';
import { providerTitleDisplay } from '@iptvnator/shared/interfaces';

/** A film he has, wherever it came from. */
interface PcLibraryOwnFilm {
    /** What TMDB is asked of it. */
    readonly asked: PcLibraryTmdbTitle;
    /** Its picture on his disk. */
    readonly posterUrl?: string;
    /** The sheet that plays it. */
    readonly link: readonly string[];
}

/** One Aurora downloaded bears its provider's name: « FR - Dune (2021) ». */
function downloadedTitle(
    id: number,
    providerTitle: string,
    page?: { readonly tmdbId?: number; readonly year?: number } | null
): PcLibraryTmdbTitle {
    const { name, year } = providerTitleDisplay(providerTitle);
    return pcLibraryTmdbTitle({
        key: `aurora-${id}`,
        kind: 'film',
        title: name,
        tmdbId: page?.tmdbId,
        year: page?.year ?? year ?? undefined,
    });
}

/**
 * His films: those of « Mes fichiers », then those Aurora downloaded, which
 * « Mes fichiers » leaves to « Sur le disque » — on the phone, those its PC
 * downloaded, whose usual sheet plays them from there. A saga that knew only
 * the first ones would propose him a film he has. Call from an injection
 * context.
 */
export function injectPcLibraryOwnFilms(files: () => readonly PcLibraryFilm[]) {
    const downloads = inject(DownloadsService);
    const pcFilms = inject(PcFilmsService);
    const pcAnswered = signal(false);
    if (!downloads.isAvailable()) {
        const read = () =>
            void pcFilms.refresh().then(() => pcAnswered.set(true));
        // Opened before its PC's server is checked, the page has nothing yet.
        inject(DestroyRef).onDestroy(pcFilms.onChecked(read));
        read();
    }

    return {
        films: computed((): readonly PcLibraryOwnFilm[] => [
            ...files().map((film) => ({
                asked: pcLibraryTmdbTitle(film),
                link: ['/workspace', 'downloads', 'files', film.key],
                posterUrl: film.posterUrl,
            })),
            ...downloads
                .settledDownloads()
                .filter(
                    (row) =>
                        row.contentType === 'vod' &&
                        hasAvailableCompletedFile(row)
                )
                .map((row) => ({
                    asked: downloadedTitle(
                        row.id,
                        row.title,
                        row.metadataSnapshot
                    ),
                    link: ['/workspace', 'downloads', String(row.id)],
                    posterUrl: keptImage([row], row.posterUrl),
                })),
            ...pcFilms
                .films()
                .filter(({ contentType }) => contentType === 'vod')
                .map((film) => ({
                    asked: downloadedTitle(film.id, film.title),
                    link: buildXtreamItemLink({
                        categoryId: film.categoryId,
                        itemId: film.xtreamId,
                        playlistId: film.playlistId,
                        type: 'movie',
                    }),
                })),
        ]),
        /** None is still to come. */
        listed: computed(() =>
            downloads.isAvailable()
                ? downloads.hasLoadedDownloads()
                : pcAnswered()
        ),
    };
}
