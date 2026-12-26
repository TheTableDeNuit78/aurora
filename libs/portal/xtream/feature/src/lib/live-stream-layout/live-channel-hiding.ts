import { inject } from '@angular/core';
import {
    type GridCardMenuRequest,
    injectHiddenTitleToast,
} from '@iptvnator/portal/shared/ui';
import {
    hiddenTitleNameOf,
    isLiveSectionTitle,
    type LiveSectionRow,
    liveTwinKeyOf,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import type { ChannelContextMenuComponent } from '@iptvnator/ui/components';

/**
 * « Masquer cette chaîne » (C704 A, Hugo, 25 Dec 2026 at 21:51), on a right
 * click — a long press on a phone — of Direct's tiles and of its column: the
 * channel leaves with all its versions (`hidden-channels.util`), under the
 * toast of a hidden film, whose « Annuler » gives it back, as the settings do.
 */
export function injectLiveChannelHiding() {
    const hidden = inject(XtreamHiddenTitlesService);
    const toast = injectHiddenTitleToast();
    /** The tile the menu was opened on; kept while the menu closes. */
    let asked: LiveSectionRow | null = null;

    /** Not a section title (« ##### FRANCE ##### »), nor a row without a name. */
    const canHide = (row: LiveSectionRow | null): row is LiveSectionRow =>
        !!row && liveTwinKeyOf(row) !== '' && !isLiveSectionTitle(row);

    const hide = (row: LiveSectionRow | null): void => {
        if (!canHide(row)) return;
        const channel = hidden.hide('live', hiddenTitleNameOf(row));
        if (channel) toast(channel.name, () => hidden.unhide(channel));
    };

    return {
        canHide,
        hide,
        /** Opens a tile's menu; the system's stays where nothing can be hidden. */
        openMenu(
            request: GridCardMenuRequest,
            menu: Pick<ChannelContextMenuComponent, 'open'>
        ): void {
            const row = request.item as LiveSectionRow;
            if (!canHide(row)) return;
            request.event.preventDefault();
            asked = row;
            menu.open(request);
        },
        hideAsked: () => hide(asked),
    };
}
