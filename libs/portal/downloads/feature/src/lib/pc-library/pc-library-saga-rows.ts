import { computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import type { PcLibraryFilm } from '@iptvnator/portal/shared/util';
import {
    type HiddenTitle,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import { titleAliases } from '@iptvnator/services';
import {
    type PcLibraryHiddenFilm,
    type PcLibrarySaga,
    type PcLibrarySagaFilm,
    PcLibrarySagasService,
    pcLibraryTmdbTitle,
} from '@iptvnator/services/pc-library';
import {
    normalizeTitleKeys,
    releaseTagYear,
    titleYearsCompatible,
} from '@iptvnator/shared/interfaces';
import type { SimilarRailItem } from '@iptvnator/ui/components';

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
 * A film hidden by hand from Films is not proposed here either: its name is
 * matched as a catalog row's, as for the rows of a sheet
 * (`shown-recommendations.util.ts`).
 */
function hiddenFilms(titles: readonly HiddenTitle[]): PcLibraryHiddenFilm {
    const years = new Map<string, (number | null)[]>();
    const add = (name: string, year: number | null) => {
        if (name) years.set(name, [...(years.get(name) ?? []), year]);
    };
    for (const { name, type } of titles) {
        if (type !== 'vod') continue;
        const { base, exact, trailingYear } = normalizeTitleKeys(name);
        const tag = releaseTagYear(name);
        // « Blade Runner 2049 »: its year may be its name.
        add(exact, tag === trailingYear ? null : tag);
        if (base !== exact) add(base, trailingYear);
    }
    return (film) =>
        titleAliases(film).some((alias) =>
            years
                .get(normalizeTitleKeys(alias).exact)
                ?.some((year) => titleYearsCompatible(film.year, year))
        );
}

/**
 * The sagas of « Mes fichiers » as rows of posters: for its « Sagas », and
 * for the foot of a film's sheet. Call from an injection context.
 */
export function injectPcLibrarySagaRows(films: () => readonly PcLibraryFilm[]) {
    const sagas = inject(PcLibrarySagasService);
    const hiddenTitles = inject(XtreamHiddenTitlesService);
    const router = inject(Router);
    const isHidden = computed(() => hiddenFilms(hiddenTitles.titles()));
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
