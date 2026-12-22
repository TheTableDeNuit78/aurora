import { OnTouchPipe } from '@iptvnator/pipes';
import { UnifiedFavoritesSuggestionsComponent } from './unified-favorites-suggestions.component';
import { UnifiedHistoryDaysComponent } from './unified-history-days.component';

/**
 * The parts of the collection page Aurora draws itself (« Tu regardes souvent
 * ça », the history day by day) and the pipe of its phone's hints, imported by
 * the page as one: its file sits at the 400-line ceiling (AGENTS.md). Specs
 * that stub a part replace it in the page's own imports instead.
 */
export const AURORA_COLLECTION_PARTS = [
    OnTouchPipe,
    UnifiedFavoritesSuggestionsComponent,
    UnifiedHistoryDaysComponent,
] as const;
