import { Component, Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import {
    VideoPlayer,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { ErrorDetails } from 'hls.js';
import {
    forgetSoundlessFilms,
    isSoundlessFilm,
    rememberSoundlessFilm,
} from '../html-video-player/html-video-audio-relay-sound';
import {
    forgetNoPictureFilms,
    isNoPictureFilm,
} from '../html-video-player/html-video-no-picture';
import { WebPlayerLiveAutoFormat } from './web-player-live-auto-format';

@Component({ template: '' })
class Host {}

const failure: PlaybackDiagnostic = {
    code: PlaybackDiagnosticCode.NetworkError,
    source: PlaybackDiagnosticSource.Hls,
    sourceUrl: '',
    container: 'm3u8',
    player: 'html5',
    httpStatus: 403,
    audioCodecs: [],
    videoCodecs: [],
};
const source: ResolvedPortalPlayback = {
    streamUrl: 'https://fixture.test/stream.php?token=synthetic&extension=m3u8',
    liveAutoTsUrl:
        'https://fixture.test/other.php?token=synthetic&extension=ts',
    title: 'Fixture',
    isLive: true,
    userAgent: 'fixture',
    headers: { Authorization: 'Bearer synthetic' },
};
const TS = source.liveAutoTsUrl as string;
const MUTE = { mute: true, relayed: true, black: false };

describe('Auto live source-format attempt lifecycle', () => {
    const playback = signal<ResolvedPortalPlayback | null>(source);
    const sessionKey = signal('playlist-a/channel-1');
    const player = signal(VideoPlayer.Html5Player);
    const intent = signal(0);
    const autoEnabled = signal(true);
    let controller: WebPlayerLiveAutoFormat;
    let fixture: ReturnType<typeof TestBed.createComponent<Host>>;
    beforeEach(() => {
        playback.set({ ...source });
        sessionKey.set('playlist-a/channel-1');
        player.set(VideoPlayer.Html5Player);
        intent.set(0);
        autoEnabled.set(true);
        fixture = TestBed.createComponent(Host);
        controller = new WebPlayerLiveAutoFormat({
            playback,
            sessionKey,
            player,
            intent,
            autoEnabled,
            injector: fixture.debugElement.injector.get(Injector),
        });
        fixture.detectChanges();
    });
    afterEach(() => {
        controller.destroy();
        fixture.destroy();
        forgetSoundlessFilms();
        forgetNoPictureFilms();
    });
    async function render() {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    it('waits for the old transport render, preserves the whole payload and consumes only one attempt', async () => {
        expect(controller.tryFallback(failure)).toBe(true);
        expect(controller.pending()).toBe(true);
        expect(controller.playback()).toBe(playback());
        expect(controller.tryFallback(failure)).toBe(false);
        await render();
        expect(controller.playback()).toEqual({
            ...source,
            streamUrl: source.liveAutoTsUrl,
            liveAutoTsUrl: undefined,
        });
        const mounted = controller.playback();
        controller.started();
        expect(controller.playback()).toBe(mounted);
        expect(controller.tryFallback(failure)).toBe(false);
        intent.update((n) => n + 1);
        expect(controller.playback()?.streamUrl).toBe(source.liveAutoTsUrl);
        player.set(VideoPlayer.Html5Player);
        expect(controller.playback()?.streamUrl).toBe(source.liveAutoTsUrl);
    });
    it('does not downgrade after actual playing', () => {
        controller.started();
        expect(controller.tryFallback(failure)).toBe(false);
    });
    it.each([0, 200, undefined])(
        'does not guess from HTTP status %s',
        (httpStatus) => {
            expect(controller.tryFallback({ ...failure, httpStatus })).toBe(
                false
            );
        }
    );
    it.each([
        PlaybackDiagnosticCode.UnknownPlaybackError,
        PlaybackDiagnosticCode.DrmOrEncryption,
        PlaybackDiagnosticCode.MediaDecodeError,
    ])('does not downgrade %s', (code) => {
        expect(controller.tryFallback({ ...failure, code })).toBe(false);
    });
    it.each(['key', 'media', 'unknown'] as const)(
        'does not downgrade HLS %s failures even with an HTTP status',
        (stage) => {
            expect(
                controller.tryFallback({
                    ...failure,
                    hls: {
                        engineType: 'unknown',
                        engineDetails: ErrorDetails.KEY_LOAD_ERROR,
                        disposition: 'fatal',
                        stage,
                        failure: 'http',
                        httpStatus: 403,
                    },
                })
            ).toBe(false);
        }
    );
    it('respects manual preference changes before the failure and before pending completion', async () => {
        autoEnabled.set(false);
        expect(controller.tryFallback(failure)).toBe(false);
        autoEnabled.set(true);
        expect(controller.tryFallback(failure)).toBe(true);
        autoEnabled.set(false);
        await render();
        expect(controller.playback()).toBe(playback());
    });
    it('ignores a delayed completion after another playlist or channel takes ownership', async () => {
        controller.tryFallback(failure);
        sessionKey.set('playlist-b/channel-1');
        playback.set({ ...source, title: 'Other playlist' });
        await render();
        expect(controller.playback()).toBe(playback());
        expect(controller.tryFallback(failure)).toBe(true);
        await render();
        expect(controller.playback()?.streamUrl).toBe(source.liveAutoTsUrl);
    });
    it('cancels on disposal and does not transfer attempts to another mounted session', async () => {
        controller.tryFallback(failure);
        controller.destroy();
        await render();
        expect(controller.playback()).toBe(playback());
        expect(controller.tryFallback(failure)).toBe(false);
    });
    it('does not rearm when same-session source metadata refreshes', async () => {
        controller.tryFallback(failure);
        await render();
        playback.set({ ...source, title: 'Refreshed' });
        expect(controller.playback()?.streamUrl).toBe(source.liveAutoTsUrl);
        expect(controller.playback()?.title).toBe('Refreshed');
        playback.set({ ...source, streamUrl: 'https://other.test/live.m3u8' });
        expect(controller.playback()?.streamUrl).toBe(
            'https://other.test/live.m3u8'
        );
        expect(controller.tryFallback(failure)).toBe(false);
    });
    // DEFAUT-CHAINE-MUETTE-SANS-RELEVE (25 Dec 2026): under the same tile, the
    // version that takes over has a TS of its own, never tried.
    it.each(['failed', 'played'])(
        'tries the TS of another version once, the first one having %s, and none twice',
        async (before) => {
            if (before === 'failed') controller.tryFallback(failure);
            else controller.started();
            await render();
            const other = {
                ...source,
                streamUrl: 'https://fixture.test/other-version.m3u8',
                liveAutoTsUrl: 'https://fixture.test/other-version.ts',
            };
            playback.set(other);
            expect(controller.playback()).toBe(other);
            expect(controller.tryFallback(failure)).toBe(true);
            await render();
            expect(controller.playback()?.streamUrl).toBe(other.liveAutoTsUrl);
            expect(controller.tryFallback(failure)).toBe(false);
            if (before === 'failed') {
                playback.set({ ...source });
                expect(controller.tryFallback(failure)).toBe(false);
            }
        }
    );
    it.each([
        { isLive: false },
        { liveAutoTsUrl: undefined },
        { drm: {} },
        { contentInfo: {} },
    ])(
        'excludes VOD, catchup, missing advertisement and DRM: %j',
        (overrides) => {
            rememberSoundlessFilm(TS);
            playback.set({ ...source, ...overrides } as ResolvedPortalPlayback);
            expect(controller.playback()).toBe(playback());
            expect(controller.tryFallback(failure)).toBe(false);
            expect(controller.playTs(MUTE)).toBe(false);
        }
    );

    // DEFAUT-CHAINE-SON-AC3-PAR-LA-LISTE-F7: hls.js leaves Dolby out.
    describe('a list whose sound does not play', () => {
        it('goes to its TS though its picture plays; a TS that fails, whatever it says, gives its mute list back, once', async () => {
            controller.started();
            expect(controller.playTs(MUTE)).toBe(true);
            // Its engine asks the relay at once.
            expect(isSoundlessFilm(TS)).toBe(true);
            expect(controller.playTs(MUTE)).toBe(false);
            await render();
            expect(controller.playback()?.streamUrl).toBe(TS);

            const refused = {
                ...failure,
                code: PlaybackDiagnosticCode.UnknownPlaybackError,
                httpStatus: undefined,
            };
            expect(controller.tryFallback(refused)).toBe(true);
            expect(controller.tryFallback(refused)).toBe(false);
            await render();
            expect(controller.playback()).toBe(playback());
            expect(isSoundlessFilm(TS)).toBe(false);
            expect(controller.playTs(MUTE)).toBe(false);
            expect(controller.tryFallback(failure)).toBe(false);
        });

        it.each([
            ['played', MUTE],
            ['has a black list', { ...MUTE, black: true }],
        ])('shows the failure of a TS that %s', async (why, sound) => {
            controller.playTs(sound);
            await render();
            if (why === 'played') controller.started();
            expect(controller.tryFallback(failure)).toBe(false);
            expect(controller.playback()?.streamUrl).toBe(TS);
        });

        it.each([
            { mute: false, relayed: false, black: true },
            { mute: true, relayed: false, black: false },
        ])('keeps the relay out of a TS that plays a sound: %j', (sound) => {
            expect(controller.playTs(sound)).toBe(true);
            expect(isSoundlessFilm(TS)).toBe(false);
        });

        // DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: hls.js leaves MPEG-2 out too.
        it.each([
            [
                'of an old kind is converted',
                { oldPicture: true as const },
                true,
            ],
            ['that plays is not', {}, false],
        ])('goes to the relay, where a picture %s', (_what, picture, told) => {
            const sound = { ...MUTE, mute: false, black: true, ...picture };
            expect(controller.playTs(sound)).toBe(true);
            expect(isSoundlessFilm(TS)).toBe(true);
            expect(isNoPictureFilm(TS)).toBe(told);
        });

        it('is not opened again: its TS comes first, and its list still after it', async () => {
            rememberSoundlessFilm(TS);
            sessionKey.set('playlist-a/channel-2');
            expect(controller.playback()?.streamUrl).toBe(TS);
            expect(controller.pending()).toBe(false);
            expect(controller.tryFallback(failure)).toBe(true);
            await render();
            expect(controller.playback()).toBe(playback());
        });

        it('has its TS again when another version was played meanwhile', async () => {
            controller.playTs(MUTE);
            await render();
            const other = {
                ...source,
                streamUrl: 'https://fixture.test/other-version.m3u8',
                liveAutoTsUrl: 'https://fixture.test/other-version.ts',
            };
            playback.set(other);
            expect(controller.playback()).toBe(other);
            playback.set({ ...source });
            expect(controller.playback()?.streamUrl).toBe(TS);
        });

        it('stays as it is under a format he chose', () => {
            autoEnabled.set(false);
            expect(controller.playTs(MUTE)).toBe(false);
            rememberSoundlessFilm(TS);
            sessionKey.set('playlist-a/channel-2');
            expect(controller.playback()).toBe(playback());
        });
    });
});
