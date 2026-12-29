import { ControlsSurface } from './controls-surface';

/** jsdom has no PointerEvent; a MouseEvent with a pointerType matches how the
 * surface reads events (it only inspects the property). */
function pointerTypedEvent(type: string, pointerType: string): MouseEvent {
    const event = new MouseEvent(type, { bubbles: true });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    return event;
}

function clickAs(target: HTMLElement, detail: 1 | 2): void {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
}

/** The end of a double-click as browsers send it: `dblclick` comes right
 * after the click whose `detail` is 2. */
function endDoubleClick(target: HTMLElement): void {
    clickAs(target, 2);
    target.dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true, detail: 2 })
    );
}

describe('ControlsSurface', () => {
    let reveal: jest.Mock;
    let toggleFullscreen: jest.Mock;
    let closePopovers: jest.Mock;
    let togglePlay: jest.Mock;
    let hideControls: jest.Mock;
    let canTogglePlay: boolean;
    let ended: boolean;
    let menuOpen: boolean;
    let controlsVisible: boolean;
    let canJump: boolean;
    let fullscreen: boolean;
    let jump: jest.Mock;
    let slide: Record<'start' | 'move' | 'end' | 'cancel', jest.Mock>;
    let surface: ControlsSurface;
    let element: HTMLElement;

    beforeEach(() => {
        reveal = jest.fn();
        toggleFullscreen = jest.fn();
        closePopovers = jest.fn();
        togglePlay = jest.fn();
        hideControls = jest.fn();
        canTogglePlay = true;
        ended = false;
        menuOpen = false;
        controlsVisible = true;
        canJump = true;
        fullscreen = false;
        jump = jest.fn((seconds: number) => seconds);
        slide = {
            start: jest.fn(() => true),
            move: jest.fn(),
            end: jest.fn(),
            cancel: jest.fn(),
        };
        element = document.createElement('div');
        document.body.appendChild(element);
        surface = new ControlsSurface({
            reveal,
            toggleFullscreen,
            closePopovers,
            togglePlay,
            canTogglePlay: () => canTogglePlay,
            isEnded: () => ended,
            isMenuOpen: () => menuOpen,
            controlsVisible: () => controlsVisible,
            hideControls,
            touches: {
                canJump: () => canJump,
                jump,
                isFullscreen: () => fullscreen,
                slide,
            },
        });
    });

    afterEach(() => {
        surface.dispose();
        element.remove();
        jest.useRealTimers();
    });

    it('reveals on pointer activity over the surface', () => {
        surface.attachSurface(element);
        element.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
        element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(reveal).toHaveBeenCalledTimes(2);
    });

    it('toggles fullscreen on a double-click outside interactive elements', () => {
        surface.attachSurface(element);
        element.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        expect(toggleFullscreen).toHaveBeenCalledTimes(1);
    });

    it('ignores double-clicks on buttons/inputs/sliders', () => {
        const button = document.createElement('button');
        element.appendChild(button);
        surface.attachSurface(element);
        button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        expect(toggleFullscreen).not.toHaveBeenCalled();
    });

    it('toggles play on the click itself, and a double-click undoes it before the fullscreen', () => {
        const calls: string[] = [];
        togglePlay.mockImplementation(() => calls.push('play'));
        toggleFullscreen.mockImplementation(() => calls.push('fullscreen'));
        surface.attachSurface(element);

        clickAs(element, 1);
        expect(calls).toEqual(['play']);

        endDoubleClick(element);
        expect(calls).toEqual(['play', 'play', 'fullscreen']);
    });

    it('a double-click has nothing to undo when its first click was refused', () => {
        canTogglePlay = false;
        surface.attachSurface(element);
        clickAs(element, 1);

        canTogglePlay = true;
        endDoubleClick(element);

        expect(togglePlay).not.toHaveBeenCalled();
        expect(toggleFullscreen).toHaveBeenCalledTimes(1);
    });

    it('a double-click started on a button that goes away leaves an older click alone', () => {
        surface.attachSurface(element);
        clickAs(element, 1);
        togglePlay.mockClear();

        document.body.dispatchEvent(
            new MouseEvent('pointerdown', { bubbles: true })
        );
        endDoubleClick(element);

        expect(togglePlay).not.toHaveBeenCalled();
        expect(toggleFullscreen).toHaveBeenCalledTimes(1);
    });

    it('a double-click on a finished film never restarts it; a lone click does, once no second one can follow', () => {
        jest.useFakeTimers();
        ended = true;
        surface.attachSurface(element);

        clickAs(element, 1);
        jest.advanceTimersByTime(499);
        endDoubleClick(element);
        jest.advanceTimersByTime(1000);
        expect(togglePlay).not.toHaveBeenCalled();
        expect(toggleFullscreen).toHaveBeenCalledTimes(1);

        clickAs(element, 1);
        jest.advanceTimersByTime(500);
        expect(togglePlay).toHaveBeenCalledTimes(1);
    });

    it('a click on a finished film is dropped when playback started otherwise, or its surface went away', () => {
        jest.useFakeTimers();
        ended = true;
        surface.attachSurface(element);
        clickAs(element, 1);
        ended = false;
        jest.advanceTimersByTime(1000);
        expect(togglePlay).not.toHaveBeenCalled();

        ended = true;
        clickAs(element, 1);
        surface.attachSurface(element);
        jest.advanceTimersByTime(1000);
        expect(togglePlay).not.toHaveBeenCalled();

        clickAs(element, 1);
        surface.dispose();
        jest.advanceTimersByTime(1000);
        expect(togglePlay).not.toHaveBeenCalled();
    });

    it('does not toggle play on a click on a button', () => {
        const button = document.createElement('button');
        element.appendChild(button);
        surface.attachSurface(element);
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(togglePlay).not.toHaveBeenCalled();
    });

    it('ignores clicks and double-clicks from the controls root', () => {
        surface.dispose();
        const controlsRoot = document.createElement('div');
        const timeLabel = document.createElement('span');
        controlsRoot.appendChild(timeLabel);
        element.appendChild(controlsRoot);
        surface = new ControlsSurface(
            {
                reveal,
                toggleFullscreen,
                closePopovers,
                togglePlay,
                canTogglePlay: () => canTogglePlay,
                isMenuOpen: () => menuOpen,
            },
            controlsRoot
        );
        surface.attachSurface(element);

        timeLabel.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(togglePlay).not.toHaveBeenCalled();

        timeLabel.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        expect(toggleFullscreen).not.toHaveBeenCalled();
    });

    it('closes an open menu on click instead of toggling play, a double-click included', () => {
        closePopovers.mockImplementation(() => (menuOpen = false));
        surface.attachSurface(element);
        clickAs(element, 1);
        togglePlay.mockClear();

        menuOpen = true;
        clickAs(element, 1);
        expect(closePopovers).toHaveBeenCalledTimes(1);

        endDoubleClick(element);
        expect(togglePlay).not.toHaveBeenCalled();
        expect(toggleFullscreen).toHaveBeenCalledTimes(1);
    });

    it('closes popovers on an outside pointer-down', () => {
        surface.attachSurface(element);
        const outside = document.createElement('div');
        document.body.appendChild(outside);
        outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        expect(closePopovers).toHaveBeenCalledTimes(1);
        outside.remove();
    });

    it('does not close popovers when the pointer-down is inside the surface', () => {
        surface.attachSurface(element);
        element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        expect(closePopovers).not.toHaveBeenCalled();
    });

    it('detaches the previous surface listeners when rebinding', () => {
        const first = document.createElement('div');
        surface.attachSurface(first);
        surface.attachSurface(element);
        first.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
        expect(reveal).not.toHaveBeenCalled();
    });

    it('forgets the click made on the previous surface when rebinding', () => {
        const first = document.createElement('div');
        surface.attachSurface(first);
        clickAs(first, 1);
        togglePlay.mockClear();

        surface.attachSurface(element);
        endDoubleClick(element);

        expect(togglePlay).not.toHaveBeenCalled();
    });

    it('stops reacting after dispose', () => {
        surface.attachSurface(element);
        surface.dispose();
        element.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
        expect(reveal).not.toHaveBeenCalled();
    });

    describe('touch', () => {
        it('does not reveal on the pointer activity a tap synthesizes', () => {
            surface.attachSurface(element);
            element.dispatchEvent(pointerTypedEvent('pointerenter', 'touch'));
            element.dispatchEvent(pointerTypedEvent('pointermove', 'touch'));
            // Chromium's own, once the finger is up: typed as a mouse.
            element.dispatchEvent(pointerTypedEvent('pointerdown', 'touch'));
            element.dispatchEvent(pointerTypedEvent('pointerenter', 'mouse'));
            expect(reveal).not.toHaveBeenCalled();
        });

        // Idea 173 (Hugo, 22 Dec 2026: « le double tap, soit à gauche, soit à
        // droite de l'écran, à avance ou au recul du 10 secondes, mais
        // n'enlève plus le mode plein écran »).
        describe('two touches on the picture', () => {
            /** A finger's touch, at `x` of a picture 300 px wide. */
            const touch = (x: number, detail = 1, target = element) => {
                for (const type of ['pointerdown', 'click']) {
                    const event = new MouseEvent(type, {
                        bubbles: true,
                        clientX: 100 + x,
                        detail,
                    });
                    Object.defineProperty(event, 'pointerType', {
                        value: 'touch',
                    });
                    target.dispatchEvent(event);
                }
                // `dblclick` is a plain MouseEvent, right after the 2nd click.
                if (detail === 2) {
                    target.dispatchEvent(
                        new MouseEvent('dblclick', { bubbles: true, detail })
                    );
                }
            };

            beforeEach(() => {
                jest.useFakeTimers();
                controlsVisible = false;
                element.getBoundingClientRect = () =>
                    ({ left: 100, width: 300 }) as DOMRect;
                surface.attachSurface(element);
            });

            it.each([
                ['right', 201, 1],
                ['left', 99, -1],
            ])(
                'on the %s: 10 s, then 10 s more each further one, the controls away',
                (_side, x, way) => {
                    touch(x);
                    jest.advanceTimersByTime(299);
                    touch(x, 2);
                    jest.advanceTimersByTime(700);
                    touch(x, 3);
                    expect(jump.mock.calls).toEqual([
                        [10 * way, 10 * way],
                        [10 * way, 20 * way],
                    ]);

                    // « +20s » gone, the next touch is a first one.
                    jest.advanceTimersByTime(701);
                    expect(reveal).not.toHaveBeenCalled();
                    touch(x);
                    expect(jump).toHaveBeenCalledTimes(2);
                    jest.advanceTimersByTime(300);
                    expect(reveal).toHaveBeenCalledTimes(1);
                    expect(toggleFullscreen).not.toHaveBeenCalled();
                    expect(togglePlay).not.toHaveBeenCalled();
                }
            );

            it('one on a side shows the controls once no second one can follow; hiding them never waits', () => {
                touch(250);
                jest.advanceTimersByTime(299);
                expect(reveal).not.toHaveBeenCalled();
                jest.advanceTimersByTime(1);
                expect(reveal).toHaveBeenCalledTimes(1);

                jest.advanceTimersByTime(1000);
                controlsVisible = true;
                touch(250);
                expect(hideControls).toHaveBeenCalledTimes(1);
                expect(jump).not.toHaveBeenCalled();
            });

            it('one on each side, or one after a button, a menu or another place, is a first one', () => {
                const button = document.createElement('button');
                element.appendChild(button);
                touch(20);
                touch(250);
                touch(250, 1, button);
                touch(250);
                menuOpen = true;
                touch(250);
                menuOpen = false;
                touch(250);
                document.body.dispatchEvent(
                    pointerTypedEvent('pointerdown', 'touch')
                );
                touch(250);
                expect(jump).not.toHaveBeenCalled();
            });

            it('in the middle, and on a side with nothing to jump to: no wait, fullscreen at the second, never out of it', () => {
                for (const x of [150, 250]) {
                    canJump = x === 150;
                    fullscreen = false;
                    toggleFullscreen.mockClear();
                    reveal.mockClear();

                    touch(x);
                    expect(reveal).toHaveBeenCalledTimes(1);
                    touch(x, 2);
                    expect(toggleFullscreen).toHaveBeenCalledTimes(1);

                    fullscreen = true;
                    touch(x, 3);
                    touch(x, 4);
                    jest.advanceTimersByTime(1000);
                    touch(x);
                    touch(x, 2);
                    expect(toggleFullscreen).toHaveBeenCalledTimes(1);
                    jest.advanceTimersByTime(1000);
                }
                expect(jump).not.toHaveBeenCalled();
            });

            it('a touch that waits shows nothing once its player is gone', () => {
                touch(250);
                surface.dispose();
                jest.advanceTimersByTime(1000);
                expect(reveal).not.toHaveBeenCalled();
            });
        });

        // Idea 180 (« tu glisses le doigt vers la droite ou la gauche,
        // n'importe où sur l'image […] et le film y va quand tu lâches »).
        describe('one finger that slides on the picture', () => {
            /** At `x`, `y` of a picture 300 px wide. */
            const finger = (
                type: string,
                x: number,
                y = 50,
                { id = 1, by = 'touch', on = element } = {}
            ) => {
                const event = new MouseEvent(type, {
                    bubbles: true,
                    clientX: 100 + x,
                    clientY: y,
                });
                Object.defineProperties(event, {
                    pointerType: { value: by },
                    pointerId: { value: id },
                    isPrimary: { value: id === 1 },
                });
                on.dispatchEvent(event);
            };
            const across = (options = {}) => {
                finger('pointerdown', 60, 50, options);
                finger('pointermove', 120, 50, options);
                finger('pointerup', 120, 50, options);
            };

            beforeEach(() => {
                jest.useFakeTimers();
                controlsVisible = false;
                element.getBoundingClientRect = () =>
                    ({ left: 100, width: 300 }) as DOMRect;
                surface.attachSurface(element);
            });

            it('tells how far over the width it is, then where it lifts; under 16 px it still touches', () => {
                finger('pointerdown', 60);
                finger('pointermove', 75);
                expect(slide.start).not.toHaveBeenCalled();

                finger('pointermove', 90);
                finger('pointermove', 210, 200);
                finger('pointermove', 30);
                expect(slide.end).not.toHaveBeenCalled();
                finger('pointerup', 30);
                finger('pointermove', 200);

                expect(slide.start).toHaveBeenCalledTimes(1);
                expect(slide.move.mock.calls).toEqual([[0.1], [0.5], [-0.1]]);
                expect(slide.end).toHaveBeenCalledTimes(1);
                expect(slide.cancel).not.toHaveBeenCalled();
            });

            it('up or down, from a button, under an open menu, or with a mouse, nothing slides', () => {
                finger('pointerdown', 60);
                finger('pointermove', 80, 90);
                finger('pointermove', 200, 90);
                finger('pointerup', 200, 90);

                const button = document.createElement('button');
                element.appendChild(button);
                across({ on: button });
                menuOpen = true;
                across();
                menuOpen = false;
                across({ by: 'mouse' });
                expect(slide.start).not.toHaveBeenCalled();

                // Nothing to do here: not asked again at each pixel.
                slide.start.mockReturnValue(false);
                finger('pointerdown', 60);
                finger('pointermove', 120);
                finger('pointermove', 180);
                finger('pointerup', 180);
                expect(slide.start).toHaveBeenCalledTimes(1);
                for (const call of [slide.move, slide.end, slide.cancel]) {
                    expect(call).not.toHaveBeenCalled();
                }
            });

            it('a second finger, the phone that takes it, or its player gone: dropped, nothing at the end', () => {
                for (const stop of [
                    () => finger('pointerdown', 250, 50, { id: 2 }),
                    () => finger('pointercancel', 120),
                    () => surface.dispose(),
                ]) {
                    slide.cancel.mockClear();
                    finger('pointerdown', 60);
                    finger('pointermove', 120);
                    stop();
                    finger('pointermove', 200);
                    finger('pointerup', 200);
                    expect(slide.cancel).toHaveBeenCalledTimes(1);
                }
                expect(slide.move).toHaveBeenCalledTimes(3);
                expect(slide.end).not.toHaveBeenCalled();
            });

            it('is no touch: the ones around it stay single, and lifting it shows nothing, however long it slid', () => {
                finger('click', 250);
                across();
                finger('click', 250);
                expect(jump).not.toHaveBeenCalled();
                jest.advanceTimersByTime(1000);
                expect(reveal).toHaveBeenCalledTimes(1);

                finger('pointerdown', 60);
                finger('pointermove', 120);
                jest.advanceTimersByTime(3000);
                finger('pointerup', 120);
                // Chromium's own, as the page changes under the finger.
                finger('pointerenter', 120, 50, { by: 'mouse' });
                expect(reveal).toHaveBeenCalledTimes(1);
            });
        });

        it('reveals on a tap while hidden and never toggles play', () => {
            controlsVisible = false;
            surface.attachSurface(element);
            element.dispatchEvent(pointerTypedEvent('click', 'touch'));
            expect(reveal).toHaveBeenCalledTimes(1);
            expect(togglePlay).not.toHaveBeenCalled();
            expect(hideControls).not.toHaveBeenCalled();
        });

        it('hides on a viewport tap while visible instead of pausing', () => {
            surface.attachSurface(element);
            element.dispatchEvent(pointerTypedEvent('click', 'touch'));
            expect(hideControls).toHaveBeenCalledTimes(1);
            expect(reveal).not.toHaveBeenCalled();
            expect(togglePlay).not.toHaveBeenCalled();
        });

        it('dismisses an open menu on a tap instead of hiding the bar', () => {
            menuOpen = true;
            surface.attachSurface(element);
            element.dispatchEvent(pointerTypedEvent('click', 'touch'));
            expect(closePopovers).toHaveBeenCalledTimes(1);
            expect(hideControls).not.toHaveBeenCalled();
        });

        it('re-reveals on taps landing on interactive elements', () => {
            const button = document.createElement('button');
            element.appendChild(button);
            surface.attachSurface(element);
            button.dispatchEvent(pointerTypedEvent('click', 'touch'));
            expect(reveal).toHaveBeenCalledTimes(1);
            expect(togglePlay).not.toHaveBeenCalled();
        });

        describe('emulated hover', () => {
            afterEach(() => {
                delete (window as unknown as { matchMedia?: unknown })
                    .matchMedia;
            });

            const setAnyHover = (hover: boolean) => {
                Object.defineProperty(window, 'matchMedia', {
                    configurable: true,
                    value: (query: string) => ({
                        matches: query === '(any-hover: hover)' ? hover : false,
                    }),
                });
            };

            it('treats a mouse-typed pointerenter right after a touch press as emulated', () => {
                setAnyHover(true);
                document.dispatchEvent(
                    pointerTypedEvent('pointerdown', 'touch')
                );
                expect(
                    surface.isEmulatedHover(
                        pointerTypedEvent('pointerenter', 'mouse')
                    )
                ).toBe(true);
            });

            it('treats a touch-typed pointerenter as emulated', () => {
                setAnyHover(true);
                expect(
                    surface.isEmulatedHover(
                        pointerTypedEvent('pointerenter', 'touch')
                    )
                ).toBe(true);
            });

            it('treats any pointerenter as emulated without a hover-capable pointer', () => {
                setAnyHover(false);
                document.dispatchEvent(
                    pointerTypedEvent('pointerdown', 'mouse')
                );
                expect(
                    surface.isEmulatedHover(
                        pointerTypedEvent('pointerenter', 'mouse')
                    )
                ).toBe(true);
            });

            it('keeps a real mouse hover', () => {
                setAnyHover(true);
                document.dispatchEvent(
                    pointerTypedEvent('pointerdown', 'mouse')
                );
                expect(
                    surface.isEmulatedHover(
                        pointerTypedEvent('pointerenter', 'mouse')
                    )
                ).toBe(false);
            });

            it('keeps a mouse hover once the touch press is old', () => {
                jest.useFakeTimers();
                setAnyHover(true);
                document.dispatchEvent(
                    pointerTypedEvent('pointerdown', 'touch')
                );
                jest.advanceTimersByTime(1500);
                expect(
                    surface.isEmulatedHover(
                        pointerTypedEvent('pointerenter', 'mouse')
                    )
                ).toBe(false);
            });
        });

        it('attributes pointer-typeless events to a recent touch pointerdown', () => {
            document.dispatchEvent(pointerTypedEvent('pointerdown', 'touch'));
            expect(surface.wasTouchInteraction(new FocusEvent('focusin'))).toBe(
                true
            );
            expect(surface.wasTouchInteraction(undefined)).toBe(true);

            document.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            expect(surface.wasTouchInteraction(new FocusEvent('focusin'))).toBe(
                false
            );
        });

        it('trusts an explicit pointer type over the pointerdown history', () => {
            document.dispatchEvent(pointerTypedEvent('pointerdown', 'touch'));
            expect(
                surface.wasTouchInteraction(
                    pointerTypedEvent('pointerenter', 'mouse')
                )
            ).toBe(false);
            expect(
                surface.wasTouchInteraction(pointerTypedEvent('click', 'touch'))
            ).toBe(true);
        });
    });

    describe('pointer-originated focus attribution', () => {
        let button: HTMLButtonElement;
        let icon: HTMLElement;

        beforeEach(() => {
            button = document.createElement('button');
            icon = document.createElement('span');
            button.appendChild(icon);
            element.appendChild(button);
        });

        const focusOn = (target: EventTarget) => {
            const event = new FocusEvent('focusin');
            Object.defineProperty(event, 'target', { value: target });
            return event;
        };

        it('treats a press on the focused element itself as pointer focus', () => {
            button.dispatchEvent(pointerTypedEvent('pointerdown', 'pen'));
            expect(surface.wasPointerInteraction(focusOn(button))).toBe(true);
        });

        it('reports keyboard focus when no press was recorded, or when it landed outside the focused element', () => {
            expect(surface.wasPointerInteraction(focusOn(button))).toBe(false);
            element.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            expect(surface.wasPointerInteraction(focusOn(button))).toBe(false);
        });

        it('attributes focus to a recent press inside the focused element, and consumes it on that first event', () => {
            icon.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            expect(surface.wasPointerInteraction(focusOn(button))).toBe(true);
            // Shift+Tab away and Tab back within the window: keyboard focus.
            expect(surface.wasPointerInteraction(focusOn(button))).toBe(false);
        });

        it('discards the press on the first focus event even without a match', () => {
            const other = document.createElement('button');
            element.appendChild(other);
            icon.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            // The press hit an already focused control (no focus event of its
            // own); the next focus event is keyboard navigation elsewhere...
            expect(surface.wasPointerInteraction(focusOn(other))).toBe(false);
            // ...and returning to the pressed control is keyboard navigation.
            expect(surface.wasPointerInteraction(focusOn(button))).toBe(false);
        });

        it('discards the press on any key press', () => {
            icon.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            document.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })
            );
            expect(surface.wasPointerInteraction(focusOn(button))).toBe(false);
        });

        it('removes its capture-phase keydown listener on dispose', () => {
            const remove = jest.spyOn(document, 'removeEventListener');
            surface.dispose();
            expect(remove).toHaveBeenCalledWith(
                'keydown',
                expect.any(Function),
                { capture: true }
            );
            remove.mockRestore();
        });

        it('forgets a press after the attribution window', () => {
            jest.useFakeTimers();
            jest.setSystemTime(new Date('2026-01-01T00:00:00Z'));
            icon.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            jest.setSystemTime(new Date('2026-01-01T00:00:01.500Z'));
            expect(surface.wasPointerInteraction(focusOn(button))).toBe(false);
        });

        it('stops recording presses after dispose', () => {
            surface.dispose();
            icon.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            expect(surface.wasPointerInteraction(focusOn(button))).toBe(false);
        });
    });

    describe('pointer-originated click attribution', () => {
        let button: HTMLButtonElement;
        let icon: HTMLElement;

        beforeEach(() => {
            button = document.createElement('button');
            icon = document.createElement('span');
            button.appendChild(icon);
            element.appendChild(button);
        });

        /** A click as an engine dispatches it; `pointerType` only when given. */
        const clickOn = (target: EventTarget, pointerType?: string) => {
            const event = new MouseEvent('click', { bubbles: true });
            if (pointerType !== undefined) {
                Object.defineProperty(event, 'pointerType', {
                    value: pointerType,
                });
            }
            Object.defineProperty(event, 'target', { value: target });
            return event;
        };

        it('trusts a non-empty pointer type on the click', () => {
            expect(surface.wasPointerClick(clickOn(button, 'mouse'))).toBe(
                true
            );
            expect(surface.wasPointerClick(clickOn(button, 'touch'))).toBe(
                true
            );
            expect(surface.wasPointerClick(clickOn(button, 'pen'))).toBe(true);
        });

        it('reads an empty pointer type as keyboard or script activation, even after a press', () => {
            icon.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            expect(surface.wasPointerClick(clickOn(button, ''))).toBe(false);
        });

        it('reports keyboard activation for a legacy click without a press, or when it landed outside the clicked element', () => {
            expect(surface.wasPointerClick(clickOn(button))).toBe(false);
            element.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            expect(surface.wasPointerClick(clickOn(button))).toBe(false);
        });

        it('attributes a legacy click to a recent press inside the clicked element, and consumes it on that first click', () => {
            icon.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            expect(surface.wasPointerClick(clickOn(button))).toBe(true);
            expect(surface.wasPointerClick(clickOn(button))).toBe(false);
        });

        it('answers the focus and the click of one press independently', () => {
            icon.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            const focus = new FocusEvent('focusin');
            Object.defineProperty(focus, 'target', { value: button });
            expect(surface.wasPointerInteraction(focus)).toBe(true);
            expect(surface.wasPointerClick(clickOn(button))).toBe(true);
        });

        it('discards the press on any key press', () => {
            icon.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            document.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
            );
            expect(surface.wasPointerClick(clickOn(button))).toBe(false);
        });

        it('forgets a press after the attribution window', () => {
            jest.useFakeTimers();
            jest.setSystemTime(new Date('2026-01-01T00:00:00Z'));
            icon.dispatchEvent(pointerTypedEvent('pointerdown', 'mouse'));
            jest.setSystemTime(new Date('2026-01-01T00:00:01.500Z'));
            expect(surface.wasPointerClick(clickOn(button))).toBe(false);
        });
    });

    describe('pointer focus release', () => {
        let button: HTMLButtonElement;

        beforeEach(() => {
            button = document.createElement('button');
            element.appendChild(button);
        });

        it('blurs the focused control inside the root and flags its focusout', () => {
            button.focus();
            let flagged: boolean | null = null;
            element.addEventListener('focusout', () => {
                flagged = surface.wasPointerFocusRelease();
            });

            expect(surface.releasePointerFocus(element)).toBe(true);

            expect(document.activeElement).not.toBe(button);
            expect(flagged).toBe(true);
            expect(surface.wasPointerFocusRelease()).toBe(false);
        });

        it('releases a focused range slider', () => {
            const slider = document.createElement('input');
            slider.type = 'range';
            element.appendChild(slider);
            slider.focus();

            expect(surface.releasePointerFocus(element)).toBe(true);
            expect(document.activeElement).not.toBe(slider);
        });

        it('does nothing when nothing is focused, and leaves focus outside the root alone', () => {
            expect(surface.releasePointerFocus(element)).toBe(false);

            const outside = document.createElement('button');
            document.body.appendChild(outside);
            outside.focus();

            expect(surface.releasePointerFocus(element)).toBe(false);
            expect(document.activeElement).toBe(outside);
            outside.remove();
        });

        it('keeps focus in text entry', () => {
            const field = document.createElement('input');
            field.type = 'text';
            element.appendChild(field);
            field.focus();

            expect(surface.releasePointerFocus(element)).toBe(false);
            expect(document.activeElement).toBe(field);
        });
    });
});
