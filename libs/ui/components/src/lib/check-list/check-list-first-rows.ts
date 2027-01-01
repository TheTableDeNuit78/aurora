import { ViewportRuler } from '@angular/cdk/scrolling';
import { DOCUMENT } from '@angular/common';
import {
    computed,
    effect,
    inject,
    linkedSignal,
    type Signal,
} from '@angular/core';
import { afterTheImage } from './after-the-image';

export interface CheckListFirstRows {
    /** How many rows to build now: those the list shows, then all of them. */
    readonly built: Signal<number>;
    /** The height of the rows to come, which the scroll bar counts; or null. */
    readonly room: Signal<string | null>;
}

/** The rows one step adds, each step after an image of its own. */
const LOT = 24;

/** What `_check-list.scss` gives a row and the list; the spec reads it there. */
export const CHECK_LIST_SIZES = {
    /** 5px, one line of 13px at 1.5, 5px. */
    row: 5 + 13 * 1.5 + 5,
    /** The most of the window's height the list takes. */
    list: 0.56,
} as const;

/**
 * 5-CATEGORIES-F7: a box that chooses what a list shows builds the rows its
 * window shows, then the others a few at a time, each lot after an image and
 * once the page is idle. It built them all at once: 196 to 229 ms to open on
 * 369 categories, where the box that adds an account takes 9 to 23 (22 Dec
 * 2026).
 *
 * Only the drawing waits: the counts, « All », « None », the search and the
 * save read the list, never its rows. A search that changes the list starts it
 * with as many rows as were there: one scrolled down never shows a hole.
 */
export function checkListFirstRows(total: Signal<number>): CheckListFirstRows {
    const document = inject(DOCUMENT);
    const view = document.defaultView;
    // The TV shell draws them all, as before.
    const all =
        !view || document.documentElement.classList.contains('tv-shell');
    // The height Material's overlay has just measured, kept until the window
    // changes: `innerHeight` makes a phone lay out its page to answer.
    const viewport = inject(ViewportRuler);
    const { row, list } = CHECK_LIST_SIZES;
    const first = all
        ? Infinity
        : Math.max(
              1,
              Math.ceil((viewport.getViewportSize().height * list) / row)
          );

    const built = linkedSignal<number, number>({
        source: total,
        computation: (_, previous) =>
            previous
                ? Math.max(first, Math.min(previous.source, previous.value))
                : first,
    });
    effect((onCleanup) => {
        const now = built();
        if (!view || now >= total()) return;
        onCleanup(afterTheImage(view, () => built.set(now + LOT)));
    });

    return {
        built,
        room: computed(() => {
            const waiting = total() - built();
            return waiting > 0 ? `${waiting * row}px` : null;
        }),
    };
}
