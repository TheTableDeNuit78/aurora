import { computed } from '@angular/core';
import { injectWithoutLiveSectionTitles } from '../../live-section-titles.util';
import { sinkStreamingPlatformChannels } from '../../streaming-platforms.util';
import type { ContentType } from '../../xtream-state';
import { injectWithoutHiddenChannels } from './with-hidden-titles.feature';
import { categoriesOfType } from './with-selection-content.util';
import type { injectShownCatalog } from './with-selection-french-only';
import type {
    ParentSelectionStoreLike,
    XtreamSelectionItem,
} from './with-selection.models';

/** Direct's rows, the platforms' channels last (C84 A). */
export const livePlatformsLast = (
    store: ParentSelectionStoreLike,
    rows: XtreamSelectionItem[]
): XtreamSelectionItem[] =>
    sinkStreamingPlatformChannels(
        rows,
        categoriesOfType(store, 'live')
    ) as XtreamSelectionItem[];

/**
 * What Direct shows of the account's channels, for the store (an injection
 * context): neither its « ##### SPORT ##### » rows, out of its grid, lists,
 * search, zapping, header and counts unless the settings show them, though
 * kept in the database (idea 7, C104 B), nor the channels he hid, every
 * version of each (C704 A).
 */
export function injectLiveRowsShown(
    store: ParentSelectionStoreLike,
    shown: Pick<ReturnType<typeof injectShownCatalog>, 'streams' | 'counted'>
) {
    const withoutSections = injectWithoutLiveSectionTitles();
    const withoutHidden = injectWithoutHiddenChannels();
    const without = (type: ContentType, rows: XtreamSelectionItem[]) =>
        withoutHidden(type, withoutSections(type, rows));
    // The whole account in the provider's order, which no sort moves: what
    // the header counts and the countries are read from. Reading the sorted
    // list there sorted all the account again, and all that follows it, for a
    // sort of one category.
    const withHidden = computed(() =>
        livePlatformsLast(store, withoutSections('live', shown.streams('live')))
    );
    return {
        /** One type's rows without them; Films and Series as they are. */
        streams: (type: ContentType) => without(type, shown.streams(type)),
        counted: () => without('live', shown.counted('live')),
        withHidden,
        /** The very list of `withHidden` while he hid no channel. */
        inProviderOrder: computed(() => withoutHidden('live', withHidden())),
    };
}
