import {
    sheetTargetOfLink,
    type PortalSheetTarget,
} from '../portal-sheet-prefetch';
import { getOpenCollectionDetailItemState } from './workspace-portal-navigation';

/** Where a click on the home page leads: a card, a button of its showcase. */
export interface SheetOpening {
    readonly link: readonly string[];
    readonly state?: Record<string, unknown>;
}

/**
 * 5-ACCUEIL-REPRENDRE-ET-FAVORIS-FICHE-PAS-PREPAREE-F5: the sheet such a click
 * opens, to ask it ahead. Most links name it ({@link sheetTargetOfLink}). A
 * favourite and a title to resume open over « Favoris » and « À reprendre »,
 * one link for all of them: only their navigation state says which one, and
 * neither their sheet nor the places of their account were asked before the
 * click.
 */
export function sheetTargetOfOpening({
    link,
    state,
}: SheetOpening): PortalSheetTarget | null {
    const named = sheetTargetOfLink(link);
    if (named) return named;
    const item = getOpenCollectionDetailItemState(state)?.item;
    if (item?.sourceType !== 'xtream' || !item.xtreamId) return null;
    return {
        kind: item.contentType === 'series' ? 'series' : 'vod',
        id: item.xtreamId,
        ...(item.categoryId ? { categoryId: item.categoryId } : {}),
        playlistId: item.playlistId,
    };
}
