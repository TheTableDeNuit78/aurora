import {
    guideBlockRevealScrollLeft,
    guideNowScrollLeft,
    guideRowNeedsReveal,
    guideScrollLeftAcrossZoom,
    scrollElementTo,
} from './epg-guide-scroll.util';

function block(leftPx: number, widthPx: number) {
    return { leftPx, widthPx };
}

// C65 A (1): another span, or a resized lane, changes the zoom. « Now » stays
// where it is on screen while the lane shows it; otherwise the lane's middle
// stays in the middle.
describe('guideScrollLeftAcrossZoom', () => {
    // Seen in the exe on 20 Nov 2026 at 00:03 (`notes/ecrans-1322/
    // verif-cases.md`, « Défauts croisés »): 5 h showed 00:00 → 05:00, then
    // 1 h showed 01:20 → 02:20, without « now », kept a third into the lane.
    it('keeps « now » where it was on screen when the lane shows it', () => {
        // 1092px lane: 5 h is 218.4px/h, « now » (00:03) 10.92px in.
        const fiveHours = { zoom: 218.4, lanePx: 1092, nowPx: 10.92 };
        // 1 h is 1092px/h: 00:03 is 54.6px, kept 10.92px into the lane.
        const oneHour = { zoom: 1092, lanePx: 1092, nowPx: 54.6 };
        expect(guideScrollLeftAcrossZoom(0, fiveHours, oneHour)).toBeCloseTo(
            54.6 - 10.92,
            6
        );
        // « Now » a third into a 2 h 30 lane, after a jump: still a third in.
        expect(
            guideScrollLeftAcrossZoom(
                7280 - 364,
                { zoom: 436.8, lanePx: 1092, nowPx: 7280 },
                { zoom: 218.4, lanePx: 1092, nowPx: 3640 }
            )
        ).toBeCloseTo(3640 - 364, 6);
    });

    it('keeps the middle of the lane when « now » is not in it', () => {
        // 4000 + 600 / 2 = 4300px at 240px/h: 17:55. At 600px/h, 17:55 is
        // 10750px, the middle of the same lane after it. « Now », at 1000px,
        // is off the lane; another day has none.
        expect(
            guideScrollLeftAcrossZoom(
                4000,
                { zoom: 240, lanePx: 600, nowPx: 1000 },
                { zoom: 600, lanePx: 600, nowPx: 2500 }
            )
        ).toBe(10_450);
        expect(
            guideScrollLeftAcrossZoom(
                4000,
                { zoom: 240, lanePx: 600, nowPx: null },
                { zoom: 600, lanePx: 600, nowPx: null }
            )
        ).toBe(10_450);
    });

    it('keeps it when the lane itself is resized', () => {
        // 17:55 again, now the middle of a 900px lane at 360px/h.
        expect(
            guideScrollLeftAcrossZoom(
                4000,
                { zoom: 240, lanePx: 600 },
                { zoom: 360, lanePx: 900 }
            )
        ).toBe((4300 / 240) * 360 - 450);
    });

    // An unmeasured lane showed nothing: the time at its edge — « now » just
    // after a jump there — goes a third in, where a jump puts « now ».
    it('puts the edge of an unmeasured lane a third into the measured one', () => {
        expect(
            guideScrollLeftAcrossZoom(
                3600,
                { zoom: 240, lanePx: 0, nowPx: 3600 },
                { zoom: 360, lanePx: 900, nowPx: 5400 }
            )
        ).toBe(5400 - 300);
    });

    it('never scrolls before the start of the day', () => {
        expect(
            guideScrollLeftAcrossZoom(
                0,
                { zoom: 600, lanePx: 600 },
                { zoom: 120, lanePx: 600 }
            )
        ).toBe(0);
    });
});

describe('guideNowScrollLeft', () => {
    it('puts the now-line a third into the visible lane', () => {
        // 1100 - 200 = 900 visible, a third of it is 300.
        expect(guideNowScrollLeft(1100, 900, 200)).toBe(600);
    });

    it('never scrolls before the start of the track', () => {
        expect(guideNowScrollLeft(1000, 100, 200)).toBe(0);
    });

    it('survives a viewport narrower than the channel column', () => {
        expect(guideNowScrollLeft(100, 500, 200)).toBe(500);
    });
});

describe('guideRowNeedsReveal', () => {
    it('is false for a row fully inside the viewport', () => {
        expect(guideRowNeedsReveal(3, 60, 100, 400)).toBe(false);
    });

    it('is true for a row above the viewport', () => {
        expect(guideRowNeedsReveal(1, 60, 100, 400)).toBe(true);
    });

    it('is true for a row only partly below the bottom edge', () => {
        // Row 8 spans 480–540, the viewport ends at 100 + 400 = 500.
        expect(guideRowNeedsReveal(8, 60, 100, 400)).toBe(true);
        // Row 7 spans 420–480 and still fits.
        expect(guideRowNeedsReveal(7, 60, 100, 400)).toBe(false);
    });

    it('treats a row flush with either edge as visible', () => {
        expect(guideRowNeedsReveal(2, 50, 100, 400)).toBe(false);
        expect(guideRowNeedsReveal(9, 50, 100, 400)).toBe(false);
    });
});

describe('guideBlockRevealScrollLeft', () => {
    it('returns null while the block is fully visible', () => {
        expect(guideBlockRevealScrollLeft(block(300, 100), 200, 800, 200)).toBe(
            null
        );
    });

    it('scrolls back with padding for a block left of the lane', () => {
        expect(guideBlockRevealScrollLeft(block(300, 100), 500, 800, 200)).toBe(
            260
        );
    });

    // 5-GUIDE-FLECHE-DROITE-MINUIT-F2: → on a film begun before the lane slid
    // back to its start, and now left the screen.
    it('stays on now for the programme on air begun before the lane', () => {
        const film = (nowFillPercent: number) =>
            guideBlockRevealScrollLeft(
                { ...block(300, 1000), nowFillPercent },
                500,
                800,
                200
            );
        // The lane shows 500..1100, the film 300..1300; now at 700.
        expect(film(40)).toBe(null);
        // Now before the lane, or past its end: its start, as for any other.
        expect(film(10)).toBe(260);
        expect(film(90)).toBe(260);
    });

    it('scrolls forward for a block that overflows the right edge', () => {
        // Visible lane is 600 wide, so 100..900 ends past 0 + 600.
        expect(guideBlockRevealScrollLeft(block(100, 800), 0, 800, 200)).toBe(
            60
        );
    });

    it('clamps the target to the start of the track', () => {
        expect(guideBlockRevealScrollLeft(block(10, 50), 200, 800, 200)).toBe(
            0
        );
    });
});

describe('scrollElementTo', () => {
    it('uses scrollTo when the element implements it', () => {
        const scrollTo = jest.fn();
        const element = { scrollTo, scrollLeft: 0 } as unknown as HTMLElement;
        scrollElementTo(element, { left: 120 }, true);
        expect(scrollTo).toHaveBeenCalledWith({
            left: 120,
            behavior: 'smooth',
        });
        scrollElementTo(element, { left: 10 }, false);
        expect(scrollTo).toHaveBeenLastCalledWith({
            left: 10,
            behavior: 'auto',
        });
    });

    it('scrolls both axes in a single call so neither animation cancels the other', () => {
        const scrollTo = jest.fn();
        const element = { scrollTo } as unknown as HTMLElement;
        scrollElementTo(element, { left: 640, top: 180 }, true);
        expect(scrollTo).toHaveBeenCalledTimes(1);
        expect(scrollTo).toHaveBeenCalledWith({
            left: 640,
            top: 180,
            behavior: 'smooth',
        });
    });

    it('falls back to assigning the offsets (jsdom has no scrollTo)', () => {
        const element = {
            scrollLeft: 0,
            scrollTop: 5,
        } as unknown as HTMLElement;
        scrollElementTo(element, { left: 42 }, true);
        expect(element.scrollLeft).toBe(42);
        expect(element.scrollTop).toBe(5);
        scrollElementTo(element, { left: 7, top: 90 }, false);
        expect(element.scrollLeft).toBe(7);
        expect(element.scrollTop).toBe(90);
    });
});
