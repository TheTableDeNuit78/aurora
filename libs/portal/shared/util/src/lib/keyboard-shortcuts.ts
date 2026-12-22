import type {
    PlayerKeyBindings,
    ZoomLevelAction,
} from '@iptvnator/shared/interfaces';
import {
    effectivePlayerKeys,
    PLAYER_KEY_ROWS,
    type PlayerKeyRow,
} from './keyboard-shortcut-bindings';
import {
    APP_KEYBOARD_SHORTCUTS,
    KEYBOARD_SHORTCUT_GROUPS,
} from './keyboard-shortcut-definitions';
import type {
    KeyboardShortcutChord,
    KeyboardShortcutGroupId,
} from './keyboard-shortcut-definitions';

export { APP_KEYBOARD_SHORTCUTS };
export type { KeyboardShortcutGroupId };

export interface KeyboardShortcutDisplayItem {
    id: string;
    labelKey: string;
    icon: string;
    chords: readonly KeyboardShortcutDisplayChord[];
}

export interface KeyboardShortcutDisplayChord {
    id: string;
    ariaLabel: string;
    keys: readonly KeyboardShortcutDisplayKey[];
}

export interface KeyboardShortcutDisplayKey {
    id: string;
    /** The keycap as written when no translation is loaded (« Enter »). */
    label: string;
    /** The name read aloud when no translation is loaded. */
    ariaLabel: string;
    /** The keycap's translated name (« Entrée »), when it has one. */
    labelKey?: string;
    /** The translated name read aloud (« Flèche gauche »). */
    ariaLabelKey?: string;
    isModifier: boolean;
}

export interface KeyboardShortcutDisplayGroup {
    id: KeyboardShortcutGroupId;
    labelKey: string;
    icon: string;
    items: readonly KeyboardShortcutDisplayItem[];
}

const KEY_LABELS = new Map<string, string>([
    ['ArrowLeft', '←'],
    ['ArrowRight', '→'],
    ['ArrowUp', '↑'],
    ['ArrowDown', '↓'],
    ['Escape', 'Esc'],
    ['Backspace', '⌫'],
    ['Plus', '+'],
    ['Minus', '−'],
]);

const KEY_ARIA_LABELS = new Map<string, string>([
    ['Cmd', 'Command'],
    ['Ctrl', 'Control'],
    ['ArrowLeft', 'Left arrow'],
    ['ArrowRight', 'Right arrow'],
    ['ArrowUp', 'Up arrow'],
    ['ArrowDown', 'Down arrow'],
    ['Escape', 'Escape'],
    ['[', 'Left bracket'],
]);

/**
 * 3R-AIDE-TOUCHES-FR (8 Dec 2026): the help wrote « Enter » and read the
 * keys aloud in English in a French app, while « Tes touches » already said
 * « Entrée » (WORKSPACE.SHORTCUTS.KEY_NAMES). The help names its keys with
 * the same translations; the glyphs (← → ↑ ↓ ⌫ + −) stay as they are.
 */
const KEY_NAMES = 'WORKSPACE.SHORTCUTS.KEY_NAMES.';
const KEY_SPOKEN = 'WORKSPACE.SHORTCUTS.KEY_SPOKEN.';
const NAMED_KEYS = new Map<string, string>([
    ['Space', `${KEY_NAMES}SPACE`],
    ['Enter', `${KEY_NAMES}ENTER`],
    ['Delete', `${KEY_NAMES}DELETE`],
    ['Insert', `${KEY_NAMES}INSERT`],
    ['Home', `${KEY_NAMES}HOME`],
    ['End', `${KEY_NAMES}END`],
    ['PageUp', `${KEY_NAMES}PAGE_UP`],
    ['PageDown', `${KEY_NAMES}PAGE_DOWN`],
]);

const KEY_LABEL_KEYS = new Map<string, string>([
    ...NAMED_KEYS,
    ['Escape', `${KEY_NAMES}ESCAPE`],
]);

const KEY_ARIA_LABEL_KEYS = new Map<string, string>([
    ...NAMED_KEYS,
    ['Backspace', `${KEY_NAMES}BACKSPACE`],
    ['Cmd', `${KEY_SPOKEN}COMMAND`],
    ['Ctrl', `${KEY_SPOKEN}CONTROL`],
    ['Escape', `${KEY_SPOKEN}ESCAPE`],
    ['ArrowLeft', `${KEY_SPOKEN}ARROW_LEFT`],
    ['ArrowRight', `${KEY_SPOKEN}ARROW_RIGHT`],
    ['ArrowUp', `${KEY_SPOKEN}ARROW_UP`],
    ['ArrowDown', `${KEY_SPOKEN}ARROW_DOWN`],
    ['[', `${KEY_SPOKEN}LEFT_BRACKET`],
    ['Plus', `${KEY_SPOKEN}PLUS`],
    ['Minus', `${KEY_SPOKEN}MINUS`],
]);

const MODIFIER_KEYS = new Set(['Cmd', 'Ctrl', 'Alt', 'Shift']);

export function getKeyboardShortcutGroups(options: {
    isMac: boolean;
    isElectron: boolean;
    /** The keys chosen in « Tes touches »: the playback rows show them. */
    playerKeys?: PlayerKeyBindings | null;
}): readonly KeyboardShortcutDisplayGroup[] {
    const playerKeys = effectivePlayerKeys(options.playerKeys);
    const playerRows = new Map(PLAYER_KEY_ROWS.map((row) => [row.id, row]));
    return KEYBOARD_SHORTCUT_GROUPS.map((group) => ({
        ...group,
        items: APP_KEYBOARD_SHORTCUTS.filter(
            (shortcut) =>
                shortcut.group === group.id &&
                (!shortcut.electronOnly || options.isElectron)
        )
            .sort((first, second) => first.order - second.order)
            .map((shortcut) => ({
                id: shortcut.id,
                labelKey: shortcut.labelKey,
                icon: shortcut.icon,
                chords: (
                    playerRows
                        .get(shortcut.id as PlayerKeyRow['id'])
                        ?.slots.map((slot) => playerKeys[slot]) ?? shortcut.keys
                ).map((key) => resolveShortcutChord(key, options.isMac)),
            })),
    })).filter((group) => group.items.length > 0);
}

export function isKeyboardShortcutHelpTrigger(event: KeyboardEvent): boolean {
    if (event.ctrlKey || event.metaKey || event.altKey) {
        return false;
    }

    return event.key === '?' || (event.key === '/' && event.shiftKey);
}

/**
 * True for the Back chord: Cmd+[ on macOS, Alt+← elsewhere (the browser's
 * own chords). On macOS the key position counts as well (`BracketLeft`), so
 * layouts that type `[` with Option still have a Cmd chord on that key.
 */
export function isWorkspaceBackShortcut(
    event: KeyboardEvent,
    options: { isMac: boolean }
): boolean {
    if (event.shiftKey) {
        return false;
    }

    if (options.isMac) {
        return (
            event.metaKey &&
            !event.ctrlKey &&
            (event.key === '[' || event.code === 'BracketLeft')
        );
    }

    return (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.key === 'ArrowLeft'
    );
}

/**
 * The app zoom shortcut `event` carries, or null. Follows the browser
 * convention on each platform — Cmd on macOS, Ctrl elsewhere, Alt never:
 * `+`/`=` (so `Ctrl+=` and `Ctrl+Shift+=` both zoom in), `-`/`_`, `0`, and
 * the numpad `+`/`-`/`0` keys (matched by `code`, since NumLock-off `0`
 * reports `Insert`). Keys are matched by `event.key` so non-US layouts zoom
 * with their own `+`/`-` keys rather than with whatever sits on `Equal`.
 */
export function resolveZoomShortcutAction(
    event: KeyboardEvent,
    options: { isMac: boolean }
): ZoomLevelAction | null {
    const commandModifier = options.isMac
        ? event.metaKey && !event.ctrlKey
        : event.ctrlKey && !event.metaKey;

    if (!commandModifier || event.altKey) {
        return null;
    }

    switch (event.key) {
        case '+':
        case '=':
            return 'in';
        case '-':
        case '_':
            return 'out';
        case '0':
            return 'reset';
    }

    switch (event.code) {
        case 'NumpadAdd':
            return 'in';
        case 'NumpadSubtract':
            return 'out';
        case 'Numpad0':
            return 'reset';
    }

    return null;
}

function resolveShortcutChord(
    key: KeyboardShortcutChord,
    isMac: boolean
): KeyboardShortcutDisplayChord {
    const keys = resolveShortcutKeys(key, isMac);

    return {
        id: keys.join('+'),
        ariaLabel: keys
            .map(
                (shortcutKey) => KEY_ARIA_LABELS.get(shortcutKey) ?? shortcutKey
            )
            .join(' + '),
        keys: keys.map((shortcutKey) => {
            const labelKey = KEY_LABEL_KEYS.get(shortcutKey);
            const ariaLabelKey = KEY_ARIA_LABEL_KEYS.get(shortcutKey);
            return {
                id: shortcutKey.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
                label: KEY_LABELS.get(shortcutKey) ?? shortcutKey,
                ariaLabel: KEY_ARIA_LABELS.get(shortcutKey) ?? shortcutKey,
                ...(labelKey ? { labelKey } : {}),
                ...(ariaLabelKey ? { ariaLabelKey } : {}),
                isModifier: MODIFIER_KEYS.has(shortcutKey),
            };
        }),
    };
}

function resolveShortcutKeys(
    key: KeyboardShortcutChord,
    isMac: boolean
): readonly string[] {
    if (typeof key === 'string') {
        return [key];
    }

    if ('mac' in key) {
        return isMac ? key.mac : key.other;
    }

    return key;
}
