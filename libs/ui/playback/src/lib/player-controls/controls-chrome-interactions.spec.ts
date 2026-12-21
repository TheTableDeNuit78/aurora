import { ControlsChromeInteractions } from './controls-chrome-interactions';
import { ControlsSurface } from './controls-surface';
import {
    ControlsVisibility,
    HIDE_CONTROLS_DELAY_MS,
} from './controls-visibility';

/**
 * 3R-BARRE-COINCEE-SOUS-LA-SOURIS (3 Dec 2026): in the app, the settings
 * sheet closed by its ✕ brought the top corner back right under the resting
 * pointer; the corner's enter held the controls on screen until the pointer
 * moved. A region the page brings under a resting pointer must not hold
 * them; a pointer that moves still does.
 */
describe('ControlsChromeInteractions — a pointer at rest', () => {
    let chrome: ControlsChromeInteractions;
    let visibility: ControlsVisibility;
    let surface: ControlsSurface;
    let panel: HTMLElement;
    let corner: HTMLElement;

    const region = (name: string): HTMLElement => {
        const element = document.createElement('div');
        element.dataset['region'] = name;
        element.addEventListener('pointerenter', (event) =>
            chrome.onPointerEnter(event)
        );
        element.addEventListener('pointermove', (event) =>
            chrome.onPointerMove(event)
        );
        element.addEventListener('pointerleave', () => chrome.onPointerLeave());
        document.body.appendChild(element);
        return element;
    };
    const at = (type: string, x: number, y: number) =>
        new MouseEvent(type, { clientX: x, clientY: y });

    /** The pointer moves onto the sheet's ✕ and the ✕ removes the sheet. */
    const closeTheSheetUnderThePointer = () => {
        panel.dispatchEvent(at('pointerenter', 300, 40));
        panel.dispatchEvent(at('pointermove', 300, 40));
        expect(chrome.engaged).toBe(true);
        panel.remove();
        expect(chrome.engaged).toBe(false);
    };
    const controlsAfterTheDelay = () => {
        jest.advanceTimersByTime(HIDE_CONTROLS_DELAY_MS + 100);
        return visibility.visible();
    };

    beforeEach(() => {
        jest.useFakeTimers();
        visibility = new ControlsVisibility(() => !chrome.engaged);
        surface = new ControlsSurface({
            reveal: () => visibility.reveal(),
            toggleFullscreen: () => undefined,
            closePopovers: () => undefined,
        });
        chrome = new ControlsChromeInteractions({
            surface,
            visibility,
            reveal: (options) => visibility.reveal(options),
        });
        panel = region('panel');
        corner = region('corner');
    });

    afterEach(() => {
        surface.dispose();
        visibility.dispose();
        document.body.innerHTML = '';
        jest.useRealTimers();
    });

    it('lets the controls hide when the page brings a region under the resting pointer', () => {
        closeTheSheetUnderThePointer();
        corner.dispatchEvent(at('pointerenter', 300, 40));
        // Chromium may report a move on the same point with the new hover.
        corner.dispatchEvent(at('pointermove', 300, 40));

        expect(chrome.engaged).toBe(false);
        expect(chrome.hovered()).toBe(false);
        expect(controlsAfterTheDelay()).toBe(false);
    });

    it('holds them again as soon as the pointer moves off its resting point', () => {
        closeTheSheetUnderThePointer();
        corner.dispatchEvent(at('pointerenter', 300, 40));
        expect(controlsAfterTheDelay()).toBe(false);

        corner.dispatchEvent(at('pointermove', 301, 40));

        expect(chrome.engaged).toBe(true);
        expect(visibility.visible()).toBe(true);
        expect(controlsAfterTheDelay()).toBe(true);
    });

    it('holds them when the pointer itself moved onto a region after the sheet went', () => {
        closeTheSheetUnderThePointer();
        corner.dispatchEvent(at('pointerenter', 520, 60));

        expect(chrome.engaged).toBe(true);
        expect(controlsAfterTheDelay()).toBe(true);
    });

    it('forgets the resting point once the pointer leaves', () => {
        closeTheSheetUnderThePointer();
        corner.dispatchEvent(at('pointerenter', 300, 40));
        corner.dispatchEvent(at('pointerleave', 300, 40));
        corner.dispatchEvent(at('pointerenter', 300, 40));

        expect(chrome.engaged).toBe(true);
    });

    it('keeps the hover of a pointer resting on a region that stays', () => {
        corner.dispatchEvent(at('pointerenter', 300, 40));
        corner.dispatchEvent(at('pointermove', 300, 40));

        expect(chrome.engaged).toBe(true);
        expect(controlsAfterTheDelay()).toBe(true);
    });

    it('keeps the old rule for events without a place', () => {
        panel.dispatchEvent(new Event('pointerenter'));
        panel.remove();
        corner.dispatchEvent(new Event('pointerenter'));

        expect(chrome.engaged).toBe(true);
    });
});
