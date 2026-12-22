import { setPlayerKeyBindingsSource } from '@iptvnator/portal/shared/util';
import { ControlsShortcuts } from './controls-shortcuts';

describe('ControlsShortcuts', () => {
    let shortcuts: ControlsShortcuts;
    let handlers: {
        isAvailable: jest.Mock<boolean, []>;
        canTogglePaused: jest.Mock<boolean, []>;
        canSeek: jest.Mock<boolean, []>;
        canAdjustVolume: jest.Mock<boolean, []>;
        canToggleFullscreen: jest.Mock<boolean, []>;
        onEscape: jest.Mock;
        togglePaused: jest.Mock;
        toggleFullscreen: jest.Mock;
        seekBy: jest.Mock;
        adjustVolume: jest.Mock;
        toggleMute: jest.Mock;
    };

    beforeEach(() => {
        shortcuts = new ControlsShortcuts();
        handlers = {
            isAvailable: jest.fn(() => true),
            canTogglePaused: jest.fn(() => true),
            canSeek: jest.fn(() => true),
            canAdjustVolume: jest.fn(() => true),
            canToggleFullscreen: jest.fn(() => true),
            onEscape: jest.fn(),
            togglePaused: jest.fn(),
            toggleFullscreen: jest.fn(),
            seekBy: jest.fn(),
            adjustVolume: jest.fn(),
            toggleMute: jest.fn(),
        };
        shortcuts.attach(handlers);
    });

    afterEach(() => {
        shortcuts.detach();
    });

    it('forwards playback, seek, volume, and fullscreen shortcuts', () => {
        expect(dispatchKey(' ')).toBe(true);
        expect(dispatchKey('ArrowLeft')).toBe(true);
        expect(dispatchKey('ArrowRight')).toBe(true);
        expect(dispatchKey('ArrowUp')).toBe(true);
        expect(dispatchKey('ArrowDown')).toBe(true);
        expect(dispatchKey('f')).toBe(true);
        expect(dispatchKey('M')).toBe(true);

        expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
        expect(handlers.seekBy).toHaveBeenCalledWith(-5);
        expect(handlers.seekBy).toHaveBeenCalledWith(5);
        expect(handlers.adjustVolume).toHaveBeenCalledWith(0.05);
        expect(handlers.adjustVolume).toHaveBeenCalledWith(-0.05);
        expect(handlers.toggleFullscreen).toHaveBeenCalledTimes(1);
        expect(handlers.toggleMute).toHaveBeenCalledTimes(1);
    });

    it('ignores every shortcut while the host sits inside an inert region', () => {
        const inertRegion = document.createElement('div');
        inertRegion.setAttribute('inert', '');
        const host = document.createElement('div');
        inertRegion.appendChild(host);
        document.body.appendChild(inertRegion);
        (
            handlers as unknown as { hostElement: () => HTMLElement }
        ).hostElement = () => host;

        try {
            expect(dispatchKey(' ')).toBe(false);
            expect(dispatchKey('ArrowUp')).toBe(false);
            expect(dispatchKey('m')).toBe(false);
            dispatchKey('Escape');

            expect(handlers.togglePaused).not.toHaveBeenCalled();
            expect(handlers.adjustVolume).not.toHaveBeenCalled();
            expect(handlers.toggleMute).not.toHaveBeenCalled();
            expect(handlers.onEscape).not.toHaveBeenCalled();
        } finally {
            inertRegion.remove();
        }
    });

    it('ignores every shortcut while the host surface suspends player shortcuts', () => {
        const suspendedRegion = document.createElement('div');
        suspendedRegion.setAttribute('data-player-shortcuts-suspended', '');
        const host = document.createElement('div');
        suspendedRegion.appendChild(host);
        document.body.appendChild(suspendedRegion);
        (
            handlers as unknown as { hostElement: () => HTMLElement }
        ).hostElement = () => host;

        try {
            expect(dispatchKey(' ')).toBe(false);
            expect(dispatchKey('ArrowUp')).toBe(false);
            expect(dispatchKey('ArrowDown')).toBe(false);
            expect(dispatchKey('f')).toBe(false);
            expect(dispatchKey('m')).toBe(false);
            dispatchKey('Escape');

            expect(handlers.togglePaused).not.toHaveBeenCalled();
            expect(handlers.adjustVolume).not.toHaveBeenCalled();
            expect(handlers.toggleFullscreen).not.toHaveBeenCalled();
            expect(handlers.toggleMute).not.toHaveBeenCalled();
            expect(handlers.onEscape).not.toHaveBeenCalled();
        } finally {
            suspendedRegion.remove();
        }
    });

    it('handles shortcuts when the host is not inside an inert region', () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        (
            handlers as unknown as { hostElement: () => HTMLElement }
        ).hostElement = () => host;

        try {
            expect(dispatchKey(' ')).toBe(true);
            expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
        } finally {
            host.remove();
        }
    });

    it('does not consume keys for unsupported actions, but holds play/pause', () => {
        handlers.canTogglePaused.mockReturnValue(false);
        handlers.canSeek.mockReturnValue(false);
        handlers.canAdjustVolume.mockReturnValue(false);
        handlers.canToggleFullscreen.mockReturnValue(false);

        expect(dispatchKey('ArrowLeft')).toBe(false);
        expect(dispatchKey('ArrowRight')).toBe(false);
        expect(dispatchKey('ArrowUp')).toBe(false);
        expect(dispatchKey('ArrowDown')).toBe(false);
        expect(dispatchKey('m')).toBe(false);
        expect(dispatchKey('f')).toBe(false);
        // 3R-ESPACE-RELAIS: the play/pause key never scrolls the page under
        // a mounted player, even with nothing to toggle.
        expect(dispatchKey('k')).toBe(true);

        expect(handlers.togglePaused).not.toHaveBeenCalled();
        expect(handlers.seekBy).not.toHaveBeenCalled();
        expect(handlers.adjustVolume).not.toHaveBeenCalled();
        expect(handlers.toggleMute).not.toHaveBeenCalled();
        expect(handlers.toggleFullscreen).not.toHaveBeenCalled();
    });

    it('always allows escape to close popovers even when playback is unavailable', () => {
        handlers.isAvailable.mockReturnValue(false);

        // 3R-ESPACE-RELAIS: held (no page scroll), nothing toggled.
        expect(dispatchKey('k')).toBe(true);
        expect(dispatchKey('Escape')).toBe(false);

        expect(handlers.onEscape).toHaveBeenCalledTimes(1);
        expect(handlers.togglePaused).not.toHaveBeenCalled();
    });

    it('ignores shortcuts inside form controls', () => {
        const input = document.createElement('input');
        const select = document.createElement('select');
        document.body.append(input, select);

        input.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'ArrowUp',
                bubbles: true,
                cancelable: true,
            })
        );
        select.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'm',
                bubbles: true,
                cancelable: true,
            })
        );

        expect(handlers.adjustVolume).not.toHaveBeenCalled();
        expect(handlers.toggleMute).not.toHaveBeenCalled();
        input.remove();
        select.remove();
    });

    it('ignores shortcuts from buttons and ARIA menu controls', () => {
        const button = document.createElement('button');
        const menuItem = document.createElement('div');
        menuItem.setAttribute('role', 'menuitemradio');
        document.body.append(button, menuItem);

        button.focus();
        button.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: ' ',
                bubbles: true,
                cancelable: true,
            })
        );
        const menuEvent = new KeyboardEvent('keydown', {
            key: 'k',
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperty(menuEvent, 'composedPath', {
            value: () => [menuItem, document.body, document],
        });
        document.dispatchEvent(menuEvent);

        expect(handlers.togglePaused).not.toHaveBeenCalled();
        button.remove();
        menuItem.remove();
    });

    it('yields to a focused button only while it holds focus', () => {
        const button = document.createElement('button');
        document.body.append(button);
        button.focus();

        // The key reaches the focused button first: its activation owns
        // Space, whatever the playback state.
        button.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: ' ',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(handlers.togglePaused).not.toHaveBeenCalled();

        // Releasing the focus a pointer click left behind hands Space back
        // to playback (the controls bar does this on a completed click).
        button.blur();
        const event = new KeyboardEvent('keydown', {
            key: ' ',
            bubbles: true,
            cancelable: true,
        });
        document.body.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
        button.remove();
    });

    it('ignores modified playback shortcuts without preventing their defaults', () => {
        expect(dispatchKey('k', { metaKey: true })).toBe(false);
        expect(dispatchKey('f', { ctrlKey: true })).toBe(false);
        expect(dispatchKey('f', { metaKey: true })).toBe(false);
        expect(dispatchKey('ArrowRight', { altKey: true })).toBe(false);

        expect(handlers.togglePaused).not.toHaveBeenCalled();
        expect(handlers.toggleFullscreen).not.toHaveBeenCalled();
        expect(handlers.seekBy).not.toHaveBeenCalled();
    });

    it('still forwards Escape when modifier keys are held', () => {
        expect(
            dispatchKey('Escape', {
                altKey: true,
                ctrlKey: true,
                metaKey: true,
            })
        ).toBe(false);

        expect(handlers.onEscape).toHaveBeenCalledTimes(1);
    });

    it('ignores shortcuts when a text control is anywhere in the composed path', () => {
        // Simulate a shadow-DOM retargeted event: target is a host element,
        // but the real input is exposed via composedPath().
        const host = document.createElement('div');
        const input = document.createElement('input');
        document.body.append(host);

        const event = new KeyboardEvent('keydown', {
            key: 'ArrowUp',
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperty(event, 'composedPath', {
            value: () => [input, host, document.body, document],
        });
        Object.defineProperty(event, 'target', { value: host });
        document.dispatchEvent(event);

        expect(handlers.adjustVolume).not.toHaveBeenCalled();
        host.remove();
    });

    it('routes shortcuts to the active instance and falls back after detach', () => {
        const other = new ControlsShortcuts();
        const otherHandlers = {
            isAvailable: jest.fn(() => true),
            canTogglePaused: jest.fn(() => true),
            canSeek: jest.fn(() => true),
            canAdjustVolume: jest.fn(() => true),
            canToggleFullscreen: jest.fn(() => true),
            onEscape: jest.fn(),
            togglePaused: jest.fn(),
            toggleFullscreen: jest.fn(),
            seekBy: jest.fn(),
            adjustVolume: jest.fn(),
            toggleMute: jest.fn(),
        };
        other.attach(otherHandlers);

        try {
            dispatchKey('k');
            expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
            expect(otherHandlers.togglePaused).not.toHaveBeenCalled();

            other.activate();
            dispatchKey('k');
            expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
            expect(otherHandlers.togglePaused).toHaveBeenCalledTimes(1);

            dispatchKey('Escape');
            expect(handlers.onEscape).toHaveBeenCalledTimes(1);
            expect(otherHandlers.onEscape).toHaveBeenCalledTimes(1);
        } finally {
            other.detach();
        }
        dispatchKey('k');
        expect(handlers.togglePaused).toHaveBeenCalledTimes(2);
    });

    it('falls back to an available instance when the active one is unavailable', () => {
        const other = new ControlsShortcuts();
        const otherHandlers = {
            isAvailable: jest.fn(() => true),
            canTogglePaused: jest.fn(() => true),
            canSeek: jest.fn(() => true),
            canAdjustVolume: jest.fn(() => true),
            canToggleFullscreen: jest.fn(() => true),
            onEscape: jest.fn(),
            togglePaused: jest.fn(),
            toggleFullscreen: jest.fn(),
            seekBy: jest.fn(),
            adjustVolume: jest.fn(),
            toggleMute: jest.fn(),
        };
        other.attach(otherHandlers);
        handlers.isAvailable.mockReturnValue(false);

        try {
            dispatchKey('k');

            expect(handlers.togglePaused).not.toHaveBeenCalled();
            expect(otherHandlers.togglePaused).toHaveBeenCalledTimes(1);
        } finally {
            other.detach();
        }
    });

    it('detaches its document listener', () => {
        shortcuts.detach();

        dispatchKey('k');

        expect(handlers.togglePaused).not.toHaveBeenCalled();
    });

    // 3R-ESPACE-RELAIS (Hugo, #2174: « la barre espace fait encore
    // descendre la page », right after → on an episode whose sound is
    // relayed): while a player is mounted, its play/pause key never
    // scrolls the page; it toggles only when a player can.
    describe('the play/pause key while a player is mounted', () => {
        it('holds Space without toggling when the only player has its controls hidden', () => {
            handlers.isAvailable.mockReturnValue(false);

            expect(dispatchKey(' ')).toBe(true);
            expect(handlers.togglePaused).not.toHaveBeenCalled();
        });

        it('keeps the other keys passing through without an owner', () => {
            handlers.isAvailable.mockReturnValue(false);

            expect(dispatchKey('k')).toBe(true);
            expect(dispatchKey('ArrowLeft')).toBe(false);
            expect(dispatchKey('ArrowRight')).toBe(false);
            expect(dispatchKey('ArrowUp')).toBe(false);
            expect(dispatchKey('ArrowDown')).toBe(false);
            expect(dispatchKey('m')).toBe(false);
            expect(dispatchKey('f')).toBe(false);

            expect(handlers.togglePaused).not.toHaveBeenCalled();
            expect(handlers.seekBy).not.toHaveBeenCalled();
            expect(handlers.adjustVolume).not.toHaveBeenCalled();
            expect(handlers.toggleMute).not.toHaveBeenCalled();
            expect(handlers.toggleFullscreen).not.toHaveBeenCalled();
        });

        it('holds Space and K without toggling when the owner cannot toggle', () => {
            handlers.canTogglePaused.mockReturnValue(false);

            expect(dispatchKey(' ')).toBe(true);
            expect(dispatchKey('k')).toBe(true);
            expect(handlers.togglePaused).not.toHaveBeenCalled();
        });

        it('holds every press after a burst of jumps, toggling once per press when it can', () => {
            for (let round = 0; round < 3; round += 1) {
                for (let jump = 0; jump < 6; jump += 1) {
                    expect(dispatchKey('ArrowRight')).toBe(true);
                }
                // The relay restarts: no owner, then nothing to toggle yet.
                handlers.isAvailable.mockReturnValue(false);
                handlers.canTogglePaused.mockReturnValue(false);
                expect(dispatchKey(' ')).toBe(true);
                handlers.isAvailable.mockReturnValue(true);
                expect(dispatchKey(' ')).toBe(true);
                handlers.canTogglePaused.mockReturnValue(true);
                expect(dispatchKey(' ')).toBe(true);
            }

            expect(handlers.seekBy).toHaveBeenCalledTimes(18);
            expect(handlers.togglePaused).toHaveBeenCalledTimes(3);
        });

        it('holds a press once and toggles no one when no mounted player owns the keys', () => {
            const other = new ControlsShortcuts();
            const otherHandlers = fakeHandlers();
            other.attach(otherHandlers);
            handlers.isAvailable.mockReturnValue(false);
            otherHandlers.isAvailable.mockReturnValue(false);

            try {
                const press = pressSpace();

                expect(press.event.defaultPrevented).toBe(true);
                expect(press.preventDefault).toHaveBeenCalledTimes(1);
                expect(handlers.togglePaused).not.toHaveBeenCalled();
                expect(otherHandlers.togglePaused).not.toHaveBeenCalled();
            } finally {
                other.detach();
            }
        });

        it('toggles only the owner when another mounted player cannot own the keys', () => {
            const other = new ControlsShortcuts();
            const otherHandlers = fakeHandlers();
            other.attach(otherHandlers);

            try {
                // The first attached listener runs first: not owning the
                // keys, it must leave the press to the owner.
                handlers.isAvailable.mockReturnValue(false);
                const first = pressSpace();
                expect(first.event.defaultPrevented).toBe(true);
                expect(first.preventDefault).toHaveBeenCalledTimes(1);
                expect(handlers.togglePaused).not.toHaveBeenCalled();
                expect(otherHandlers.togglePaused).toHaveBeenCalledTimes(1);

                handlers.isAvailable.mockReturnValue(true);
                otherHandlers.isAvailable.mockReturnValue(false);
                const second = pressSpace();
                expect(second.preventDefault).toHaveBeenCalledTimes(1);
                expect(handlers.togglePaused).toHaveBeenCalledTimes(1);
                expect(otherHandlers.togglePaused).toHaveBeenCalledTimes(1);
            } finally {
                other.detach();
            }
        });

        it.each([true, false])(
            'leaves Space to a field, a button, an inert or suspended host and Ctrl+Space (available: %s)',
            (available) => {
                handlers.isAvailable.mockReturnValue(available);
                const input = document.createElement('input');
                const button = document.createElement('button');
                document.body.append(input, button);

                try {
                    expect(dispatchKey(' ', input)).toBe(false);
                    expect(dispatchKey(' ', button)).toBe(false);
                    expect(dispatchKey(' ', { ctrlKey: true })).toBe(false);
                    for (const attribute of [
                        'inert',
                        'data-player-shortcuts-suspended',
                    ]) {
                        const region = document.createElement('div');
                        region.setAttribute(attribute, '');
                        const host = document.createElement('div');
                        region.appendChild(host);
                        document.body.appendChild(region);
                        (
                            handlers as unknown as {
                                hostElement: () => HTMLElement;
                            }
                        ).hostElement = () => host;
                        expect(dispatchKey(' ')).toBe(false);
                        region.remove();
                    }
                    expect(handlers.togglePaused).not.toHaveBeenCalled();
                } finally {
                    input.remove();
                    button.remove();
                }
            }
        );

        it('leaves Space to the page once every player is detached', () => {
            const other = new ControlsShortcuts();
            other.attach(fakeHandlers());
            handlers.isAvailable.mockReturnValue(false);
            other.detach();
            shortcuts.detach();

            expect(dispatchKey(' ')).toBe(false);
            expect(dispatchKey('k')).toBe(false);
            expect(handlers.togglePaused).not.toHaveBeenCalled();
        });
    });

    describe('with the keys chosen in « Tes touches »', () => {
        let restore: () => void;

        afterEach(() => restore());

        it('runs each action on its chosen key and no longer on its original one', () => {
            restore = setPlayerKeyBindingsSource(() => ({
                'mute-audio': 'N',
                'seek-back': 'J',
                'seek-forward': 'L',
                'play-pause-alt': 'Enter',
            }));

            expect(dispatchKey('m')).toBe(false);
            expect(dispatchKey('ArrowLeft')).toBe(false);
            expect(dispatchKey('k')).toBe(false);
            expect(handlers.toggleMute).not.toHaveBeenCalled();
            expect(handlers.seekBy).not.toHaveBeenCalled();
            expect(handlers.togglePaused).not.toHaveBeenCalled();

            expect(dispatchKey('n')).toBe(true);
            expect(dispatchKey('j')).toBe(true);
            expect(dispatchKey('L')).toBe(true);
            expect(dispatchKey('Enter')).toBe(true);
            expect(dispatchKey(' ')).toBe(true);
            expect(handlers.toggleMute).toHaveBeenCalledTimes(1);
            expect(handlers.seekBy.mock.calls).toEqual([[-5], [5]]);
            expect(handlers.togglePaused).toHaveBeenCalledTimes(2);
        });

        it('keeps its guards on a chosen key: modifiers and unsupported actions', () => {
            restore = setPlayerKeyBindingsSource(() => ({ 'seek-back': 'J' }));
            handlers.canSeek.mockReturnValue(false);

            expect(dispatchKey('j')).toBe(false);
            expect(dispatchKey('j', { ctrlKey: true })).toBe(false);
            expect(handlers.seekBy).not.toHaveBeenCalled();
        });
    });
});

/** Presses `key` on `target` (the document by default); true when held. */
function dispatchKey(key: string, init?: KeyboardEventInit): boolean;
function dispatchKey(
    key: string,
    target: EventTarget,
    init?: KeyboardEventInit
): boolean;
function dispatchKey(
    key: string,
    targetOrInit: EventTarget | KeyboardEventInit = {},
    init: KeyboardEventInit = {}
): boolean {
    const target =
        targetOrInit instanceof EventTarget ? targetOrInit : document;
    const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...(targetOrInit instanceof EventTarget ? init : targetOrInit),
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
}

/** Presses Space on the document, counting how often it is held. */
function pressSpace(): {
    event: KeyboardEvent;
    preventDefault: jest.SpyInstance;
} {
    const event = new KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true,
    });
    const preventDefault = jest.spyOn(event, 'preventDefault');
    document.dispatchEvent(event);
    return { event, preventDefault };
}

function fakeHandlers() {
    return {
        isAvailable: jest.fn(() => true),
        canTogglePaused: jest.fn(() => true),
        canSeek: jest.fn(() => true),
        canAdjustVolume: jest.fn(() => true),
        canToggleFullscreen: jest.fn(() => true),
        onEscape: jest.fn(),
        togglePaused: jest.fn(),
        toggleFullscreen: jest.fn(),
        seekBy: jest.fn(),
        adjustVolume: jest.fn(),
        toggleMute: jest.fn(),
    };
}
