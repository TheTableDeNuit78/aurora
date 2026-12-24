import {
    computed,
    effect,
    inject,
    Injector,
    type Signal,
    signal,
    untracked,
} from '@angular/core';
import { Store } from '@ngrx/store';
import {
    CollectionLastVisitService,
    createCollectionSources,
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import {
    type CollectionWriteKind,
    createLogger,
    type UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { type SearchOrigin } from './search-extra-groups';

/** The favorites (or history) rows, with the page they are the group of. */
interface SearchOriginRows {
    readonly origin: SearchOrigin;
    readonly items: readonly UnifiedCollectionItem[];
}

function collectionOf(origin: SearchOrigin | null): CollectionWriteKind | null {
    if (origin === 'global-favorites') return 'favorites';
    return origin === 'global-recent' ? 'recent' : null;
}

/**
 * C200: opened from Favoris or Historique, the search shows that page's
 * matches first; the term filters its rows on screen.
 *
 * That page showed them a moment ago: they are there from the first picture,
 * and read again behind (5-RECHERCHE-GROUPE-FAVORIS-DES-LA-1RE-IMAGE-F3).
 * Waited for, the group came after the results and pushed them down. Shown for
 * the open account alone, they are its own, and the base adds the others'.
 * Once a favorite, the history or a source changed, the base is read first.
 */
export function injectSearchOriginRows(
    origin: Signal<SearchOrigin | null>
): Signal<SearchOriginRows | null> {
    const injector = inject(Injector);
    const logger = createLogger('SearchOriginRows');
    const lastVisit = inject(CollectionLastVisitService);
    const kind = computed(() => collectionOf(origin()) ?? 'favorites');
    // The app always has the store.
    const sources = inject(Store, { optional: true })
        ? createCollectionSources(kind)
        : signal(null);
    const rows = signal<SearchOriginRows | null>(null);
    let version = 0;

    const lastShown = (mode: CollectionWriteKind) => {
        const held = sources();
        return held === null
            ? null
            : lastVisit.lastShown(mode, lastVisit.stamp(mode, held));
    };

    const load = async (from: SearchOrigin | null): Promise<void> => {
        const asked = ++version;
        const mode = collectionOf(from);
        if (!from || !mode) {
            rows.set(null);
            return;
        }
        const shown = lastShown(mode)?.items ?? null;
        rows.set(shown && { origin: from, items: shown });
        try {
            const items = await (mode === 'favorites'
                ? injector.get(UnifiedFavoritesDataService).getFavorites('all')
                : injector.get(UnifiedRecentDataService).getRecentItems('all'));
            if (asked !== version) return;
            // The same rows keep their cards.
            if (!shown || JSON.stringify(shown) !== JSON.stringify(items)) {
                rows.set({ origin: from, items });
            }
        } catch (error) {
            // Those on screen, if any, are the last ones known.
            logger.error('Error reading the search origin rows', error);
        }
    };

    effect(() => {
        const from = origin();
        untracked(() => void load(from));
    });
    return rows.asReadonly();
}
