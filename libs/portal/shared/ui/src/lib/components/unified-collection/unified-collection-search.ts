import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    foldSearchText,
    searchedTitleText,
} from '@iptvnator/shared/interfaces';

/**
 * Whether a favourite or a history row answers what was typed (already
 * folded): a channel by its name, a film or a series by the name its card
 * shows too, as in Films (3R-LISTE-CHERCHE-TITRE-MONTRE-F1).
 */
export const collectionItemHolds = (
    item: UnifiedCollectionItem,
    foldedTerm: string
): boolean =>
    foldSearchText(
        item.contentType === 'live' ? item.name : searchedTitleText(item.name)
    ).includes(foldedTerm);
