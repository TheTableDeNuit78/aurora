import {
    TEST_CHANNEL,
    cleanupSharedControlsTests,
    configureSharedControlsTests,
    hlsInstances,
    mpegTsInstances,
    mpegTsIsSupported,
    renderSharedControls,
    type SharedControlsFixture,
} from './html-video-player.component.shared-controls.spec-fixtures';

/**
 * APK-MOBILE.md, 3.19: « Une chaîne en direct, écran éteint : la connexion à
 * ton fournisseur se ferme tout de suite […] au retour, la chaîne repart au
 * direct. Un film garde sa seconde. »
 */
describe('HtmlVideoPlayerComponent in the phone app, hidden', () => {
    let HtmlVideoPlayerComponent: typeof import('./html-video-player.component').HtmlVideoPlayerComponent;
    const page = globalThis as { AuroraPhone?: unknown };
    const fixtures: SharedControlsFixture[] = [];
    const LIVE_TS = { ...TEST_CHANNEL, url: 'https://example.test/live/1.ts' };
    const FILM = { ...TEST_CHANNEL, url: 'https://example.test/movie/1.mp4' };

    beforeAll(async () => {
        ({ HtmlVideoPlayerComponent } =
            await import('./html-video-player.component'));
    });

    beforeEach(async () => {
        page.AuroraPhone = { tell: jest.fn() };
        await configureSharedControlsTests(HtmlVideoPlayerComponent);
        mpegTsIsSupported.mockReturnValue(true);
    });

    afterEach(() => {
        cleanupSharedControlsTests(fixtures);
        delete page.AuroraPhone;
        document.body.replaceChildren();
    });

    function open(channel = LIVE_TS, isLive = true) {
        const { component, fixture, controls } = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            { channel, isLive }
        );
        // In the page, as its events are heard there.
        document.body.appendChild(fixture.nativeElement);
        const video = component.videoPlayer.nativeElement;
        const load = jest.spyOn(video, 'load').mockClear();
        return { component, controls, fixture, video, load };
    }

    /** What `phone.js` says as the app is hidden; `playing`: what it cut. */
    function leave(...playing: HTMLVideoElement[]): void {
        window.dispatchEvent(
            new CustomEvent('aurora:leave', {
                detail: { playing, waitUntil: jest.fn() },
            })
        );
    }

    function back(): void {
        window.dispatchEvent(
            new CustomEvent('aurora:app', {
                detail: { order: 'back', args: [] },
            })
        );
    }

    it('gives the channel’s connection back at once, and tunes it again on the way back', () => {
        const { video, load } = open();

        leave(video);
        expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
        expect(load).toHaveBeenCalledTimes(1);
        // Said again to a page that was still opening.
        leave();
        expect(load).toHaveBeenCalledTimes(1);
        expect(mpegTsInstances).toHaveLength(1);

        back();
        expect(mpegTsInstances).toHaveLength(2);
        expect(mpegTsInstances[1].load).toHaveBeenCalledTimes(1);
        // It plays: only once.
        video.dispatchEvent(new Event('play'));
        back();
        expect(mpegTsInstances).toHaveLength(2);
    });

    it('an HLS channel too', () => {
        const { video } = open(TEST_CHANNEL);

        leave(video);
        expect(hlsInstances[0].destroy).toHaveBeenCalledTimes(1);
        back();
        expect(hlsInstances).toHaveLength(2);
    });

    it('a channel in pause waits for « Lecture », which stays', () => {
        const { video, controls, fixture } = open();

        leave();
        expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
        back();
        fixture.detectChanges();
        expect(mpegTsInstances).toHaveLength(1);
        expect(controls?.canTogglePlay()).toBe(true);

        const play = jest.spyOn(video, 'play').mockClear();
        controls?.togglePlay();
        expect(play).toHaveBeenCalledTimes(1);
        video.dispatchEvent(new Event('play'));
        expect(mpegTsInstances).toHaveLength(2);
    });

    it('a channel that starts once hidden is cut too, and plays on the way back', () => {
        const { component, video } = open();
        leave(video);
        component.playChannel({
            ...LIVE_TS,
            url: 'https://example.test/live/2.ts',
        });
        expect(mpegTsInstances).toHaveLength(2);

        video.dispatchEvent(new Event('play'));
        expect(mpegTsInstances[1].destroy).toHaveBeenCalledTimes(1);
        back();
        expect(mpegTsInstances).toHaveLength(3);
    });

    it('another channel chosen meanwhile is the only one to play', () => {
        const { component, video } = open();
        leave();
        back();
        component.playChannel({
            ...LIVE_TS,
            url: 'https://example.test/live/2.ts',
        });
        video.dispatchEvent(new Event('play'));

        expect(mpegTsInstances).toHaveLength(2);
    });

    it('a film keeps its source, and its place', () => {
        const { video, load } = open(FILM, false);

        leave(video);
        back();
        video.dispatchEvent(new Event('play'));

        expect(load).not.toHaveBeenCalled();
        expect(video.querySelector('source')?.src).toBe(FILM.url);
    });

    it('hears nothing more once closed, nor in a browser', () => {
        const { fixture, video, load } = open();
        fixture.destroy();
        load.mockClear();
        leave(video);
        expect(load).not.toHaveBeenCalled();

        delete page.AuroraPhone;
        const browser = open();
        leave(browser.video);
        expect(browser.load).not.toHaveBeenCalled();
    });
});
