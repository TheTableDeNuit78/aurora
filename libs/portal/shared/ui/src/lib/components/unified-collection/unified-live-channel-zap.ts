import { Signal } from '@angular/core';
import {
    getAdjacentChannelItem,
    UnifiedFavoriteChannel,
} from '@iptvnator/portal/shared/util';
import type { PlayerChannelZapDirection } from '@iptvnator/ui/playback';
import { isCatalogUnavailable } from '@iptvnator/shared/interfaces';
import { UnifiedLiveSelectionGeneration } from './unified-live-selection-generation';

/**
 * The channel after the one playing, or the one before, for a channel opened
 * from the Favourites or the History (`PLAYER_CHANNEL_ZAP`): the two buttons
 * of the phone's player and the media keys walk the list on screen, as in
 * Direct (C151; the mobile app, 3.35).
 *
 * The History puts a channel that has played at its top. Followed as it
 * moves, « suivant » would go back and forth between two channels: from the
 * first press, the walk keeps the order that was on screen, until a channel
 * is chosen in the list or the list no longer holds the same channels.
 *
 * A channel that could not be opened leaves the one before it playing; the
 * next press starts from the one that failed, never on it again.
 */
export function createUnifiedLiveChannelZap(options: {
    /** The rows in the order of the screen. */
    rows: Signal<readonly UnifiedFavoriteChannel[]>;
    /** The row chosen, still opening or playing. */
    activeUid: Signal<string | null>;
    mode: Signal<'favorites' | 'recent'>;
    /** An older programme plays: the keys keep their 15 s, as on a film. */
    isReplay(): boolean;
    generation: Pick<UnifiedLiveSelectionGeneration, 'current'>;
    play(row: UnifiedFavoriteChannel): void;
}): (direction: PlayerChannelZapDirection) => boolean {
    let walk: {
        readonly uids: readonly string[];
        readonly at: string;
        readonly generation: number;
    } | null = null;

    return (direction) => {
        const active = options.activeUid();
        if (!active || options.isReplay()) return false;

        const rows = new Map(
            options
                .rows()
                .filter((row) => !isCatalogUnavailable(row))
                .map((row) => [row.uid, row] as const)
        );
        if (rows.size < 2) return false;

        // Any other choice, a click or a replay, takes another generation.
        const going =
            walk?.generation === options.generation.current() &&
            rows.has(walk.at)
                ? walk
                : null;
        const uids =
            going &&
            options.mode() === 'recent' &&
            going.uids.length === rows.size &&
            going.uids.every((uid) => rows.has(uid))
                ? going.uids
                : [...rows.keys()];
        const uid = getAdjacentChannelItem(
            uids,
            going?.at ?? active,
            direction === 'next' ? 'down' : 'up',
            (candidate) => candidate
        );
        const row = uid ? rows.get(uid) : undefined;
        if (!row) return false;

        options.play(row);
        walk = {
            uids,
            at: row.uid,
            generation: options.generation.current(),
        };
        return true;
    };
}
