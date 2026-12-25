import { computed, inject, type Signal } from '@angular/core';
import {
    type HiddenTitle,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import { titleAliases } from '@iptvnator/services';
import {
    normalizeTitleKeys,
    releaseTagYear,
    titleYearsCompatible,
    type TmdbRecommendation,
} from '@iptvnator/shared/interfaces';

type NamedFilm = Pick<TmdbRecommendation, 'originalTitle' | 'title' | 'year'>;

/**
 * A film hidden by hand from Films is not proposed here either: its name is
 * matched as a catalog row's, as for the rows of a sheet
 * (`shown-recommendations.util.ts`).
 */
function hiddenFilms(
    titles: readonly HiddenTitle[]
): (film: NamedFilm) => boolean {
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
    if (years.size === 0) return () => false;
    return (film) =>
        titleAliases(film).some((alias) =>
            years
                .get(normalizeTitleKeys(alias).exact)
                ?.some((year) => titleYearsCompatible(film.year, year))
        );
}

/** Shared by the sagas and the better copies. Call from an injection context. */
export function injectPcLibraryHiddenFilms(): Signal<
    (film: NamedFilm) => boolean
> {
    const hidden = inject(XtreamHiddenTitlesService);
    return computed(() => hiddenFilms(hidden.titles()));
}
