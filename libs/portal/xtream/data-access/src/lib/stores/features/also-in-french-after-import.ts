import { isAlsoInFrenchCategory } from '@iptvnator/shared/interfaces';
import type { ContentType } from '../../xtream-state';

type CategoryLike = { category_id?: unknown; id?: unknown };
type TitleLike = { category_id?: unknown };

/**
 * 3R-COMPTE-RAJOUTE-AFFICHAGE (C335 c: « même si je supprime et que c'est le
 * même fournisseur, il reprend les titres déjà lus »): an import reads a
 * type's categories before its titles, which map to them — and « Aussi en
 * français » is listed only while one of its titles is in the database. An
 * account added again takes its titles heard in French back at once, so its
 * first titles already carry that category's id, while the list read before
 * them lacks it; the listening, with nothing new to read, never tells the
 * screens. Films kept the heard titles out of sight until a restart.
 *
 * `true` when a type's titles name the category its list lacks: the list is
 * then read again. Live has no such category.
 */
export function lacksAlsoInFrenchCategory(
    type: ContentType,
    categories: readonly CategoryLike[],
    titles: readonly TitleLike[]
): boolean {
    if (type === 'live') return false;
    const contentType = type === 'vod' ? 'movie' : 'series';
    const isAlso = (id: unknown) => isAlsoInFrenchCategory(contentType, id);
    if (
        categories.some((category) =>
            isAlso(category.category_id ?? category.id)
        )
    )
        return false;
    return titles.some((title) => isAlso(title.category_id));
}
