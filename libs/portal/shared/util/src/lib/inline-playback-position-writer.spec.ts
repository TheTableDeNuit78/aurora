import { signal } from '@angular/core';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { createInlinePlaybackPositionWriter } from './inline-playback-position-writer';

function playbackWithInfo(): ResolvedPortalPlayback {
    return {
        streamUrl: 'http://example.com/movie.mkv',
        title: 'Dune',
        contentInfo: {
            playlistId: 'playlist-1',
            contentXtreamId: 42,
            contentType: 'vod',
        },
    };
}

function setup(initial: ResolvedPortalPlayback | null = playbackWithInfo()) {
    const playback = signal<ResolvedPortalPlayback | null>(initial);
    const save = jest.fn();
    const onSaved = jest.fn();
    const writer = createInlinePlaybackPositionWriter({
        playback,
        save,
        onSaved,
    });
    return { playback, save, onSaved, writer };
}

describe('createInlinePlaybackPositionWriter', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it('writes the first update immediately', () => {
        const { writer, save, onSaved } = setup();

        writer.handleTimeUpdate({ currentTime: 12.7, duration: 100.2 });

        expect(save).toHaveBeenCalledWith('playlist-1', {
            playlistId: 'playlist-1',
            contentXtreamId: 42,
            contentType: 'vod',
            positionSeconds: 12,
            durationSeconds: 100,
        });
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('throttles subsequent updates to one per 15s', () => {
        jest.useFakeTimers();
        const { writer, save } = setup();

        writer.handleTimeUpdate({ currentTime: 1, duration: 100 });
        expect(save).toHaveBeenCalledTimes(1);

        // The player fires ~4x/second; none of these may reach storage.
        jest.advanceTimersByTime(5000);
        writer.handleTimeUpdate({ currentTime: 6, duration: 100 });
        jest.advanceTimersByTime(5000);
        writer.handleTimeUpdate({ currentTime: 11, duration: 100 });
        expect(save).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(6000);
        writer.handleTimeUpdate({ currentTime: 17, duration: 100 });
        expect(save).toHaveBeenCalledTimes(2);
    });

    it('reset makes the next update write immediately', () => {
        jest.useFakeTimers();
        const { writer, save } = setup();

        writer.handleTimeUpdate({ currentTime: 1, duration: 100 });
        jest.advanceTimersByTime(1000);
        writer.handleTimeUpdate({ currentTime: 2, duration: 100 });
        expect(save).toHaveBeenCalledTimes(1);

        writer.reset();
        writer.handleTimeUpdate({ currentTime: 3, duration: 100 });
        expect(save).toHaveBeenCalledTimes(2);
    });

    it('writes nothing without a playback', () => {
        const { writer, save } = setup(null);

        writer.handleTimeUpdate({ currentTime: 5, duration: 100 });

        expect(save).not.toHaveBeenCalled();
    });

    it('writes nothing without contentInfo — there is no key to store under', () => {
        const { writer, save } = setup({
            streamUrl: 'http://example.com/movie.mkv',
            title: 'Dune',
        });

        writer.handleTimeUpdate({ currentTime: 5, duration: 100 });

        expect(save).not.toHaveBeenCalled();
    });

    it('floors fractional times', () => {
        const { writer, save } = setup();

        writer.handleTimeUpdate({ currentTime: 9.99, duration: 42.99 });

        expect(save.mock.calls[0][1]).toEqual(
            expect.objectContaining({
                positionSeconds: 9,
                durationSeconds: 42,
            })
        );
    });

    describe('resume latch', () => {
        function resuming(startTime: number): ResolvedPortalPlayback {
            return { ...playbackWithInfo(), startTime };
        }

        it('drops updates emitted before the engine reaches startTime', () => {
            // A resuming engine ticks at ~0 while it is still seeking. Writing
            // one of those overwrites the very position being resumed from.
            const { writer, save } = setup(resuming(2538));

            expect(
                writer.handleTimeUpdate({ currentTime: 12, duration: 7744 })
            ).toBe(false);
            expect(save).not.toHaveBeenCalled();
        });

        it('releases once, so a later seek backwards is still saved', () => {
            jest.useFakeTimers();
            const { writer, save } = setup(resuming(2538));

            writer.handleTimeUpdate({ currentTime: 12, duration: 7744 });
            // Reaching the resume point latches the guard open for good.
            writer.handleTimeUpdate({ currentTime: 2540, duration: 7744 });

            jest.advanceTimersByTime(16000);
            expect(
                writer.handleTimeUpdate({ currentTime: 30, duration: 7744 })
            ).toBe(true);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 30 })
            );
        });

        it('gives up on a resume point the source cannot reach', () => {
            // Two hours carried into a 90-minute cut: the engine can never
            // report that time, so latching on it would suppress every save
            // for the whole session.
            const { writer, save } = setup(resuming(7200));

            expect(
                writer.handleTimeUpdate({ currentTime: 12, duration: 5400 })
            ).toBe(true);
            expect(save).toHaveBeenCalled();
        });

        it('keeps the latch closed across an update with no contentInfo', () => {
            const { writer, playback } = setup(resuming(2538));

            writer.handleTimeUpdate({ currentTime: 12, duration: 7744 });
            playback.set({ streamUrl: 'http://example.com/x.mkv', title: 'X' });

            // Reporting `true` here would tell multi-source that a timecode of
            // ~0 can be carried to the next source.
            expect(
                writer.handleTimeUpdate({ currentTime: 13, duration: 7744 })
            ).toBe(false);
        });

        it('is cleared by reset, so a new resume waits again', () => {
            const { writer, playback } = setup();

            writer.handleTimeUpdate({ currentTime: 40, duration: 7744 });
            playback.set(resuming(2538));
            writer.reset();

            expect(
                writer.handleTimeUpdate({ currentTime: 12, duration: 7744 })
            ).toBe(false);
        });
    });

    // Hugo, 18 nov. 2026 : skipping to a time then closing the player at once
    // left Home on the old position — the throttle had not written it yet.
    describe('flush', () => {
        it('writes the position a throttled update left unsaved', () => {
            jest.useFakeTimers();
            const { writer, save, onSaved } = setup();

            writer.handleTimeUpdate({ currentTime: 100, duration: 7744 });
            jest.advanceTimersByTime(1000);
            writer.handleTimeUpdate({ currentTime: 101, duration: 7744 });
            expect(save).toHaveBeenCalledTimes(1);

            writer.flush();

            expect(save).toHaveBeenCalledTimes(2);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 101 })
            );
            expect(onSaved).toHaveBeenCalledTimes(2);
        });

        it('writes nothing when the last update was already saved, nor twice', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            writer.handleTimeUpdate({ currentTime: 100, duration: 7744 });
            writer.flush();
            expect(save).toHaveBeenCalledTimes(1);

            jest.advanceTimersByTime(1000);
            writer.handleTimeUpdate({ currentTime: 101, duration: 7744 });
            writer.flush();
            writer.flush();
            expect(save).toHaveBeenCalledTimes(2);
        });

        it('keeps the key it was seen with once the player is cleared', () => {
            // Xtream clears the playback before resetting the writer.
            jest.useFakeTimers();
            const { writer, save, playback } = setup();

            writer.handleTimeUpdate({ currentTime: 100, duration: 7744 });
            jest.advanceTimersByTime(1000);
            writer.handleTimeUpdate({ currentTime: 101, duration: 7744 });
            playback.set(null);
            writer.flush();

            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({
                    contentXtreamId: 42,
                    positionSeconds: 101,
                })
            );
        });

        it('writes nothing while a resume is still on its way', () => {
            const { writer, save } = setup({
                ...playbackWithInfo(),
                startTime: 2538,
            });

            writer.handleTimeUpdate({ currentTime: 12, duration: 7744 });
            writer.flush();

            expect(save).not.toHaveBeenCalled();
        });

        it('has nothing left to write after reset', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            writer.handleTimeUpdate({ currentTime: 100, duration: 7744 });
            jest.advanceTimersByTime(1000);
            writer.handleTimeUpdate({ currentTime: 101, duration: 7744 });
            writer.reset();
            writer.flush();

            expect(save).toHaveBeenCalledTimes(1);
        });
    });

    describe('seek', () => {
        it('writes a jump forward at once instead of waiting out the 15s', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            writer.handleTimeUpdate({ currentTime: 100, duration: 7744 });
            jest.advanceTimersByTime(2000);
            writer.handleTimeUpdate({ currentTime: 102, duration: 7744 });
            expect(save).toHaveBeenCalledTimes(1);

            jest.advanceTimersByTime(250);
            writer.handleTimeUpdate({ currentTime: 4800, duration: 7744 });

            expect(save).toHaveBeenCalledTimes(2);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 4800 })
            );
        });

        it('writes a jump backwards at once too', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            writer.handleTimeUpdate({ currentTime: 4800, duration: 7744 });
            jest.advanceTimersByTime(2000);
            writer.handleTimeUpdate({ currentTime: 4802, duration: 7744 });
            jest.advanceTimersByTime(250);
            writer.handleTimeUpdate({ currentTime: 60, duration: 7744 });

            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 60 })
            );
        });

        it('holds a burst of seeks to one write a second, the last kept for flush', () => {
            // Holding an arrow key must not hammer SQLite either.
            jest.useFakeTimers();
            const { writer, save } = setup();

            writer.handleTimeUpdate({ currentTime: 100, duration: 7744 });
            jest.advanceTimersByTime(1000);
            writer.handleTimeUpdate({ currentTime: 101, duration: 7744 });
            jest.advanceTimersByTime(250);
            writer.handleTimeUpdate({ currentTime: 900, duration: 7744 });
            expect(save).toHaveBeenCalledTimes(2);

            jest.advanceTimersByTime(250);
            writer.handleTimeUpdate({ currentTime: 1700, duration: 7744 });
            jest.advanceTimersByTime(250);
            writer.handleTimeUpdate({ currentTime: 2500, duration: 7744 });
            expect(save).toHaveBeenCalledTimes(2);

            writer.flush();
            expect(save).toHaveBeenCalledTimes(3);
            expect(save).toHaveBeenLastCalledWith(
                'playlist-1',
                expect.objectContaining({ positionSeconds: 2500 })
            );
        });

        it('does not take steady playback for a jump', () => {
            jest.useFakeTimers();
            const { writer, save } = setup();

            for (let t = 0; t < 40; t++) {
                writer.handleTimeUpdate({
                    currentTime: 100 + t * 0.25,
                    duration: 7744,
                });
                jest.advanceTimersByTime(250);
            }

            expect(save).toHaveBeenCalledTimes(1);
        });
    });
});
