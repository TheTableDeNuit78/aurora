/**
 * T3 step 3: a playing title saves its resume point every 5 s; the PC's
 * server mirror takes the first at once, then one pass per 30 s at most —
 * and the last point always goes.
 */
describe('pcPositionSaved', () => {
    let signal: typeof import('./hosted-mirror-signal');
    let passes: number[];

    beforeEach(() => {
        jest.useFakeTimers({ now: 1_000_000 });
        jest.isolateModules(() => {
            signal = jest.requireActual('./hosted-mirror-signal');
        });
        passes = [];
        signal.onPcAccountsChanged(() => passes.push(Date.now() - 1_000_000));
    });

    afterEach(() => jest.useRealTimers());

    it('takes the first point at once, then gathers a film’s points into one pass per 30 s', () => {
        signal.pcPositionSaved();
        jest.advanceTimersByTime(0);
        expect(passes).toEqual([0]);

        // A player's 5 s points during the next 30 s: a single pass, at 30 s.
        for (let at = 5_000; at <= 25_000; at += 5_000) {
            jest.advanceTimersByTime(5_000);
            signal.pcPositionSaved();
        }
        jest.advanceTimersByTime(4_999);
        expect(passes).toEqual([0]);
        jest.advanceTimersByTime(1);
        expect(passes).toEqual([0, 30_000]);
    });

    it('lets the last point go even when it came right after a pass', () => {
        signal.pcPositionSaved();
        jest.advanceTimersByTime(0);
        jest.advanceTimersByTime(1_000);
        // The player stops: its last point, 1 s after the pass.
        signal.pcPositionSaved();
        jest.advanceTimersByTime(28_999);
        expect(passes).toEqual([0]);
        jest.advanceTimersByTime(1);
        expect(passes).toEqual([0, 30_000]);
        // Quiet afterwards: nothing more.
        jest.advanceTimersByTime(120_000);
        expect(passes).toEqual([0, 30_000]);
    });

    it('goes at once again after a quiet time', () => {
        signal.pcPositionSaved();
        jest.advanceTimersByTime(0);
        jest.advanceTimersByTime(45_000);
        signal.pcPositionSaved();
        jest.advanceTimersByTime(0);
        expect(passes).toEqual([0, 45_000]);
    });

    it('keeps a favourite, a view or a removal at once', () => {
        signal.pcPositionSaved();
        jest.advanceTimersByTime(0);
        signal.pcActivityChanged();
        expect(passes).toEqual([0, 0]);
    });
});
