import {
    HEAD_GLIDE_EASING,
    HEAD_GLIDE_ID,
    HEAD_GLIDE_MS,
    HeadGlide,
} from './head-glide';

/**
 * C145 d3 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
 * ect »): what arrives after the click glides instead of jumping — each part
 * of the head from where it was seen to its new place, in 0.2 s; nothing with
 * less motion asked, nor on a resize. jsdom lays nothing out: each part says
 * its own `offsetTop`, and a fake ResizeObserver says when the head changed —
 * and a first time once the page is laid out, as the browser's does.
 */

class FakeResizeObserver {
    static last: FakeResizeObserver | null = null;
    readonly watched: Element[] = [];
    constructor(readonly changed: () => void) {
        FakeResizeObserver.last = this;
    }
    observe(element: Element): void {
        this.watched.push(element);
    }
    disconnect(): void {
        this.watched.length = 0;
    }
}

interface Part extends HTMLElement {
    top: number;
    animate: jest.Mock;
    getAnimations: jest.Mock;
}

function hero(width = 1200): HTMLElement & { width: number } {
    const element = document.createElement('section') as HTMLElement & {
        width: number;
    };
    element.width = width;
    Object.defineProperty(element, 'clientWidth', {
        get: () => element.width,
        configurable: true,
    });
    return element;
}

/** Starts the glide, and the page is laid out: the observer's first word. */
function startLaidOut(glide: HeadGlide, frame: HTMLElement): void {
    glide.start([frame]);
    FakeResizeObserver.last?.changed();
}

function part(frame: HTMLElement, top: number): Part {
    const element = document.createElement('div') as unknown as Part;
    element.top = top;
    Object.defineProperty(element, 'offsetTop', { get: () => element.top });
    Object.defineProperty(element, 'offsetParent', {
        get: () => frame,
        configurable: true,
    });
    element.animate = jest.fn(() => ({ id: HEAD_GLIDE_ID }));
    element.getAnimations = jest.fn(() => []);
    return element;
}

describe('HeadGlide (C145 d3)', () => {
    const original = (globalThis as { ResizeObserver?: unknown })
        .ResizeObserver;

    beforeEach(() => {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver =
            FakeResizeObserver;
        FakeResizeObserver.last = null;
    });

    afterEach(() => {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = original;
    });

    it('glides a part from where it was seen to its new place, in 0.2 s', () => {
        const frame = hero();
        const title = part(frame, 306);
        const glide = new HeadGlide(
            frame,
            () => [title],
            () => false
        );
        startLaidOut(glide, frame);
        expect(FakeResizeObserver.last?.watched).toEqual([frame]);
        expect(title.animate).not.toHaveBeenCalled();

        // The summary came in: the title, on the band's foot, went up.
        title.top = 145;
        FakeResizeObserver.last?.changed();

        expect(title.animate).toHaveBeenCalledTimes(1);
        expect(title.animate).toHaveBeenCalledWith(
            [
                { transform: 'translateY(161px)' },
                { transform: 'translateY(0)' },
            ],
            {
                duration: HEAD_GLIDE_MS,
                easing: HEAD_GLIDE_EASING,
                id: HEAD_GLIDE_ID,
            }
        );
        expect(HEAD_GLIDE_MS).toBe(200);
    });

    // 5-FICHE-GLISSEMENT-SANS-FORCER-F3: read while the page is being built,
    // a place lays the whole page out, then once more for the picture.
    it('reads no place while the page is being built, and glides nothing on its first layout', () => {
        const frame = hero();
        const read = jest.fn(() => 1200);
        Object.defineProperty(frame, 'clientWidth', { get: read });
        const title = part(frame, 306);
        const glide = new HeadGlide(
            frame,
            () => [title],
            () => false
        );
        glide.start([frame]);
        expect(read).not.toHaveBeenCalled();

        // The summary came before the first picture: never seen elsewhere.
        title.top = 145;
        FakeResizeObserver.last?.changed();
        expect(read).toHaveBeenCalled();
        expect(title.animate).not.toHaveBeenCalled();

        // Started again on another head: its first layout glides nothing.
        glide.start([frame]);
        title.top = 200;
        FakeResizeObserver.last?.changed();
        expect(title.animate).not.toHaveBeenCalled();
    });

    it('fades in a part that was not there before', () => {
        const frame = hero();
        const title = part(frame, 306);
        const parts: Part[] = [title];
        startLaidOut(
            new HeadGlide(
                frame,
                () => parts,
                () => false
            ),
            frame
        );

        const summary = part(frame, 260);
        parts.push(summary);
        title.top = 200;
        FakeResizeObserver.last?.changed();

        expect(summary.animate).toHaveBeenCalledWith(
            [{ opacity: 0 }, { opacity: 1 }],
            expect.objectContaining({ duration: HEAD_GLIDE_MS, delay: -16 })
        );
    });

    it('fades in a part that had no box, never flies it from the head top', () => {
        // While a sheet's player plays, « Lire » is gone and its row is
        // `:empty`, `display: none`: no box, no offsetParent, its top reads 0.
        // When the player closed, the row flew from there, 380 px down across
        // the title and the credits in 0.13 s (M3U sheet, sonde of 26 Nov
        // 2026 at 08:15). A part never seen has nowhere to glide from.
        const frame = hero();
        const title = part(frame, 306);
        const buttons = part(frame, 520);
        let shown = true;
        Object.defineProperty(buttons, 'offsetParent', {
            get: () => (shown ? frame : null),
        });
        startLaidOut(
            new HeadGlide(
                frame,
                () => [title, buttons],
                () => false
            ),
            frame
        );

        // The player opens: the row is emptied and has no box.
        shown = false;
        buttons.top = 0;
        title.top = 340;
        FakeResizeObserver.last?.changed();
        expect(buttons.animate).not.toHaveBeenCalled();

        // The player closes: the row is back, at its place.
        shown = true;
        buttons.top = 520;
        title.top = 306;
        FakeResizeObserver.last?.changed();

        expect(buttons.animate).toHaveBeenCalledTimes(1);
        expect(buttons.animate).toHaveBeenCalledWith(
            [{ opacity: 0 }, { opacity: 1 }],
            expect.objectContaining({ duration: HEAD_GLIDE_MS })
        );
        // The title, seen all along, still glides.
        expect(title.animate).toHaveBeenLastCalledWith(
            [{ transform: 'translateY(34px)' }, { transform: 'translateY(0)' }],
            expect.anything()
        );
    });

    it('leaves a part that did not move as it is', () => {
        const frame = hero();
        const buttons = part(frame, 520);
        startLaidOut(
            new HeadGlide(
                frame,
                () => [buttons],
                () => false
            ),
            frame
        );
        FakeResizeObserver.last?.changed();
        expect(buttons.animate).not.toHaveBeenCalled();
    });

    it('does nothing when the system asks for less motion: the head jumps, as before', () => {
        const frame = hero();
        const title = part(frame, 306);
        startLaidOut(
            new HeadGlide(
                frame,
                () => [title],
                () => true
            ),
            frame
        );
        title.top = 145;
        FakeResizeObserver.last?.changed();
        expect(title.animate).not.toHaveBeenCalled();
    });

    it('does nothing when the width changed: a resize, not something that arrived', () => {
        const frame = hero(1200);
        const title = part(frame, 306);
        startLaidOut(
            new HeadGlide(
                frame,
                () => [title],
                () => false
            ),
            frame
        );
        frame.width = 900;
        title.top = 280;
        FakeResizeObserver.last?.changed();
        expect(title.animate).not.toHaveBeenCalled();

        // The next change at that width glides again, from the new place.
        title.top = 240;
        FakeResizeObserver.last?.changed();
        expect(title.animate).toHaveBeenCalledWith(
            [{ transform: 'translateY(40px)' }, { transform: 'translateY(0)' }],
            expect.anything()
        );
    });

    it('starts a second glide where the first one has the part, never from its old place', () => {
        const frame = hero();
        const title = part(frame, 306);
        startLaidOut(
            new HeadGlide(
                frame,
                () => [title],
                () => false
            ),
            frame
        );
        title.top = 241;
        FakeResizeObserver.last?.changed();

        // TMDB lands while the first glide is under way, 20 px from its place.
        const cancel = jest.fn();
        title.getAnimations.mockReturnValue([
            { id: HEAD_GLIDE_ID, playState: 'running', cancel },
        ]);
        title.style.transform = 'matrix(1, 0, 0, 1, 0, 20)';
        title.top = 259;
        FakeResizeObserver.last?.changed();

        expect(cancel).toHaveBeenCalled();
        // Seen at 241 + 20 = 261, now laid out at 259.
        expect(title.animate).toHaveBeenLastCalledWith(
            [{ transform: 'translateY(2px)' }, { transform: 'translateY(0)' }],
            expect.anything()
        );
    });

    it('stops following the head once stopped', () => {
        const frame = hero();
        const title = part(frame, 306);
        const glide = new HeadGlide(
            frame,
            () => [title],
            () => false
        );
        glide.start([frame]);
        glide.stop();
        expect(FakeResizeObserver.last?.watched).toEqual([]);
    });
});
