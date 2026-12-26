import { type Signal, computed, inject } from '@angular/core';
import {
    type HiddenTitle,
    type HiddenTitleType,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import type { TmdbRecommendation } from '@iptvnator/shared/interfaces';
import {
    type CatalogTitleIndex,
    buildCatalogTitleIndex,
    lookupCatalogTitle,
} from './tmdb-similar.util';

/** TMDB proposes no channel of Direct. */
type ProposedType = Exclude<HiddenTitleType, 'live'>;

type HiddenTitleIndexes = Readonly<Record<ProposedType, CatalogTitleIndex>>;

const NONE: readonly never[] = [];

/** One index per list of hidden titles, shared by every sheet's rows. */
const indexes = new WeakMap<readonly HiddenTitle[], HiddenTitleIndexes>();

function indexesOf(titles: readonly HiddenTitle[]): HiddenTitleIndexes {
    let kept = indexes.get(titles);
    if (!kept) {
        const indexOf = (type: ProposedType) =>
            buildCatalogTitleIndex(
                titles
                    .filter((title) => title.type === type)
                    .map(({ name }, index) => ({
                        id: index + 1,
                        name,
                        category_id: type,
                    }))
            );
        kept = { vod: indexOf('vod'), series: indexOf('series') };
        indexes.set(titles, kept);
    }
    return kept;
}

/**
 * What a sheet's rows may propose (« Titres similaires », « Saga — … », « Du
 * même créateur »): TMDB's titles without those hidden by hand from Films or
 * Series, until they are shown again. The old sheet's rows left them out too
 * (RelatedRow.tsx, D1204). Search still finds them, its « Sans ce que tu as
 * caché » box unticked: it answers what is typed (C637).
 *
 * A hidden name is matched as a catalog row is (`lookupCatalogTitle`): a film
 * hidden as « FR - Dune (2021) » does not come back as « EN - Dune (2021) »,
 * and its namesake of 1984 stays. Call from an injection context.
 */
export function injectShownRecommendations<T extends TmdbRecommendation>(
    type: ProposedType,
    recommendations: () => readonly T[] | null | undefined
): Signal<readonly T[]> {
    const hidden = inject(XtreamHiddenTitlesService);
    // Read alone: a progress write replaces the sheet's info, not this list,
    // and a list made again would ask the other accounts again.
    const all = computed(recommendations);
    return computed(() => {
        const proposed = all();
        const titles = hidden.titles();
        if (!proposed?.length || !titles.length) return proposed ?? NONE;
        const index = indexesOf(titles)[type];
        return proposed.filter(
            ({ title, originalTitle, year }) =>
                !lookupCatalogTitle(index, title, year) &&
                !(
                    originalTitle &&
                    lookupCatalogTitle(index, originalTitle, year)
                )
        );
    });
}

interface PersonCredits<T> {
    readonly series: readonly T[];
    readonly films: readonly T[];
}

/** The same for a person's shows and films, each by its own hidden list. */
export function injectShownCredits<T extends TmdbRecommendation>(
    credits: () => PersonCredits<T>
): Signal<PersonCredits<T>> {
    const all = computed(credits);
    const series = injectShownRecommendations('series', () => all().series);
    const films = injectShownRecommendations('vod', () => all().films);
    return computed(() => ({ series: series(), films: films() }));
}
