import { DOCUMENT } from '@angular/common';
import {
    computed,
    effect,
    ElementRef,
    inject,
    linkedSignal,
    type Signal,
} from '@angular/core';
import type { CastCrewEntry } from './cast-crew.util';

/** More than a wide window shows of the row: its arrows are right at once. */
export const FIRST_PEOPLE = 20;
/** So few people left are built with the others: they would not pay for a second pass. */
const FEW_PEOPLE = 4;

const sameSheet = (
    before: readonly CastCrewEntry[],
    now: readonly CastCrewEntry[]
): boolean =>
    now
        .slice(0, FIRST_PEOPLE)
        .every(({ key }, place) => before[place]?.key === key);

/**
 * 5-FICHE-DISTRIBUTION-ENTIERE-REFAITE-F6: the people built, the first ones
 * then everyone right after the image. A series' row holds its whole cast
 * (C154 a), often more than a hundred people, and no two sheets share theirs:
 * each sheet built them all, under the window, before its title was drawn.
 *
 * Once for each sheet: the same cast said again stays whole. A row the window
 * shows is whole before the image is drawn: nothing moves on the screen.
 */
export function createCastFirstPeople(
    entries: Signal<readonly CastCrewEntry[]>
): Signal<readonly CastCrewEntry[]> {
    const view = inject(DOCUMENT).defaultView;
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const whole = linkedSignal<readonly CastCrewEntry[], boolean>({
        source: entries,
        computation: (all, before) =>
            !view || (globalThis as { __cast?: string }).__cast === 'all' ||
            all.length <= FIRST_PEOPLE + FEW_PEOPLE ||
            (!!before?.value && sameSheet(before.source, all)),
    });

    effect((onCleanup) => {
        entries();
        if (whole() || !view) return;
        let timer = 0;
        // The frame's own callback runs before it is drawn, with the page in
        // place; the task after it runs once the image is drawn.
        const frame = view.requestAnimationFrame(() => {
            if (host.getBoundingClientRect().top < view.innerHeight)
                whole.set(true);
            else timer = view.setTimeout(() => whole.set(true));
        });
        onCleanup(() => {
            view.cancelAnimationFrame(frame);
            view.clearTimeout(timer);
        });
    });

    return computed(() =>
        whole() ? entries() : entries().slice(0, FIRST_PEOPLE)
    );
}
