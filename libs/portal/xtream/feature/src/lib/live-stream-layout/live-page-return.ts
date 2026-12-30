import {
    Signal,
    computed,
    effect,
    inject,
    linkedSignal,
    untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { filter } from 'rxjs';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

/**
 * What Direct's page reads of the store's selection, one for Direct, Films
 * and Series. Theirs open while a channel plays, the mini-player keeps this
 * page aside, alive: it holds on to its channels, whose place it comes back
 * to, and never sorts, filters nor draws the thousands of films listed there
 * (DEFAUT-LISTE-CHAINES-PERDUE-AU-RETOUR, 24 Dec 2026).
 *
 * Must run in an injection context.
 */
export function injectHeldAside<T>(read: () => T): Signal<T> {
    interface Read {
        readonly live: boolean;
        readonly value: T;
    }
    const store = inject(XtreamStore);
    const held = linkedSignal<Read, Read>({
        source: () => ({
            live: store.selectedContentType() === 'live',
            value: read(),
        }),
        computation: (now, before) =>
            now.live || !before?.value.live ? now : before.value,
    });
    return computed(() => held().value);
}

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
 * names one, or another channel was asked meanwhile: that one stays). The
 * phone's tiles go as far down as they did: Films had the store start over
 * at its first fifty, and the place he left them at was past their end.
 * Aside, it touches nothing: the selection is then another page's.
 *
 * Must run in an injection context.
 */
export function keepSelectionThroughAside(page: {
    readonly host: Element;
    /** The channel Direct's own player holds, live or on a replay. */
    readonly playing: Signal<XtreamLiveChannelItem | null>;
    /** The channels under the player, held aside (`injectHeldAside`). */
    readonly tiles: Signal<readonly unknown[]>;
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
    let drawn = 0;
    let left = false;
    const drawAgain = (): void => {
        let before = -1;
        let now = page.tiles().length;
        while (now < drawn && now > before) {
            before = now;
            store.loadMoreContent();
            now = page.tiles().length;
        }
    };

    effect(() => {
        arrived();
        const live = store.selectedContentType() === 'live';
        const category = store.selectedCategoryId();
        const playing = page.playing();
        if (!live || !page.host.isConnected) {
            if (!left) drawn = untracked(page.tiles).length;
            left = true;
            return;
        }
        if (!left || !playing) {
            left = false;
            listed = category;
            return;
        }
        left = false;
        const sameList = category === null || category === listed;
        listed = category ?? listed;
        untracked(() => {
            if (category !== listed) store.setSelectedCategory(listed);
            if (sameList) drawAgain();
            store.setSelectedItem({ ...playing });
        });
    });
}
