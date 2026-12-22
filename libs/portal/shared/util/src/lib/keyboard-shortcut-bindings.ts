import type {
    PlayerKeyBindings,
    PlayerKeySlot,
} from '@iptvnator/shared/interfaces';

export type { PlayerKeyBindings, PlayerKeySlot };

/**
 * The player's keys, which « Tes touches » lets the user choose (mock-up
 * raccourcis.html, idea 6, validated by Hugo on 17 Nov 2026 at 13:22). Only
 * the slots that differ from IPTVnator's keys are stored, under the
 * settings' `playerKeyBindings`; every player reads them here, through
 * `playerKeyAction`, instead of a fixed `switch`.
 */
export type PlayerKeyAction =
    | 'play-pause'
    | 'toggle-fullscreen'
    | 'seek-back'
    | 'seek-forward'
    | 'volume-up'
    | 'volume-down'
    | 'mute-audio';

/** IPTVnator's own keys, unchanged: with nothing stored the players behave as before. */
export const DEFAULT_PLAYER_KEYS: Readonly<Record<PlayerKeySlot, string>> = {
    'play-pause': 'Space',
    'play-pause-alt': 'K',
    'toggle-fullscreen': 'F',
    'seek-back': 'ArrowLeft',
    'seek-forward': 'ArrowRight',
    'volume-up': 'ArrowUp',
    'volume-down': 'ArrowDown',
    'mute-audio': 'M',
};

const SLOT_ACTIONS: Readonly<Record<PlayerKeySlot, PlayerKeyAction>> = {
    'play-pause': 'play-pause',
    'play-pause-alt': 'play-pause',
    'toggle-fullscreen': 'toggle-fullscreen',
    'seek-back': 'seek-back',
    'seek-forward': 'seek-forward',
    'volume-up': 'volume-up',
    'volume-down': 'volume-down',
    'mute-audio': 'mute-audio',
};

const SLOTS = Object.keys(DEFAULT_PLAYER_KEYS) as PlayerKeySlot[];

/** One row of the sheet: the help shortcut it edits, and its slots in the order a change asks for them. */
export interface PlayerKeyRow {
    /** The `APP_KEYBOARD_SHORTCUTS` id. */
    id:
        | 'play-pause'
        | 'toggle-fullscreen'
        | 'seek'
        | 'adjust-volume'
        | 'mute-audio';
    slots: readonly PlayerKeySlot[];
}

/** In the order of the help list's playback group (← →, then ↑ ↓, as it shows them). */
export const PLAYER_KEY_ROWS: readonly PlayerKeyRow[] = [
    { id: 'play-pause', slots: ['play-pause', 'play-pause-alt'] },
    { id: 'toggle-fullscreen', slots: ['toggle-fullscreen'] },
    { id: 'seek', slots: ['seek-back', 'seek-forward'] },
    { id: 'adjust-volume', slots: ['volume-up', 'volume-down'] },
    { id: 'mute-audio', slots: ['mute-audio'] },
];

/**
 * Keys a player shortcut may not take: Escape cancels a change and closes,
 * Tab moves the focus, `?` and `/` open the help, F5 and F11 reload and fill
 * the window, digits type an M3U channel number, ⌫ brings back the previous
 * channel on Direct (idea 34); and the lone modifiers.
 */
const RESERVED_KEYS = new Set([
    'Escape',
    'Backspace',
    'Tab',
    '?',
    '/',
    'F5',
    'F11',
    'Shift',
    'Control',
    'Alt',
    'Meta',
    'AltGraph',
    'CapsLock',
    'NumLock',
    'ScrollLock',
    'ContextMenu',
    'OS',
    'Dead',
    'Unidentified',
    'Process',
]);

/** The key an event names, as bindings store it: one letter in capitals, `Space`, or the key's own name. */
export function playerKeyOf(event: Pick<KeyboardEvent, 'key'>): string {
    if (event.key === ' ') {
        return 'Space';
    }
    return event.key.length === 1 ? event.key.toUpperCase() : event.key;
}

function isReservedPlayerKey(key: string): boolean {
    return RESERVED_KEYS.has(key) || /^[0-9]$/.test(key);
}

/** Why a pressed key cannot be a player key, or null when it can. */
export function playerKeyRefusal(
    event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>
): 'modifier' | 'reserved' | null {
    if (event.ctrlKey || event.metaKey || event.altKey) {
        return 'modifier';
    }
    return isReservedPlayerKey(playerKeyOf(event)) ? 'reserved' : null;
}

/**
 * Only the known slots that hold a key other than their original one, and
 * one the app does not keep: a key stored before the app took it (⌫, idea
 * 34) is dropped, its action back on its original key.
 */
export function cleanPlayerKeyBindings(
    bindings: PlayerKeyBindings | null | undefined
): PlayerKeyBindings {
    const clean: PlayerKeyBindings = {};
    if (!bindings || typeof bindings !== 'object') {
        return clean;
    }
    for (const slot of SLOTS) {
        const key = bindings[slot];
        if (
            typeof key === 'string' &&
            key.length > 0 &&
            key !== DEFAULT_PLAYER_KEYS[slot] &&
            !isReservedPlayerKey(key)
        ) {
            clean[slot] = key;
        }
    }
    return clean;
}

export function effectivePlayerKeys(
    bindings: PlayerKeyBindings | null | undefined
): Readonly<Record<PlayerKeySlot, string>> {
    return { ...DEFAULT_PLAYER_KEYS, ...cleanPlayerKeyBindings(bindings) };
}

/**
 * The player action a keydown runs under these bindings, or null. The
 * modifier, focus and ownership checks stay the player's own.
 */
export function playerKeyAction(
    event: Pick<KeyboardEvent, 'key'>,
    bindings: PlayerKeyBindings | null | undefined
): PlayerKeyAction | null {
    const key = playerKeyOf(event);
    const keys = effectivePlayerKeys(bindings);
    const slot = SLOTS.find((candidate) => keys[candidate] === key);
    return slot ? SLOT_ACTIONS[slot] : null;
}

/** The other slot that already uses `key`, or null. */
export function playerKeyConflict(
    bindings: PlayerKeyBindings | null | undefined,
    slot: PlayerKeySlot,
    key: string
): PlayerKeySlot | null {
    const keys = effectivePlayerKeys(bindings);
    return SLOTS.find((other) => other !== slot && keys[other] === key) ?? null;
}

/**
 * `slot` takes `key`; the slot that had it takes `slot`'s old key
 * (« Échanger les deux »). Without a conflict, a plain change.
 */
export function setPlayerKey(
    bindings: PlayerKeyBindings | null | undefined,
    slot: PlayerKeySlot,
    key: string
): PlayerKeyBindings {
    const keys = { ...effectivePlayerKeys(bindings) };
    const other = playerKeyConflict(bindings, slot, key);
    if (other) {
        keys[other] = keys[slot];
    }
    keys[slot] = key;
    return cleanPlayerKeyBindings(keys);
}

export function isPlayerKeyRowChanged(
    bindings: PlayerKeyBindings | null | undefined,
    row: PlayerKeyRow
): boolean {
    const clean = cleanPlayerKeyBindings(bindings);
    return row.slots.some((slot) => slot in clean);
}

let bindingsSource: () => PlayerKeyBindings | null | undefined = () => null;

/**
 * Where every player reads the chosen keys. The workspace shell points it at
 * the settings store while it is mounted; without it (a spec, a player
 * outside the shell) the players keep IPTVnator's keys. Returns the function
 * that puts the previous source back.
 */
export function setPlayerKeyBindingsSource(
    source: () => PlayerKeyBindings | null | undefined
): () => void {
    const previous = bindingsSource;
    bindingsSource = source;
    return () => {
        if (bindingsSource === source) {
            bindingsSource = previous;
        }
    };
}

export function currentPlayerKeyBindings():
    PlayerKeyBindings | null | undefined {
    return bindingsSource();
}
