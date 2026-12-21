import { XtreamCategory } from '@iptvnator/shared/interfaces';

type StandardCollectionBucket = 'all' | 'movie' | 'live' | 'series';

interface BuildStandardCollectionCategoriesOptions {
    labels: Record<StandardCollectionBucket, string>;
    counts: Partial<Record<StandardCollectionBucket, number>>;
    includeLive?: boolean;
    liveCategoryId?: 'itv' | 'live';
}

export function buildStandardCollectionCategories(
    options: BuildStandardCollectionCategoriesOptions
): XtreamCategory[] {
    const {
        labels,
        counts,
        includeLive = false,
        liveCategoryId = 'live',
    } = options;
    const categories: XtreamCategory[] = [
        {
            id: 1,
            category_id: 'all',
            category_name: labels.all,
            count: counts.all ?? 0,
            parent_id: 0,
        },
        {
            id: 2,
            category_id: 'movie',
            category_name: labels.movie,
            count: counts.movie ?? 0,
            parent_id: 0,
        },
    ];

    if (includeLive) {
        categories.push({
            id: 3,
            category_id: liveCategoryId,
            category_name: labels.live,
            count: counts.live ?? 0,
            parent_id: 0,
        });
    }

    categories.push({
        id: includeLive ? 4 : 3,
        category_id: 'series',
        category_name: labels.series,
        count: counts.series ?? 0,
        parent_id: 0,
    });

    return categories;
}
