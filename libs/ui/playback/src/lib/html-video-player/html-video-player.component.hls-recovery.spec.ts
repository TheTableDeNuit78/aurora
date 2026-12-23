import { ErrorDetails, ErrorTypes } from 'hls.js';
import {
    MockHls,
    TEST_CHANNEL,
    cleanupSharedControlsTests,
    configureSharedControlsTests,
    hlsInstances,
    renderSharedControls,
    type SharedControlsFixture,
} from './html-video-player.component.shared-controls.spec-fixtures';

/**
 * H26-5-1 — Hugo, 26 nov. 2026 à 23:48 : « quand je regarde un direct j'ai
 * souvent : Impossible de charger le flux alors que ma co va tres bien ».
 * A live channel that played must come back by itself after a fatal hls.js
 * error, instead of the failure panel.
 */
describe('HtmlVideoPlayerComponent HLS recovery', () => {
    let HtmlVideoPlayerComponent: typeof import('./html-video-player.component').HtmlVideoPlayerComponent;
    const fixtures: SharedControlsFixture[] = [];

    beforeAll(async () => {
        ({ HtmlVideoPlayerComponent } =
            await import('./html-video-player.component'));
    });

    beforeEach(async () => {
        jest.useFakeTimers();
        await configureSharedControlsTests(HtmlVideoPlayerComponent);
    });

    afterEach(() => {
        cleanupSharedControlsTests(fixtures);
        jest.useRealTimers();
    });

    function playLive() {
        const rendered = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            { channel: TEST_CHANNEL, isLive: true }
        );
        const issues: unknown[] = [];
        rendered.component.playbackIssue.subscribe((issue) => {
            if (issue) issues.push(issue);
        });
        return { ...rendered, hls: hlsInstances[0], issues };
    }

    it('reloads a playing live channel whose segment answered 404, without the failure panel', () => {
        const { component, hls, issues } = playLive();
        const reconnecting = jest.fn();
        component.playbackReconnecting.subscribe(reconnecting);
        hls.emit(MockHls.Events.FRAG_BUFFERED);
        hls.loadSource.mockClear();

        hls.emit(MockHls.Events.ERROR, {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.FRAG_LOAD_ERROR,
            fatal: true,
            response: { code: 404, text: '' },
        });
        expect(reconnecting).toHaveBeenCalledTimes(1);
        jest.runOnlyPendingTimers();

        expect(issues).toEqual([]);
        expect(hls.loadSource).toHaveBeenCalledWith(TEST_CHANNEL.url);
    });

    // 3R-DIRECT-REPREND-PLACE-SANS-DEMANDER-F8.
    it('asks for the place of a cut channel, and shows the failure when it is taken', async () => {
        const ask = jest.fn().mockResolvedValue('full');
        const { fixture, component, issues } = playLive();
        fixture.componentRef.setInput('askPlace', ask);
        component.playChannel(TEST_CHANNEL);
        const hls = hlsInstances[1];
        hls.emit(MockHls.Events.FRAG_BUFFERED);
        hls.loadSource.mockClear();

        hls.emit(MockHls.Events.ERROR, {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.FRAG_LOAD_TIMEOUT,
            fatal: true,
        });
        expect(issues).toEqual([]);
        await jest.advanceTimersByTimeAsync(0);

        expect(ask).toHaveBeenCalledTimes(1);
        expect(issues).toEqual([
            expect.objectContaining({ code: 'network-error' }),
        ]);
        await jest.advanceTimersByTimeAsync(60_000);
        expect(hls.loadSource).not.toHaveBeenCalled();
    });

    it('recovers a fatal decode error mid-stream (capture 3, 23:39)', () => {
        const { hls, issues } = playLive();
        hls.emit(MockHls.Events.FRAG_BUFFERED);

        hls.emit(MockHls.Events.ERROR, {
            type: ErrorTypes.MEDIA_ERROR,
            details: ErrorDetails.BUFFER_APPEND_ERROR,
            fatal: true,
        });

        expect(issues).toEqual([]);
        expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
    });

    it('still shows the panel when the channel never played', () => {
        const { hls, issues } = playLive();

        hls.emit(MockHls.Events.ERROR, {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.MANIFEST_LOAD_ERROR,
            fatal: true,
            response: { code: 404, text: '' },
        });

        expect(issues).toEqual([
            expect.objectContaining({ code: 'network-error', httpStatus: 404 }),
        ]);
    });

    it('drops a pending reload when another channel starts', () => {
        const { component, hls, issues } = playLive();
        hls.emit(MockHls.Events.FRAG_BUFFERED);
        hls.emit(MockHls.Events.ERROR, {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.FRAG_LOAD_ERROR,
            fatal: true,
            response: { code: 404, text: '' },
        });
        hls.loadSource.mockClear();

        component.playChannel({
            ...TEST_CHANNEL,
            url: 'https://example.test/live/other.m3u8',
        });
        jest.runOnlyPendingTimers();

        expect(hls.loadSource).not.toHaveBeenCalled();

        // The replaced engine's late failure is not the new channel's.
        hls.emit(MockHls.Events.ERROR, {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.MANIFEST_LOAD_ERROR,
            fatal: true,
            response: { code: 404, text: '' },
        });
        expect(issues).toEqual([]);
    });

    it('names a codec the browser cannot play, never for a replaced engine', () => {
        const mediaSource = Object.getOwnPropertyDescriptor(
            globalThis,
            'MediaSource'
        );
        Object.defineProperty(globalThis, 'MediaSource', {
            configurable: true,
            value: { isTypeSupported: () => false },
        });
        try {
            const { component, hls, issues } = playLive();
            const manifest = {
                levels: [{ audioCodec: 'ac-3', videoCodec: 'avc1.64001f' }],
            };

            hls.emit(MockHls.Events.MANIFEST_PARSED, manifest);
            expect(issues).toEqual([
                expect.objectContaining({ code: 'unsupported-codec' }),
            ]);

            component.playChannel({
                ...TEST_CHANNEL,
                url: 'https://example.test/live/other.m3u8',
            });
            hls.emit(MockHls.Events.MANIFEST_PARSED, manifest);
            expect(issues).toHaveLength(1);
        } finally {
            if (mediaSource) {
                Object.defineProperty(globalThis, 'MediaSource', mediaSource);
            } else {
                Reflect.deleteProperty(globalThis, 'MediaSource');
            }
        }
    });
});
