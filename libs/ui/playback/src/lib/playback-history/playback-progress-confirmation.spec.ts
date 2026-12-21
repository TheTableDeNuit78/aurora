import { PlaybackProgressConfirmation } from './playback-progress-confirmation';

describe('PlaybackProgressConfirmation', () => {
    let onConfirmed: jest.Mock;
    let confirmation: PlaybackProgressConfirmation;

    const play = (...positions: number[]) =>
        positions.forEach((position) => confirmation.record(position));

    beforeEach(() => {
        onConfirmed = jest.fn();
        confirmation = new PlaybackProgressConfirmation(onConfirmed);
    });

    it('confirms once the stream has advanced for two seconds', () => {
        play(0, 0.5, 1, 1.5);
        expect(onConfirmed).not.toHaveBeenCalled();

        play(2);
        expect(onConfirmed).toHaveBeenCalledTimes(1);
    });

    it('confirms whole-second position reports (embedded MPV)', () => {
        play(10, 10, 11, 11, 12);

        expect(onConfirmed).toHaveBeenCalledTimes(1);
    });

    it('confirms only once per stream', () => {
        play(0, 1, 2, 3, 4, 5);

        expect(onConfirmed).toHaveBeenCalledTimes(1);
    });

    it('does not confirm a stream that stalls at its first frames', () => {
        play(0, 0.4, 0.4, 0.4, 0.4, 0.4);

        expect(onConfirmed).not.toHaveBeenCalled();
    });

    it('does not count a seek as watched time', () => {
        // A VOD resume jumps straight to the saved position.
        play(0, 1200, 1200.5);

        expect(onConfirmed).not.toHaveBeenCalled();
    });

    it('does not count short seeks of paused media', () => {
        confirmation.record(0, false);
        confirmation.record(1, false);
        confirmation.record(2, false);
        confirmation.record(2.5, false);

        expect(onConfirmed).not.toHaveBeenCalled();
    });

    it('counts only the steps reported while playing', () => {
        confirmation.record(0, true);
        confirmation.record(1.5, true);
        // Paused, then seeked a second ahead: not watched.
        confirmation.record(2.5, false);
        confirmation.record(2.9, true);

        expect(onConfirmed).not.toHaveBeenCalled();

        confirmation.record(3.5, true);
        expect(onConfirmed).toHaveBeenCalledTimes(1);
    });

    it('does not count backwards jumps', () => {
        play(5, 4, 3, 2, 1);

        expect(onConfirmed).not.toHaveBeenCalled();
    });

    it('ignores non-finite positions', () => {
        play(0, Number.NaN, Number.POSITIVE_INFINITY, 1);

        expect(onConfirmed).not.toHaveBeenCalled();
    });

    it('starts over after reset', () => {
        play(0, 1.5);
        confirmation.reset();
        play(100, 101);

        expect(onConfirmed).not.toHaveBeenCalled();

        play(102);
        expect(onConfirmed).toHaveBeenCalledTimes(1);
    });

    it('confirms again for a new stream after reset', () => {
        play(0, 1, 2);
        confirmation.reset();
        play(0, 1, 2);

        expect(onConfirmed).toHaveBeenCalledTimes(2);
    });

    it('keeps the progress across a rebase but not the position', () => {
        play(0, 1.5);
        confirmation.rebase();
        // The new engine's clock starts elsewhere; that jump is not counted.
        play(50, 50.5);

        expect(onConfirmed).toHaveBeenCalledTimes(1);
    });

    // Hugo, 19 Nov 2026 at 14:29 (TESTS.md, the first Home case): an episode
    // watched for about two seconds, skipped far ahead and closed kept its
    // position — its detail page said where he was — but never reached the
    // history, so Home's « Reprendre » never showed it.
    describe('a film or an episode skipped ahead', () => {
        const onDemand = (position: number, playing?: boolean) =>
            confirmation.record(position, playing, true);

        it('confirms a stream that has played, then is skipped ahead', () => {
            onDemand(0, true);
            onDemand(0.5, true);
            onDemand(1, true);
            expect(onConfirmed).not.toHaveBeenCalled();

            // The engine reports the new place while it buffers there.
            onDemand(1500, false);
            expect(onConfirmed).toHaveBeenCalledTimes(1);
        });

        it('does not confirm a skip in a stream that never advanced', () => {
            onDemand(0, true);
            onDemand(0, true);
            onDemand(1500, true);
            onDemand(1500.5, true);

            expect(onConfirmed).not.toHaveBeenCalled();
        });

        it('does not count a jump back as a skip ahead', () => {
            onDemand(10, true);
            onDemand(10.5, true);
            onDemand(2, true);

            expect(onConfirmed).not.toHaveBeenCalled();
        });

        it('still needs two seconds for a channel', () => {
            play(0, 0.5, 1, 1500);

            expect(onConfirmed).not.toHaveBeenCalled();
        });
    });
});
