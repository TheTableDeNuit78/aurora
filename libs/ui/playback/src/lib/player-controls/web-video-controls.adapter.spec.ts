import { signal } from '@angular/core';
import { createControlsViewModel } from './controls-view-model';
import type { PlayerTrack } from './player-controls.model';
import { WebVideoControlsAdapter } from './web-video-controls.adapter';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';

/**
 * Builds a jsdom `<video>` whose readonly media props (duration, readyState,
 * paused, ended, error, seekable) can be overridden per-test.
 */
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
    define('play', jest.fn().mockResolvedValue(undefined));
    define('pause', jest.fn());
    return video;
}

describe('WebVideoControlsAdapter', () => {
    let adapter: WebVideoControlsAdapter;

    beforeEach(() => {
        adapter = new WebVideoControlsAdapter();
    });

    afterEach(() => adapter.detach());

    it('maps a playing VOD video to state with seek + finite duration', () => {
        const video = createVideo({
            duration: 120,
            seekableLength: 1,
            currentTime: 30,
            volume: 0.6,
        });
        adapter.attach(video, { isLive: () => false });

        const state = adapter.state();
        expect(state.status).toBe('playing');
        expect(state.positionSeconds).toBe(30);
        expect(state.durationSeconds).toBe(120);
        expect(state.isLive).toBe(false);
        expect(state.canSeek).toBe(true);
        expect(state.volume).toBe(0.6);
    });

    it('reports a paused video and a muted volume of 0', () => {
        const video = createVideo({ paused: true, muted: true, volume: 0.8 });
        adapter.attach(video, { isLive: () => false });

        const state = adapter.state();
        expect(state.status).toBe('paused');
        expect(state.volume).toBe(0);
    });

    it('treats infinite-duration sources as live with no seek', () => {
        const video = createVideo({ duration: Infinity });
        adapter.attach(video);

        const state = adapter.state();
        expect(state.isLive).toBe(true);
        expect(state.durationSeconds).toBeNull();
        expect(state.canSeek).toBe(false);
    });

    it('C416 A: asks nobody for the film sounds when none reads them', () => {
        adapter.attach(createVideo({ duration: 600 }));
        expect(() => adapter.commands.listFilmTracks?.()).not.toThrow();
    });

    it('prefers getDuration over the element duration (raw-TS VOD)', () => {
        // mpegts VOD: <video>.duration stays Infinity, real duration on player.
        const video = createVideo({ duration: Infinity, seekableLength: 1 });
        adapter.attach(video, { getDuration: () => 164.072 });

        const state = adapter.state();
        expect(state.isLive).toBe(false);
        expect(state.durationSeconds).toBe(164.072);
        expect(state.canSeek).toBe(true);
    });

    // The audio relay (films whose sound Chromium cannot decode): the element
    // counts from the relay's start and cannot seek; the film is longer.
    it('shows the film clock of a timeline and seeks through it', () => {
        const video = createVideo({
            duration: Infinity,
            seekableLength: 0,
            currentTime: 15,
        });
        const seek = jest.fn();
        adapter.attach(video, {
            isLive: () => false,
            timeline: () => ({
                offsetSeconds: 600,
                durationSeconds: 5400,
                resumedSeconds: 600,
                seek,
            }),
        });

        const state = adapter.state();
        expect(state.positionSeconds).toBe(615);
        expect(state.durationSeconds).toBe(5400);
        expect(state.canSeek).toBe(true);
        // « Tu reprends à » says it, as the bar does.
        expect(state.resumedSeconds).toBe(600);

        // A place pointed on the bar may start on the keyframe before it; a
        // step from here is exact (C658 B).
        adapter.commands.seekTo(1800);
        expect(seek).toHaveBeenLastCalledWith(1800, true);
        adapter.commands.seekBy(-10);
        expect(seek).toHaveBeenLastCalledWith(605);
        adapter.commands.seekTo(Number.NaN);
        expect(seek).toHaveBeenCalledTimes(2);
        // The element itself is never moved.
        expect(video.currentTime).toBe(15);
    });

    // 3R-REPRISE-BANDEAU-ABSENT: a relay without a length reports no length
    // and canSeek false, which hides the resume bandeau (controls-resume.ts);
    // with the film's length, both come back.
    it('reports canSeek false for a timeline of length 0, true with the film length', () => {
        const seek = jest.fn();
        const attachWithLength = (durationSeconds: number) => {
            adapter.attach(
                createVideo({
                    duration: Infinity,
                    seekableLength: 0,
                    currentTime: 1,
                }),
                {
                    isLive: () => false,
                    timeline: () => ({
                        offsetSeconds: 14,
                        durationSeconds,
                        seek,
                    }),
                }
            );
        };

        attachWithLength(0);
        expect(adapter.state().durationSeconds).toBeNull();
        expect(adapter.state().canSeek).toBe(false);

        attachWithLength(10690);
        expect(adapter.state().durationSeconds).toBe(10690);
        expect(adapter.state().canSeek).toBe(true);
    });

    it('uses the element clock again once the timeline is gone', () => {
        const video = createVideo({
            duration: 90,
            seekableLength: 1,
            currentTime: 20,
        });
        adapter.attach(video, { isLive: () => false, timeline: () => null });

        expect(adapter.state().positionSeconds).toBe(20);
        adapter.commands.seekTo(40);
        expect(video.currentTime).toBe(40);
    });

    // 3R-ST-SAUT-LECTEUR-FERME (C1, C2): a burst of jumps holds the relay's
    // element empty until its last restart; Play/Pause goes to that restart.
    it('shows the loading while a burst of jumps restarts, Play/Pause going to its last restart, and to the element outside a burst', () => {
        const video = createVideo({ networkState: 0, paused: true });
        let restartPlays = true;
        const toggleRestartPlay = jest.fn(() => {
            restartPlays = !restartPlays;
        });
        adapter.attach(video, {
            isLive: () => false,
            timeline: () => ({
                offsetSeconds: 72,
                durationSeconds: 5400,
                seek: jest.fn(),
                restarting: true,
                restartPlays,
                toggleRestartPlay,
            }),
        });

        expect(adapter.state().status).toBe('loading');
        adapter.commands.togglePlay();
        expect(toggleRestartPlay).toHaveBeenCalledTimes(1);
        expect(adapter.state().status).toBe('paused');
        expect(video.play).not.toHaveBeenCalled();
        expect(video.pause).not.toHaveBeenCalled();
        adapter.commands.togglePlay();
        expect(toggleRestartPlay).toHaveBeenCalledTimes(2);
        expect(adapter.state().status).toBe('loading');
        expect(video.play).not.toHaveBeenCalled();

        // Without a burst, the element's own status, as before.
        adapter.attach(video, {
            isLive: () => false,
            timeline: () => ({
                offsetSeconds: 72,
                durationSeconds: 5400,
                seek: jest.fn(),
            }),
        });
        expect(adapter.state().status).toBe('idle');
        // Not restarting: the element's own status and Play/Pause, even
        // with the relay's members there (the player always hands them).
        const toggleOutside = jest.fn();
        adapter.attach(video, {
            isLive: () => false,
            timeline: () => ({
                offsetSeconds: 72,
                durationSeconds: 5400,
                seek: jest.fn(),
                restarting: false,
                restartPlays: true,
                toggleRestartPlay: toggleOutside,
            }),
        });
        expect(adapter.state().status).toBe('idle');
        adapter.commands.togglePlay();
        expect(toggleOutside).not.toHaveBeenCalled();
        expect(video.play).toHaveBeenCalledTimes(1);
    });

    // 3R-ESPACE-DEFILE-PAGE (Hugo, 7 Dec 2026: « espace fait descendre la
    // page et ne met pas en pause le lecteur »): a burst's restart that plays
    // shows the loading, and the controls still let Space and the button
    // through to it — C2 was out of their reach. A click on the picture
    // keeps waiting.
    it('lets Space and the button reach a burst restart that loads', () => {
        const video = createVideo({ networkState: 0, paused: true });
        adapter.attach(video, {
            isLive: () => false,
            timeline: () => ({
                offsetSeconds: 72,
                durationSeconds: 5400,
                seek: jest.fn(),
                restarting: true,
                restartPlays: true,
                toggleRestartPlay: jest.fn(),
            }),
        });
        const vm = createControlsViewModel({
            state: adapter.state,
            capabilities: adapter.capabilities,
            volume: signal(1),
            isFullscreen: signal(false),
            canFullscreenNative: () => true,
            showControls: signal(true),
            autoHideVisible: signal(true),
            anyMenuOpen: signal(false),
        });

        expect(adapter.state().status).toBe('loading');
        expect(vm.canTogglePlay()).toBe(true);
        expect(vm.canTogglePlayFromSurface()).toBe(false);
    });

    it('falls back to the element duration when getDuration returns NaN', () => {
        const video = createVideo({ duration: 90, seekableLength: 1 });
        adapter.attach(video, { getDuration: () => NaN });

        const state = adapter.state();
        expect(state.isLive).toBe(false);
        expect(state.durationSeconds).toBe(90);
    });

    it('is not stalled when paused with partial data, but stalls while buffering', () => {
        const paused = createVideo({
            paused: true,
            readyState: 2,
            duration: 120,
        });
        adapter.attach(paused, { isLive: () => false });
        expect(adapter.state().stalled).toBe(false);

        const buffering = createVideo({
            paused: false,
            ended: false,
            readyState: 2,
            duration: 120,
        });
        const bufferingAdapter = new WebVideoControlsAdapter();
        bufferingAdapter.attach(buffering, { isLive: () => false });
        expect(bufferingAdapter.state().stalled).toBe(true);
        bufferingAdapter.detach();
    });

    it('maps error and ended status from the video element', () => {
        const errorVideo = createVideo({
            error: { code: 4 } as MediaError,
        });
        adapter.attach(errorVideo);
        expect(adapter.state().status).toBe('error');

        const endedAdapter = new WebVideoControlsAdapter();
        endedAdapter.attach(createVideo({ ended: true }));
        expect(endedAdapter.state().status).toBe('ended');
        endedAdapter.detach();
    });

    it('recomputes state when media events fire', () => {
        const video = createVideo({ paused: true });
        adapter.attach(video, { isLive: () => false });
        expect(adapter.state().status).toBe('paused');

        Object.defineProperty(video, 'paused', {
            configurable: true,
            value: false,
        });
        video.dispatchEvent(new Event('play'));
        expect(adapter.state().status).toBe('playing');
    });

    it('refreshes cached engine getter state only when explicitly invalidated', () => {
        let audioTracks: PlayerTrack[] = [
            { id: 0, label: 'English', selected: true },
        ];
        let subtitleTracks: PlayerTrack[] = [];
        let duration = 90;
        let live = false;
        const video = createVideo({ duration: 90, seekableLength: 1 });
        adapter.attach(video, {
            getAudioTracks: () => audioTracks,
            setAudioTrack: jest.fn(),
            getSubtitleTracks: () => subtitleTracks,
            setSubtitleTrack: jest.fn(),
            getDuration: () => duration,
            isLive: () => live,
        });

        expect(adapter.capabilities().audioTracks).toBe(false);
        expect(adapter.capabilities().subtitles).toBe(false);
        expect(adapter.state().durationSeconds).toBe(90);
        expect(adapter.state().isLive).toBe(false);

        audioTracks = [
            { id: 0, label: 'English', selected: true },
            { id: 1, label: 'German', selected: false },
        ];
        subtitleTracks = [{ id: 2, label: 'English', selected: true }];
        duration = 180;
        live = true;

        expect(adapter.capabilities().audioTracks).toBe(false);
        expect(adapter.capabilities().subtitles).toBe(false);
        expect(adapter.state().durationSeconds).toBe(90);
        expect(adapter.state().isLive).toBe(false);

        adapter.refresh();

        expect(adapter.capabilities().audioTracks).toBe(true);
        expect(adapter.capabilities().subtitles).toBe(true);
        expect(adapter.state().durationSeconds).toBeNull();
        expect(adapter.state().isLive).toBe(true);
        expect(adapter.state().audioTracks).toEqual(audioTracks);
        expect(adapter.state().subtitleTracks).toEqual(subtitleTracks);
    });

    it('delegates play/pause/seek/volume/speed commands to the element', () => {
        const video = createVideo({ duration: 100, paused: true });
        adapter.attach(video, { isLive: () => false });

        adapter.commands.togglePlay();
        expect(video.play).toHaveBeenCalled();

        adapter.commands.seekTo(42);
        expect(video.currentTime).toBe(42);

        adapter.commands.seekBy(10);
        expect(video.currentTime).toBe(52);

        adapter.commands.setVolume(0.25);
        expect(video.volume).toBe(0.25);
        expect(video.muted).toBe(false);

        adapter.commands.setVolume(0);
        expect(video.muted).toBe(true);

        adapter.commands.setPlaybackSpeed(1.5);
        expect(video.playbackRate).toBe(1.5);
    });

    it('clamps seekTo to the finite duration', () => {
        const video = createVideo({ duration: 60 });
        adapter.attach(video, { isLive: () => false });

        adapter.commands.seekTo(999);
        expect(video.currentTime).toBe(60);
        adapter.commands.seekTo(-5);
        expect(video.currentTime).toBe(0);
    });

    it('gates capabilities: no recording, the picture formats offered', () => {
        adapter.attach(createVideo({ duration: 100 }), {
            isLive: () => false,
        });
        const caps = adapter.capabilities();
        // C125: the recorder is gone, so no capability names it.
        expect('recording' in caps).toBe(false);
        expect(caps.aspectRatio).toBe(true);
        expect(caps.seek).toBe(true);
        expect(caps.volume).toBe(true);
        expect(caps.playbackSpeed).toBe(true);
        expect(caps.fullscreen).toBe(true);
    });

    it('enables audioTracks only when more than one track is exposed', () => {
        const single: PlayerTrack[] = [{ id: 0, label: 'EN', selected: true }];
        const multi: PlayerTrack[] = [
            { id: 0, label: 'EN', selected: true },
            { id: 1, label: 'DE', selected: false },
        ];

        adapter.attach(createVideo(), {
            getAudioTracks: () => single,
            setAudioTrack: jest.fn(),
        });
        expect(adapter.capabilities().audioTracks).toBe(false);

        const multiAdapter = new WebVideoControlsAdapter();
        multiAdapter.attach(createVideo(), {
            getAudioTracks: () => multi,
            setAudioTrack: jest.fn(),
        });
        expect(multiAdapter.capabilities().audioTracks).toBe(true);
        expect(multiAdapter.state().audioTracks).toEqual(multi);
        multiAdapter.detach();
    });

    it('enables subtitles when any subtitle track is present', () => {
        const subtitles: PlayerTrack[] = [
            { id: 0, label: 'EN', selected: true },
        ];
        adapter.attach(createVideo(), {
            getSubtitleTracks: () => subtitles,
            setSubtitleTrack: jest.fn(),
        });
        expect(adapter.capabilities().subtitles).toBe(true);
        expect(adapter.state().subtitlesEnabled).toBe(true);
    });

    it('refreshes track state after synchronous selection commands', () => {
        let audioTracks: PlayerTrack[] = [
            { id: 1, label: 'English', selected: true },
            { id: 2, label: 'German', selected: false },
        ];
        let subtitleTracks: PlayerTrack[] = [
            { id: 3, label: 'English', selected: false },
        ];
        const setAudioTrack = jest.fn((id: number) => {
            audioTracks = audioTracks.map((track) => ({
                ...track,
                selected: track.id === id,
            }));
        });
        const setSubtitleTrack = jest.fn((id: number) => {
            subtitleTracks = subtitleTracks.map((track) => ({
                ...track,
                selected: track.id === id,
            }));
        });
        adapter.attach(createVideo(), {
            getAudioTracks: () => audioTracks,
            setAudioTrack,
            getSubtitleTracks: () => subtitleTracks,
            setSubtitleTrack,
        });
        expect(adapter.state().audioTracks[0].selected).toBe(true);
        expect(adapter.state().subtitlesEnabled).toBe(false);

        adapter.commands.setAudioTrack(2);
        adapter.commands.setSubtitleTrack(3);

        expect(setAudioTrack).toHaveBeenCalledWith(2);
        expect(setSubtitleTrack).toHaveBeenCalledWith(3);
        expect(adapter.state().audioTracks[1].selected).toBe(true);
        expect(adapter.state().subtitlesEnabled).toBe(true);
    });

    it('gates series navigation on context + VOD', () => {
        const nav = signal<SeriesPlaybackNavigation | null>({
            canPrevious: true,
            canNext: false,
            autoplayEnabled: true,
        });
        const video = createVideo({ duration: 100 });
        adapter.attach(video, { isLive: () => false });
        adapter.setContext({ seriesNavigation: nav });

        expect(adapter.capabilities().seriesNavigation).toBe(true);
        expect(adapter.state().canPreviousEpisode).toBe(true);
        expect(adapter.state().canNextEpisode).toBe(false);
    });

    it('reflects host series-navigation signal updates made AFTER setContext', () => {
        const nav = signal<SeriesPlaybackNavigation | null>({
            canPrevious: false,
            canNext: false,
            autoplayEnabled: true,
        });
        const video = createVideo({ duration: 100 });
        adapter.attach(video, { isLive: () => false });
        adapter.setContext({ seriesNavigation: nav });

        expect(adapter.state().canPreviousEpisode).toBe(false);
        expect(adapter.state().canNextEpisode).toBe(false);

        // Host pushes an update to the SAME signal after setContext.
        nav.set({ canPrevious: true, canNext: true, autoplayEnabled: true });

        expect(adapter.capabilities().seriesNavigation).toBe(true);
        expect(adapter.state().canPreviousEpisode).toBe(true);
        expect(adapter.state().canNextEpisode).toBe(true);

        // Clearing the navigation reactively disables the capability.
        nav.set(null);
        expect(adapter.capabilities().seriesNavigation).toBe(false);
    });

    it('disables series navigation for live streams', () => {
        const nav = signal<SeriesPlaybackNavigation | null>({
            canPrevious: true,
            canNext: true,
            autoplayEnabled: true,
        });
        adapter.attach(createVideo({ duration: Infinity }), {
            isLive: () => true,
        });
        adapter.setContext({ seriesNavigation: nav });

        expect(adapter.capabilities().seriesNavigation).toBe(false);
        expect(adapter.state().canPreviousEpisode).toBe(false);
        expect(adapter.state().canNextEpisode).toBe(false);
    });

    it('removes listeners on detach', () => {
        const video = createVideo();
        const removeSpy = jest.spyOn(video, 'removeEventListener');
        adapter.attach(video);
        adapter.detach();
        expect(removeSpy).toHaveBeenCalledWith('play', expect.any(Function));
        expect(removeSpy).toHaveBeenCalledWith(
            'timeupdate',
            expect.any(Function)
        );
    });
});
