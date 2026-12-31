import {
    TEST_CHANNEL,
    cleanupSharedControlsTests,
    configureSharedControlsTests,
    mpegTsInstances,
    mpegTsIsSupported,
    renderSharedControls,
    type SharedControlsFixture,
} from './html-video-player.component.shared-controls.spec-fixtures';

import { LONG_PAUSE_MS } from '../web-video-support/long-pause';

describe('HtmlVideoPlayerComponent MPEG-TS, a server gone silent', () => {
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

    function playLive(channel = LIVE_TS, isLive = true) {
        const rendered = renderSharedControls(
            HtmlVideoPlayerComponent,
            fixtures,
            { channel, isLive }
        );
        const issues: unknown[] = [];
        rendered.component.playbackIssue.subscribe((issue) => {
            if (issue) issues.push(issue);
        });
        return { ...rendered, engine: mpegTsInstances[0], issues };
    }

    // DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE: it played, then its
    // server sent nothing any more, the connection open: frozen for ever.
    describe('a channel that played, then receives nothing', () => {
        function playing(place: string | Promise<string> = 'free') {
            const { fixture, component, issues } = playLive();
            const ask = jest.fn(async () => place);
            const letGo = jest.fn();
            const reconnecting = jest.fn();
            component.connectionLetGo.subscribe(letGo);
            component.playbackReconnecting.subscribe(reconnecting);
            fixture.componentRef.setInput('askPlace', ask);
            component.playChannel(LIVE_TS);
            const video = component.videoPlayer.nativeElement;
            const state = { paused: false, readyState: 4, played: 5 };
            Object.defineProperties(video, {
                paused: { configurable: true, get: () => state.paused },
                readyState: { configurable: true, get: () => state.readyState },
                played: {
                    configurable: true,
                    get: () => ({
                        length: 1,
                        start: () => 0,
                        end: () => state.played,
                    }),
                },
            });
            jest.mocked(video.play).mockImplementation(async () => {
                state.paused = false;
            });
            video.dispatchEvent(new Event('playing'));
            const last = () => mpegTsInstances[mpegTsInstances.length - 1];
            /** The engine playing now sends its media; `played` seconds shown. */
            const sends = (played = 5) => {
                Object.assign(state, { played, readyState: played ? 4 : 0 });
                last().emit('media_info');
                // As mpegts.js does (`player-engine-main-thread.ts`).
                last().unload.mockImplementation(() => (state.paused = true));
            };
            const wait = async (seconds: number, speed = 0) => {
                for (let s = 0; s < seconds; s++) {
                    last().emit('statistics_info', { speed });
                    await jest.advanceTimersByTimeAsync(1_000);
                }
                // A first restart goes at once: a timer of 0 ms, then its place.
                await jest.advanceTimersByTimeAsync(1);
            };
            sends();
            return {
                component,
                issues,
                ask,
                letGo,
                reconnecting,
                video,
                state,
                last,
                sends,
                wait,
            };
        }

        it('shows what it holds, then comes back by itself, its place asked for', async () => {
            const test = playing();
            const { issues, ask, letGo, state, last, sends, wait } = test;
            // Its picture moves on what it holds, then his pause.
            await wait(60);
            Object.assign(state, { paused: true, readyState: 2 });
            await wait(60);
            state.paused = false;
            await wait(11);
            // A few bytes are enough to wait again, or a picture that moves.
            await wait(1, 0.2);
            await wait(8);
            state.readyState = 4;
            await wait(1);
            state.readyState = 2;
            await wait(11);
            expect(mpegTsInstances).toHaveLength(2);
            expect(letGo).not.toHaveBeenCalled();

            const frozen = last();
            await wait(1);
            expect(frozen.unload).toHaveBeenCalled();
            expect(letGo.mock.calls).toEqual([['silent']]);
            expect(test.reconnecting).toHaveBeenCalledTimes(1);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(mpegTsInstances).toHaveLength(3);

            // Started again and silent, not a picture of it: once more.
            Object.assign(state, { played: 0, readyState: 0 });
            await wait(11);
            expect(mpegTsInstances).toHaveLength(3);
            await wait(3);
            expect(mpegTsInstances).toHaveLength(4);
            expect(letGo).toHaveBeenCalledTimes(2);
            expect(ask).toHaveBeenCalledTimes(2);

            // Back, then silent for 25 s behind a picture that moves: it
            // starts again as soon as that one stops.
            sends();
            await wait(20, 900);
            await wait(26);
            expect(mpegTsInstances).toHaveLength(4);
            state.readyState = 2;
            await wait(1);
            expect(mpegTsInstances).toHaveLength(5);

            // Another one, cut by its provider, then silent: it played too.
            test.component.playChannel(LIVE_TS);
            sends();
            last().emit(
                'error',
                'NetworkError',
                'UnrecoverableEarlyEof',
                cutInfo
            );
            await wait(1);
            expect(mpegTsInstances).toHaveLength(7);
            Object.assign(state, { played: 0, readyState: 0 });
            await wait(15);
            expect(mpegTsInstances).toHaveLength(8);
            expect(issues).toEqual([]);
        });

        it('shows the failure when its place is taken, and starts nothing', async () => {
            const { issues, state, wait } = playing('full');
            state.readyState = 2;
            await wait(120);
            expect(issues).toEqual([
                expect.objectContaining({ code: 'network-error' }),
            ]);
            expect(mpegTsInstances).toHaveLength(2);
        });

        // Its silence is not a stream that held: the tries would start from
        // zero each time, for ever.
        it('gives up on one that sends a moment and falls silent, again and again', async () => {
            const { issues, state, sends, wait } = playing();
            for (let tries = 0; tries < 31; tries++) {
                expect(issues).toEqual([]);
                const engines = mpegTsInstances.length;
                sends();
                await wait(3, 900);
                state.readyState = 2;
                for (let s = 0; s < 25; s++)
                    if (mpegTsInstances.length === engines) await wait(1);
            }
            expect(mpegTsInstances).toHaveLength(32);
            expect(issues).toHaveLength(1);
        });

        it('fails when only its headers came: another version may have a picture', async () => {
            const { component, issues, letGo, reconnecting, sends, wait } =
                playing();
            component.playChannel(LIVE_TS);
            sends(0);
            await wait(120);
            expect(issues).toEqual([
                expect.objectContaining({
                    mpegTs: expect.objectContaining({
                        engineDetails: 'ConnectingTimeout',
                    }),
                }),
            ]);
            expect(letGo).toHaveBeenCalledTimes(1);
            expect(reconnecting).not.toHaveBeenCalled();
            expect(mpegTsInstances).toHaveLength(3);
        });

        it('says nothing while a restart waits for its place', async () => {
            const { ask, letGo, video, state, last, wait } = playing(
                new Promise<string>(() => undefined)
            );
            state.paused = true;
            video.dispatchEvent(new Event('pause'));
            await jest.advanceTimersByTimeAsync(LONG_PAUSE_MS);
            Object.assign(state, { paused: false, readyState: 2 });
            video.dispatchEvent(new Event('play'));
            await wait(60);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(letGo).toHaveBeenCalledTimes(1);
            expect(last().unload).toHaveBeenCalledTimes(1);
            expect(mpegTsInstances).toHaveLength(2);
        });
    });
});
