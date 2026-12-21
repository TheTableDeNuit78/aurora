import {
    ALSO_IN_FRENCH_CATEGORY_IDS,
    ALSO_IN_FRENCH_CATEGORY_NAME,
} from '@iptvnator/shared/interfaces';
import {
    categoriesOfType,
    streamsOfType,
    visibleStreamsOfType,
} from './with-selection-content.util';
import type {
    ParentSelectionStoreLike,
    XtreamSelectionCategory,
    XtreamSelectionItem,
} from './with-selection.models';

// The parent store's streams and categories, read by type, and the streams of
// visible categories (moved out of with-selection.feature.ts, 19 Nov 2026, to
// keep it under the 400-line rule; same reads, same order).

const item = (id: number, category: number | string): XtreamSelectionItem => ({
    xtream_id: id,
    title: `Item ${id}`,
    category_id: category,
});

const category = (
    id: number,
    hidden = false,
    useCategoryId = true
): XtreamSelectionCategory =>
    (useCategoryId
        ? { category_id: String(id), name: `Cat ${id}`, hidden }
        : { id, name: `Cat ${id}`, hidden }) as XtreamSelectionCategory;

describe('the parent store read by type', () => {
    const live = [item(1, 1), item(2, 2), item(3, 99)];
    const vod = [item(4, 1)];
    const series = [item(5, 3)];
    const store: ParentSelectionStoreLike = {
        liveStreams: () => live,
        vodStreams: () => vod,
        serialStreams: () => series,
        liveCategories: () => [category(1), category(2, true)],
        vodCategories: () => [category(1)],
        serialCategories: () => [category(3, false, false)],
    };

    it('gives each type its own streams and categories', () => {
        expect(streamsOfType(store, 'live')).toBe(live);
        expect(streamsOfType(store, 'vod')).toBe(vod);
        expect(streamsOfType(store, 'series')).toBe(series);
        expect(categoriesOfType(store, 'live')).toHaveLength(2);
        expect(categoriesOfType(store, 'series')[0].name).toBe('Cat 3');
    });

    it('gives empty lists when the parent has nothing yet', () => {
        expect(streamsOfType({}, 'live')).toEqual([]);
        expect(streamsOfType({}, 'series')).toEqual([]);
        expect(categoriesOfType({}, 'vod')).toEqual([]);
    });

    it('keeps the streams of visible categories only, by category_id or id', () => {
        expect(
            visibleStreamsOfType(store, 'live', true).map((i) => i.xtream_id)
        ).toEqual([1]);
        expect(
            visibleStreamsOfType(store, 'series', true).map((i) => i.xtream_id)
        ).toEqual([5]);
    });

    it('keeps every stream, unknown categories too, without category visibility', () => {
        expect(visibleStreamsOfType(store, 'live', false)).toBe(live);
    });
});

// S1-6 (C142 a): a film heard in French, of a category hidden for its
// language, comes back under « Aussi en français » — the database gives it
// that category's id and lists the category first, in the wire shape of
// `alsoInFrenchCategory` (also-in-french.sqlite.spec.ts proves both). What
// leaves Hugo's own hidden categories out of the grids is this read, which
// keeps the films of listed, shown categories: the heard film must pass it.
describe('« Aussi en français » through the visible-content read', () => {
    const also = ALSO_IN_FRENCH_CATEGORY_IDS.movies;
    const wire = (id: number, name: string) =>
        ({
            id,
            playlist_id: 'synthetic-x',
            name,
            type: 'movies',
            xtream_id: id === also ? id : id + 100,
            hidden: false,
        }) as unknown as XtreamSelectionCategory;
    const films = [item(11, 1), item(13, also), item(15, 3)];
    const store: ParentSelectionStoreLike = {
        vodStreams: () => films,
        // As `getCategories` lists them: « Aussi en français » first; Hugo's
        // hidden category 3 is not listed at all.
        vodCategories: () => [
            wire(also, ALSO_IN_FRENCH_CATEGORY_NAME),
            wire(1, 'VOD | Action'),
        ],
    };

    it('keeps the heard film and leaves out the one of a hidden category', () => {
        expect(
            visibleStreamsOfType(store, 'vod', true).map((i) => i.xtream_id)
        ).toEqual([11, 13]);
    });
});
