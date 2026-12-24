import { Signal, effect, inject, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { filter } from 'rxjs';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

/**
 * DEFAUT-CHAINE-PAS-SURLIGNEE-APRES-AGRANDIR (24 Dec 2026): a channel plays,
 * Films opens, « Agrandir » brings Direct back — the very page the
 * mini-player kept aside, alive but out of the document
 * (`mini-player-route-reuse.ts`). Its picture and guide were right, but the
 * selection is the store's, one for Direct, Films and Series: Films had
 * emptied it. No row was lit, a programme's click, the replay's days and the
 * next channel answered nothing, and the list had gone from the channel's
 * category to « Tous les éléments ».
 *
 * Back on screen, the page puts the channel playing in the selection, and
 * the category its list showed when the way back brings none (its address
 * names one, or another channel was asked meanwhile: that one stays).
 * Aside, it touches nothing: the selection is then another page's.
 *
 * Must run in an injection context.
 */
export function keepSelectionThroughAside(page: {
    readonly host: Element;
    /** The channel Direct's own player holds, live or on a replay. */
    readonly playing: Signal<XtreamLiveChannelItem | null>;
}): void {
    const store = inject(XtreamStore);
    // Leaving and coming back both end a navigation: the page looks again
    // even when nothing it reads has changed.
    const arrived = toSignal(
        inject(Router).events.pipe(
            filter((event) => event instanceof NavigationEnd)
        )
    );
    let listed: number | null = null;
    let left = false;

    effect(() => {
        arrived();
        const live = store.selectedContentType() === 'live';
        const category = store.selectedCategoryId();
        const playing = page.playing();
        if (!live || !page.host.isConnected) {
            left = true;
            return;
        }
        if (!left || !playing) {
            left = false;
            listed = category;
            return;
        }
        left = false;
        listed = category ?? listed;
        untracked(() => {
            if (category !== listed) store.setSelectedCategory(listed);
            store.setSelectedItem({ ...playing });
        });
    });
}
