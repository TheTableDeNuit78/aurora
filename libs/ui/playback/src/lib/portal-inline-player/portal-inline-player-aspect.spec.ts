import {
    DEFAULT_INLINE_PLAYER_ASPECT,
    inlinePlayerAspect,
    MIN_INLINE_PLAYER_ASPECT,
    observeVideoAspect,
} from './portal-inline-player-aspect';

function videoOf(width: number, height: number): HTMLVideoElement {
    const video = document.createElement('video');
    Object.defineProperty(video, 'videoWidth', {
        configurable: true,
        get: () => width,
    });
    Object.defineProperty(video, 'videoHeight', {
        configurable: true,
        get: () => height,
    });
    return video;
}

describe('inlinePlayerAspect (H26-5-4)', () => {
    it("is the image's own ratio, to three decimals", () => {
        expect(inlinePlayerAspect(1920, 800)).toBe(2.4);
        expect(inlinePlayerAspect(86, 36)).toBe(2.389);
        expect(inlinePlayerAspect(1920, 1080)).toBe(1.778);
    });

    it('keeps a 4:3 box for narrower images, so the controls keep their width', () => {
        expect(inlinePlayerAspect(1080, 1920)).toBe(1.333);
        expect(inlinePlayerAspect(640, 480)).toBe(1.333);
        expect(MIN_INLINE_PLAYER_ASPECT).toBeCloseTo(4 / 3);
    });

    it('says nothing while the image has no size', () => {
        expect(inlinePlayerAspect(0, 0)).toBeNull();
        expect(inlinePlayerAspect(1920, 0)).toBeNull();
        expect(inlinePlayerAspect(Number.NaN, 1080)).toBeNull();
    });

    it('starts at 16:9', () => {
        expect(DEFAULT_INLINE_PLAYER_ASPECT).toBeCloseTo(16 / 9);
    });
});

describe('observeVideoAspect (H26-5-4)', () => {
    let stage: HTMLElement;

    beforeEach(() => {
        stage = document.createElement('div');
        document.body.appendChild(stage);
    });

    afterEach(() => stage.remove());

    it('reads a nested video on loadedmetadata and resize, which do not bubble', () => {
        const seen: number[] = [];
        observeVideoAspect(stage, (aspect) => seen.push(aspect));
        const holder = document.createElement('div');
        stage.appendChild(holder);
        let width = 1920;
        const video = videoOf(0, 0);
        Object.defineProperty(video, 'videoWidth', { get: () => width });
        Object.defineProperty(video, 'videoHeight', { get: () => 800 });
        holder.appendChild(video);

        video.dispatchEvent(new Event('loadedmetadata'));
        width = 1920 * (16 / 9) * (800 / 1920);
        video.dispatchEvent(new Event('resize'));

        expect(seen).toEqual([2.4, 1.778]);
    });

    it('reads a video already there when it starts', () => {
        stage.appendChild(videoOf(2048, 858));
        const seen: number[] = [];
        observeVideoAspect(stage, (aspect) => seen.push(aspect));
        expect(seen).toEqual([2.387]);
    });

    it('ignores audio elements and images without a size', () => {
        const seen: number[] = [];
        observeVideoAspect(stage, (aspect) => seen.push(aspect));
        const audio = document.createElement('audio');
        stage.appendChild(audio);
        audio.dispatchEvent(new Event('loadedmetadata'));
        const empty = videoOf(0, 0);
        stage.appendChild(empty);
        empty.dispatchEvent(new Event('loadedmetadata'));
        expect(seen).toEqual([]);
    });

    it('keeps the last shape when the source changes (emptied)', () => {
        const seen: number[] = [];
        observeVideoAspect(stage, (aspect) => seen.push(aspect));
        const video = videoOf(1920, 800);
        stage.appendChild(video);
        video.dispatchEvent(new Event('loadedmetadata'));
        video.dispatchEvent(new Event('emptied'));
        expect(seen).toEqual([2.4]);
    });

    it('stops listening once stopped', () => {
        const seen: number[] = [];
        const stop = observeVideoAspect(stage, (aspect) => seen.push(aspect));
        stop();
        const video = videoOf(1920, 800);
        stage.appendChild(video);
        video.dispatchEvent(new Event('loadedmetadata'));
        expect(seen).toEqual([]);
    });
});
