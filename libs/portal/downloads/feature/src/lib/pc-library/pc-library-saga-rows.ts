import { computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import type { PcLibraryFilm } from '@iptvnator/portal/shared/util';
import {
    type PcLibrarySaga,
    type PcLibrarySagaFilm,
    PcLibrarySagasService,
    pcLibraryTmdbTitle,
} from '@iptvnator/services/pc-library';
import type { SimilarRailItem } from '@iptvnator/ui/components';
import { injectPcLibraryHiddenFilms } from './pc-library-hidden-films';

/** A film of a saga, and the sheet it opens: his file's, or an account's. */
interface PcLibrarySagaItem extends SimilarRailItem {
    readonly key: string;
    readonly file?: string;
    readonly link?: readonly string[];
}

export interface PcLibrarySagaRow {
    readonly id: number;
    readonly name: string | null;
    readonly items: readonly PcLibrarySagaItem[];
}

/**
 * The sagas of « Mes fichiers » as rows of posters: for its « Sagas », and
 * for the foot of a film's sheet. Call from an injection context.
 */
export function injectPcLibrarySagaRows(films: () => readonly PcLibraryFilm[]) {
    const sagas = inject(PcLibrarySagasService);
    const router = inject(Router);
    const isHidden = injectPcLibraryHiddenFilms();
    const asked = computed(() => films().map(pcLibraryTmdbTitle));
    const pictures = computed(
        () => new Map(films().map(({ key, posterUrl }) => [key, posterUrl]))
    );

    const itemOf = (film: PcLibrarySagaFilm): PcLibrarySagaItem => {
        const { key, offer, posterUrl, title, tmdbId, year } = film;
        const shown = { key: String(tmdbId), posterUrl, title, year };
        if (key !== undefined) {
            // The picture beside his file first, as on its card.
            const own = pictures().get(key) ?? posterUrl;
            return { ...shown, file: key, posterUrl: own };
        }
        if (!offer) {
            const elsewhere = offer === null ? 'absent' : 'unknown';
            return { ...shown, elsewhere };
        }
        return {
            ...shown,
            elsewhere: 'offered',
            link: offer.link,
            tooltip: `${title} — ${offer.account}`,
        };
    };
    const rowOf = ({ films, id, name }: PcLibrarySaga): PcLibrarySagaRow => ({
        id,
        items: films.map(itemOf),
        name,
    });

    return {
        isAvailable: () => sagas.isAvailable(),
        all: computed(() => {
            const found = sagas.all(asked(), isHidden());
            return { rows: found.sagas.map(rowOf), sorting: found.sorting };
        }),
        /** What he can open of the film's saga; `null`: nothing. */
        around(key: string): PcLibrarySagaRow | null {
            const saga = sagas.around(key, asked(), isHidden());
            if (!saga) return null;
            const row = rowOf(saga);
            const items = row.items.filter(({ file, link }) => file ?? link);
            return items.length > 0 ? { ...row, items } : null;
        },
        open({ file, link }: PcLibrarySagaItem): void {
            if (link) void router.navigate([...link]);
            if (!file) return;
            void router.navigate(['/workspace', 'downloads', 'files', file], {
                state: { returnUrl: router.url },
            });
        },
    };
}
