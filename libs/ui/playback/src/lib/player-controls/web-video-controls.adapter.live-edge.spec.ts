import { WebVideoControlsAdapter } from './web-video-controls.adapter';
import { LIVE_EDGE_MARGIN_SECONDS } from './web-video-controls.media-helpers';

/** A range list as the element reports it, `[start, end]` pairs. */
function ranges(...pairs: Array<[number, number]>): TimeRanges {
    return {
        length: pairs.length,
        start: (index: number) => pairs[index][0],
        end: (index: number) => pairs[index][1],
    } as TimeRanges;
}

function createLiveVideo(options: {
    currentTime: number;
    paused: boolean;
    seekable?: TimeRanges;
    buffered?: TimeRanges;
}): HTMLVideoElement {
    const video = document.createElement('video');
    const define = (prop: string, value: unknown) =>
        Object.defineProperty(video, prop, {
            configurable: true,
            writable: true,
            value,
        });
    define('duration', Number.POSITIVE_INFINITY);
    define('readyState', 4);
    define('networkState', 2);
    define('paused', options.paused);
    define('ended', false);
    define('error', null);
    define('currentTime', options.currentTime);
    define('seekable', options.seekable ?? ranges());
    define('buffered', options.buffered ?? ranges());
    define('play', jest.fn().mockResolvedValue(undefined));
    define('pause', jest.fn());
    return video;
}

// Idea 10 (CHOISIES.md:43-47): « Revenir au direct » moved the old player to
// its live edge, then played (`PlayerHost.tsx:2666-2680`). Here it moves by
// the delay the controls measured, never past the newest data.
describe('WebVideoControlsAdapter — goToLive (idea 10)', () => {
    let adapter: WebVideoControlsAdapter;

    beforeEach(() => {
        adapter = new WebVideoControlsAdapter();
    });

    afterEach(() => adapter.detach());

    it('jumps ahead by the delay inside what mpegts.js received while paused, then plays', () => {
        const video = createLiveVideo({
            currentTime: 40,
            paused: true,
            buffered: ranges([0, 72]),
        });
        adapter.attach(video, { isLive: () => true });

        adapter.commands.goToLive?.(30);

        expect(video.currentTime).toBe(70);
        expect(video.play).toHaveBeenCalledTimes(1);
    });

    it('stops short of the newest data when the delay runs past it', () => {
        const video = createLiveVideo({
            currentTime: 40,
            paused: true,
            seekable: ranges([10, 55]),
            buffered: ranges([30, 90]),
        });
        adapter.attach(video, { isLive: () => true });

        adapter.commands.goToLive?.(120);

        // The seekable end wins over the buffer: HLS's live window.
        expect(video.currentTime).toBe(55 - LIVE_EDGE_MARGIN_SECONDS);
        expect(video.play).toHaveBeenCalledTimes(1);
    });

    it('never moves back, and resumes even without data ahead', () => {
        const video = createLiveVideo({
            currentTime: 40,
            paused: true,
            buffered: ranges([0, 40.5]),
        });
        adapter.attach(video, { isLive: () => true });

        adapter.commands.goToLive?.(20);

        expect(video.currentTime).toBe(40);
        expect(video.play).toHaveBeenCalledTimes(1);
    });

    it('does not restart a video that already plays', () => {
        const video = createLiveVideo({
            currentTime: 10,
            paused: false,
            buffered: ranges([0, 30]),
        });
        adapter.attach(video, { isLive: () => true });

        adapter.commands.goToLive?.(12);

        expect(video.currentTime).toBe(22);
        expect(video.play).not.toHaveBeenCalled();
    });

    it('leaves a film alone', () => {
        const video = createLiveVideo({
            currentTime: 40,
            paused: true,
            buffered: ranges([0, 90]),
        });
        adapter.attach(video, { isLive: () => false });

        adapter.commands.goToLive?.(30);

        expect(video.currentTime).toBe(40);
        expect(video.play).not.toHaveBeenCalled();
    });
});
