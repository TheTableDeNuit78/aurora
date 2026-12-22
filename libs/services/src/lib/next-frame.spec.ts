import { waitForNextFrame } from './next-frame';

describe('waitForNextFrame', () => {
    let frames: FrameRequestCallback[];
    let done: jest.Mock;

    beforeEach(() => {
        jest.useFakeTimers();
        frames = [];
        done = jest.fn();
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
            (frame) => frames.push(frame)
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('waits for the frame, and leaves no timer behind', async () => {
        void waitForNextFrame().then(done);
        await jest.advanceTimersByTimeAsync(50);
        expect(done).not.toHaveBeenCalled();

        frames[0](50);
        await jest.advanceTimersByTimeAsync(0);
        expect(done).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('goes on after 100 ms when a covered window draws no frame', async () => {
        void waitForNextFrame().then(done);
        await jest.advanceTimersByTimeAsync(99);
        expect(done).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(1);
        expect(done).toHaveBeenCalledTimes(1);
    });
});
