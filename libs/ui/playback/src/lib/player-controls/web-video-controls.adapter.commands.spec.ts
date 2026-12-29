import { signal } from '@angular/core';
import { WebVideoControlsAdapter } from './web-video-controls.adapter';
import {
    createEmptyControlsState,
    DEFAULT_PLAYER_CAPABILITIES,
} from './player-controls-defaults';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';

/** jsdom `<video>` with overridable readonly media props (command-path spec). */
function createVideo(
    overrides: Partial<{
        duration: number;
        readyState: number;
        networkState: number;
        paused: boolean;
        ended: boolean;
        error: MediaError | null;
        seekableLength: number;
        muted: boolean;
        volume: number;
        currentTime: number;
        playbackRate: number;
        playRejects: boolean;
    }> = {}
): HTMLVideoElement {
    const video = document.createElement('video');
    const define = (prop: string, value: unknown) =>
        Object.defineProperty(video, prop, {
            configurable: true,
            writable: true,
            value,
        });
    define('duration', overrides.duration ?? NaN);
    define('readyState', overrides.readyState ?? 4);
    define('networkState', overrides.networkState ?? 1);
    define('paused', overrides.paused ?? false);
    define('ended', overrides.ended ?? false);
    define('error', overrides.error ?? null);
    define('seekable', { length: overrides.seekableLength ?? 0 });
    define('muted', overrides.muted ?? false);
    define('volume', overrides.volume ?? 1);
    define('currentTime', overrides.currentTime ?? 0);
    define('playbackRate', overrides.playbackRate ?? 1);
    define(
        'play',
        overrides.playRejects
            ? jest.fn().mockRejectedValue(new Error('blocked'))
            : jest.fn().mockResolvedValue(undefined)
    );
    define('pause', jest.fn());
    return video;
}

describe('WebVideoControlsAdapter (commands & edge branches)', () => {
    let adapter: WebVideoControlsAdapter;

    beforeEach(() => {
        adapter = new WebVideoControlsAdapter();
    });

    afterEach(() => adapter.detach());

    it('pauses a playing video and resumes an ended one', () => {
        const playing = createVideo({ paused: false });
        adapter.attach(playing);
        adapter.commands.togglePlay();
        expect(playing.pause).toHaveBeenCalled();

        const ended = createVideo({ paused: false, ended: true });
        const endedAdapter = new WebVideoControlsAdapter();
        endedAdapter.attach(ended);
        endedAdapter.commands.togglePlay();
        expect(ended.play).toHaveBeenCalled();
        endedAdapter.detach();
    });

    it('swallows play() rejections (autoplay policies)', async () => {
        const video = createVideo({ paused: true, playRejects: true });
        adapter.attach(video);
        expect(() => adapter.commands.togglePlay()).not.toThrow();
        await Promise.resolve();
        expect(video.play).toHaveBeenCalled();
    });

    it('ignores every command while no video is attached', () => {
        expect(() => {
            adapter.commands.togglePlay();
            adapter.commands.seekTo(10);
            adapter.commands.seekBy(5);
            adapter.commands.setVolume(0.5);
            adapter.commands.setPlaybackSpeed(2);
            adapter.commands.setAudioTrack(1);
            adapter.commands.setSubtitleTrack(-1);
            adapter.commands.setAspectRatio('16:9');
        }).not.toThrow();
    });

    it('disables seek capability for an infinite-duration live stream', () => {
        adapter.attach(createVideo({ duration: Infinity }));

        expect(adapter.state().isLive).toBe(true);
        expect(adapter.capabilities().seek).toBe(false);
    });

    it('disables seek capability for an explicitly classified live stream', () => {
        adapter.attach(createVideo({ duration: 120, seekableLength: 1 }), {
            isLive: () => true,
        });

        expect(adapter.state().isLive).toBe(true);
        expect(adapter.capabilities().seek).toBe(false);
    });

    it('keeps seek capability for VOD while seekable ranges warm up', () => {
        adapter.attach(createVideo({ duration: 120, seekableLength: 0 }), {
            isLive: () => false,
        });

        expect(adapter.state().isLive).toBe(false);
        expect(adapter.state().canSeek).toBe(false);
        expect(adapter.capabilities().seek).toBe(true);
    });

    it('ignores track selection when the engine exposes no accessors', () => {
        adapter.attach(createVideo());
        expect(() => {
            adapter.commands.setAudioTrack(1);
            adapter.commands.setSubtitleTrack(0);
        }).not.toThrow();
    });

    it('rejects non-finite or non-positive playback speeds', () => {
        const video = createVideo({ playbackRate: 1 });
        adapter.attach(video);

        adapter.commands.setPlaybackSpeed(NaN);
        adapter.commands.setPlaybackSpeed(Infinity);
        adapter.commands.setPlaybackSpeed(0);
        adapter.commands.setPlaybackSpeed(-1);
        expect(video.playbackRate).toBe(1);

        adapter.commands.setPlaybackSpeed(1.25);
        expect(video.playbackRate).toBe(1.25);
    });

    it('rejects non-finite seek and volume values', () => {
        const video = createVideo({
            duration: 100,
            currentTime: 20,
            volume: 0.5,
        });
        const getDuration = jest.fn(() => 100);
        adapter.attach(video, { getDuration });
        getDuration.mockClear();

        adapter.commands.seekTo(NaN);
        adapter.commands.seekTo(Infinity);
        adapter.commands.seekBy(NaN);
        adapter.commands.setVolume(NaN);
        adapter.commands.setVolume(Infinity);

        expect(video.currentTime).toBe(20);
        expect(video.volume).toBe(0.5);
        expect(getDuration).not.toHaveBeenCalled();
    });

    it('swallows native media setter exceptions', () => {
        const seekVideo = createVideo({ duration: 100, currentTime: 20 });
        Object.defineProperty(seekVideo, 'currentTime', {
            configurable: true,
            get: () => 20,
            set: () => {
                throw new Error('seek blocked');
            },
        });
        adapter.attach(seekVideo);
        expect(() => adapter.commands.seekTo(30)).not.toThrow();

        const volumeVideo = createVideo({ volume: 0.5 });
        Object.defineProperty(volumeVideo, 'volume', {
            configurable: true,
            get: () => 0.5,
            set: () => {
                throw new Error('volume blocked');
            },
        });
        const volumeAdapter = new WebVideoControlsAdapter();
        volumeAdapter.attach(volumeVideo);
        expect(() => volumeAdapter.commands.setVolume(0.25)).not.toThrow();
        volumeAdapter.detach();

        const speedVideo = createVideo({ playbackRate: 1 });
        Object.defineProperty(speedVideo, 'playbackRate', {
            configurable: true,
            get: () => 1,
            set: () => {
                throw new Error('speed blocked');
            },
        });
        const speedAdapter = new WebVideoControlsAdapter();
        speedAdapter.attach(speedVideo);
        expect(() => speedAdapter.commands.setPlaybackSpeed(1.5)).not.toThrow();
        speedAdapter.detach();
    });

    it('does not clamp seekTo when the duration is not finite', () => {
        const video = createVideo({ duration: Infinity });
        adapter.attach(video);
        adapter.commands.seekTo(1234);
        expect(video.currentTime).toBe(1234);
    });

    it('clamps setVolume into [0, 1] and mutes only at zero', () => {
        const video = createVideo();
        adapter.attach(video);

        adapter.commands.setVolume(1.5);
        expect(video.volume).toBe(1);
        expect(video.muted).toBe(false);

        adapter.commands.setVolume(-0.5);
        expect(video.volume).toBe(0);
        expect(video.muted).toBe(true);
    });

    it('detach is idempotent and re-attach rebinds listeners once', () => {
        const first = createVideo();
        const removeSpy = jest.spyOn(first, 'removeEventListener');
        adapter.attach(first);
        adapter.detach();
        adapter.detach();
        const callsAfterDoubleDetach = removeSpy.mock.calls.length;
        adapter.detach();
        expect(removeSpy.mock.calls.length).toBe(callsAfterDoubleDetach);

        // Attaching a new element detaches the previous one.
        const second = createVideo();
        adapter.attach(first);
        adapter.attach(second);
        expect(
            removeSpy.mock.calls.filter(([event]) => event === 'play').length
        ).toBeGreaterThanOrEqual(2);
    });

    it('reports no capabilities before a video is attached, restores the canonical empty state and preserves series context', () => {
        expect(adapter.capabilities()).toEqual(DEFAULT_PLAYER_CAPABILITIES);
        const seriesNavigation = signal<SeriesPlaybackNavigation | null>({
            canPrevious: true,
            canNext: false,
            autoplayEnabled: true,
        });
        adapter.setContext({ seriesNavigation });
        expect(adapter.state()).toEqual(createEmptyControlsState());

        adapter.attach(createVideo({ duration: 120, volume: 0.4 }), {
            isLive: () => false,
        });
        expect(adapter.state().status).toBe('playing');
        expect(adapter.capabilities().seek).toBe(true);
        expect(adapter.capabilities().seriesNavigation).toBe(true);

        adapter.detach();

        expect(adapter.state()).toEqual(createEmptyControlsState());
        expect(adapter.capabilities()).toEqual(DEFAULT_PLAYER_CAPABILITIES);

        adapter.attach(createVideo({ duration: 120 }), {
            isLive: () => false,
        });
        expect(adapter.capabilities().seriesNavigation).toBe(true);
    });

    it('clears engine callbacks on detach', () => {
        const setAudioTrack = jest.fn();
        adapter.attach(createVideo(), { setAudioTrack });
        adapter.detach();

        adapter.commands.setAudioTrack(1);

        expect(setAudioTrack).not.toHaveBeenCalled();
    });

    it('treats a throwing seekable getter as not seekable', () => {
        const video = createVideo({ duration: 100 });
        Object.defineProperty(video, 'seekable', {
            configurable: true,
            get() {
                throw new Error('not supported');
            },
        });
        adapter.attach(video, { isLive: () => false });
        expect(adapter.state().canSeek).toBe(false);
    });

    it('keeps paused warmup playable but maps playing warmup to loading', () => {
        const pausedWarmup = createVideo({ paused: true, readyState: 1 });
        adapter.attach(pausedWarmup);
        expect(adapter.state().status).toBe('paused');

        const playingWarmup = createVideo({ paused: false, readyState: 2 });
        const other = new WebVideoControlsAdapter();
        other.attach(playingWarmup);
        expect(other.state().status).toBe('loading');
        other.detach();
    });

    it('falls back to finite element duration for liveness when isLive is omitted', () => {
        adapter.attach(createVideo({ duration: 42, seekableLength: 1 }));
        expect(adapter.state().isLive).toBe(false);
        expect(adapter.state().durationSeconds).toBe(42);
    });

    it('preserves the options receiver when reading corrected duration', () => {
        const options = {
            correctedDuration: 84,
            getDuration() {
                return this.correctedDuration;
            },
        };

        adapter.attach(
            createVideo({ duration: Infinity, seekableLength: 1 }),
            options
        );

        expect(adapter.state().durationSeconds).toBe(84);
        expect(adapter.state().isLive).toBe(false);
    });

    it('preserves the options receiver when reading live classification', () => {
        const options = {
            live: true,
            isLive() {
                return this.live;
            },
        };

        adapter.attach(
            createVideo({ duration: 84, seekableLength: 1 }),
            options
        );

        expect(adapter.state().isLive).toBe(true);
        expect(adapter.capabilities().seek).toBe(false);
    });

    // 3R-SAUT-SANS-RANGE-RETOUR-A-0-F4 (measured in Electron on 10 Dec 2026,
    // sonde-2135.txt): a server without Range gives the film one seekable
    // range, [0, 0], the whole film long — +10 s at 0:24 went to 0:00.
    describe('a film its server lets jump nowhere', () => {
        const ranges = (start: number, end: number) => ({
            length: 1,
            start: () => start,
            end: () => end,
        });

        it('keeps its timeline, blocks its jumps, and a jump asked anyway leaves the film where it is', () => {
            const video = createVideo({ duration: 120, currentTime: 24 });
            Object.defineProperty(video, 'seekable', {
                configurable: true,
                value: ranges(0, 0),
            });
            adapter.attach(video, { isLive: () => false });

            // C491 A: its time left and end time still show (canSeek), its
            // jumps are refused with a word (jumpsBlocked).
            expect(adapter.state().canSeek).toBe(true);
            expect(adapter.state().jumpsBlocked).toBe(true);
            adapter.commands.seekBy(10);
            expect(video.currentTime).toBe(24);
            adapter.commands.seekTo(60);
            expect(video.currentTime).toBe(24);
        });

        it('jumps as before in a film its server serves in pieces', () => {
            const video = createVideo({ duration: 120, currentTime: 24 });
            Object.defineProperty(video, 'seekable', {
                configurable: true,
                value: ranges(0, 120),
            });
            adapter.attach(video, { isLive: () => false });

            expect(adapter.state().canSeek).toBe(true);
            // Absent, not false: the state of every other film is unchanged.
            expect('jumpsBlocked' in adapter.state()).toBe(false);
            adapter.commands.seekBy(10);
            expect(video.currentTime).toBe(34);
        });

        it('keeps the audio relay’s jumps: it restarts its stream, never the element', () => {
            // The relay's own stream is served without Range too.
            const video = createVideo({ duration: 30, currentTime: 4 });
            Object.defineProperty(video, 'seekable', {
                configurable: true,
                value: ranges(0, 0),
            });
            const seek = jest.fn();
            adapter.attach(video, {
                isLive: () => false,
                timeline: () => ({
                    offsetSeconds: 600,
                    durationSeconds: 2400,
                    seek,
                }),
            });

            expect(adapter.state().canSeek).toBe(true);
            expect('jumpsBlocked' in adapter.state()).toBe(false);
            adapter.commands.seekBy(10);
            expect(seek).toHaveBeenCalledWith(614);
        });
    });

    describe('the picture format (3R-FORMAT-IMAGE-LECTEUR-F1)', () => {
        const shown = (video: HTMLVideoElement) =>
            video.dataset['pictureFormat'];

        it('starts whole, draws the format chosen, and says it', () => {
            const video = createVideo();
            adapter.attach(video);
            expect(adapter.capabilities().aspectRatio).toBe(true);
            expect(adapter.state().aspectRatio).toBe('no');
            expect(shown(video)).toBeUndefined();

            adapter.commands.setAspectRatio('cover');
            expect(adapter.state().aspectRatio).toBe('cover');
            expect(shown(video)).toBe('cover');

            // One it does not know: the picture stays as it is.
            adapter.commands.setAspectRatio('21:9');
            expect(adapter.state().aspectRatio).toBe('cover');
            expect(shown(video)).toBe('cover');
        });

        it('keeps it when the source starts again, drops it with the player', () => {
            const video = createVideo();
            adapter.attach(video);
            adapter.commands.setAspectRatio('fill');
            video.dispatchEvent(new Event('emptied'));
            video.dispatchEvent(new Event('loadedmetadata'));
            expect(shown(video)).toBe('fill');

            adapter.detach();
            expect(shown(video)).toBeUndefined();
            adapter.attach(video);
            expect(adapter.state().aspectRatio).toBe('no');
        });

        it('says the shape of the picture once the element knows it', () => {
            const video = createVideo();
            adapter.attach(video);
            expect('pictureRatio' in adapter.state()).toBe(false);

            Object.defineProperty(video, 'videoWidth', { value: 1440 });
            Object.defineProperty(video, 'videoHeight', { value: 1080 });
            video.dispatchEvent(new Event('resize'));
            expect(adapter.state().pictureRatio).toBeCloseTo(4 / 3);
        });

        // Idea 3 (Hugo, 22 Dec 2026 at 17:40): the bars this film has.
        describe('enlarged by the bars of the film (idea 3)', () => {
            const css = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
            /** The PC's answer to the last photo asked. */
            let photo: (still: unknown) => void;

            beforeEach(() => {
                // A film the page may show, not read.
                jest.spyOn(
                    HTMLCanvasElement.prototype,
                    'getContext'
                ).mockReturnValue(null);
                Object.defineProperty(window, 'electron', {
                    configurable: true,
                    value: {
                        photographPicture: () =>
                            new Promise((answer) => (photo = answer)),
                    },
                });
                Object.defineProperty(globalThis, 'CSS', {
                    configurable: true,
                    value: { supports: () => true },
                });
                adapter = new WebVideoControlsAdapter();
            });

            afterEach(() => {
                jest.restoreAllMocks();
                delete (window as { electron?: unknown }).electron;
                delete (globalThis as { CSS?: unknown }).CSS;
                if (css) {
                    Object.defineProperty(globalThis, 'CSS', css);
                }
            });

            const film = () => {
                const video = createVideo();
                Object.defineProperty(video, 'videoWidth', { value: 1920 });
                Object.defineProperty(video, 'videoHeight', { value: 1080 });
                video.getBoundingClientRect = () => new DOMRect(0, 0, 160, 90);
                return video;
            };
            /** 90 lines, ten of them black above, ten below. */
            const still = () => ({
                width: 32,
                height: 90,
                data: Uint8Array.from({ length: 32 * 90 * 4 }, (_, at) => {
                    const line = Math.floor(at / (32 * 4));
                    return line >= 10 && line < 80 ? 200 : 0;
                }),
            });
            const measured = {
                height: expect.closeTo(11 / 90, 5),
                width: 0,
            };

            it('draws the cut measured, and says « enlarged »', () => {
                const video = film();
                adapter.attach(video);
                adapter.commands.setAspectRatio('zoom:5.56:12.50');
                expect(adapter.state().aspectRatio).toBe('zoom');
                expect(shown(video)).toBe('zoom');

                // A stream that changes size keeps it.
                video.dispatchEvent(new Event('resize'));
                expect(video.style.getPropertyValue('--picture-cut')).toBe(
                    '5.56%'
                );
                expect(video.style.getPropertyValue('--picture-sides')).toBe(
                    '12.50%'
                );
            });

            it('measures the picture that shows', async () => {
                adapter.attach(film());
                const asked = adapter.commands.measurePictureBars?.();
                photo(still());
                expect(await asked).toEqual(measured);
            });

            it('drops a measure once something else was chosen', async () => {
                adapter.attach(film());
                const asked = adapter.commands.measurePictureBars?.();
                adapter.commands.setAspectRatio('cover');
                photo(still());
                expect(await asked).toBe('keep');
            });

            it('drops the first of two measures', async () => {
                adapter.attach(film());
                const first = adapter.commands.measurePictureBars?.();
                photo(still());
                const second = adapter.commands.measurePictureBars?.();
                photo(still());
                expect(await first).toBe('keep');
                expect(await second).toEqual(measured);
            });

            it('drops it with the player, and measures nothing without one', async () => {
                adapter.attach(film());
                const asked = adapter.commands.measurePictureBars?.();
                adapter.detach();
                photo(still());
                expect(await asked).toBe('keep');
                expect(await adapter.commands.measurePictureBars?.()).toBe(
                    'keep'
                );
            });
        });

        // 3R-TEL-FORMAT-COUCHE-SEULEMENT-F1 (Hugo, 22 Dec 2026 at 23:53).
        describe('on a phone', () => {
            let turn: (upright: boolean) => void;
            let following: Set<() => void>;

            beforeEach(() => {
                following = new Set();
                const query = {
                    matches: true,
                    addEventListener: (_name: string, heard: () => void) =>
                        following.add(heard),
                    removeEventListener: (_name: string, heard: () => void) =>
                        following.delete(heard),
                };
                turn = (upright) => {
                    query.matches = upright;
                    following.forEach((heard) => heard());
                };
                Object.defineProperty(window, 'matchMedia', {
                    configurable: true,
                    value: () => query,
                });
            });

            afterEach(() => {
                delete (window as unknown as { matchMedia?: unknown })
                    .matchMedia;
            });

            it('offers a format lying down only, and shows the whole picture upright', () => {
                const video = createVideo();
                adapter.attach(video);
                expect(adapter.capabilities().aspectRatio).toBe(false);

                turn(false);
                expect(adapter.capabilities().aspectRatio).toBe(true);
                adapter.commands.setAspectRatio('cover');
                expect(shown(video)).toBe('cover');

                turn(true);
                expect(adapter.capabilities().aspectRatio).toBe(false);
                expect(shown(video)).toBeUndefined();
                video.dispatchEvent(new Event('timeupdate'));
                expect(shown(video)).toBeUndefined();

                // The one he chose, back when the phone lies down.
                turn(false);
                expect(shown(video)).toBe('cover');
            });

            it('follows the phone no more once the player is gone', () => {
                adapter.attach(createVideo());
                expect(following.size).toBe(1);
                adapter.detach();
                expect(following.size).toBe(0);
            });
        });
    });

    it('normalizes a zero duration to null', () => {
        adapter.attach(createVideo({ duration: 0 }), { isLive: () => false });
        expect(adapter.state().durationSeconds).toBeNull();
        expect(adapter.state().canSeek).toBe(false);
    });
});
