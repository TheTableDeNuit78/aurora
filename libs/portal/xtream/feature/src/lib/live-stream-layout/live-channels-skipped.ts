import { computed, inject } from '@angular/core';
import {
    isChannelHidden,
    isLiveSectionTitle,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

/** Whether he hid this channel, by any of its versions (C704 A). */
export function injectIsChannelHidden(): (
    item: XtreamLiveChannelItem
) => boolean {
    const { channels } = inject(XtreamHiddenTitlesService);
    return (item) => isChannelHidden(item, channels());
}

/**
 * What ⏮ ⏭ follow of the list as it was on screen: never a section title,
 * even when the settings show them — nothing plays there, and a start that
 * fails leaves the full screen (DEFAUT-SUIVANTE-TOMBE-SUR-FAUX-TITRE) —, nor
 * a channel hidden since.
 *
 * But the row that plays (`playing`), a title he chose in the list himself or
 * a channel hidden since it plays, keeps its place: they go on from it. It is
 * read apart: from channel to channel it stays null, and the queue is not
 * walked again.
 */
export function injectFollowedByZapping(
    playing: () => XtreamLiveChannelItem | null | undefined
) {
    const isHidden = injectIsChannelHidden();
    const isSkipped = (item: XtreamLiveChannelItem) =>
        isLiveSectionTitle(item) || isHidden(item);
    const skippedPlaying = computed(() => {
        const row = playing();
        return row && isSkipped(row) ? row.xtream_id : null;
    });
    return (item: XtreamLiveChannelItem | undefined) =>
        item !== undefined &&
        (!isSkipped(item) || item.xtream_id === skippedPlaying());
}
