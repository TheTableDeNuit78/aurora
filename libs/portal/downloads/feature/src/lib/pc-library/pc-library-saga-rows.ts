import { computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import type { PcLibraryFilm } from '@iptvnator/portal/shared/util';
import {
    type PcLibrarySaga,
    type PcLibrarySagaFilm,
    PcLibrarySagasService,
} from '@iptvnator/services/pc-library';
import type { SimilarRailItem } from '@iptvnator/ui/components';
import { injectPcLibraryHiddenFilms } from './pc-library-hidden-films';
import { injectPcLibraryOwnFilms } from './pc-library-own-films';

/** A film of a saga, and the sheet it opens: his film's, or an account's. */
interface PcLibrarySagaItem extends SimilarRailItem {
    readonly key: string;
    readonly isHis?: boolean;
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
    const own = injectPcLibraryOwnFilms(films);
    const his = computed(() => ({
        films: own.films().map(({ asked }) => asked),
        listed: own.listed(),
    }));
    const byKey = computed(
        () => new Map(own.films().map((film) => [film.asked.key, film]))
    );

    const itemOf = (film: PcLibrarySagaFilm): PcLibrarySagaItem => {
        const { key, offer, posterUrl, title, tmdbId, year } = film;
        const shown = { key: String(tmdbId), posterUrl, title, year };
        const hisFilm = key === undefined ? undefined : byKey().get(key);
        if (hisFilm) {
            const { link, posterUrl: picture } = hisFilm;
            // The picture beside his file first, as on its card.
            return {
                ...shown,
                isHis: true,
                link,
                posterUrl: picture ?? posterUrl,
            };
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
            const found = sagas.all(his(), isHidden());
            return { rows: found.sagas.map(rowOf), sorting: found.sorting };
        }),
        /** What he can open of the film's saga; `null`: nothing. */
        around(key: string): PcLibrarySagaRow | null {
            const saga = sagas.around(key, his(), isHidden());
            if (!saga) return null;
            const row = rowOf(saga);
            const items = row.items.filter(({ link }) => link);
            return items.length > 0 ? { ...row, items } : null;
        },
        open({ isHis, link }: PcLibrarySagaItem): void {
            if (!link) return;
            if (!isHis) {
                void router.navigate([...link]);
                return;
            }
            void router.navigate([...link], {
                state: { returnUrl: router.url },
            });
        },
    };
}
