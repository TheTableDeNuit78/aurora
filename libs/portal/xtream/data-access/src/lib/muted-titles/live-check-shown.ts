import type { LiveCheckScreen } from './live-check-types';

/**
 * Every channel the screens open on one account show now, all their lists
 * (C239 b): the minute recheck asks only those, and a screen that goes cuts
 * the ask of a channel none of the others shows (3R-SONDE-SURVIT-DIRECT).
 * One by one: « Tout » can hold tens of thousands (no spread).
 */
export function liveShownChannels(
    screens: readonly LiveCheckScreen[]
): Set<number> {
    const shown = new Set<number>();
    for (const screen of screens)
        for (const list of [screen.visible, screen.ahead, screen.extras])
            for (const id of list ?? []) shown.add(id);
    return shown;
}
