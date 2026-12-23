import {
    TEST_CHANNEL,
    cleanupSharedControlsTests,
    configureSharedControlsTests,
    mpegTsInstances,
    mpegTsIsSupported,
    renderSharedControls,
    type SharedControlsFixture,
} from './html-video-player.component.shared-controls.spec-fixtures';

/**
 * H26-5-1b — Hugo, 26 nov. 2026 à 23:48 : « quand je regarde un direct j'ai
 * souvent : Impossible de charger le flux alors que ma co va tres bien ».
 * A live channel read by mpegts.js (the `.ts` format) must come back by itself
 * when the provider cuts or closes its stream, instead of the failure panel
 * or a frozen picture.
 */
describe('HtmlVideoPlayerComponent MPEG-TS live recovery', () => {
    let HtmlVideoPlayerComponent: typeof import('./html-video-player.component').HtmlVideoPlayerComponent;
    const fixtures: SharedControlsFixture[] = [];
    const LIVE_TS = { ...TEST_CHANNEL, url: 'https://example.test/live/1.ts' };
    const cutInfo = { code: -1, msg: 'Fetch stream meet Early-EOF' };

    beforeAll(async () => {
        ({ HtmlVideoPlayerComponent } =
            await import('./html-video-player.component'));
    });

    beforeEach(async () => {
        jest.useFakeTimers();
        await configureSharedControlsTests(HtmlVideoPlayerComponent);
        mpegTsIsSupported.mockReturnValue(true);
    });

    afterEach(() => {
        cleanupSharedControlsTests(fixtures);
        mpegTsIsSupported.mockReturnValue(false);
        jest.useRealTimers();
    });

    function playLive() {
        const rendered = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            { channel: LIVE_TS, isLive: true }
        );
        const issues: unknown[] = [];
        rendered.component.playbackIssue.subscribe((issue) => {
            if (issue) issues.push(issue);
        });
        return { ...rendered, engine: mpegTsInstances[0], issues };
    }

    it('starts a new engine on the same channel when the provider cuts a playing stream, without the panel', () => {
        const { engine, issues } = playLive();
        engine.emit('media_info');

        engine.emit('error', 'NetworkError', 'UnrecoverableEarlyEof', cutInfo);
        jest.runOnlyPendingTimers();

        expect(issues).toEqual([]);
        expect(engine.destroy).toHaveBeenCalledTimes(1);
        expect(mpegTsInstances).toHaveLength(2);
        expect(mpegTsInstances[1].load).toHaveBeenCalledTimes(1);
        expect(mpegTsInstances[1].attachMediaElement).toHaveBeenCalledTimes(1);
    });

    it('starts a new engine when the provider closes a playing stream', () => {
        const { engine, issues } = playLive();
        engine.emit('media_info');

        engine.emit('loading_complete');
        jest.runOnlyPendingTimers();

        expect(issues).toEqual([]);
        expect(mpegTsInstances).toHaveLength(2);
    });

    it('keeps the panel when the channel never played', () => {
        const { engine, issues } = playLive();

        engine.emit('error', 'NetworkError', 'HttpStatusCodeInvalid', {
            code: 403,
            msg: 'Forbidden',
        });
        jest.runOnlyPendingTimers();

        expect(issues).toEqual([
            expect.objectContaining({ code: 'network-error', httpStatus: 403 }),
        ]);
        expect(mpegTsInstances).toHaveLength(1);
    });

    // 3R-DIRECT-REPREND-PLACE-SANS-DEMANDER-F8.
    it.each([
        ['cut', ['error', 'NetworkError', 'UnrecoverableEarlyEof', cutInfo]],
        ['closed', ['loading_complete']],
    ] as const)(
        'asks for the place of a channel the provider %s, and shows the failure when it is taken',
        async (_how, [event, ...args]) => {
            const ask = jest.fn().mockResolvedValue('full');
            const { fixture, component, issues } = playLive();
            fixture.componentRef.setInput('askPlace', ask);
            component.playChannel(LIVE_TS);
            const engine = mpegTsInstances[1];
            engine.emit('media_info');
            engine.emit(event, ...args);
            expect(issues).toEqual([]);

            await jest.advanceTimersByTimeAsync(0);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(issues).toEqual([
                expect.objectContaining({ code: 'network-error' }),
            ]);
            await jest.advanceTimersByTimeAsync(60_000);
            expect(mpegTsInstances).toHaveLength(2);

            // His start asks again, and the channel comes back.
            ask.mockResolvedValue('free');
            component.playChannel(LIVE_TS);
            mpegTsInstances[2].emit('media_info');
            mpegTsInstances[2].emit(event, ...args);
            await jest.advanceTimersByTimeAsync(0);
            expect(mpegTsInstances).toHaveLength(4);
            expect(issues).toHaveLength(1);
        }
    );

    it('shows the failure of a channel the provider closes again and again', () => {
        const { issues } = playLive();
        for (let closed = 0; closed < 31; closed++) {
            expect(issues).toEqual([]);
            mpegTsInstances[closed].emit('media_info');
            mpegTsInstances[closed].emit('loading_complete');
            jest.advanceTimersByTime(8_000);
        }
        expect(mpegTsInstances).toHaveLength(31);
        expect(issues).toEqual([
            expect.objectContaining({ code: 'network-error' }),
        ]);
    });

    /** The element's own error, once mpegts.js ended its media source. */
    function failElement(video: HTMLVideoElement): void {
        Object.defineProperty(video, 'error', {
            configurable: true,
            value: { code: 4, message: 'MEDIA_ELEMENT_ERROR: Format error' },
        });
        video.dispatchEvent(new Event('error'));
    }

    // 3R-VERSIONS-CHAINE-VIDE-TS-F4 (20 Dec 2026): a dead channel answers 200
    // without a byte. Direct read nothing of it in .ts, so the bar of the
    // channel's other versions (C236 a) never came.
    it('says the server answered a channel closed without a picture', () => {
        const { component, engine, issues } = playLive();

        engine.emit('loading_complete');
        failElement(component.videoPlayer.nativeElement);

        expect(issues).toEqual([
            expect.objectContaining({
                nativeErrorCode: 4,
                sourceAnsweredEmpty: true,
            }),
        ]);
        expect(mpegTsInstances).toHaveLength(1);
    });

    it('says no such thing of a picture that came, a stream not over, nor the next channel', () => {
        const { component, engine, issues } = playLive();
        const video = component.videoPlayer.nativeElement;

        failElement(video);
        engine.emit('media_info');
        engine.emit('loading_complete');
        failElement(video);

        component.playChannel({
            ...LIVE_TS,
            url: 'https://example.test/live/2.ts',
        });
        mpegTsInstances[1].emit('loading_complete');
        component.playChannel({
            ...LIVE_TS,
            url: 'https://example.test/live/3.ts',
        });
        failElement(video);

        expect(issues).toHaveLength(3);
        for (const issue of issues)
            expect(issue).not.toHaveProperty('sourceAnsweredEmpty');
    });

    it('ignores the events of the engine it replaced', () => {
        const { engine, issues } = playLive();
        engine.emit('media_info');
        engine.emit('error', 'NetworkError', 'UnrecoverableEarlyEof', cutInfo);
        jest.runOnlyPendingTimers();

        engine.emit('error', 'NetworkError', 'HttpStatusCodeInvalid', {
            code: 403,
        });
        jest.runOnlyPendingTimers();

        expect(issues).toEqual([]);
        expect(mpegTsInstances).toHaveLength(2);
    });

    // 3R-MPEGTS-REPRISE-IMAGE-SANS-FIN-F4: jsdom's element never plays, as a
    // channel whose media fails at once; each restart takes the provider 12 s.
    it('shows the panel for a channel that never plays again, however slow its restarts', () => {
        const { issues } = playLive();
        for (let engine = 0; engine < 4; engine++) {
            expect(issues).toEqual([]);
            expect(mpegTsInstances).toHaveLength(engine + 1);
            mpegTsInstances[engine].emit('media_info');
            mpegTsInstances[engine].emit(
                'error',
                'MediaError',
                'MediaMSEError',
                {}
            );
            jest.advanceTimersByTime(12_000);
        }
        expect(issues).toHaveLength(1);
        expect(mpegTsInstances).toHaveLength(4);
    });

    it('drops a pending restart when another channel starts', () => {
        const { component, engine } = playLive();
        engine.emit('media_info');
        engine.emit('loading_complete');

        component.playChannel({
            ...LIVE_TS,
            url: 'https://example.test/live/2.ts',
        });
        jest.runOnlyPendingTimers();

        expect(mpegTsInstances).toHaveLength(2);
        expect(mpegTsInstances[1].load).toHaveBeenCalledTimes(1);
    });
});
