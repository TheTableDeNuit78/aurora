import {
    relayLength,
    relaySeekTarget,
    relayTimeline,
} from './html-video-audio-relay-element';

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

describe('relaySeekTarget', () => {
    it('keeps a jump within the film, 1 s before its end at most', () => {
        expect(relaySeekTarget(120, 5400)).toBe(120);
        expect(relaySeekTarget(6000, 5400)).toBe(5399);
        expect(relaySeekTarget(-8, 5400)).toBe(0);
    });

    it.each([0, 0.5, 1])(
        'caps nothing for a length of %p s: unknown, not a film of one second',
        (length) => {
            expect(relaySeekTarget(30, length)).toBe(30);
            expect(relaySeekTarget(-3, length)).toBe(0);
        }
    );
});

describe('relayTimeline', () => {
    it("says where the relay's 0 is, a copy of it; nothing when not relaying", () => {
        const active = {
            offsetSeconds: 600,
            durationSeconds: 5400,
            token: 't',
        };
        const timeline = relayTimeline(active);
        expect(timeline).toStrictEqual({
            offsetSeconds: 600,
            durationSeconds: 5400,
        });
        expect(timeline).not.toBe(active);
        expect(relayTimeline(null)).toBeNull();
    });
});
