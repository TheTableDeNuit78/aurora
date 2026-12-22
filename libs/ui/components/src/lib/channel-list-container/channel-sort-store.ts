import { signal } from '@angular/core';
import {
    persistPlaylistChannelSortMode,
    type PlaylistChannelSortMode,
    restorePlaylistChannelSortMode,
} from './channel-list-sort.util';

/**
 * The one sort of a view of an M3U playlist: the tiles shown while nothing
 * plays and the list beside the player keep the same order, whichever set it.
 */
export abstract class ChannelSortStore {
    protected abstract readonly storageKey: string;
    private readonly chosen = signal<PlaylistChannelSortMode>('server');
    readonly mode = this.chosen.asReadonly();

    /** The stored choice, read again by each view as it opens. */
    restore(): void {
        this.chosen.set(restorePlaylistChannelSortMode(this.storageKey));
    }

    set(mode: PlaylistChannelSortMode): void {
        this.chosen.set(mode);
        persistPlaylistChannelSortMode(this.storageKey, mode);
    }
}
