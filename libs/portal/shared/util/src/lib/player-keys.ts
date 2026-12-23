export type PlayerKeyAction =
    | 'play-pause'
    | 'toggle-fullscreen'
    | 'seek-back'
    | 'seek-forward'
    | 'volume-up'
    | 'volume-down'
    | 'mute-audio'
    | 'picture-format';

/**
 * The player's keys, the same for everyone: choosing them, in the keyboard
 * list's « Tes touches », left the app (Hugo, 18 Dec 2026 at 23:19;
 * 3R-ENLEVER-RACCOURCIS-ET-TOUCHES-F4).
 */
const PLAYER_KEYS: ReadonlyMap<string, PlayerKeyAction> = new Map([
    [' ', 'play-pause'],
    ['K', 'play-pause'],
    ['F', 'toggle-fullscreen'],
    ['ArrowLeft', 'seek-back'],
    ['ArrowRight', 'seek-forward'],
    ['ArrowUp', 'volume-up'],
    ['ArrowDown', 'volume-down'],
    ['M', 'mute-audio'],
    ['Z', 'picture-format'],
]);

/**
 * The player action a keydown runs, or null; a letter counts in either case.
 * The modifier, focus and ownership checks stay the player's own.
 */
export function playerKeyAction(
    event: Pick<KeyboardEvent, 'key'>
): PlayerKeyAction | null {
    const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
    return PLAYER_KEYS.get(key) ?? null;
}
