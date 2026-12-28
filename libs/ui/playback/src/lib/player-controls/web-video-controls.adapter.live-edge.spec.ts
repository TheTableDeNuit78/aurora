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

    // APK-MOBILE.md, 4.24: Android's player jumps nowhere in a channel.
    it('opens again a channel no jump moves, and offers no jump in it', () => {
        const toPresent = jest.fn();
        let opens: (() => void) | null = toPresent;
        const video = createLiveVideo({
            currentTime: 40,
            paused: true,
            buffered: ranges([0, 72]),
        });
        adapter.attach(video, { isLive: () => true, toPresent: () => opens });

        adapter.commands.goToLive?.(30);

        expect(toPresent).toHaveBeenCalledTimes(1);
        expect(video.currentTime).toBe(40);
        expect(adapter.capabilities().liveBack).toBe(false);
        expect(adapter.state().liveHeld).toBeUndefined();

        // The page's own player has it again.
        opens = null;
        adapter.refresh();
        expect(adapter.capabilities().liveBack).toBe(true);
        expect(adapter.state().liveHeld).toBeDefined();
        adapter.commands.goToLive?.(30);
        expect(toPresent).toHaveBeenCalledTimes(1);
        expect(video.currentTime).toBe(70);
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

// Idea 43: a live channel goes back in what the player already holds; nothing
// is asked of the provider again.
describe('WebVideoControlsAdapter — going back on a live channel (idea 43)', () => {
    let adapter: WebVideoControlsAdapter;

    beforeEach(() => {
        adapter = new WebVideoControlsAdapter();
    });

    afterEach(() => adapter.detach());

    it('says what is held around the picture, short of the end the browser frees', () => {
        adapter.attach(
            createLiveVideo({
                currentTime: 100,
                paused: false,
                buffered: ranges([0, 20], [40, 104]),
            }),
            { isLive: () => true }
        );

        expect(adapter.capabilities()).toMatchObject({
            seek: false,
            liveBack: true,
        });
        expect(adapter.state().liveHeld).toEqual({
            // 60 s are held: the oldest 15 stay the browser's to free.
            behindSeconds: 45,
            aheadSeconds: 4 - LIVE_EDGE_MARGIN_SECONDS,
        });
    });

    it('jumps inside what is held, never out of it, and reads its place at once', () => {
        const video = createLiveVideo({
            currentTime: 100,
            paused: false,
            buffered: ranges([70, 130]),
        });
        adapter.attach(video, { isLive: () => true });
        // Read before the jump, as the controls do all along.
        expect(adapter.state().positionSeconds).toBe(100);

        adapter.commands.seekBy(-10);
        expect(video.currentTime).toBe(90);
        expect(adapter.state().positionSeconds).toBe(90);

        adapter.commands.seekBy(-10);
        expect(video.currentTime).toBe(85);
        adapter.commands.seekBy(-10);
        expect(video.currentTime).toBe(85);

        adapter.commands.seekBy(300);
        expect(video.currentTime).toBe(130 - LIVE_EDGE_MARGIN_SECONDS);
    });

    it('holds nothing before anything came, on a film, nor on a source that moves itself', () => {
        const empty = createLiveVideo({ currentTime: 0, paused: false });
        adapter.attach(empty, { isLive: () => true });
        expect(adapter.state().liveHeld).toBeUndefined();
        adapter.commands.seekBy(-10);
        expect(empty.currentTime).toBe(0);

        const held = () =>
            createLiveVideo({
                currentTime: 60,
                paused: false,
                buffered: ranges([0, 90]),
            });
        adapter.attach(held(), { isLive: () => false });
        expect(adapter.capabilities().liveBack).toBe(false);
        expect(adapter.state().liveHeld).toBeUndefined();

        const seek = jest.fn();
        adapter.attach(held(), {
            isLive: () => true,
            timeline: () => ({ offsetSeconds: 0, durationSeconds: 600, seek }),
        });
        expect(adapter.capabilities().liveBack).toBe(false);
        expect(adapter.state().liveHeld).toBeUndefined();
    });

    // APK-MOBILE.md, 4.24.
    it.each([
        ['a channel run dry goes on at 1x', true, false, 1.5, 1],
        ['a channel that jumps keeps its speed', true, true, 1.5, 1.5],
        ['a slower channel keeps its speed', true, false, 0.5, 0.5],
        ['a film that waits keeps its speed', false, false, 1.5, 1.5],
    ])('%s', (_what, isLive, seeking, speed, after) => {
        const video = createLiveVideo({
            currentTime: 100,
            paused: false,
            // Those that keep their speed keep it nearly dry too.
            buffered: speed === after ? ranges([0, 100.4]) : ranges(),
        });
        Object.defineProperty(video, 'seeking', { value: seeking });
        adapter.attach(video, { isLive: () => isLive });
        adapter.commands.setPlaybackSpeed(speed);

        video.dispatchEvent(new Event('timeupdate'));
        expect(adapter.state().playbackSpeed).toBe(speed);
        video.dispatchEvent(new Event('waiting'));
        expect(adapter.state().playbackSpeed).toBe(after);
    });
});

// DEFAUT-CHAINE-PLUS-VITE-FIGE-UNE-FOIS-F3: at 1.5x, a real channel stopped
// for 0.8 s once it had caught up with its present. The channel is played
// here a quarter of a second at a time, as its events come.
describe('WebVideoControlsAdapter — a channel watched faster than it comes in', () => {
    let adapter: WebVideoControlsAdapter;
    let video: HTMLVideoElement;
    let end: number;
    let live: boolean;

    const ahead = () => end - video.currentTime;
    const say = (type: string) => video.dispatchEvent(new Event(type));

    /**
     * `every`: a piece of that many seconds, that many seconds apart.
     * Returns the least it ever held ahead.
     */
    function play(seconds: number, every: number): number {
        let lowest = ahead();
        for (let at = 0.25; at <= seconds; at += 0.25) {
            jest.advanceTimersByTime(250);
            video.currentTime += Math.min(ahead(), 0.25 * video.playbackRate);
            lowest = Math.min(lowest, ahead());
            if (at % every === 0) end += every;
            say(ahead() > 0 ? 'timeupdate' : 'waiting');
        }
        return lowest;
    }

    /** Plays until it is back at 1x; returns what it still held then. */
    function playUntilSlowed(every: number): number {
        for (let at = 0; at < 200 && video.playbackRate > 1; at += every) {
            play(every, every);
        }
        expect(video.playbackRate).toBe(1);
        return ahead();
    }

    beforeEach(() => {
        jest.useFakeTimers();
        adapter = new WebVideoControlsAdapter();
        // Real ones held 36 to 46 s, on 28 Dec 2026. In 10 s pieces, this
        // one leaves 3.25 s before a piece: a margin of 3 s is not enough.
        end = 138.25;
        live = true;
        video = createLiveVideo({ currentTime: 100, paused: false });
        Object.defineProperty(video, 'buffered', {
            get: () => ranges([0, end]),
        });
        adapter.attach(video, { isLive: () => live });
        adapter.commands.setPlaybackSpeed(1.5);
    });

    afterEach(() => {
        adapter.detach();
        jest.useRealTimers();
    });

    it.each([
        ['in pieces of 10 s', 10],
        ['in pieces of 6 s', 6],
        ['in pieces of 2 s', 2],
    ])('never stops when it comes %s', (_what, every) => {
        expect(play(180, every)).toBeGreaterThan(0);
        expect(adapter.state().playbackSpeed).toBe(1);
    });

    it('catches up nearly to its present when it comes without a break', () => {
        const held = playUntilSlowed(0.25);
        expect(held).toBeGreaterThan(0.5);
        expect(held).toBeLessThan(2);
    });

    it('slows down while a silence grows longer than any before', () => {
        play(5, 0.25);
        // Of 35.75 s ahead, 1.5x all along would leave 5.75.
        expect(play(20, 100)).toBeGreaterThan(7);
        expect(video.playbackRate).toBe(1);
    });

    it('counts neither a pause, nor a jump, nor the channel before', () => {
        play(5, 0.25);
        Object.defineProperty(video, 'paused', { value: true });
        say('pause');
        jest.advanceTimersByTime(12_000);
        say('volumechange');
        jest.advanceTimersByTime(12_000);
        Object.defineProperty(video, 'paused', { value: false });
        say('play');

        const seeking = jest.spyOn(video, 'seeking', 'get');
        seeking.mockReturnValue(true);
        say('seeking');
        jest.advanceTimersByTime(12_000);
        say('progress');
        jest.advanceTimersByTime(12_000);
        seeking.mockReturnValue(false);
        say('seeked');
        expect(playUntilSlowed(0.25)).toBeLessThan(2);

        play(12, 100);
        end = video.currentTime + 40;
        // A film came in between.
        live = false;
        say('emptied');
        live = true;
        adapter.commands.setPlaybackSpeed(1.5);
        expect(playUntilSlowed(0.25)).toBeLessThan(2);
    });

    it('takes a long outage for no more than 15 s', () => {
        end = 240;
        play(40, 100);
        expect(video.playbackRate).toBe(1.5);
        expect(playUntilSlowed(0.25)).toBeLessThan(16.5);
    });
});
