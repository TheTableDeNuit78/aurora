import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type { PlaceAfterCut } from '@iptvnator/services';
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

describe('HtmlVideoPlayerComponent shared controls', () => {
    let HtmlVideoPlayerComponent: typeof import('./html-video-player.component').HtmlVideoPlayerComponent;
    const fixtures: SharedControlsFixture[] = [];

    beforeAll(async () => {
        ({ HtmlVideoPlayerComponent } =
            await import('./html-video-player.component'));
    });

    beforeEach(async () => {
        await configureSharedControlsTests(HtmlVideoPlayerComponent);
    });

    afterEach(() => {
        cleanupSharedControlsTests(fixtures);
    });

    /**
     * APK-MOBILE.md, 3.19: « Une chaîne en direct, écran éteint : la connexion à
     * ton fournisseur se ferme tout de suite […] au retour, la chaîne repart au
     * direct. Un film garde sa seconde. »
     */
    describe('in the phone app, hidden', () => {
        const page = globalThis as { AuroraPhone?: unknown };
        const LIVE_TS = {
            ...TEST_CHANNEL,
            url: 'https://example.test/live/1.ts',
        };
        const FILM = {
            ...TEST_CHANNEL,
            url: 'https://example.test/movie/1.mp4',
        };

        beforeEach(() => {
            page.AuroraPhone = { tell: jest.fn() };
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

        it('a channel opened while the app is hidden is cut too', () => {
            jest.spyOn(document, 'visibilityState', 'get').mockReturnValue(
                'hidden'
            );
            const { video } = open();

            video.dispatchEvent(new Event('play'));
            expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
            back();
            expect(mpegTsInstances).toHaveLength(2);
        });

        // The place it gave back may be somebody else's by then, and a second
        // stream cuts the first (« il faut pas que ça coupe personne »).
        describe('asks its account before the channel starts again', () => {
            beforeEach(() =>
                jest.useFakeTimers({ doNotFake: ['queueMicrotask'] })
            );
            afterEach(() => jest.useRealTimers());

            function openAsked() {
                const opened = open();
                const answers: ((place: PlaceAfterCut) => void)[] = [];
                const ask = jest.fn(
                    () =>
                        new Promise<PlaceAfterCut>((resolve) =>
                            answers.push(resolve)
                        )
                );
                opened.fixture.componentRef.setInput('askPlace', ask);
                const issues: PlaybackDiagnostic[] = [];
                opened.component.playbackIssue.subscribe(
                    (issue) => issue && issues.push(issue)
                );
                const say = async (place: PlaceAfterCut) => {
                    answers.pop()?.(place);
                    await jest.advanceTimersByTimeAsync(0);
                };
                return { ...opened, ask, issues, say };
            }

            it('starts it once a place is left, not before the answer', async () => {
                const { ask, component, say, video } = openAsked();
                const letGo = jest.fn();
                component.connectionLetGo.subscribe(letGo);

                leave(video);
                leave();
                expect(letGo).toHaveBeenCalledTimes(1);
                expect(ask).not.toHaveBeenCalled();

                back();
                // « Lecture » during the question: the same one.
                video.dispatchEvent(new Event('play'));
                expect(ask).toHaveBeenCalledTimes(1);
                expect(mpegTsInstances).toHaveLength(1);
                await say('free');
                expect(mpegTsInstances).toHaveLength(2);
            });

            it('« Lecture » asks too, for a channel left in pause', async () => {
                const { ask, say, video } = openAsked();
                leave();
                back();
                expect(ask).not.toHaveBeenCalled();

                video.dispatchEvent(new Event('play'));
                expect(ask).toHaveBeenCalledTimes(1);
                // Nothing to go by: it starts, as it always did.
                await say('unknown');
                expect(mpegTsInstances).toHaveLength(2);
            });

            it('starts nothing while somebody holds the place, and says so', async () => {
                const { ask, issues, say, video } = openAsked();
                leave(video);
                back();
                await say('full');
                await jest.advanceTimersByTimeAsync(60_000);

                expect(mpegTsInstances).toHaveLength(1);
                expect(ask).toHaveBeenCalledTimes(1);
                expect(issues).toEqual([
                    expect.objectContaining({
                        code: PlaybackDiagnosticCode.NetworkError,
                        sourceUrl: LIVE_TS.url,
                    }),
                ]);
                // Paused by the app, not by him: never told as his pause.
                expect(issues[0].moment).toBeUndefined();
            });

            it('asks a silent account three times more, two seconds apart, then says so', async () => {
                const { ask, issues, say, video } = openAsked();
                leave(video);
                back();
                for (let asked = 1; asked <= 4; asked += 1) {
                    expect(ask).toHaveBeenCalledTimes(asked);
                    expect(issues).toEqual([]);
                    await say('unreachable');
                    await jest.advanceTimersByTimeAsync(1_999);
                    expect(ask).toHaveBeenCalledTimes(asked);
                    await jest.advanceTimersByTimeAsync(1);
                }
                expect(ask).toHaveBeenCalledTimes(4);
                expect(issues).toHaveLength(1);
                expect(mpegTsInstances).toHaveLength(1);
            });

            it('leaves an answer that comes too late to nobody', async () => {
                const { ask, component, fixture, say, video } = openAsked();
                leave();
                back();
                video.dispatchEvent(new Event('play'));
                // Hidden again before the answer: « Lecture » still counts.
                leave(video);
                await say('free');
                expect(mpegTsInstances).toHaveLength(1);

                back();
                expect(ask).toHaveBeenCalledTimes(2);
                component.playChannel({
                    ...LIVE_TS,
                    url: 'https://example.test/live/2.ts',
                });
                await say('free');
                expect(mpegTsInstances).toHaveLength(2);

                // Closed while a silent account was to be asked again.
                leave(video);
                back();
                await say('unreachable');
                fixture.destroy();
                await jest.advanceTimersByTimeAsync(10_000);
                expect(ask).toHaveBeenCalledTimes(3);
            });
        });

        // notes/APK-MOBILE.md, 4.24: « Après une coupure de plus de 30 secondes
        // (un appel), on revient au direct, sans rejouer un reste. »
        describe('in sight, paused by a call', () => {
            beforeEach(() =>
                jest.useFakeTimers({ doNotFake: ['queueMicrotask'] })
            );
            afterEach(() => jest.useRealTimers());

            /** `now`: what the element says of itself as its event is heard. */
            function said(
                video: HTMLVideoElement,
                event: 'play' | 'pause',
                now = event
            ): void {
                Object.defineProperty(video, 'paused', {
                    configurable: true,
                    value: now === 'pause',
                });
                video.dispatchEvent(new Event(event));
            }

            function order(name: string): void {
                window.dispatchEvent(
                    new CustomEvent('aurora:app', {
                        detail: { order: name, args: [] },
                    })
                );
            }

            /** It rings; phone.js pauses, and the element says so afterwards. */
            function ring(video: HTMLVideoElement): void {
                order('pause');
                said(video, 'pause');
            }

            function playing(channel = LIVE_TS, isLive = true) {
                const opened = open(channel, isLive);
                said(opened.video, 'play');
                return opened;
            }

            it('gives its connection back after 30 s, and « Lecture » asks, then tunes it at its present', async () => {
                const { component, fixture, video } = playing();
                const letGo = jest.fn();
                component.connectionLetGo.subscribe(letGo);
                const ask = jest.fn(async (): Promise<PlaceAfterCut> => 'free');
                fixture.componentRef.setInput('askPlace', ask);
                ring(video);
                jest.advanceTimersByTime(20_000);
                // The call begins: the same order again, counted from the first.
                order('pause');
                jest.advanceTimersByTime(9_999);
                expect(mpegTsInstances[0].destroy).not.toHaveBeenCalled();
                jest.advanceTimersByTime(1);
                expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
                expect(letGo).toHaveBeenCalledTimes(1);

                // Paused until he asks (C643).
                back();
                await jest.advanceTimersByTimeAsync(600_000);
                expect(ask).not.toHaveBeenCalled();
                said(video, 'play');
                expect(mpegTsInstances).toHaveLength(1);
                await jest.advanceTimersByTimeAsync(0);
                expect(ask).toHaveBeenCalledTimes(1);
                expect(mpegTsInstances).toHaveLength(2);
            });

            it('goes on where it was when « Lecture » comes sooner', () => {
                const { video } = playing();
                ring(video);
                jest.advanceTimersByTime(29_999);
                said(video, 'play');
                jest.advanceTimersByTime(60_000);
                expect(mpegTsInstances[0].destroy).not.toHaveBeenCalled();
            });

            it('is not « Lecture » when the browser goes on by itself, the call over', () => {
                const { video } = playing();
                ring(video);
                jest.advanceTimersByTime(20_000);
                // phone.js has paused it again before anyone else hears of it.
                said(video, 'play', 'pause');
                said(video, 'pause');
                jest.advanceTimersByTime(10_000);
                expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
            });

            it('counts when the browser paused it just before the order, not when he had', () => {
                const { video } = playing();
                said(video, 'pause');
                jest.advanceTimersByTime(2_001);
                ring(video);
                jest.advanceTimersByTime(600_000);
                expect(mpegTsInstances[0].destroy).not.toHaveBeenCalled();

                said(video, 'play');
                said(video, 'pause');
                jest.advanceTimersByTime(2_000);
                order('pause');
                jest.advanceTimersByTime(30_000);
                expect(mpegTsInstances[0].destroy).toHaveBeenCalledTimes(1);
            });

            it('counts no more once another channel starts, the app is left or closed; never for a film', () => {
                const { component, fixture, video, load } = playing();
                ring(video);
                component.playChannel({
                    ...LIVE_TS,
                    url: 'https://example.test/live/2.ts',
                });
                jest.advanceTimersByTime(60_000);
                expect(mpegTsInstances[1].destroy).not.toHaveBeenCalled();

                said(video, 'play');
                ring(video);
                load.mockClear();
                leave();
                jest.advanceTimersByTime(60_000);
                expect(load).toHaveBeenCalledTimes(1);
                fixture.destroy();
                back();

                const closed = playing();
                ring(closed.video);
                closed.fixture.destroy();
                closed.load.mockClear();
                jest.advanceTimersByTime(60_000);
                expect(closed.load).not.toHaveBeenCalled();

                const film = playing(FILM, false);
                ring(film.video);
                jest.advanceTimersByTime(60_000);
                expect(film.load).not.toHaveBeenCalled();
            });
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
});
