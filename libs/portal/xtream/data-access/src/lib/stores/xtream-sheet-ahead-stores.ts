import type { OpeningSeasonStore } from './xtream-tmdb-season-number';

type Item = { [key: string]: unknown };

/** The playlist a sheet asked ahead belongs to, and whether it still does. */
interface AheadSource {
    readonly playlistId: string;
    readonly isCurrent: () => boolean;
}

/**
 * A selection store of its own for one sheet asked ahead: the sheet on
 * screen is never touched. Reused — TmdbMatchService keeps each owner it
 * was given registered for good (`tmdb-match.service.ts:44,85`); with no
 * item, the refresh it registered does nothing.
 */
interface AheadStore extends Required<OpeningSeasonStore> {
    item: Item | null;
    source: AheadSource | null;
    readonly selectedItem: () => Item | null;
    readonly setSelectedItem: (item: Item | null) => void;
}

/**
 * Runs one sheet's TMDB pass on a store of its own, given back after.
 *
 * Moved as is out of `xtream-sheet-prefetch.ts` (22 Dec 2026), which the
 * opening season's positions took past eslint's 400 lines.
 */
export function createSheetAheadStores(
    seriesRowsAhead: AheadStore['seriesRowsAhead']
) {
    const spare: AheadStore[] = [];
    /**
     * Its playlist is the source's while it still belongs (the TMDB passes
     * check it before writing, `xtream-tmdb-enrichment.ts`, `isCurrent`).
     */
    const newStore = (): AheadStore => {
        const own: AheadStore = {
            item: null,
            source: null,
            selectedItem: () => own.item,
            setSelectedItem: (next) => {
                if (own.item) own.item = next;
            },
            currentPlaylist: () =>
                own.source?.isCurrent() ? { id: own.source.playlistId } : null,
            seriesRowsAhead,
        };
        return own;
    };
    return async (
        source: AheadSource,
        item: Item,
        run: (store: AheadStore) => Promise<void>
    ): Promise<void> => {
        const store = spare.pop() ?? newStore();
        store.item = item;
        store.source = source;
        try {
            await run(store);
        } finally {
            store.item = null;
            store.source = null;
            spare.push(store);
        }
    };
}
