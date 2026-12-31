import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type { PlaceAfterCut } from '@iptvnator/services';
import { PLAYER_CHANNEL_ZAP } from '../player-controls';
import { PlayingStreamsService } from './playing-streams.service';
import { cutFilmView, issue } from './web-player-cut.spec-helpers';
import type { WebPlayerViewComponent } from './web-player-view.component';

const CHANNEL = 'https://example.com/live/u/p/7.ts';

/** A channel; a film: web-player-view.component.cut-restart.spec.ts. */
describe('WebPlayerViewComponent: a channel cut while it plays', () => {
    const view = cutFilmView();
    const {
        after,
        appPaused,
        ask,
        cut,
        engineAsks,
        failures,
        player,
        plays,
        show,
        shown,
        stopButton,
        words,
    } = view;
    let fixture: ComponentFixture<WebPlayerViewComponent>;
    let component: WebPlayerViewComponent;

    beforeEach(async () => {
        ({ fixture, component } = view);
        show(CHANNEL, true);
        await after(0);
        plays(5);
    });

    // DEFAUT-CHAINE-SUIVANTE-EN-RAFALE-F6: five presses opened five streams.
    describe('« suivant » pressed in a row', () => {
        const address = (channel: number) =>
            `https://example.com/live/u/p/${channel}.ts`;
        const given = () => (player().channel() as { url: string }).url;
        let places: PlayingStreamsService;
        /** One press as the controls make it: what the player is given. */
        const press = async () => {
            const { injector } = fixture.debugElement;
            expect(injector.get(PLAYER_CHANNEL_ZAP).zapChannel('next')).toBe(
                true
            );
            await after(0);
            return given();
        };

        beforeEach(() => {
            places = TestBed.inject(PlayingStreamsService);
            let channel = 7;
            view.zaps.mockImplementation(() => {
                show(address(++channel), true);
                return true;
            });
        });

        it('opens the first channel at once, then the last alone, 350 ms after the last press', async () => {
            const opened: string[] = [];
            const read: string[][] = [];
            for (let presses = 0; presses < 5; presses++) {
                await after(presses && 120);
                opened.push(await press());
                read.push(places.playingUrls());
            }
            expect(opened).toEqual([address(8), '', '', '', '']);
            // Those walked past never held a place: the first one's is ours.
            expect(read).toEqual(Array(5).fill([address(8)]));
            // The page knows the channels it leaves were not watched.
            expect(view.zaps.mock.calls.map(([, quick]) => quick)).toEqual([
                false,
                true,
                true,
                true,
                true,
            ]);

            await after(349);
            expect(given()).toBe('');
            await after(1);
            expect(given()).toBe(address(12));
            expect(places.playingUrls()).toEqual([address(12)]);
        });

        it('never makes a press alone wait, nor the next one 350 ms later', async () => {
            expect(await press()).toBe(address(8));
            await after(350);
            expect(await press()).toBe(address(9));
            await after(350);
            expect(await press()).toBe(address(10));
        });

        // 4.25: the finger comes back to its side before it slides again.
        it('two slides in a row open the last channel alone, however long the finger takes', async () => {
            const zap = fixture.debugElement.injector.get(PLAYER_CHANNEL_ZAP);
            expect(zap.zapTarget?.('next')).toEqual({ name: 'next' });

            // A slide alone waits for nothing, slow or not.
            zap.zapAims?.(true);
            await after(500);
            expect(await press()).toBe(address(8));

            await after(200);
            zap.zapAims?.(true);
            await after(500);
            expect(await press()).toBe('');
            // The channel walked past stays closed while a finger slides.
            await after(200);
            zap.zapAims?.(true);
            await after(2000);
            expect(given()).toBe('');
            // Brought back: the channel he is on opens.
            zap.zapAims?.(false);
            await after(349);
            expect(given()).toBe('');
            await after(1);
            expect(given()).toBe(address(9));

            zap.zapAims?.(true);
            expect(await press()).toBe(address(10));

            // Nor does a button, once the last one has opened.
            zap.zapAims?.(true);
            expect(await press()).toBe('');
            await after(350);
            expect(given()).toBe(address(11));
            expect(await press()).toBe(address(12));
            expect(view.zaps.mock.calls.map(([, quick]) => quick)).toEqual([
                false,
                true,
                false,
                true,
                false,
            ]);
        });

        it('counts no press the page did not take: the keys do something else then', async () => {
            const zap = fixture.debugElement.injector.get(PLAYER_CHANNEL_ZAP);
            view.zaps.mockReturnValueOnce(false);
            expect(zap.zapChannel('next')).toBe(false);
            expect(await press()).toBe(address(8));
        });
    });

    // IDEE-46: a channel down longer than its engine tries.
    describe('a channel its engine gave up on', () => {
        it('is asked for every thirty seconds, and comes back however late', async () => {
            view.place = 'unreachable';
            cut({ sourceUrl: CHANNEL });
            expect(shown()).toEqual({ round: true, panel: false });
            expect(words()).toBe('CHANNEL_DOWN');
            // What the dead engine had buffered is not the channel back.
            plays(6);
            expect(shown()).toEqual({ round: true, panel: false });
            await after(29_999);
            expect(ask).not.toHaveBeenCalled();

            // Ten minutes down: its account asked, the channel never.
            await after(570_001);
            expect(ask).toHaveBeenCalledTimes(20);
            expect(component.reloadToken()).toBe(0);
            expect(shown()).toEqual({ round: true, panel: false });

            view.place = 'free';
            await after(30_000);
            expect(component.reloadToken()).toBe(1);
            expect(words()).toBe('RECONNECTING');
            plays(1);
            expect(shown()).toEqual({ round: false, panel: false });
            expect(failures).toEqual([]);
            await after(60_000);
            expect(component.reloadToken()).toBe(1);
        });

        it('goes on when the channel opened again fails, or stays without a picture', async () => {
            cut({ sourceUrl: CHANNEL });
            await after(30_000);
            expect(component.reloadToken()).toBe(1);
            cut({ sourceUrl: CHANNEL, httpStatus: 502 });
            expect(shown()).toEqual({ round: true, panel: false });

            await after(30_000);
            expect(component.reloadToken()).toBe(2);
            // The new player takes the last failure away as it starts.
            player().playbackIssue.emit(null);
            // Its own connection, still open: never « Compte plein ».
            view.place = 'full';
            await after(20_000);
            expect(words()).toBe('CHANNEL_DOWN');
            await after(30_000);
            expect(component.reloadToken()).toBe(3);
        });

        it('stops when he says so, and « Réessayer » stays his', async () => {
            cut({ sourceUrl: CHANNEL });
            stopButton()?.click();
            fixture.detectChanges();
            expect(shown()).toEqual({ round: false, panel: true });
            expect(failures).toEqual([PlaybackDiagnosticCode.NetworkError]);
            await after(120_000);
            expect(ask).not.toHaveBeenCalled();
            expect(component.reloadToken()).toBe(0);
        });

        // 3R-DIRECT-EN-PAUSE-REPART-SEUL-F8.
        it('is awaited no more once Aurora paused what plays, « Réessayer » his', async () => {
            cut({ sourceUrl: CHANNEL });
            appPaused();
            expect(shown()).toEqual({ round: false, panel: true });
            await after(3_600_000);
            // Awake again, the PC has its network back.
            window.dispatchEvent(new Event('online'));
            await after(60_000);
            expect(ask).not.toHaveBeenCalled();
            expect(component.reloadToken()).toBe(0);

            component.retryPlayback();
            await after(0);
            plays(5);
            expect(component.reloadToken()).toBe(1);
            // His again: awaited as before.
            cut({ sourceUrl: CHANNEL });
            window.dispatchEvent(new Event('online'));
            await after(0);
            expect(component.reloadToken()).toBe(2);
        });

        it('opened again as Aurora paused it, is not opened once more', async () => {
            cut({ sourceUrl: CHANNEL });
            await after(30_000);
            expect(component.reloadToken()).toBe(1);
            appPaused();
            // Its twenty seconds to open are over: paused, not down.
            await after(30_000);
            expect(shown()).toEqual({ round: false, panel: false });
            await after(90_000);
            expect(component.reloadToken()).toBe(1);
            expect(shown()).toEqual({ round: false, panel: false });

            // It failed as it opened, before any picture: `paused` unsaid.
            cut({ sourceUrl: CHANNEL, httpStatus: 502 });
            expect(shown()).toEqual({ round: false, panel: true });
            window.dispatchEvent(new Event('online'));
            await after(3_600_000);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(component.reloadToken()).toBe(1);
        });

        it('says why Direct starts no other version, as it stops waiting', async () => {
            const told: string[] = [];
            component.playbackFailed.subscribe(() => {
                if (component.pausedByAurora()) told.push('paused');
                if (component.accountFull()) told.push('full');
            });
            // DEFAUT-VERSION-PART-COMPTE-PLEIN: it would cut who has the place.
            view.place = 'full';
            cut({ sourceUrl: CHANNEL });
            await after(30_000);
            expect(told).toEqual(['full']);
            // « Réessayer » stays his.
            expect(component.retryFailedPlayback()).toBe(true);
            await after(0);
            expect(component.reloadToken()).toBe(1);
            expect(component.accountFull()).toBe(false);

            plays(1);
            cut({ sourceUrl: CHANNEL });
            appPaused();
            expect(told).toEqual(['full', 'paused']);
        });

        it('its taken place is asked for no more once Aurora paused what plays', async () => {
            view.place = 'full';
            cut({ sourceUrl: CHANNEL });
            await after(30_000);
            appPaused();
            view.place = 'free';
            await after(360_000);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(component.accountFull()).toBe(true);
        });

        it('starts nothing while somebody holds the place, and says « Compte plein »', async () => {
            view.place = 'full';
            cut({ sourceUrl: CHANNEL });
            await after(30_000);
            expect(shown()).toEqual({ round: false, panel: true });
            expect(component.accountFull()).toBe(true);
            await after(300_000);
            expect(component.reloadToken()).toBe(0);

            // The place it counted was the channel's own.
            view.place = 'free';
            await after(30_000);
            expect(component.reloadToken()).toBe(1);
            expect(shown()).toEqual({ round: true, panel: false });
        });

        it('stops asking for a taken place after six minutes', async () => {
            view.place = 'full';
            cut({ sourceUrl: CHANNEL });
            await after(30_000 + 360_000);
            expect(ask).toHaveBeenCalledTimes(13);
            await after(600_000);
            expect(ask).toHaveBeenCalledTimes(13);
        });

        it.each([
            ['a refusal', { httpStatus: 403 }],
            [
                'a decode failure',
                { code: PlaybackDiagnosticCode.MediaDecodeError },
            ],
            [
                'a paused channel',
                { moment: { ...issue().moment, paused: true } },
            ],
        ])('is not awaited after %s', async (_, change) => {
            cut({
                sourceUrl: CHANNEL,
                ...change,
            } as Partial<PlaybackDiagnostic>);
            expect(shown()).toEqual({ round: false, panel: true });
            await after(60_000);
            expect(ask).not.toHaveBeenCalled();
        });

        it('is not awaited any more once it moves again by itself', async () => {
            const places = TestBed.inject(PlayingStreamsService);
            cut({ sourceUrl: CHANNEL });
            player().playbackIssue.emit(null);
            fixture.detectChanges();
            expect(shown()).toEqual({ round: false, panel: false });
            expect(places.placesHeld()).toEqual([CHANNEL]);
            await after(60_000);
            expect(ask).not.toHaveBeenCalled();
        });

        it('is not awaited when it never played, nor once he left it', async () => {
            show('https://example.com/live/u/p/8.ts', true);
            await after(0);
            cut({ sourceUrl: CHANNEL });
            expect(shown()).toEqual({ round: false, panel: true });

            show(CHANNEL, true);
            await after(0);
            plays(5);
            cut({ sourceUrl: CHANNEL });
            show('https://example.com/live/u/p/9.ts', true);
            await after(60_000);
            expect(shown()).toEqual({ round: false, panel: false });
            expect(ask).not.toHaveBeenCalled();
        });

        it('has its place back when he chooses the same channel again', async () => {
            const places = TestBed.inject(PlayingStreamsService);
            cut({ sourceUrl: CHANNEL });
            expect(places.lostUrls()).toEqual([CHANNEL]);

            show(CHANNEL, true);
            await after(0);
            expect(places.lostUrls()).toEqual([]);
            expect(shown()).toEqual({ round: false, panel: false });
        });

        it('comes back at once with the network, which is not asked for before', async () => {
            const online = jest
                .spyOn(window.navigator, 'onLine', 'get')
                .mockReturnValue(false);
            cut({ sourceUrl: CHANNEL });
            await after(90_000);
            expect(ask).not.toHaveBeenCalled();
            online.mockReturnValue(true);
            window.dispatchEvent(new Event('online'));
            await after(0);
            expect(component.reloadToken()).toBe(1);
        });

        it('says so while the engine still tries, five seconds without a picture', async () => {
            player().playbackReconnecting.emit();
            await after(4_999);
            expect(shown()).toEqual({ round: false, panel: false });
            await after(1);
            expect(words()).toBe('CHANNEL_DOWN');
            // The engine's own tries: nothing of ours to stop yet.
            expect(stopButton()).toBeNull();
            // What the dead engine had buffered is not the channel back.
            await engineAsks();
            plays(6);
            expect(shown()).toEqual({ round: false, panel: false });
        });
    });

    // 3R-DIRECT-REPREND-PLACE-SANS-DEMANDER-F8: the engine's own tries.
    describe('a channel its engine opens again', () => {
        let places: PlayingStreamsService;

        beforeEach(() => {
            places = TestBed.inject(PlayingStreamsService);
        });

        // The provider counts a place six minutes more: asked at the first
        // cut, « Compte plein » would speak of ourselves.
        it('goes at once at a first cut, and asks only when cut again within fifteen seconds', async () => {
            view.place = 'full';
            player().playbackReconnecting.emit();
            expect(places.lostUrls()).toEqual([]);
            expect(await engineAsks()).toBe('unknown');
            expect(ask).not.toHaveBeenCalled();

            // Never back in between: the same cut, nobody else.
            await after(8_000);
            player().playbackReconnecting.emit();
            expect(await engineAsks()).toBe('unknown');

            // Back, it held: a new cut.
            plays(6);
            await after(15_000);
            player().playbackReconnecting.emit();
            expect(await engineAsks()).toBe('unknown');
            expect(ask).not.toHaveBeenCalled();

            // Back, and cut 8 s later: somebody took the place.
            plays(7);
            await after(8_000);
            player().playbackReconnecting.emit();
            expect(places.lostUrls()).toEqual([CHANNEL]);

            // Left already: the place is the channel's again.
            view.place = 'free';
            expect(await engineAsks()).toBe('free');
            expect(places.lostUrls()).toEqual([]);

            view.place = 'full';
            plays(8);
            await after(8_000);
            player().playbackReconnecting.emit();
            expect(await engineAsks()).toBe('full');
            expect(ask).toHaveBeenCalledTimes(2);
        });

        async function cutTwice(): Promise<void> {
            player().playbackReconnecting.emit();
            await engineAsks();
            plays(6);
            await after(8_000);
            player().playbackReconnecting.emit();
        }

        it('says « Compte plein » at once when somebody took it, then comes back by itself', async () => {
            view.place = 'full';
            await cutTwice();
            expect(await engineAsks()).toBe('full');
            cut({ sourceUrl: CHANNEL });
            expect(shown()).toEqual({ round: false, panel: true });
            expect(component.accountFull()).toBe(true);
            expect(places.lostUrls()).toEqual([CHANNEL]);
            await after(29_999);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(component.reloadToken()).toBe(0);

            view.place = 'free';
            await after(1);
            expect(component.reloadToken()).toBe(1);
            expect(places.lostUrls()).toEqual([]);
            expect(shown()).toEqual({ round: true, panel: false });
        });

        // 3R-DIRECT-EN-PAUSE-REPART-SEUL-F8.
        it('taken as Aurora paused what plays, its place is not watched', async () => {
            view.place = 'full';
            await cutTwice();
            expect(await engineAsks()).toBe('full');
            appPaused();
            cut({ sourceUrl: CHANNEL });
            expect(component.accountFull()).toBe(true);
            view.place = 'free';
            await after(360_000);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(component.reloadToken()).toBe(0);
        });

        it('says it of a refusal too, once the account is known full', async () => {
            view.place = 'full';
            await cutTwice();
            await engineAsks();
            cut({ sourceUrl: CHANNEL, httpStatus: 403 });
            expect(component.accountFull()).toBe(true);
        });

        it('leaves an answer that comes after another channel to nobody', async () => {
            let answer: (place: PlaceAfterCut) => void = () => undefined;
            await cutTwice();
            ask.mockImplementationOnce(
                () => new Promise((resolve) => (answer = resolve))
            );
            const asked = engineAsks();
            show('https://example.com/live/u/p/8.ts', true);
            await after(0);
            plays(1);
            answer('full');
            await asked;
            cut({ sourceUrl: 'https://example.com/live/u/p/8.ts' });
            expect(component.accountFull()).toBe(false);
            expect(words()).toBe('CHANNEL_DOWN');
        });

        // Closed by its own player: hidden on the phone (APK-MOBILE.md, 3.19),
        // or silent (DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE).
        describe('let go by its player', () => {
            /** What its engine says of a channel that sends nothing more. */
            function goesSilent(): void {
                player().connectionLetGo.emit('silent');
                player().playbackReconnecting.emit();
            }

            it('has no place left, its stop counted once, and asks as after its own stop', async () => {
                player().connectionLetGo.emit();
                player().connectionLetGo.emit();
                expect(places.lostUrls()).toEqual([CHANNEL]);
                expect(places.placesHeld()).toEqual([]);
                expect(
                    places
                        .stoppedWithin(360_000, Date.now())
                        .filter((url) => url === CHANNEL)
                ).toHaveLength(1);

                expect(await engineAsks()).toBe('free');
                expect(ask).toHaveBeenLastCalledWith(
                    expect.objectContaining({
                        streamUrl: CHANNEL,
                        letGo: true,
                    })
                );
                expect(places.lostUrls()).toEqual([]);
                // It opens as a channel he chooses: nothing is down.
                await after(60_000);
                expect(shown()).toEqual({ round: false, panel: false });

                // Cut later on: no longer a stop of its own.
                plays(1);
                await cutTwice();
                await engineAsks();
                expect(ask).toHaveBeenLastCalledWith(
                    expect.objectContaining({ letGo: false })
                );
            });

            it('paused while its engine tried, no longer says it tries', async () => {
                await cutTwice();
                await after(5_000);
                expect(words()).toBe('CHANNEL_DOWN');
                player().connectionLetGo.emit();
                await after(60_000);
                expect(shown()).toEqual({ round: false, panel: false });
                expect(places.lostUrls()).toEqual([CHANNEL]);
            });

            it.each([
                ['', () => player().connectionLetGo.emit()],
                [', silent', goesSilent],
            ])(
                'says « Compte plein » when somebody took it, then comes back by itself%s',
                async (_what, letsGo) => {
                    view.place = 'full';
                    letsGo();
                    expect(await engineAsks()).toBe('full');
                    cut({ sourceUrl: CHANNEL, moment: undefined });
                    expect(shown()).toEqual({ round: false, panel: true });
                    expect(component.accountFull()).toBe(true);

                    view.place = 'free';
                    await after(30_000);
                    expect(component.reloadToken()).toBe(1);
                    expect(places.lostUrls()).toEqual([]);
                }
            );

            it('silent again and again, asks before each try, and says it is down until its picture', async () => {
                goesSilent();
                await after(4_999);
                expect(shown()).toEqual({ round: false, panel: false });
                await after(1);
                for (let tries = 1; tries <= 3; tries++) {
                    expect(words()).toBe('CHANNEL_DOWN');
                    expect(places.lostUrls()).toEqual([CHANNEL]);
                    // The provider counts one place, however often it closed.
                    expect(
                        places
                            .stoppedWithin(360_000, Date.now())
                            .filter((url) => url === CHANNEL)
                    ).toHaveLength(1);

                    expect(await engineAsks()).toBe('free');
                    expect(ask).toHaveBeenCalledTimes(tries);
                    expect(ask).toHaveBeenLastCalledWith(
                        expect.objectContaining({ letGo: true })
                    );
                    expect(places.lostUrls()).toEqual([]);
                    // Open again, and still nothing.
                    await after(12_000);
                    expect(words()).toBe('CHANNEL_DOWN');
                    goesSilent();
                    fixture.detectChanges();
                }
                await engineAsks();
                plays(6);
                expect(shown()).toEqual({ round: false, panel: false });
            });

            it('says the channel is down while its account stays silent, and awaits it', async () => {
                view.place = 'unreachable';
                player().connectionLetGo.emit();
                await after(60_000);
                // Hidden: nothing to say yet.
                expect(shown()).toEqual({ round: false, panel: false });

                await engineAsks();
                await after(4_999);
                expect(shown()).toEqual({ round: false, panel: false });
                await after(1);
                expect(words()).toBe('CHANNEL_DOWN');

                cut({ sourceUrl: CHANNEL, moment: undefined });
                expect(shown()).toEqual({ round: true, panel: false });
                view.place = 'free';
                await after(30_000);
                expect(component.reloadToken()).toBe(1);
            });
        });

        // APK-MOBILE.md, 4.24: Android says the phone has no network.
        describe('in the phone app, in a tunnel', () => {
            const phone = globalThis as { AuroraPhone?: unknown };
            let onLine: jest.SpyInstance;

            beforeEach(() => {
                phone.AuroraPhone = { tell: () => undefined };
                onLine = jest
                    .spyOn(window.navigator, 'onLine', 'get')
                    .mockReturnValue(true);
            });

            afterEach(() => {
                delete phone.AuroraPhone;
            });

            /** The engine's question, and its answer once it has one. */
            function asks(): unknown[] {
                const answers: unknown[] = [];
                void engineAsks()?.then((place) => answers.push(place));
                return answers;
            }

            async function networkReturns(): Promise<void> {
                onLine.mockReturnValue(true);
                window.dispatchEvent(new Event('online'));
                await after(0);
            }

            it('tries nothing until the network is back, then asks as after its own stop', async () => {
                player().playbackReconnecting.emit();
                onLine.mockReturnValue(false);
                const answers = asks();
                await after(4_999);
                expect(shown()).toEqual({ round: false, panel: false });
                await after(1);
                expect(words()).toBe('OFFLINE');
                await after(240_000);
                expect(answers).toEqual([]);
                expect(ask).not.toHaveBeenCalled();
                expect(places.placesHeld()).toEqual([]);

                await networkReturns();
                expect(answers).toEqual(['free']);
                expect(ask).toHaveBeenCalledTimes(1);
                expect(ask).toHaveBeenLastCalledWith(
                    expect.objectContaining({ letGo: true })
                );
                expect(places.placesHeld()).toEqual([CHANNEL]);
                // Its engine opens it again, never the view.
                expect(component.reloadToken()).toBe(0);
                expect(shown()).toEqual({ round: false, panel: false });
            });

            it('sees the network back when Chromium does not say so', async () => {
                onLine.mockReturnValue(false);
                const answers = asks();
                await after(60_000);
                // Its engine never said it lost the channel: the wait does.
                expect(words()).toBe('OFFLINE');
                onLine.mockReturnValue(true);
                await after(2_000);
                expect(answers).toEqual(['free']);
            });

            it('cut again as the network goes, its place was nobody else’s', async () => {
                await cutTwice();
                onLine.mockReturnValue(false);
                asks();
                await after(60_000);
                await networkReturns();
                expect(ask).toHaveBeenLastCalledWith(
                    expect.objectContaining({ letGo: true })
                );
            });

            it('cut again long before the network goes, somebody may hold its place', async () => {
                view.place = 'unreachable';
                await cutTwice();
                await engineAsks();
                await after(5_000);
                onLine.mockReturnValue(false);
                asks();
                await after(60_000);
                view.place = 'full';
                await networkReturns();
                expect(ask).toHaveBeenLastCalledWith(
                    expect.objectContaining({ letGo: false })
                );
            });

            it('hidden or left meanwhile, it does not take back a place it has not', async () => {
                onLine.mockReturnValue(false);
                const waited = asks();
                player().connectionLetGo.emit();
                await networkReturns();
                expect(waited).toEqual(['unreachable']);
                expect(ask).not.toHaveBeenCalled();
                expect(places.lostUrls()).toEqual([CHANNEL]);

                // Hidden as its account is asked: the same.
                let answer: (place: PlaceAfterCut) => void = () => undefined;
                ask.mockImplementationOnce(
                    () => new Promise((resolve) => (answer = resolve))
                );
                asks();
                player().connectionLetGo.emit();
                answer('free');
                await after(0);
                expect(places.lostUrls()).toEqual([CHANNEL]);
                // Back in sight: asked for before it opens.
                await engineAsks();
                expect(ask).toHaveBeenCalledTimes(2);
                expect(places.placesHeld()).toEqual([CHANNEL]);

                // Another channel chosen in the tunnel: its wait is over.
                onLine.mockReturnValue(false);
                const left = asks();
                show('https://example.com/live/u/p/8.ts', true);
                await after(0);
                expect(left).toEqual(['unreachable']);
                await networkReturns();
                expect(ask).toHaveBeenCalledTimes(2);
            });
        });

        it('starts nothing without a network, and asks nobody', async () => {
            await cutTwice();
            jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(
                false
            );
            expect(await engineAsks()).toBe('unreachable');
            expect(ask).not.toHaveBeenCalled();
        });
    });
});

// APK-MOBILE.md, 4.48. What played comes back by itself: `followPhoneLive`.
describe('WebPlayerViewComponent: a channel awaited, the phone app hidden', () => {
    const view = cutFilmView({ phone: true });
    const { after, appBack, appPaused, ask, cut, plays, show, shown } = view;
    let component: WebPlayerViewComponent;
    let answer: (place: PlaceAfterCut) => void;

    beforeEach(async () => {
        ({ component } = view);
        show(CHANNEL, true);
        await after(0);
        plays(5);
    });

    function answersLate(): void {
        ask.mockReturnValueOnce(new Promise((say) => (answer = say)));
    }

    it('is awaited no more: « Réessayer » is his', async () => {
        answersLate();
        cut({ sourceUrl: CHANNEL });
        await after(30_000);
        expect(ask).toHaveBeenCalledTimes(1);
        appPaused();
        answer('free');
        await after(60_000);
        expect(component.reloadToken()).toBe(0);
        expect(component.pausedByAurora()).toBe(true);

        appBack();
        await after(60_000);
        expect(component.reloadToken()).toBe(0);
        expect(component.pausedByAurora()).toBe(false);
        expect(shown()).toEqual({ round: false, panel: true });
    });

    it('« Compte plein » starts nothing behind it, and goes on asking in sight', async () => {
        view.place = 'full';
        cut({ sourceUrl: CHANNEL });
        await after(30_000);
        expect(component.accountFull()).toBe(true);
        answersLate();
        await after(30_000);
        appPaused();
        answer('free');
        await after(0);
        expect(component.reloadToken()).toBe(0);

        appBack();
        view.place = 'free';
        await after(30_000);
        expect(component.reloadToken()).toBe(1);
    });

    // An engine that gave up left its `<video>` unpaused: `followPhoneLive`
    // opens the channel by itself once in sight.
    it('« Compte plein », opened by its own player in sight: once', async () => {
        view.place = 'full';
        cut({ sourceUrl: CHANNEL });
        await after(30_000);
        appPaused();
        appBack();
        // Its account silent: the place is still watched from here.
        view.place = 'unreachable';
        expect(await view.engineAsks()).toBe('unreachable');
        view.place = 'full';
        await after(30_000);
        expect(ask).toHaveBeenCalledTimes(3);
        expect(component.accountFull()).toBe(true);

        view.place = 'free';
        expect(await view.engineAsks()).toBe('free');
        expect(component.accountFull()).toBe(false);
        await after(60_000);
        expect(component.reloadToken()).toBe(0);
    });
});

// APK-MOBILE.md, 4.25: the card covers the player, whose controls are gone.
describe('WebPlayerViewComponent: the card of a dead channel', () => {
    const view = cutFilmView({ phone: true });
    const { after, cut, show, shown, zaps } = view;
    const BESIDE = 'https://example.com/live/u/p/8.ts';
    const matchMedia = window.matchMedia;
    const onPhone = (phone: boolean) => {
        window.matchMedia = ((query: string) => ({
            matches: phone,
            media: query,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })) as unknown as typeof window.matchMedia;
    };
    /** Its buttons on the line of the offer, from left to right. */
    const line = () => [
        ...(
            view.fixture.nativeElement as HTMLElement
        ).querySelectorAll<HTMLButtonElement>(
            '.web-player-diagnostic__offers button'
        ),
    ];
    const last = () => line()[line().length - 1];

    afterEach(() => {
        window.matchMedia = matchMedia;
    });

    /** It never played: nothing to bring back, the card at once. */
    async function dies(streamUrl: string, isLive = true): Promise<void> {
        show(streamUrl, isLive);
        await after(0);
        cut({ sourceUrl: streamUrl });
        expect(shown()).toEqual({ round: false, panel: true });
    }

    it('on a phone, has the channel before and the one after each side of « Réessayer »', async () => {
        onPhone(true);
        zaps.mockImplementation(() => {
            show(BESIDE, true);
            return true;
        });
        await dies(CHANNEL);
        expect(line().length).toBeGreaterThan(2);
        expect(
            [line()[0], last()].map((one) => one.getAttribute('aria-label'))
        ).toEqual([
            'EMBEDDED_MPV.PLAYER.CHANNEL_BEFORE',
            'EMBEDDED_MPV.PLAYER.CHANNEL_AFTER',
        ]);

        line()[0].click();
        await after(1_000);
        expect(zaps.mock.calls).toEqual([['previous', false]]);
        expect(shown()).toEqual({ round: false, panel: false });

        // That one is dead too: he goes on from its card.
        cut({ sourceUrl: BESIDE });
        last().click();
        expect(zaps.mock.calls.slice(1)).toEqual([['next', false]]);
    });

    it('greys both when the list holds no other channel', async () => {
        onPhone(true);
        await dies(CHANNEL);
        expect(last().disabled).toBe(false);
        last().click();
        view.fixture.detectChanges();
        expect([line()[0].disabled, last().disabled]).toEqual([true, true]);
    });

    it.each([
        ['a film on a phone', true, false],
        ['a channel on the PC', false, true],
    ])('%s: nothing beside « Réessayer »', async (_, phone, isLive) => {
        onPhone(phone);
        await dies(CHANNEL, isLive);
        expect(line().length).toBeGreaterThan(0);
        expect(
            line().filter((one) => one.getAttribute('aria-label') !== null)
        ).toEqual([]);
    });
});
