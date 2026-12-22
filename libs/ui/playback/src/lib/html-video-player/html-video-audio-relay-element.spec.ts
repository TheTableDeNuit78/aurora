import { relayLength } from './html-video-audio-relay-element';

/**
 * 3R-REPRISE-BANDEAU-ABSENT: the relay's length is the first finite one
 * above 0 of the element's, its probe's, then the one measured at a
 * viewing before (the saved position's); 0 when none is.
 */
describe('relayLength', () => {
    it("takes the element's length first, then the probe's, then the known one", () => {
        expect(relayLength(5400, 2712, 10690)).toBe(5400);
        expect(relayLength(0, 2712, 10690)).toBe(2712);
        expect(relayLength(0, undefined, 10690)).toBe(10690);
        expect(relayLength(0, null, 10690)).toBe(10690);
        expect(relayLength(0, undefined, null)).toBe(0);
        expect(relayLength(0, undefined, undefined)).toBe(0);
    });

    it.each([Number.POSITIVE_INFINITY, Number.NaN, 0, -5])(
        'ignores a length that is not a finite number of seconds above 0 (%p)',
        (bad) => {
            expect(relayLength(0, undefined, bad)).toBe(0);
            expect(relayLength(0, bad, 10690)).toBe(10690);
            expect(relayLength(bad, 2712, 10690)).toBe(2712);
            expect(relayLength(bad, undefined, 10690)).toBe(10690);
            expect(relayLength(bad, undefined, undefined)).toBe(0);
        }
    );
});
