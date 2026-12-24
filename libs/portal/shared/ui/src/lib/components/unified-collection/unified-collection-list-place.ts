import {
    afterNextRender,
    effect,
    inject,
    Injector,
    Signal,
    signal,
} from '@angular/core';
import { injectEntryNote } from '@iptvnator/portal/shared/util';
import { CollectionDetailState } from './unified-collection-detail-state';

/** On the list's entry: how far down it was left. */
const COLLECTION_LIST_TOP_STATE_KEY = 'collectionListTop';

/** The box the rows scroll in, whichever view draws them. */
const LIST_BOX = '[data-collection-list]';

export interface CollectionListPlace {
    /** A title is about to cover the list. */
    note(): void;
    /** Another entry is on screen: its list, once drawn, where it was left. */
    arrive(): void;
}

/**
 * DEFAUT-FAVORIS-HISTORIQUE-TELECHARGEMENTS-PLACE (24 Dec 2026): back from a
 * sheet, Favourites and the history opened again at their top. The sheet
 * stands in place of the list, at the same address, and the list drawn anew
 * starts at 0; a title of another provider leaves the page for good.
 *
 * The place goes with the list's own entry, as its pill does
 * (`setupCollectionViewStateSync`): Back, Back from an actor opened in the
 * sheet, or « Agrandir » in between, it is still there. The rows are all
 * drawn at once, so the first image shows it. The rows read again behind, or
 * another account chosen, move nothing.
 *
 * Must run in an injection context.
 */
export function createCollectionListPlace(options: {
    page: Element;
    isLoading: Signal<boolean>;
    /** The title that covers the list, or is about to. */
    detail: Pick<CollectionDetailState, 'context' | 'isPending'>;
}): CollectionListPlace {
    const { detail, isLoading } = options;
    const injector = inject(Injector);
    const box = () => options.page.querySelector(LIST_BOX);
    const top = injectEntryNote<number>(COLLECTION_LIST_TOP_STATE_KEY, () => {
        // Aside with the mini-player, the page has no entry on screen; under
        // a title, no list: what its entry says stays.
        const list = options.page.isConnected ? box() : null;
        return list ? list.scrollTop || null : undefined;
    });
    const arriving = signal(true);

    effect(() => {
        if (!arriving() || isLoading()) return;
        if (detail.context() || detail.isPending()) return;
        arriving.set(false);
        const left = top.read();
        if (left === undefined) return;
        afterNextRender(
            () => {
                const list = box();
                if (list) list.scrollTop = left;
            },
            { injector }
        );
    });

    return { note: () => top.write(), arrive: () => arriving.set(true) };
}
