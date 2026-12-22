import { FULL_PLAYER_STATE_KEY } from '@iptvnator/shared/interfaces';

/** Our own `history.back()`s still to come: the window outlives a service. */
let ownBacks = 0;

/** The history entry a phone's full player adds over its sheet's. */
export function isFullEntry(state: unknown): boolean {
    return (
        !!state &&
        typeof state === 'object' &&
        (state as Record<string, unknown>)[FULL_PLAYER_STATE_KEY] === true
    );
}

/** The full player's entry over the current one, once. */
export function addFullEntry(history: History | undefined): void {
    if (!history || isFullEntry(history.state)) {
        return;
    }
    const state =
        history.state && typeof history.state === 'object' ? history.state : {};
    history.pushState({ ...state, [FULL_PLAYER_STATE_KEY]: true }, '');
}

/**
 * No dead entry left behind once the player is no longer full. A back of
 * ours still on its way already takes it: `history.state` stays « full »
 * until it lands, and a second back for the same entry goes one further
 * (out of the sheet), or lands on nothing and leaves `ownBacks` up, the
 * next back gesture then taken for ours (3R-MINI-LECTEUR-DEUX-RETOURS-
 * UNE-ENTREE-F2: closed, opened again, closed before the first landed).
 */
export function dropFullEntry(history: History | undefined): void {
    if (!history || ownBacks > 0 || !isFullEntry(history.state)) {
        return;
    }
    ownBacks += 1;
    history.back();
}

/** True: this back is ours (the browser's own event, not one a page made up). */
export function takeOwnBack(event: PopStateEvent): boolean {
    if (!event.isTrusted || ownBacks === 0) {
        return false;
    }
    ownBacks -= 1;
    return true;
}
