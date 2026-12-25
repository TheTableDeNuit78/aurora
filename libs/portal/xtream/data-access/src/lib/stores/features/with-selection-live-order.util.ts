import { sinkStreamingPlatformChannels } from '../../streaming-platforms.util';
import { categoriesOfType } from './with-selection-content.util';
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
