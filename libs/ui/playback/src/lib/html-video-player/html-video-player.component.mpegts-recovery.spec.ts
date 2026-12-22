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
