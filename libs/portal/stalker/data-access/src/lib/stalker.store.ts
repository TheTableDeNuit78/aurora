import { signalStore } from '@ngrx/signals';
import {
    withStalkerContent,
    withStalkerEpg,
    withStalkerFavorites,
    withStalkerPlayer,
    withStalkerPortal,
    withStalkerSelection,
    withStalkerSeries,
    withStalkerSnapshotRefresh,
} from './stores/features';

/**
 * StalkerStore facade composed from feature slices.
 * Public API compatibility is preserved while implementation is split by concern.
 */
export const StalkerStore = signalStore(
    { providedIn: 'root' },
    withStalkerPortal(),
    withStalkerSelection(),
    withStalkerSnapshotRefresh(),
    withStalkerContent(),
    withStalkerSeries(),
    withStalkerPlayer(),
    withStalkerFavorites(),
    withStalkerEpg()
);
