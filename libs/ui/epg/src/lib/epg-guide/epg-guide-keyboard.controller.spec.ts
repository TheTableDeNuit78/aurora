import {
    EpgGuideKeyboardController,
    EpgGuideKeyboardHost,
} from './epg-guide-keyboard.controller';

function key(
    keyName: string,
    init: Partial<KeyboardEventInit> & { target?: EventTarget } = {}
): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: keyName, ...init });
    if (init.target) {
        Object.defineProperty(event, 'target', { value: init.target });
    }
    return event;
}

describe('EpgGuideKeyboardController', () => {
    let host: jest.Mocked<EpgGuideKeyboardHost>;
    let controller: EpgGuideKeyboardController;

    beforeEach(() => {
        host = {
            rowCount: jest.fn(() => 5),
            blockCount: jest.fn((_row: number) => 3),
            activeRow: jest.fn(() => 2),
            entryBlock: jest.fn((_row: number) => 0),
            isBlocked: jest.fn(() => false),
            isOwnedTarget: jest.fn((_target: EventTarget | null) => true),
            play: jest.fn(),
            details: jest.fn(),
            revealFocus: jest.fn(),
            jumpNow: jest.fn(),
            stepDay: jest.fn(),
            close: jest.fn(),
        };
        controller = new EpgGuideKeyboardController(host);
    });

    it('starts row focus from the active channel and clamps at the ends', () => {
        expect(controller.handle(key('ArrowDown'))).toBe(true);
        expect(controller.focus()).toEqual({ row: 3, block: null });
        controller.handle(key('ArrowDown'));
        controller.handle(key('ArrowDown'));
        controller.handle(key('ArrowDown'));
        expect(controller.focus()).toEqual({ row: 4, block: null });
        host.activeRow.mockReturnValue(-1);
        controller.focus.set(null);
        controller.handle(key('ArrowUp'));
        expect(controller.focus()).toEqual({ row: 4, block: null });
    });

    it('moves block focus inside the focused row', () => {
        controller.handle(key('ArrowRight'));
        expect(controller.focus()).toEqual({ row: 2, block: 0 });
        controller.handle(key('ArrowRight'));
        controller.handle(key('ArrowRight'));
        controller.handle(key('ArrowRight'));
        expect(controller.focus()).toEqual({ row: 2, block: 2 });
        controller.handle(key('ArrowLeft'));
        expect(controller.focus()).toEqual({ row: 2, block: 1 });
        controller.handle(key('ArrowDown'));
        expect(controller.focus()).toEqual({ row: 3, block: null });

        // Entered where the guide says (what is on screen), by either arrow,
        // then one programme at a time.
        host.entryBlock.mockReturnValue(1);
        controller.handle(key('ArrowRight'));
        expect(host.entryBlock).toHaveBeenLastCalledWith(3);
        expect(controller.focus()).toEqual({ row: 3, block: 1 });
        controller.handle(key('ArrowRight'));
        expect(controller.focus()).toEqual({ row: 3, block: 2 });
        controller.handle(key('ArrowDown'));
        controller.handle(key('ArrowLeft'));
        expect(controller.focus()).toEqual({ row: 4, block: 1 });
        // No programme at all: the row keeps the focus.
        host.blockCount.mockReturnValue(0);
        host.entryBlock.mockReturnValue(-1);
        controller.focus.set({ row: 4, block: null });
        controller.handle(key('ArrowRight'));
        expect(controller.focus()).toEqual({ row: 4, block: null });
    });

    it('plays the focused (or active) row on Enter and opens details with I', () => {
        controller.handle(key('Enter'));
        expect(host.play).toHaveBeenCalledWith(2);
        controller.handle(key('ArrowDown'));
        controller.handle(key('ArrowRight'));
        controller.handle(key('i'));
        expect(host.details).toHaveBeenCalledWith(3, 0);
        controller.handle(key('Enter'));
        expect(host.play).toHaveBeenLastCalledWith(3);
    });

    it('reveals the focus only for the keys that move it', () => {
        controller.handle(key('ArrowDown'));
        controller.handle(key('ArrowRight'));
        expect(host.revealFocus).toHaveBeenCalledTimes(2);

        host.revealFocus.mockClear();
        controller.handle(key('n'));
        controller.handle(key('PageDown'));
        controller.handle(key('Enter'));
        expect(host.revealFocus).not.toHaveBeenCalled();
    });

    it('moves the focus to the playing row on N, where the jump scrolls', () => {
        controller.focus.set({ row: 4, block: 1 });
        controller.handle(key('n'));
        expect(controller.focus()).toEqual({ row: 2, block: null });
        expect(host.jumpNow).toHaveBeenCalledTimes(1);

        // Nothing playing: the jump stays on the focused row, and so does
        // the focus, but not on its programme, left at another hour.
        host.activeRow.mockReturnValue(-1);
        controller.focus.set({ row: 4, block: 1 });
        controller.handle(key('n'));
        expect(controller.focus()).toEqual({ row: 4, block: null });
        controller.focus.set(null);
        controller.handle(key('n'));
        expect(controller.focus()).toBeNull();
    });

    it('maps N, PageUp/PageDown and Escape', () => {
        controller.handle(key('n'));
        expect(host.jumpNow).toHaveBeenCalled();
        controller.handle(key('PageUp'));
        expect(host.stepDay).toHaveBeenCalledWith('prev');
        controller.handle(key('PageDown'));
        expect(host.stepDay).toHaveBeenCalledWith('next');
        expect(controller.handle(key('Escape'))).toBe(true);
        expect(host.close).toHaveBeenCalled();
    });

    // C65 A (4): a programme's sheet beside the image is not modal, so the
    // guide keeps its keys while it is open; Escape closes it first.
    it('closes the open sheet on Escape before the guide, and the guide once none is open', () => {
        const dismiss = jest.fn(() => true);
        host.dismiss = dismiss;
        expect(controller.handle(key('Escape'))).toBe(true);
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(host.close).not.toHaveBeenCalled();
        // The other keys still move through the grid while it is open.
        expect(controller.handle(key('ArrowDown'))).toBe(true);
        dismiss.mockReturnValue(false);
        expect(controller.handle(key('Escape'))).toBe(true);
        expect(host.close).toHaveBeenCalledTimes(1);
    });

    it('ignores typing, modifier chords, blocked state and unknown keys', () => {
        const input = document.createElement('input');
        expect(controller.handle(key('ArrowDown', { target: input }))).toBe(
            false
        );
        expect(controller.handle(key('ArrowDown', { ctrlKey: true }))).toBe(
            false
        );
        host.isBlocked.mockReturnValue(true);
        expect(controller.handle(key('Escape'))).toBe(false);
        host.isBlocked.mockReturnValue(false);
        expect(controller.handle(key('x'))).toBe(false);
        expect(host.close).not.toHaveBeenCalled();
    });

    it('ignores keys aimed at a control the guide does not own', () => {
        const button = document.createElement('button');
        expect(controller.handle(key('Enter', { target: button }))).toBe(false);
        expect(host.play).not.toHaveBeenCalled();

        const icon = document.createElement('mat-icon');
        button.appendChild(icon);
        expect(controller.handle(key('Enter', { target: icon }))).toBe(false);
        expect(host.play).not.toHaveBeenCalled();
    });

    it('still handles keys on its own grid surfaces', () => {
        const card = document.createElement('div');
        card.setAttribute('role', 'button');
        card.setAttribute('data-epg-guide-grid', '');
        expect(controller.handle(key('Enter', { target: card }))).toBe(true);
        expect(host.play).toHaveBeenCalledWith(2);

        const label = document.createElement('span');
        card.appendChild(label);
        expect(controller.handle(key('ArrowDown', { target: label }))).toBe(
            true
        );
        expect(controller.focus()).toEqual({ row: 3, block: null });
    });

    it('only closes when the target is outside the guide', () => {
        host.isOwnedTarget.mockReturnValue(false);

        expect(controller.handle(key('ArrowDown'))).toBe(false);
        expect(controller.focus()).toBeNull();
        expect(controller.handle(key('Enter'))).toBe(false);
        expect(host.play).not.toHaveBeenCalled();
        expect(controller.handle(key('n'))).toBe(false);
        expect(host.jumpNow).not.toHaveBeenCalled();

        // Escape is the documented close key from anywhere on the page.
        expect(controller.handle(key('Escape'))).toBe(true);
        expect(host.close).toHaveBeenCalled();
    });

    // Seen in the app on 20 Nov 2026 at 00:04 (TESTS.md, Guide TV, « Échap
    // deux fois »): closing the « Affichage » menu hands the focus back to its
    // button, and the second Escape, aimed at that button, left the guide open.
    it('closes on Escape while a plain button or link has the focus', () => {
        const display = document.createElement('button');
        expect(controller.handle(key('Escape', { target: display }))).toBe(
            true
        );
        expect(host.close).toHaveBeenCalledTimes(1);

        const link = document.createElement('a');
        link.href = '#';
        expect(controller.handle(key('Escape', { target: link }))).toBe(true);
        expect(host.close).toHaveBeenCalledTimes(2);
    });

    it('leaves Escape to a field, a menu item or an option', () => {
        const item = document.createElement('button');
        item.setAttribute('role', 'menuitemcheckbox');
        const option = document.createElement('div');
        option.setAttribute('role', 'option');
        for (const target of [
            document.createElement('input'),
            document.createElement('textarea'),
            item,
            option,
        ]) {
            expect(controller.handle(key('Escape', { target }))).toBe(false);
        }
        expect(host.close).not.toHaveBeenCalled();
    });

    it('leaves the catch-up button inside a card to the button', () => {
        const card = document.createElement('div');
        card.setAttribute('role', 'button');
        card.setAttribute('data-epg-guide-grid', '');
        const watch = document.createElement('button');
        card.appendChild(watch);
        expect(controller.handle(key('Enter', { target: watch }))).toBe(false);
        expect(host.play).not.toHaveBeenCalled();
    });
});
