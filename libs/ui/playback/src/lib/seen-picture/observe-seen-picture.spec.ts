import { observeSeenPicture, type SeenPicture } from './observe-seen-picture';

/** A `<video>` whose frames the test plays: `step` seconds from one to the next. */
function fakeVideo(width: number, height: number, paused = false) {
    const video = document.createElement('video');
    let size = [width, height];
    let onFrame: VideoFrameRequestCallback | null = null;
    let droppedVideoFrames = 0;
    let presentedFrames = 0;
    let mediaTime = 100;
    let isPaused = paused;
    Object.defineProperties(video, {
        videoWidth: { get: () => size[0] },
        videoHeight: { get: () => size[1] },
        paused: { get: () => isPaused },
    });
    video.requestVideoFrameCallback = (callback) => {
        onFrame = callback;
        return 1;
    };
    video.cancelVideoFrameCallback = () => (onFrame = null);
    video.getVideoPlaybackQuality = () =>
        ({ droppedVideoFrames }) as VideoPlaybackQuality;
    return {
        video,
        /** Whether a frame is still waited for: nothing runs once it is read. */
        isRead: () => onFrame !== null,
        play(steps: readonly number[], lost = 0) {
            for (const step of steps) {
                mediaTime += step;
                presentedFrames++;
                droppedVideoFrames += lost;
                const callback = onFrame;
                onFrame = null;
                callback?.(0, {
                    mediaTime,
                    presentedFrames,
                } as VideoFrameCallbackMetadata);
            }
        },
        /** Frames the page was too slow to hear of. */
        playUnheard(steps: readonly number[]) {
            for (const step of steps) {
                mediaTime += step;
                presentedFrames++;
            }
        },
        say(type: 'playing' | 'resize', newSize = size) {
            size = newSize;
            isPaused = false;
            video.dispatchEvent(new Event(type));
        },
    };
}

const steps = (count: number, step: number) =>
    Array.from({ length: count }, () => step);

describe('observeSeenPicture (idea 50)', () => {
    let stage: HTMLElement;
    let seen: SeenPicture[];
    let stop: () => void;

    const watch = (...fakes: ReturnType<typeof fakeVideo>[]) => {
        for (const { video } of fakes) stage.append(video);
        stop = observeSeenPicture(stage, (picture) => seen.push(picture));
    };

    beforeEach(() => {
        stage = document.createElement('div');
        document.body.append(stage);
        seen = [];
    });

    afterEach(() => {
        stop();
        stage.remove();
    });

    it.each([
        ['50 images', steps(60, 1 / 50), 50],
        ['25 images', steps(60, 1 / 25), 25],
        ['23.976, said 24', steps(60, 1001 / 24000), 24],
        ['59.94, said 60', steps(60, 1001 / 60000), 60],
        [
            'whole milliseconds, as a live stream carries them',
            steps(60, 0).map((_, index) => [0.033, 0.033, 0.034][index % 3]),
            30,
        ],
    ])('reads %s a second', (_name, frames, frameRate) => {
        const player = fakeVideo(1920, 1080);
        watch(player);

        player.play(frames);

        expect(seen).toEqual([{ width: 1920, height: 1080, frameRate }]);
        expect(player.isRead()).toBe(false);
    });

    it('counts the frames the page was too slow to hear of', () => {
        const player = fakeVideo(1920, 1080);
        watch(player);

        for (let turn = 0; turn < 60; turn++) {
            player.playUnheard(steps(1, 1 / 50));
            player.play(steps(1, 1 / 50));
        }

        expect(seen).toEqual([{ width: 1920, height: 1080, frameRate: 50 }]);
    });

    it('starts again after a jump of the stream', () => {
        const player = fakeVideo(1280, 720);
        watch(player);

        // Counted in, each jump would make 24 frames of 50 a second last as
        // long as 24 of 25 a second.
        const cut = [...steps(23, 1 / 50), 0.5];
        player.play([...cut, ...cut, ...cut, ...cut, -3]);
        expect(seen).toEqual([]);
        player.play(steps(60, 1 / 50));

        expect(seen).toEqual([{ width: 1280, height: 720, frameRate: 50 }]);
    });

    it('says the size alone when frames are lost, rather than half the rate', () => {
        const player = fakeVideo(3840, 2160);
        watch(player);

        player.play(steps(299, 1 / 25), 1);
        expect(seen).toEqual([]);
        player.play(steps(1, 1 / 25), 1);

        expect(seen).toEqual([{ width: 3840, height: 2160, frameRate: null }]);
        expect(player.isRead()).toBe(false);
    });

    it('says the size alone where the frames cannot be heard', () => {
        const player = fakeVideo(1920, 1080);
        Object.assign(player.video, { requestVideoFrameCallback: undefined });
        watch(player);

        expect(seen).toEqual([{ width: 1920, height: 1080, frameRate: null }]);
    });

    it('waits for the picture, and says nothing of a radio', () => {
        const radio = fakeVideo(0, 0);
        const player = fakeVideo(1920, 1080, true);
        watch(radio, player);

        radio.say('playing');
        expect([radio.isRead(), player.isRead()]).toEqual([false, false]);
        player.say('playing');
        player.play(steps(60, 1 / 25));

        expect(seen).toEqual([{ width: 1920, height: 1080, frameRate: 25 }]);
    });

    it('says it again for a larger picture only', () => {
        const player = fakeVideo(1280, 720);
        watch(player);
        player.play(steps(60, 1 / 25));

        player.say('playing');
        player.say('resize', [640, 360]);
        expect(player.isRead()).toBe(false);
        player.say('resize', [1920, 1080]);
        player.play(steps(60, 1 / 50));

        expect(seen).toEqual([
            { width: 1280, height: 720, frameRate: 25 },
            { width: 1920, height: 1080, frameRate: 50 },
        ]);
    });

    it('reads the element that takes over before the first one is read', () => {
        const first = fakeVideo(1920, 1080);
        const second = fakeVideo(1920, 1080, true);
        watch(first, second);
        first.play(steps(10, 1 / 50));

        second.say('playing');
        second.play(steps(60, 1 / 50));

        expect(seen).toEqual([{ width: 1920, height: 1080, frameRate: 50 }]);
        expect(first.isRead()).toBe(false);
    });

    it('stops with the player', () => {
        const player = fakeVideo(1920, 1080);
        watch(player);
        player.play(steps(10, 1 / 50));

        stop();
        player.say('resize', [3840, 2160]);
        player.play(steps(60, 1 / 50));

        expect(player.isRead()).toBe(false);
        expect(seen).toEqual([]);
    });
});
