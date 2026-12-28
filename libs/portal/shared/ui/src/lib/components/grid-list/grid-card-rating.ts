import { readProviderRating } from '@iptvnator/shared/interfaces';
import type { GridListItem } from './grid-list.component';

/**
 * Card rating badge text. Provider stand-ins (`"N/A"`, `"-"`) and an unrated
 * zero read as no rating — see `readProviderRating` — so the badge is hidden
 * and {@link resolveGridRating} can reach the generic `rating` behind them.
 */
export function formatGridRating(value: unknown): string | undefined {
    const text = readProviderRating(value);
    if (text === undefined) {
        return undefined;
    }

    const numericRating = Number.parseFloat(text);
    return Number.isFinite(numericRating) ? numericRating.toFixed(1) : text;
}

export function resolveGridRating(
    item: Pick<GridListItem, 'rating' | 'rating_imdb'>
): string | undefined {
    return formatGridRating(item.rating_imdb) ?? formatGridRating(item.rating);
}
