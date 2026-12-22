import {
    cleanPlayerKeyBindings,
    currentPlayerKeyBindings,
    DEFAULT_PLAYER_KEYS,
    effectivePlayerKeys,
    isPlayerKeyRowChanged,
    PLAYER_KEY_ROWS,
    playerKeyAction,
    playerKeyConflict,
    playerKeyOf,
    playerKeyRefusal,
    setPlayerKey,
    setPlayerKeyBindingsSource,
} from './keyboard-shortcut-bindings';
import { APP_KEYBOARD_SHORTCUTS } from './keyboard-shortcut-definitions';
import { getKeyboardShortcutGroups } from './keyboard-shortcuts';

const press = (key: string, mods: Partial<KeyboardEvent> = {}) =>
    ({
        key,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        ...mods,
    }) as KeyboardEvent;

describe('player key bindings (« Tes touches », idea 6)', () => {
    it('with nothing stored, every key does what the players always did', () => {
        const expected: [string, string | null][] = [
            [' ', 'play-pause'],
            ['k', 'play-pause'],
            ['K', 'play-pause'],
            ['f', 'toggle-fullscreen'],
            ['F', 'toggle-fullscreen'],
            ['ArrowLeft', 'seek-back'],
            ['ArrowRight', 'seek-forward'],
            ['ArrowUp', 'volume-up'],
            ['ArrowDown', 'volume-down'],
            ['m', 'mute-audio'],
            ['M', 'mute-audio'],
            ['n', null],
            ['Enter', null],
            ['Escape', null],
        ];
        for (const [key, action] of expected) {
            expect([key, playerKeyAction(press(key), undefined)]).toEqual([
                key,
                action,
            ]);
            expect([key, playerKeyAction(press(key), {})]).toEqual([
                key,
                action,
            ]);
        }
    });

    it('names keys as they are stored', () => {
        expect(playerKeyOf(press(' '))).toBe('Space');
        expect(playerKeyOf(press('b'))).toBe('B');
        expect(playerKeyOf(press('é'))).toBe('É');
        expect(playerKeyOf(press('Enter'))).toBe('Enter');
        expect(playerKeyOf(press('Backspace'))).toBe('Backspace');
    });

    it('a chosen key runs its action and the original key no longer does', () => {
        const bindings = setPlayerKey(undefined, 'mute-audio', 'N');
        expect(bindings).toEqual({ 'mute-audio': 'N' });
        expect(playerKeyAction(press('n'), bindings)).toBe('mute-audio');
        expect(playerKeyAction(press('m'), bindings)).toBeNull();
    });

    it('a key another slot uses is a conflict, and setting it swaps both', () => {
        expect(playerKeyConflict(undefined, 'toggle-fullscreen', 'M')).toBe(
            'mute-audio'
        );
        expect(
            playerKeyConflict(undefined, 'toggle-fullscreen', 'Enter')
        ).toBeNull();
        expect(playerKeyConflict(undefined, 'mute-audio', 'M')).toBeNull();
        const swapped = setPlayerKey(undefined, 'toggle-fullscreen', 'M');
        expect(effectivePlayerKeys(swapped)['toggle-fullscreen']).toBe('M');
        expect(effectivePlayerKeys(swapped)['mute-audio']).toBe('F');
        expect(playerKeyAction(press('m'), swapped)).toBe('toggle-fullscreen');
        expect(playerKeyAction(press('f'), swapped)).toBe('mute-audio');
    });

    it('stores only what differs from the original keys', () => {
        const there = setPlayerKey(undefined, 'mute-audio', 'N');
        expect(setPlayerKey(there, 'mute-audio', 'M')).toEqual({});
        expect(
            cleanPlayerKeyBindings({
                'mute-audio': 'M',
                'seek-back': 'J',
                nope: 'X',
                'volume-up': '',
            } as never)
        ).toEqual({ 'seek-back': 'J' });
        expect(cleanPlayerKeyBindings(null)).toEqual({});
        expect(cleanPlayerKeyBindings('junk' as never)).toEqual({});
    });

    it('refuses modified keys and the keys the app keeps', () => {
        expect(playerKeyRefusal(press('b', { ctrlKey: true }))).toBe(
            'modifier'
        );
        expect(playerKeyRefusal(press('b', { altKey: true }))).toBe('modifier');
        expect(playerKeyRefusal(press('b', { metaKey: true }))).toBe(
            'modifier'
        );
        for (const key of [
            'Escape',
            'Tab',
            '?',
            '/',
            'F5',
            'F11',
            'Shift',
            '0',
            '7',
            // ⌫ goes back to the previous channel on Direct (idea 34).
            'Backspace',
        ]) {
            expect([key, playerKeyRefusal(press(key))]).toEqual([
                key,
                'reserved',
            ]);
        }
        for (const key of ['b', 'Enter', 'Delete', ' ', 'PageUp', 'F2']) {
            expect([key, playerKeyRefusal(press(key))]).toEqual([key, null]);
        }
    });

    // Idea 34: a profile that stored ⌫ before Direct took it drops it on
    // load — the action is back on its own key, and ⌫ runs no player action
    // beside Direct's previous channel.
    it('drops a stored key the app keeps, the action back on its own key', () => {
        const stored = {
            'mute-audio': 'Backspace',
            'seek-back': 'J',
            'toggle-fullscreen': 'F5',
        } as const;
        expect(cleanPlayerKeyBindings(stored)).toEqual({ 'seek-back': 'J' });
        expect(effectivePlayerKeys(stored)['mute-audio']).toBe('M');
        expect(effectivePlayerKeys(stored)['toggle-fullscreen']).toBe('F');
        expect(playerKeyAction(press('Backspace'), stored)).toBeNull();
        expect(playerKeyAction(press('m'), stored)).toBe('mute-audio');
        expect(playerKeyAction(press('j'), stored)).toBe('seek-back');
    });

    it('a row is changed when one of its slots is', () => {
        const [seek, mute] = ['seek', 'mute-audio'].map((id) => {
            const row = PLAYER_KEY_ROWS.find((item) => item.id === id);
            if (!row) throw new Error(`no row ${id}`);
            return row;
        });
        const bindings = setPlayerKey(undefined, 'seek-forward', 'L');
        expect(isPlayerKeyRowChanged(bindings, seek)).toBe(true);
        expect(isPlayerKeyRowChanged(bindings, mute)).toBe(false);
    });

    it('the rows cover every slot once', () => {
        const slots = PLAYER_KEY_ROWS.flatMap((row) => row.slots);
        expect([...slots].sort()).toEqual(
            Object.keys(DEFAULT_PLAYER_KEYS).sort()
        );
    });

    it('each row is a playback shortcut of the help, with the same keys in the same order', () => {
        for (const row of PLAYER_KEY_ROWS) {
            const shortcut = APP_KEYBOARD_SHORTCUTS.find(
                (item) => item.id === row.id
            );
            expect([row.id, shortcut?.group]).toEqual([row.id, 'playback']);
            expect([row.id, shortcut?.keys]).toEqual([
                row.id,
                row.slots.map((slot) => DEFAULT_PLAYER_KEYS[slot]),
            ]);
        }
        // Escape closes the popovers, and ⌫ is Direct's own (idea 34): no
        // player key the sheet changes.
        const notInTheSheet = new Set([
            'close-player-popovers',
            'previous-channel',
        ]);
        const playback = APP_KEYBOARD_SHORTCUTS.filter(
            (item) => item.group === 'playback' && !notInTheSheet.has(item.id)
        )
            .sort((first, second) => first.order - second.order)
            .map((item) => item.id);
        expect(PLAYER_KEY_ROWS.map((row) => row.id)).toEqual(playback);
    });

    it('the players read the source the shell sets, and get the original keys back when it goes', () => {
        expect(currentPlayerKeyBindings()).toBeNull();
        let stored = { 'mute-audio': 'N' };
        const restore = setPlayerKeyBindingsSource(() => stored);
        expect(playerKeyAction(press('n'), currentPlayerKeyBindings())).toBe(
            'mute-audio'
        );
        stored = { 'mute-audio': 'B' };
        expect(playerKeyAction(press('b'), currentPlayerKeyBindings())).toBe(
            'mute-audio'
        );
        restore();
        expect(currentPlayerKeyBindings()).toBeNull();
        expect(playerKeyAction(press('m'), currentPlayerKeyBindings())).toBe(
            'mute-audio'
        );
    });

    it('the help shows the chosen keys on the player rows, and only there', () => {
        const labels = (
            playerKeys: Parameters<
                typeof getKeyboardShortcutGroups
            >[0]['playerKeys']
        ) =>
            Object.fromEntries(
                getKeyboardShortcutGroups({
                    isMac: false,
                    isElectron: true,
                    playerKeys,
                })
                    .flatMap((group) => group.items)
                    .map((item) => [
                        item.id,
                        item.chords.map((chord) =>
                            chord.keys.map((key) => key.label).join('+')
                        ),
                    ])
            );
        const before = labels(undefined);
        expect(before['mute-audio']).toEqual(['M']);
        expect(before['seek']).toEqual(['←', '→']);
        expect(before['adjust-volume']).toEqual(['↑', '↓']);
        expect(before['play-pause']).toEqual(['Space', 'K']);

        const after = labels({
            'mute-audio': 'N',
            'seek-forward': 'L',
            'play-pause-alt': 'Enter',
        });
        expect(after['mute-audio']).toEqual(['N']);
        expect(after['seek']).toEqual(['←', 'L']);
        expect(after['play-pause']).toEqual(['Space', 'Enter']);
        const others = (all: typeof before) =>
            Object.entries(all).filter(
                ([id]) => !PLAYER_KEY_ROWS.some((row) => row.id === id)
            );
        expect(others(after)).toEqual(others(before));
    });

    it('a stale restore does not undo a newer source', () => {
        const restoreFirst = setPlayerKeyBindingsSource(() => ({
            'mute-audio': 'N',
        }));
        const restoreSecond = setPlayerKeyBindingsSource(() => ({
            'mute-audio': 'B',
        }));
        restoreFirst();
        expect(currentPlayerKeyBindings()).toEqual({ 'mute-audio': 'B' });
        restoreSecond();
        expect(currentPlayerKeyBindings()).toEqual({ 'mute-audio': 'N' });
        // Leave the module as the other specs expect it.
        setPlayerKeyBindingsSource(() => null);
    });
});
