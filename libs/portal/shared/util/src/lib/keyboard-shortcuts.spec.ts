import {
    APP_KEYBOARD_SHORTCUTS,
    getKeyboardShortcutGroups,
    isKeyboardShortcutHelpTrigger,
    isWorkspaceBackShortcut,
    resolveZoomShortcutAction,
} from './keyboard-shortcuts';

describe('keyboard shortcuts registry', () => {
    it('keeps shortcut ids unique', () => {
        const ids = APP_KEYBOARD_SHORTCUTS.map((shortcut) => shortcut.id);

        expect(new Set(ids).size).toBe(ids.length);
    });

    it('omits Electron-only shortcuts outside Electron', () => {
        const groups = getKeyboardShortcutGroups({
            isMac: false,
            isElectron: false,
        });
        const ids = groups.flatMap((group) =>
            group.items.map((item) => item.id)
        );

        expect(ids).not.toContain('focus-shell-search');
        expect(ids).not.toContain('open-recently-viewed');
        expect(ids).not.toContain('close-player-popovers');
        // The browser owns F11 in the PWA.
        expect(ids).not.toContain('toggle-window-fullscreen');
        // ...its F5...
        expect(ids).not.toContain('reload-page');
        // ...and its own zoom keys.
        expect(ids).not.toContain('zoom-in-out');
        expect(ids).not.toContain('reset-zoom');
        expect(ids).toContain('open-command-palette');
        // Playback shortcuts run in every runtime: the built-in web players
        // attach them through the legacy shortcut wiring in the PWA too.
        expect(ids).toContain('play-pause');
        expect(ids).toContain('toggle-fullscreen');
        expect(ids).toContain('seek');
        expect(ids).toContain('adjust-volume');
        expect(ids).toContain('mute-audio');
    });

    // Hugo, 29 Nov 2026 at 20:42 (C215 a): no door to the account switcher
    // nor the global search; Ctrl+F names the bar's search box.
    it('lists Ctrl+F as the bar search, and neither Ctrl+P nor the global search', () => {
        for (const isMac of [false, true]) {
            const groups = getKeyboardShortcutGroups({
                isMac,
                isElectron: true,
            });
            const items = groups.flatMap((group) => group.items);
            const ids = items.map((item) => item.id);
            expect(ids).not.toContain('open-playlist-switcher');
            expect(ids).not.toContain('open-global-search');
            expect(
                items.some((item) =>
                    /SWITCHER|GLOBAL_SEARCH/.test(item.labelKey)
                )
            ).toBe(false);
            expect(
                items.find((item) => item.id === 'focus-shell-search')?.labelKey
            ).toBe('WORKSPACE.SHELL.SEARCH_LABEL');
            expect(findChordLabels(groups, 'focus-shell-search')).toEqual([
                [isMac ? 'Cmd' : 'Ctrl', 'F'],
            ]);
            expect(
                items.some((item) =>
                    item.chords.some(
                        (chord) =>
                            chord.keys.map((key) => key.label).join('+') ===
                            (isMac ? 'Cmd+P' : 'Ctrl+P')
                    )
                )
            ).toBe(false);
        }
    });

    it('lists the F11 window fullscreen toggle in the global group for Electron', () => {
        const groups = getKeyboardShortcutGroups({
            isMac: false,
            isElectron: true,
        });
        const globalGroup = groups.find((group) => group.id === 'global');

        expect(globalGroup?.items.map((item) => item.id)).toContain(
            'toggle-window-fullscreen'
        );
        expect(findChordLabels(groups, 'toggle-window-fullscreen')).toEqual([
            ['F11'],
        ]);
    });

    // C60 (Hugo, 18 Nov 2026 at 12:55): F5 reloads the desktop app's screen.
    it('lists F5 to reload the screen in the global group for Electron', () => {
        const groups = getKeyboardShortcutGroups({
            isMac: false,
            isElectron: true,
        });
        const globalGroup = groups.find((group) => group.id === 'global');

        expect(globalGroup?.items.map((item) => item.id)).toContain(
            'reload-page'
        );
        expect(findChordLabels(groups, 'reload-page')).toEqual([['F5']]);
    });

    it('lists the zoom shortcuts in the global group for Electron with platform modifiers', () => {
        const linuxGroups = getKeyboardShortcutGroups({
            isMac: false,
            isElectron: true,
        });
        const macGroups = getKeyboardShortcutGroups({
            isMac: true,
            isElectron: true,
        });

        expect(
            linuxGroups
                .find((group) => group.id === 'global')
                ?.items.map((item) => item.id)
        ).toEqual(expect.arrayContaining(['zoom-in-out', 'reset-zoom']));
        expect(findChordLabels(linuxGroups, 'zoom-in-out')).toEqual([
            ['Ctrl', '+'],
            ['Ctrl', '−'],
        ]);
        expect(findChordLabels(linuxGroups, 'reset-zoom')).toEqual([
            ['Ctrl', '0'],
        ]);
        expect(findChordLabels(macGroups, 'zoom-in-out')).toEqual([
            ['Cmd', '+'],
            ['Cmd', '−'],
        ]);
    });

    it('lists Back first in the navigation group in every runtime with platform chords', () => {
        for (const isElectron of [false, true]) {
            const linuxGroups = getKeyboardShortcutGroups({
                isMac: false,
                isElectron,
            });
            const macGroups = getKeyboardShortcutGroups({
                isMac: true,
                isElectron,
            });

            expect(
                linuxGroups.find((group) => group.id === 'navigation')?.items[0]
                    ?.id
            ).toBe('navigate-back');
            expect(findChordLabels(linuxGroups, 'navigate-back')).toEqual([
                ['Alt', '←'],
            ]);
            expect(findChordLabels(macGroups, 'navigate-back')).toEqual([
                ['Cmd', '['],
            ]);
        }
    });

    describe('isWorkspaceBackShortcut', () => {
        const press = (init: KeyboardEventInit) =>
            new KeyboardEvent('keydown', init);
        const other = { isMac: false };
        const mac = { isMac: true };

        it('matches Alt+ArrowLeft on Windows and Linux only', () => {
            expect(
                isWorkspaceBackShortcut(
                    press({ key: 'ArrowLeft', altKey: true }),
                    other
                )
            ).toBe(true);
            expect(
                isWorkspaceBackShortcut(
                    press({ key: 'ArrowLeft', altKey: true }),
                    mac
                )
            ).toBe(false);
            expect(
                isWorkspaceBackShortcut(press({ key: 'ArrowLeft' }), other)
            ).toBe(false);
        });

        it('matches Cmd+[ on macOS only, by character or key position', () => {
            expect(
                isWorkspaceBackShortcut(
                    press({ key: '[', code: 'BracketLeft', metaKey: true }),
                    mac
                )
            ).toBe(true);
            // German layout: the BracketLeft position types "ü", and "[" is
            // Option+5.
            expect(
                isWorkspaceBackShortcut(
                    press({ key: 'ü', code: 'BracketLeft', metaKey: true }),
                    mac
                )
            ).toBe(true);
            expect(
                isWorkspaceBackShortcut(
                    press({
                        key: '[',
                        code: 'Digit5',
                        metaKey: true,
                        altKey: true,
                    }),
                    mac
                )
            ).toBe(true);
            expect(
                isWorkspaceBackShortcut(
                    press({ key: '[', code: 'BracketLeft', metaKey: true }),
                    other
                )
            ).toBe(false);
        });

        it('rejects extra modifiers, AltGr and Forward', () => {
            // AltGr reports Ctrl+Alt on Windows.
            expect(
                isWorkspaceBackShortcut(
                    press({ key: 'ArrowLeft', altKey: true, ctrlKey: true }),
                    other
                )
            ).toBe(false);
            expect(
                isWorkspaceBackShortcut(
                    press({ key: 'ArrowLeft', altKey: true, shiftKey: true }),
                    other
                )
            ).toBe(false);
            expect(
                isWorkspaceBackShortcut(
                    press({ key: 'ArrowRight', altKey: true }),
                    other
                )
            ).toBe(false);
            // Cmd+Shift+[ ("{") switches tabs in macOS apps.
            expect(
                isWorkspaceBackShortcut(
                    press({
                        key: '{',
                        code: 'BracketLeft',
                        metaKey: true,
                        shiftKey: true,
                    }),
                    mac
                )
            ).toBe(false);
            expect(
                isWorkspaceBackShortcut(
                    press({
                        key: '[',
                        code: 'BracketLeft',
                        metaKey: true,
                        ctrlKey: true,
                    }),
                    mac
                )
            ).toBe(false);
            expect(
                isWorkspaceBackShortcut(
                    press({ key: ']', code: 'BracketRight', metaKey: true }),
                    mac
                )
            ).toBe(false);
        });
    });

    describe('resolveZoomShortcutAction', () => {
        const press = (init: KeyboardEventInit) =>
            new KeyboardEvent('keydown', init);
        const other = { isMac: false };
        const mac = { isMac: true };

        it('maps Ctrl and +/=/-/_/0 on Windows and Linux', () => {
            expect(
                resolveZoomShortcutAction(
                    press({ key: '=', ctrlKey: true }),
                    other
                )
            ).toBe('in');
            // Ctrl+Shift+= reports the shifted character.
            expect(
                resolveZoomShortcutAction(
                    press({ key: '+', ctrlKey: true, shiftKey: true }),
                    other
                )
            ).toBe('in');
            expect(
                resolveZoomShortcutAction(
                    press({ key: '-', ctrlKey: true }),
                    other
                )
            ).toBe('out');
            expect(
                resolveZoomShortcutAction(
                    press({ key: '_', ctrlKey: true, shiftKey: true }),
                    other
                )
            ).toBe('out');
            expect(
                resolveZoomShortcutAction(
                    press({ key: '0', ctrlKey: true }),
                    other
                )
            ).toBe('reset');
        });

        it('accepts the numpad keys, including NumLock-off 0', () => {
            expect(
                resolveZoomShortcutAction(
                    press({ key: '+', code: 'NumpadAdd', ctrlKey: true }),
                    other
                )
            ).toBe('in');
            expect(
                resolveZoomShortcutAction(
                    press({ key: '-', code: 'NumpadSubtract', ctrlKey: true }),
                    other
                )
            ).toBe('out');
            expect(
                resolveZoomShortcutAction(
                    press({ key: 'Insert', code: 'Numpad0', ctrlKey: true }),
                    other
                )
            ).toBe('reset');
        });

        it('uses Cmd on macOS and Ctrl elsewhere, never Alt', () => {
            expect(
                resolveZoomShortcutAction(
                    press({ key: '=', metaKey: true }),
                    mac
                )
            ).toBe('in');
            expect(
                resolveZoomShortcutAction(
                    press({ key: '=', ctrlKey: true }),
                    mac
                )
            ).toBeNull();
            expect(
                resolveZoomShortcutAction(
                    press({ key: '=', metaKey: true }),
                    other
                )
            ).toBeNull();
            expect(
                resolveZoomShortcutAction(
                    press({ key: '=', ctrlKey: true, altKey: true }),
                    other
                )
            ).toBeNull();
            expect(
                resolveZoomShortcutAction(
                    press({ key: '=', ctrlKey: true, metaKey: true }),
                    other
                )
            ).toBeNull();
        });

        it('ignores unmodified keys and unrelated combinations', () => {
            expect(
                resolveZoomShortcutAction(press({ key: '=' }), other)
            ).toBeNull();
            expect(
                resolveZoomShortcutAction(
                    press({ key: 'k', ctrlKey: true }),
                    other
                )
            ).toBeNull();
            // Digit0 with Shift is ")" on US layouts — not a reset.
            expect(
                resolveZoomShortcutAction(
                    press({
                        key: ')',
                        code: 'Digit0',
                        ctrlKey: true,
                        shiftKey: true,
                    }),
                    other
                )
            ).toBeNull();
        });
    });

    it('uses platform-specific modifier labels', () => {
        const macGroups = getKeyboardShortcutGroups({
            isMac: true,
            isElectron: true,
        });
        const linuxGroups = getKeyboardShortcutGroups({
            isMac: false,
            isElectron: true,
        });

        expect(findChordLabels(macGroups, 'open-command-palette')).toEqual([
            ['Cmd', 'K'],
        ]);
        expect(findChordLabels(linuxGroups, 'open-command-palette')).toEqual([
            ['Ctrl', 'K'],
        ]);
    });

    it('normalizes display labels for compact keycaps', () => {
        const groups = getKeyboardShortcutGroups({
            isMac: false,
            isElectron: true,
        });

        expect(findChordLabels(groups, 'seek')).toEqual([['←'], ['→']]);
        expect(findChordLabels(groups, 'close-dialogs')).toEqual([['Esc']]);
    });

    // 3R-AIDE-TOUCHES-FR (8 Dec 2026): the help wrote « Enter » and read
    // the keys aloud in English in a French app. Each named key carries the
    // translations « Tes touches » uses; the glyphs keep no written name.
    it('carries the translation keys of the named keys, written and read aloud', () => {
        const N = 'WORKSPACE.SHORTCUTS.KEY_NAMES.';
        const S = 'WORKSPACE.SHORTCUTS.KEY_SPOKEN.';
        const keysOf = (
            groups: ReturnType<typeof getKeyboardShortcutGroups>,
            id: string
        ) =>
            groups
                .flatMap((group) => group.items)
                .find((item) => item.id === id)
                ?.chords.map((chord) =>
                    chord.keys.map((key) => [
                        key.label,
                        key.labelKey ?? null,
                        key.ariaLabelKey ?? null,
                    ])
                );
        const other = getKeyboardShortcutGroups({
            isMac: false,
            isElectron: true,
        });
        const mac = getKeyboardShortcutGroups({
            isMac: true,
            isElectron: true,
        });

        expect(keysOf(other, 'downloads-open-item')).toEqual([
            [['Enter', `${N}ENTER`, `${N}ENTER`]],
            [['Space', `${N}SPACE`, `${N}SPACE`]],
        ]);
        expect(keysOf(other, 'close-dialogs')).toEqual([
            [['Esc', `${N}ESCAPE`, `${S}ESCAPE`]],
        ]);
        expect(keysOf(other, 'previous-channel')).toEqual([
            [['⌫', null, `${N}BACKSPACE`]],
        ]);
        expect(keysOf(other, 'command-palette-navigation')).toEqual([
            [['↑', null, `${S}ARROW_UP`]],
            [['↓', null, `${S}ARROW_DOWN`]],
        ]);
        expect(keysOf(other, 'zoom-in-out')).toEqual([
            [
                ['Ctrl', null, `${S}CONTROL`],
                ['+', null, `${S}PLUS`],
            ],
            [
                ['Ctrl', null, `${S}CONTROL`],
                ['−', null, `${S}MINUS`],
            ],
        ]);
        expect(keysOf(other, 'navigate-back')).toEqual([
            [
                ['Alt', null, null],
                ['←', null, `${S}ARROW_LEFT`],
            ],
        ]);
        expect(keysOf(mac, 'navigate-back')).toEqual([
            [
                ['Cmd', null, `${S}COMMAND`],
                ['[', null, `${S}LEFT_BRACKET`],
            ],
        ]);
        // A key without a name of its own keeps its keycap, untranslated.
        expect(keysOf(other, 'reload-page')).toEqual([[['F5', null, null]]]);
        // The player's chosen keys are named as well (« Début »).
        const home = getKeyboardShortcutGroups({
            isMac: false,
            isElectron: true,
            playerKeys: { 'mute-audio': 'Home' },
        });
        expect(keysOf(home, 'mute-audio')).toEqual([
            [['Home', `${N}HOME`, `${N}HOME`]],
        ]);
    });

    // Idea 34 (fenêtre 4's #5): ⌫ brings back the previous channel on
    // Direct, which listens for it itself — in the help, web and desktop.
    it('lists ⌫, the previous channel, in the playback group, web and desktop', () => {
        for (const isElectron of [false, true]) {
            const groups = getKeyboardShortcutGroups({
                isMac: false,
                isElectron,
            });
            const playback = groups.find((group) => group.id === 'playback');
            const item = playback?.items.find(
                (shortcut) => shortcut.id === 'previous-channel'
            );
            expect(item?.labelKey).toBe(
                'WORKSPACE.SHORTCUTS.ITEMS.PREVIOUS_CHANNEL'
            );
            expect(item?.icon).toBe('arrow_back');
            expect(item?.chords.map((chord) => chord.ariaLabel)).toEqual([
                'Backspace',
            ]);
            expect(findChordLabels(groups, 'previous-channel')).toEqual([
                ['⌫'],
            ]);
            // After « Couper le son », the last of the player's own keys.
            const ids = playback?.items.map((shortcut) => shortcut.id) ?? [];
            expect(ids.indexOf('previous-channel')).toBe(
                ids.indexOf('mute-audio') + 1
            );
        }
    });

    it('detects the shortcuts help trigger', () => {
        expect(
            isKeyboardShortcutHelpTrigger(
                new KeyboardEvent('keydown', { key: '?' })
            )
        ).toBe(true);
        expect(
            isKeyboardShortcutHelpTrigger(
                new KeyboardEvent('keydown', { key: '/', shiftKey: true })
            )
        ).toBe(true);
        expect(
            isKeyboardShortcutHelpTrigger(
                new KeyboardEvent('keydown', { key: '/', ctrlKey: true })
            )
        ).toBe(false);
    });
});

function findChordLabels(
    groups: ReturnType<typeof getKeyboardShortcutGroups>,
    id: string
): readonly (readonly string[])[] {
    const item = groups
        .flatMap((group) => group.items)
        .find((shortcut) => shortcut.id === id);

    return (
        item?.chords.map((chord) => chord.keys.map((key) => key.label)) ?? []
    );
}
