import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    PlaybackDiagnosticCode,
    PlaybackPhase,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type { PlaceAfterCut } from '@iptvnator/services';
import { PictureInPictureTestEnvironment } from '../player-controls/picture-in-picture.spec-helpers';
import { releaseVideoPictureInPicture } from '../player-controls/web-video-picture-in-picture-lifecycle';
import { noteMiniOut } from './film-in-sight';
import { PlayingStreamsService } from './playing-streams.service';
import { cutFilmView, FILM, issue } from './web-player-cut.spec-helpers';
import type { WebPlayerViewComponent } from './web-player-view.component';

/**
 * 3R-FILM-COUPE-REPART-SEUL-F1 and 3R-COMPTE-PLEIN-MUET-APRES-COUPURE-F1
 * (C647 B, Hugo, 22 Dec 2026 at 21:35): his film was cut twice on his phone,
 * a parent on the same account; the app neither started again nor said why.
 */
describe('WebPlayerViewComponent: a film cut while it plays (C647 B)', () => {
    const view = cutFilmView();
    const {
        after,
        appPaused,
        ask,
        cut,
        cutInPause,
        ends,
        engineAsks,
        failures,
        forgetsAppPaused,
        filmsRested,
        notes,
        panel,
        player,
        plays,
        pressPlay,
        redemand,
        rests,
        show,
        shown,
        stage,
        wants,
    } = view;
    let fixture: ComponentFixture<WebPlayerViewComponent>;
    let component: WebPlayerViewComponent;

    beforeEach(() => {
        ({ fixture, component } = view);
    });

    it('starts again at the same second once the account has a place', async () => {
        // BASCULE-AUTO-6: told at once, for its host to ready what follows.
        const told = jest.fn();
        component.filmCut.subscribe(told);
        plays(2918);
        expect(told).not.toHaveBeenCalled();
        cut();
        expect(told).toHaveBeenCalledTimes(1);
        expect(shown()).toEqual({ round: true, panel: false });
        expect(component.playbackInteractionEnabled()).toBe(false);
        // The player knows why, and keeps the full screen.
        expect(player().reconnecting()).toBe(true);
        expect(component.reloadToken()).toBe(0);

        await after(1_000);
        expect(ask).toHaveBeenCalledWith(
            expect.objectContaining({ streamUrl: FILM })
        );
        expect(component.reloadToken()).toBe(1);
        expect(component.effectiveStartTime()).toBe(2918);
        // The film opens again: « Reconnexion… » until its first picture.
        expect(shown()).toEqual({ round: true, panel: false });
        expect(notes).toEqual([]);

        plays(2918);
        expect(shown()).toEqual({ round: false, panel: false });
        // C647 B: kept for the PC, whole — no address, no title.
        expect(notes).toEqual([
            {
                at: expect.any(Number),
                positionSeconds: 2918,
                durationSeconds: 8861,
                place: 'free',
                attempts: 1,
                end: 'restarted',
            },
        ]);
        // Never told as a failure: no other source is tried meanwhile.
        expect(failures).toEqual([]);
    });

    // 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1: the PC converts its sound; the
    // relay restarts in the same player, what he chose there with it.
    it('a film cut in the relay goes on in the same player, once the account has a place', async () => {
        const restartCut = jest.fn(() => true);
        const same = player();
        same.restartCut = restartCut;
        plays(2918);
        cut();
        await after(999);
        expect(restartCut).not.toHaveBeenCalled();
        view.place = 'full';
        await after(1);
        expect(shown()).toEqual({ round: false, panel: true });
        expect(restartCut).not.toHaveBeenCalled();

        // The place is free again: the panel goes, the film comes.
        view.place = 'free';
        await after(30_000);
        expect(restartCut).toHaveBeenCalledTimes(1);
        expect(shown()).toEqual({ round: true, panel: false });
        expect(player()).toBe(same);
        expect(component.reloadToken()).toBe(0);

        plays(2918);
        expect(shown()).toEqual({ round: false, panel: false });
        expect(ends()).toEqual([['full', 'full', 1]]);
    });

    it('started again on a file with nothing left, the film is over', async () => {
        plays(8000);
        cut();
        await after(1_000);
        expect(shown()).toEqual({ round: true, panel: false });
        player().playbackEnded.emit();
        await after(20_000);
        expect(shown()).toEqual({ round: false, panel: false });
        expect(failures).toEqual([]);
    });

    it('tries three times, then shows the failure it had', async () => {
        plays(60);
        for (const [tries, wait] of [1_000, 2_000, 3_000].entries()) {
            cut();
            await after(wait - 1);
            expect(component.reloadToken()).toBe(tries);
            await after(1);
            expect(component.reloadToken()).toBe(tries + 1);
        }
        cut();
        expect(shown()).toEqual({ round: false, panel: true });
        expect(player().reconnecting()).toBe(false);
        expect(failures).toEqual([PlaybackDiagnosticCode.NetworkError]);
        // One cut, whatever its tries; the copied diagnostic says the same.
        expect(ends()).toEqual([['failed', 'free', 3]]);
        expect(panel().cut()).toEqual({ place: 'free', attempts: 3 });
        await after(60_000);
        expect(component.reloadToken()).toBe(3);
    });

    it('has its three tries back after thirty seconds of film', async () => {
        plays(60);
        for (let cuts = 1; cuts <= 5; cuts++) {
            cut();
            await after(1_000);
            expect(component.reloadToken()).toBe(cuts);
            plays(60 + cuts);
            await after(30_000);
        }
        expect(ends()).toEqual(Array(5).fill(['restarted', 'free', 1]));
        expect(failures).toEqual([]);
    });

    // 3R-RECONNEXION-SANS-FIN-F1: the provider takes the connection and sends
    // nothing; « Reconnexion… » stayed for ever.
    it('shows the failure of a film opened again without a picture for twenty seconds', async () => {
        plays(2918);
        cut();
        await after(1_000);
        await after(19_999);
        expect(shown()).toEqual({ round: true, panel: false });
        await after(1);
        expect(shown()).toEqual({ round: false, panel: true });
        expect(failures).toEqual([PlaybackDiagnosticCode.NetworkError]);
        expect(component.accountFull()).toBe(false);
        // Never started over: the connection open may still answer.
        await after(60_000);
        expect(component.reloadToken()).toBe(1);

        // It does: the film goes on, the panel leaves by itself.
        player().playbackIssue.emit(null);
        plays(2918);
        expect(shown()).toEqual({ round: false, panel: false });

        // The same with the network gone meanwhile: the PC's note says so.
        cut();
        await after(2_000);
        expect(component.reloadToken()).toBe(2);
        jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
        await after(20_000);
        expect(shown()).toEqual({ round: false, panel: true });
        expect(ends()).toEqual([
            ['failed', 'free', 1],
            ['offline', 'free', 1],
        ]);

        // Still silent: « Réessayer » opens it once more.
        component.retryPlayback();
        await after(0);
        expect(component.reloadToken()).toBe(3);
    });

    it('shows the failure as soon as its player says it silent: another copy may follow', async () => {
        plays(2918);
        cut();
        await after(13_000);
        expect(shown()).toEqual({ round: true, panel: false });
        cut({
            stalledSeconds: 12,
            moment: {
                phase: PlaybackPhase.Load,
                positionSeconds: 2918,
                durationSeconds: 0,
                positionBuffered: false,
            },
        });
        expect(shown()).toEqual({ round: false, panel: true });
        expect(failures).toEqual([PlaybackDiagnosticCode.NetworkError]);
        await after(60_000);
        expect(component.reloadToken()).toBe(1);
        expect(ends()).toEqual([['failed', 'free', 1]]);
    });

    // Seen by the 5th window, 22 Dec 2026: the provider that stayed silent
    // closes at last; the film started once more, its round over the panel.
    it('keeps that panel when the silent connection closes at last, and starts nothing', async () => {
        plays(2918);
        cut();
        await after(21_000);
        expect(shown()).toEqual({ round: false, panel: true });

        cut();
        expect(shown()).toEqual({ round: false, panel: true });
        await after(60_000);
        expect(shown()).toEqual({ round: false, panel: true });
        expect(component.reloadToken()).toBe(1);
        // Said once: the PC's note and the other sources count one failure.
        expect(failures).toEqual([PlaybackDiagnosticCode.NetworkError]);
        expect(ends()).toEqual([['failed', 'free', 1]]);

        // « Réessayer », cut before its first picture: tried again, not mute.
        component.retryPlayback();
        await after(0);
        cut();
        expect(shown()).toEqual({ round: true, panel: false });
        await after(1_000);
        expect(component.reloadToken()).toBe(3);
    });

    it('starts nothing while somebody holds the place, and says « Compte plein »', async () => {
        view.place = 'full';
        plays(2918);
        cut();
        await after(1_000);
        expect(component.reloadToken()).toBe(0);
        expect(shown()).toEqual({ round: false, panel: true });
        expect(panel().titleKey(issue())).toBe(
            'PLAYBACK_DIAGNOSTICS.ACCOUNT_FULL.TITLE'
        );
        expect(ends()).toEqual([['full', 'full', 1]]);
        expect(panel().cut()).toEqual({ place: 'full', attempts: 1 });

        // The network coming back must not cut that person either.
        window.dispatchEvent(new Event('online'));
        await after(0);
        expect(component.reloadToken()).toBe(0);

        // The place is free again: the film goes on by itself — never in his
        // pocket, the phone's screen off.
        await after(30_000);
        expect(component.reloadToken()).toBe(0);
        view.place = 'free';
        const screen = jest
            .spyOn(document, 'visibilityState', 'get')
            .mockReturnValue('hidden');
        await after(30_000);
        expect(component.reloadToken()).toBe(0);
        screen.mockRestore();
        await after(30_000);
        expect(component.reloadToken()).toBe(1);
        expect(component.effectiveStartTime()).toBe(2918);
        expect(shown()).toEqual({ round: true, panel: false });
    });

    // 3R-FILM-PETITE-FENETRE-REPART-PAS-SEUL-F1: Aurora reduced, its page is
    // « hidden » while he watches the film over the other windows.
    describe('watched over the other windows, Aurora reduced', () => {
        let windows: PictureInPictureTestEnvironment;

        beforeEach(() => {
            windows = new PictureInPictureTestEnvironment();
            jest.spyOn(document, 'visibilityState', 'get').mockReturnValue(
                'hidden'
            );
        });

        afterEach(() => {
            noteMiniOut(null);
            windows.restore();
        });

        /** His film's `<video>`, in the small window of Windows. */
        const inSmallWindow = () => {
            const video = document.createElement('video');
            stage().append(video);
            windows.setActive(video);
            return video;
        };

        it.each<[string, () => void, () => void]>([
            ['the small window', inSmallWindow, () => windows.setActive(null)],
            [
                'the mini out of the app',
                () => noteMiniOut({ closed: false }),
                () => noteMiniOut({ closed: true }),
            ],
        ])(
            'starts again by itself in %s once the place is free, never once it is closed',
            async (_, opens, closes) => {
                opens();
                view.place = 'full';
                plays(2918);
                cut();
                await after(1_000);
                expect(shown()).toEqual({ round: false, panel: true });

                view.place = 'free';
                closes();
                await after(30_000);
                expect(component.reloadToken()).toBe(0);
                opens();
                await after(30_000);
                expect(component.reloadToken()).toBe(1);
                expect(component.effectiveStartTime()).toBe(2918);
            }
        );

        it('keeps the small window for the player that opens again; given up or left, closes it', async () => {
            const cutThere = async () => {
                plays(2918);
                const video = inSmallWindow();
                cut();
                await after(2_000);
                // What the old player does as it goes.
                releaseVideoPictureInPicture(video);
            };
            await cutThere();
            expect(component.reloadToken()).toBe(1);
            expect(windows.exit).not.toHaveBeenCalled();
            await after(20_000);
            expect(shown()).toEqual({ round: false, panel: true });
            expect(windows.exit).toHaveBeenCalledTimes(1);

            component.retryPlayback();
            await after(0);
            await cutThere();
            expect(component.reloadToken()).toBe(3);
            expect(windows.exit).toHaveBeenCalledTimes(1);
            fixture.destroy();
            expect(windows.exit).toHaveBeenCalledTimes(2);
        });
    });

    // 3R-DIRECT-EN-PAUSE-REPART-SEUL-F8: the PC locked, asleep, or Aurora
    // hidden; without these, the film spoke by itself behind the lock.
    describe('once Aurora paused what plays', () => {
        it('a film about to start again waits for his « Lecture », and asks then', async () => {
            plays(2918);
            cut();
            appPaused();
            expect(shown()).toEqual({ round: false, panel: false });
            window.dispatchEvent(new Event('online'));
            await after(3_600_000);
            expect(ask).not.toHaveBeenCalled();
            expect(component.reloadToken()).toBe(0);
            expect(notes).toEqual([expect.objectContaining({ end: 'paused' })]);

            pressPlay();
            await after(0);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(component.reloadToken()).toBe(1);
            expect(component.effectiveStartTime()).toBe(2918);
        });

        it('a film that was opening again, and fails since, waits too', async () => {
            plays(2918);
            cut();
            await after(1_000);
            expect(component.reloadToken()).toBe(1);
            appPaused();
            expect(shown()).toEqual({ round: false, panel: false });
            cut();
            await after(3_600_000);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(component.reloadToken()).toBe(1);
            // One cut, noted once.
            expect(notes).toHaveLength(1);
            expect(failures).toEqual([]);

            pressPlay();
            await after(0);
            expect(component.reloadToken()).toBe(2);
        });

        it('the network back starts no film it had cut; « Réessayer » does', async () => {
            const network = jest
                .spyOn(navigator, 'onLine', 'get')
                .mockReturnValue(false);
            plays(2918);
            cut();
            expect(shown().panel).toBe(true);
            appPaused();
            network.mockReturnValue(true);
            window.dispatchEvent(new Event('online'));
            await after(60_000);
            expect(component.reloadToken()).toBe(0);

            component.retryPlayback();
            await after(0);
            expect(component.reloadToken()).toBe(1);
            // His again: the next one is brought back as before.
            plays(2918);
            cut();
            await after(1_000);
            expect(component.reloadToken()).toBe(2);
        });

        it('no other source is tried for a film that fails; one he starts is as before', async () => {
            appPaused();
            cut({ httpStatus: 404 });
            expect(shown().panel).toBe(true);
            expect(component.pausedByAurora()).toBe(true);
            expect(failures).toEqual([]);

            component.retryPlayback();
            await after(0);
            cut({ httpStatus: 404 });
            expect(failures).toEqual([PlaybackDiagnosticCode.NetworkError]);
        });

        it('his « Lecture » on what was only paused: a cut after it is brought back', async () => {
            plays(2918);
            appPaused();
            pressPlay();
            cut();
            expect(shown()).toEqual({ round: true, panel: false });
            await after(1_000);
            expect(component.reloadToken()).toBe(1);
        });

        it.each<[string, () => void]>([
            ['pictures, whatever started them', () => plays(2919)],
            [
                'another film',
                () => show('https://example.com/movie/u/p/43.mkv'),
            ],
        ])('%s: what plays is his again', async (_, starts) => {
            plays(2918);
            appPaused();
            starts();
            await after(0);
            expect(component.pausedByAurora()).toBe(false);
        });

        it('a film asleep that he wanted on, not gone yet, waits too', async () => {
            const go = jest.fn();
            plays(2918);
            expect(wants(go)).toBe(false);
            appPaused();
            await after(60_000);
            expect(ask).not.toHaveBeenCalled();

            pressPlay();
            await after(0);
            expect(component.reloadToken()).toBe(1);
            expect(go).not.toHaveBeenCalled();
        });
    });

    // Its own place is still counted 302 s after the server closed it.
    it('« Compte plein » asks no more once Aurora paused what plays', async () => {
        view.place = 'full';
        plays(5);
        cut();
        await after(1_000);
        expect(component.accountFull()).toBe(true);
        ask.mockClear();
        appPaused();
        view.place = 'free';
        await after(600_000);
        expect(ask).not.toHaveBeenCalled();
        expect(component.reloadToken()).toBe(0);
        expect(component.accountFull()).toBe(true);

        forgetsAppPaused.mockClear();
        fixture.destroy();
        expect(forgetsAppPaused).toHaveBeenCalledTimes(1);
    });

    it('asks six minutes, longer than its own place is counted; « Réessayer » stays his', async () => {
        view.place = 'full';
        plays(2918);
        cut();
        await after(1_000);
        for (let asked = 0; asked < 11; asked++) await after(30_000);
        expect(ask).toHaveBeenCalledTimes(1 + 11);
        for (let asked = 0; asked < 3; asked++) await after(30_000);
        expect(ask).toHaveBeenCalledTimes(1 + 12);

        view.place = 'free';
        await after(120_000);
        expect(component.reloadToken()).toBe(0);
        component.retryPlayback();
        await after(0);
        expect(component.reloadToken()).toBe(1);
        expect(component.accountFull()).toBe(false);
    });

    it.each<[string, PlaceAfterCut | Error]>([
        ['does not answer', 'unreachable'],
        ['cannot be asked', new Error('chunk')],
    ])(
        'never starts on a doubt: an account that %s spends the tries',
        async (_, answer) => {
            view.place = answer;
            plays(60);
            cut();
            await after(1_000);
            await after(2_000);
            expect(shown()).toEqual({ round: true, panel: false });
            await after(3_000);
            expect(ask).toHaveBeenCalledTimes(3);
            expect(component.reloadToken()).toBe(0);
            expect(shown()).toEqual({ round: false, panel: true });
            expect(component.accountFull()).toBe(false);
            expect(ends()).toEqual([['failed', 'unreachable', 3]]);

            // A stuck film moves again: its place is his again too.
            const streams = TestBed.inject(PlayingStreamsService);
            expect(streams.placesHeld()).toEqual([]);
            player().playbackIssue.emit(null);
            fixture.detectChanges();
            expect(shown()).toEqual({ round: false, panel: false });
            expect(streams.placesHeld()).toEqual([FILM]);
        }
    );

    it('with no account to ask, three tries for the whole film', async () => {
        view.place = 'unknown';
        plays(60);
        for (let cuts = 1; cuts <= 3; cuts++) {
            cut();
            await after(cuts * 1_000);
            expect(component.reloadToken()).toBe(cuts);
            plays(60);
            await after(40_000);
        }
        cut();
        expect(shown()).toEqual({ round: false, panel: true });
        expect(ends()).toEqual([
            ...Array(3).fill(['restarted', 'unknown', 1]),
            ['failed', null, 0],
        ]);
    });

    it('keeps the cut whose restart the server refused another way', async () => {
        plays(60);
        cut();
        await after(1_000);
        cut({ httpStatus: 403 });
        expect(shown()).toEqual({ round: false, panel: true });
        expect(ends()).toEqual([['failed', 'free', 1]]);
    });

    it.each<[string, Partial<PlaybackDiagnostic>, unknown[]]>([
        ['a server that answered', { httpStatus: 404 }, []],
        [
            'a picture that cannot be read',
            { code: PlaybackDiagnosticCode.MediaDecodeError },
            [],
        ],
        ['a file of the disk', { sourceUrl: 'file:///D:/film.mkv' }, []],
    ])('leaves %s to its panel at once', async (_, change, noted) => {
        plays(60);
        cut(change);
        expect(shown()).toEqual({ round: false, panel: true });
        await after(10_000);
        expect(component.reloadToken()).toBe(0);
        expect(ask).not.toHaveBeenCalled();
        expect(ends()).toEqual(noted);
    });

    // 3R-FILM-COUPE-EN-PAUSE-SANS-PANNEAU-F1: an hour of pause, then
    // « Lecture » — the same second, never an error.
    describe('a film cut while he had it paused', () => {
        it('says nothing; his « Lecture » asks for the place, then starts it at the same second', async () => {
            const told = jest.fn();
            component.filmCut.subscribe(told);
            plays(60);
            cutInPause();
            expect(shown()).toEqual({ round: false, panel: false });
            expect(component.playbackInteractionEnabled()).toBe(true);
            expect(ends()).toEqual([['paused', null, 0]]);
            await after(3_600_000);
            expect(ask).not.toHaveBeenCalled();
            expect(told).not.toHaveBeenCalled();
            expect(component.reloadToken()).toBe(0);

            pressPlay();
            expect(shown()).toEqual({ round: true, panel: false });
            expect(told).toHaveBeenCalledTimes(1);
            await after(0);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(component.reloadToken()).toBe(1);
            expect(component.effectiveStartTime()).toBe(60);
            plays(60);
            expect(shown()).toEqual({ round: false, panel: false });
            expect(failures).toEqual([]);
            expect(ends()).toEqual([['paused', null, 0]]);

            // Playing again: the next « Lecture » is a plain one.
            pressPlay();
            await after(10_000);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(component.reloadToken()).toBe(1);
        });

        it('says « Compte plein » at his « Lecture » only, and never starts before it', async () => {
            view.place = 'full';
            plays(60);
            // On the PC, the account is asked as the film is cut, and the
            // player says that cut itself.
            jest.spyOn(player(), 'letGoOfCutFilm').mockImplementation(
                cutInPause
            );
            expect(await redemand(FILM)).toBe(false);
            expect(shown()).toEqual({ round: false, panel: false });
            expect(component.accountFull()).toBe(false);
            expect(await redemand(FILM)).toBe(false);
            view.place = 'free';
            await after(120_000);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(component.reloadToken()).toBe(0);

            view.place = 'full';
            pressPlay();
            await after(0);
            expect(shown()).toEqual({ round: false, panel: true });
            expect(component.accountFull()).toBe(true);
            expect(component.reloadToken()).toBe(0);
            // He wants it playing now: the place free, it starts by itself.
            view.place = 'free';
            await after(30_000);
            expect(component.reloadToken()).toBe(1);
        });

        it('forgets what the account said during the pause', async () => {
            view.place = 'full';
            plays(60);
            await redemand(FILM);
            cutInPause();
            view.place = 'free';
            pressPlay();
            await after(0);
            plays(60);
            cut();
            expect(shown()).toEqual({ round: true, panel: false });
        });

        it('has its three tries back at his « Lecture »', async () => {
            plays(60);
            for (const wait of [1_000, 2_000, 3_000]) {
                cut();
                await after(wait);
            }
            cutInPause();
            pressPlay();
            await after(0);
            expect(component.reloadToken()).toBe(4);
        });

        it('stays paused when his network comes back; long after, a place counted is not his', async () => {
            const streams = TestBed.inject(PlayingStreamsService);
            const onLine = jest.spyOn(window.navigator, 'onLine', 'get');
            plays(60);
            for (const [away, ours] of [
                [359_999, [FILM]],
                [360_000, []],
            ] as const) {
                onLine.mockReturnValue(false);
                cutInPause();
                expect(shown()).toEqual({ round: false, panel: false });
                onLine.mockReturnValue(true);
                window.dispatchEvent(new Event('online'));
                await after(away);
                expect(ask).not.toHaveBeenCalled();

                pressPlay();
                expect(streams.placesHeld()).toEqual(ours);
                await after(0);
                expect(ask).toHaveBeenCalledTimes(1);
                ask.mockClear();
                plays(60);
            }
            expect(component.reloadToken()).toBe(2);
        });

        it('forgets it when he leaves for another film', async () => {
            plays(60);
            cutInPause();
            show('https://example.com/movie/u/p/43.mkv');
            await after(0);
            pressPlay();
            await after(10_000);
            expect(ask).not.toHaveBeenCalled();
            expect(component.reloadToken()).toBe(0);
        });
    });

    // 3R-LECTURE-APRES-PAUSE-PREND-LA-PLACE-F1, on the phone: his film, not
    // cut, whose connection the player itself closed long ago.
    describe('a film asleep in a long pause, wanted again', () => {
        it('asks for the place, then goes on as it was', async () => {
            plays(2918);
            const go = jest.fn();
            expect(wants(go)).toBe(false);
            // A second press waits with the first.
            expect(wants(go)).toBe(false);
            expect(shown()).toEqual({ round: true, panel: false });
            expect(TestBed.inject(PlayingStreamsService).placesHeld()).toEqual(
                []
            );
            await after(0);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(go).toHaveBeenCalledTimes(1);
            expect(shown()).toEqual({ round: false, panel: false });
            expect(TestBed.inject(PlayingStreamsService).placesHeld()).toEqual([
                FILM,
            ]);
            // Neither opened again nor noted: it was not cut.
            expect(component.reloadToken()).toBe(0);
            expect(notes).toEqual([]);

            // Cut later, it starts again as any other.
            plays(2920);
            cut();
            await after(1_000);
            expect(component.reloadToken()).toBe(1);
            expect(go).toHaveBeenCalledTimes(1);
        });

        it('says « Compte plein » without a request, then starts once the place is free', async () => {
            view.place = 'full';
            plays(2918);
            const go = jest.fn();
            wants(go);
            await after(0);
            expect(shown()).toEqual({ round: false, panel: true });
            expect(component.accountFull()).toBe(true);
            // A key of his headphones, under the panel.
            expect(wants(go)).toBe(false);
            view.place = 'free';
            await after(30_000);
            expect(component.reloadToken()).toBe(1);
            expect(component.effectiveStartTime()).toBe(2918);

            // Cut in its turn, it starts again: the old press is over.
            plays(2918);
            cut();
            await after(1_000);
            expect(component.reloadToken()).toBe(2);
            expect(go).not.toHaveBeenCalled();
        });

        it('waits for an account that does not answer; left meanwhile, it moves no more', async () => {
            view.place = 'unreachable';
            plays(60);
            const go = jest.fn();
            wants(go);
            await after(0);
            expect(go).not.toHaveBeenCalled();
            view.place = 'free';
            await after(1_000);
            expect(go).toHaveBeenCalledTimes(1);

            plays(61);
            wants(go);
            show('https://example.com/movie/u/p/43.mkv');
            fixture.detectChanges();
            await after(10_000);
            // Nor does the next film, cut in its turn, move the one before.
            plays(5);
            cut();
            await after(1_000);
            expect(component.reloadToken()).toBe(1);
            expect(go).toHaveBeenCalledTimes(1);
        });

        it('holds nothing else: Direct, a film that never played, a connection still his', async () => {
            const go = jest.fn();
            expect(wants(go)).toBe(true);
            plays(60);
            expect(wants(go, null)).toBe(true);
            show('https://example.com/live/u/p/7.ts', true);
            await after(0);
            plays(5);
            expect(wants(go)).toBe(true);
            expect(ask).not.toHaveBeenCalled();
        });
    });

    // IDEE-160. What puts it to sleep: html-video-cut-watch.spec.ts.
    describe('a film asleep in a long pause on the PC, its place given back', () => {
        const held = () => TestBed.inject(PlayingStreamsService).placesHeld();

        it('plays at once at his « Lecture », its place asked once meanwhile', async () => {
            TestBed.inject(PlayingStreamsService).awaited.set([FILM]);
            fixture.detectChanges();
            expect(player().placeAwaited()).toBe(true);
            plays(2918);
            rests();
            expect(filmsRested.mock.calls.flat(2)).toContain(FILM);
            expect(held()).toEqual([]);
            expect(ask).not.toHaveBeenCalled();

            pressPlay();
            // « playing » comes before the account's answer.
            player().playbackIssue.emit(null);
            expect(held()).toEqual([]);
            fixture.detectChanges();
            expect(shown()).toEqual({ round: false, panel: false });
            // Its own request waits for that same answer.
            expect(await redemand(FILM, false)).toBe(true);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(held()).toEqual([FILM]);
            expect(component.reloadToken()).toBe(0);
            expect(notes).toEqual([]);
        });

        it('asks no more for its next request, but does after a cut', async () => {
            plays(2918);
            for (const [cutThen, asked] of [
                [false, 1],
                [true, 3],
            ] as const) {
                rests();
                pressPlay();
                await after(0);
                expect(held()).toEqual([FILM]);
                expect(await redemand(FILM, cutThen)).toBe(true);
                expect(ask).toHaveBeenCalledTimes(asked);
            }
            // The leave was for one request.
            await redemand(FILM, false);
            expect(ask).toHaveBeenCalledTimes(4);
        });

        it('says « Compte plein » while the place is counted, and waits until his own is forgotten', async () => {
            view.place = 'full';
            jest.spyOn(player(), 'letGoOfCutFilm').mockImplementation(cut);
            plays(2918);
            rests();
            pressPlay();
            await after(0);
            expect(component.accountFull()).toBe(true);
            expect(shown()).toEqual({ round: false, panel: true });
            // Five minutes: the place counted may be its own.
            await after(300_000);
            expect(component.reloadToken()).toBe(0);
            view.place = 'free';
            await after(30_000);
            expect(component.reloadToken()).toBe(1);
            expect(component.accountFull()).toBe(false);
            expect(held()).toEqual([FILM]);
        });

        it.each<[string, () => void]>([
            ['a film that never played', () => undefined],
            [
                'Direct',
                () => {
                    show(FILM, true);
                    fixture.detectChanges();
                    plays(5);
                },
            ],
            [
                'a film cut in his pause',
                () => {
                    plays(60);
                    cutInPause();
                },
            ],
        ])('says nothing of %s', (_what, given) => {
            given();
            rests();
            expect(filmsRested).not.toHaveBeenCalled();
        });

        it('is forgotten once he opens another film', async () => {
            plays(2918);
            rests();
            show('https://example.com/movie/u/p/43.mkv');
            await after(0);
            plays(5);
            pressPlay();
            await after(0);
            expect(ask).not.toHaveBeenCalled();
            expect(held()).toEqual(['https://example.com/movie/u/p/43.mkv']);
        });
    });

    it('leaves a film that never played and a device offline alone', async () => {
        cut();
        expect(shown()).toEqual({ round: false, panel: true });

        show(FILM);
        await after(0);
        plays(60);
        jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
        cut();
        expect(shown()).toEqual({ round: false, panel: true });
        await after(10_000);
        expect(component.reloadToken()).toBe(0);
        expect(ends()).toEqual([['offline', null, 0]]);
    });

    it('drops the wait when he leaves for another film, or closes', async () => {
        plays(60);
        cut();
        show('https://example.com/movie/u/p/43.mkv');
        await after(0);
        expect(shown()).toEqual({ round: false, panel: false });
        await after(10_000);
        expect(component.reloadToken()).toBe(0);

        plays(5);
        cut();
        fixture.destroy();
        await jest.advanceTimersByTimeAsync(10_000);
        expect(ask).not.toHaveBeenCalled();
        expect(ends()).toEqual(Array(2).fill(['left', null, 1]));
    });

    it('gives the place back to nobody it is not: a cut film is not ours', async () => {
        const streams = TestBed.inject(PlayingStreamsService);
        view.place = 'full';
        plays(60);
        expect(streams.placesHeld()).toEqual([FILM]);
        cut();
        expect(streams.lostUrls()).toEqual([FILM]);
        await after(1_000);
        expect(streams.placesHeld()).toEqual([]);

        // « Réessayer » opens it again: ours from then on, its stop too.
        component.retryPlayback();
        expect(streams.placesHeld()).toEqual([FILM]);
        fixture.destroy();
        expect(streams.stoppedWithin(360_000, Date.now())).toEqual([FILM]);
    });

    // 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1: Chromium asks for the rest of a cut
    // film by itself, 0.3 s later; the PC holds that request and asks here.
    describe('the request Chromium makes by itself after a cut', () => {
        it('leaves once the account has a place, the cut unseen but noted', async () => {
            const streams = TestBed.inject(PlayingStreamsService);
            plays(2918);
            let ours: readonly string[] = [FILM];
            ask.mockImplementationOnce(() => {
                ours = streams.placesHeld();
                return Promise.resolve<PlaceAfterCut>('free');
            });
            expect(await redemand(`${FILM}#t=5`)).toBe(true);
            expect(ask).toHaveBeenCalledTimes(1);
            // Asked without ours: a place counted is somebody else's.
            expect(ours).toEqual([]);
            fixture.detectChanges();
            expect(shown()).toEqual({ round: false, panel: false });
            expect(component.reloadToken()).toBe(0);
            expect(notes).toEqual([
                {
                    at: expect.any(Number),
                    positionSeconds: 2918,
                    durationSeconds: 8861,
                    place: 'free',
                    attempts: 0,
                    end: 'restarted',
                },
            ]);
            // His place again, and the next cut asks again.
            expect(streams.placesHeld()).toEqual([FILM]);
            plays(2920);
            await redemand(FILM);
            expect(ask).toHaveBeenCalledTimes(2);
        });

        // 3R-LECTURE-APRES-PAUSE-PREND-LA-PLACE-F1
        it('leaves the same way for a film asleep in a long pause, which was not cut', async () => {
            plays(2918);
            expect(await redemand(FILM, false)).toBe(true);
            expect(ask).toHaveBeenCalledTimes(1);
            const streams = TestBed.inject(PlayingStreamsService);
            expect(streams.placesHeld()).toEqual([FILM]);
            expect(notes).toEqual([]);

            view.place = 'full';
            jest.spyOn(player(), 'letGoOfCutFilm').mockImplementation(cut);
            expect(await redemand(FILM, false)).toBe(false);
            expect(component.accountFull()).toBe(true);
            expect(streams.placesHeld()).toEqual([]);
        });

        it('is dropped while somebody holds the place: « Compte plein » at once', async () => {
            view.place = 'full';
            plays(2918);
            // The player says it at once: Chromium might try thirty times.
            jest.spyOn(player(), 'letGoOfCutFilm').mockImplementation(cut);
            expect(await redemand(FILM)).toBe(false);
            const streams = TestBed.inject(PlayingStreamsService);
            expect(streams.lostUrls()).toEqual([FILM]);
            expect(shown()).toEqual({ round: false, panel: true });
            expect(component.accountFull()).toBe(true);
            expect(ends()).toEqual([['full', 'full', 0]]);
            expect(await redemand(FILM)).toBe(false);
            expect(ask).toHaveBeenCalledTimes(1);

            // The place is free: started again, its first request unasked.
            view.place = 'free';
            await after(30_000);
            expect(component.reloadToken()).toBe(1);
            expect(ask).toHaveBeenCalledTimes(2);
            expect(await redemand(FILM)).toBe(true);
            expect(ask).toHaveBeenCalledTimes(2);
            // Cut once more before its first picture: asked.
            view.place = 'full';
            expect(await redemand(FILM)).toBe(false);
        });

        it('« Réessayer » leaves unasked: his own choice', async () => {
            view.place = 'full';
            plays(2918);
            await redemand(FILM);
            cut();
            component.retryPlayback();
            await after(0);
            expect(await redemand(FILM)).toBe(true);
            expect(ask).toHaveBeenCalledTimes(1);

            // Started again long after the cut, the PC held nothing: its
            // picture ends the leave, and the next cut asks.
            plays(2920);
            await redemand(FILM);
            cut();
            component.retryPlayback();
            await after(0);
            plays(2921);
            expect(await redemand(FILM)).toBe(false);
            expect(ask).toHaveBeenCalledTimes(3);
        });

        it('waits for an account that does not answer, thirty seconds, the film playing on', async () => {
            view.place = 'unreachable';
            plays(60);
            const said = jest.fn();
            const letGo = jest.spyOn(player(), 'letGoOfCutFilm');
            void redemand(FILM).then(said);
            await after(10_000);
            expect(said).not.toHaveBeenCalled();
            expect(shown()).toEqual({ round: false, panel: false });
            view.place = 'free';
            await after(1_000);
            expect(said).toHaveBeenCalledWith(true);

            plays(90);
            view.place = 'unreachable';
            void redemand(FILM).then(said);
            await after(31_000);
            expect(said).toHaveBeenLastCalledWith(false);
            expect(component.accountFull()).toBe(false);
            expect(letGo).not.toHaveBeenCalled();
        });

        it('is dropped once the film is left, or shown as cut meanwhile', async () => {
            view.place = 'unreachable';
            plays(60);
            const said = jest.fn();
            void redemand(FILM).then(said);
            await after(500);
            // Nothing left to play: the player's own count says it.
            cut();
            expect(shown()).toEqual({ round: true, panel: false });
            view.place = 'free';
            await after(600);
            expect(said).toHaveBeenCalledWith(false);
            expect(await redemand(FILM)).toBe(false);
            await after(400);
            expect(component.reloadToken()).toBe(1);
        });

        it.each<[string, () => void]>([
            ['a film that never played', () => undefined],
            ['another address', () => show(`${FILM}?other`)],
            [
                'Direct',
                () => {
                    show(FILM, true);
                    fixture.detectChanges();
                    plays(5);
                },
            ],
            [
                'a player closed',
                () => {
                    plays(5);
                    fixture.destroy();
                },
            ],
        ])('goes on as before for %s', async (_, given) => {
            view.place = 'full';
            given();
            expect(await redemand(FILM)).toBe(true);
            expect(ask).not.toHaveBeenCalled();
        });
    });

    it('gives a cut film its place back when he chooses it again', async () => {
        const places = TestBed.inject(PlayingStreamsService);
        view.place = 'full';
        plays(5);
        cut();
        await after(1_000);
        expect(places.placesHeld()).toEqual([]);

        show(FILM);
        await after(0);
        expect(places.placesHeld()).toEqual([FILM]);
    });

    it('asks for a film its engine loads again, and leaves the rest to the cut film', async () => {
        view.place = 'full';
        plays(5);
        expect(await engineAsks()).toBe('full');
        // Its place is the cut film's to lose, not the channel's return.
        expect(TestBed.inject(PlayingStreamsService).lostUrls()).toEqual([]);
        cut();
        expect(component.accountFull()).toBe(false);
        expect(shown()).toEqual({ round: true, panel: false });
        await after(1_000);
        expect(component.accountFull()).toBe(true);
    });
});

// APK-MOBILE.md, 4.48: Android stops the page's timers, not an answer on its
// way. A channel: web-player-view.component.live-return.spec.ts.
describe('WebPlayerViewComponent: a film cut, the phone app hidden', () => {
    const view = cutFilmView({ phone: true });
    const { after, appBack, appPaused, ask, cut, notes, plays } = view;
    const { pressPlay, shown } = view;
    let component: WebPlayerViewComponent;
    let answer: (place: PlaceAfterCut) => void;

    beforeEach(() => ({ component } = view));

    /** The account answers this question once the app is hidden. */
    function answersLate(): void {
        ask.mockReturnValueOnce(new Promise((say) => (answer = say)));
    }

    it('starts nothing behind it; in sight again, waits for his « Lecture »', async () => {
        answersLate();
        plays(2918);
        cut();
        await after(1_000);
        expect(ask).toHaveBeenCalledTimes(1);
        appPaused();
        answer('free');
        window.dispatchEvent(new Event('online'));
        await after(60_000);
        expect(component.reloadToken()).toBe(0);
        expect(notes).toEqual([expect.objectContaining({ end: 'paused' })]);

        appBack();
        await after(60_000);
        expect(ask).toHaveBeenCalledTimes(1);
        expect(component.reloadToken()).toBe(0);
        expect(shown()).toEqual({ round: false, panel: false });

        pressPlay();
        await after(0);
        expect(component.reloadToken()).toBe(1);
        expect(component.effectiveStartTime()).toBe(2918);
    });

    it('the network back meanwhile starts it in sight only, and once', async () => {
        const network = jest
            .spyOn(navigator, 'onLine', 'get')
            .mockReturnValue(false);
        plays(2918);
        cut();
        expect(shown().panel).toBe(true);
        appPaused();
        // A film that was opening says so late: `phone.js` pauses it.
        pressPlay();
        network.mockReturnValue(true);
        window.dispatchEvent(new Event('online'));
        await after(60_000);
        expect(component.reloadToken()).toBe(0);

        appBack();
        expect(component.reloadToken()).toBe(1);

        // Lost again, and still away when he comes back.
        network.mockReturnValue(false);
        plays(2950);
        cut();
        expect(shown().panel).toBe(true);
        appPaused();
        appBack();
        expect(component.reloadToken()).toBe(1);
    });

    it('« Compte plein » starts nothing behind it either, and goes on asking in sight', async () => {
        view.place = 'full';
        plays(5);
        cut();
        await after(1_000);
        expect(component.accountFull()).toBe(true);
        answersLate();
        await after(30_000);
        appPaused();
        answer('free');
        await after(0);
        expect(component.reloadToken()).toBe(0);
        expect(component.accountFull()).toBe(true);

        appBack();
        view.place = 'free';
        await after(30_000);
        expect(component.reloadToken()).toBe(1);
    });

    it('asleep and wanted on as he left, it moves once when he wants it again', async () => {
        /** It plays: the `<video>` says so. */
        const go = jest.fn(() => pressPlay());
        plays(2918);
        expect(view.wants(go)).toBe(false);
        appPaused();
        await after(600_000);
        expect(ask).not.toHaveBeenCalled();

        appBack();
        expect(view.wants(go)).toBe(false);
        await after(60_000);
        expect(go).toHaveBeenCalledTimes(1);
        expect(ask).toHaveBeenCalledTimes(1);
        expect(component.reloadToken()).toBe(0);
    });

    it('is listened to no more once its player is gone', () => {
        const forgets = jest.spyOn(window, 'removeEventListener');
        view.fixture.destroy();
        expect(forgets.mock.calls.map(([type]) => type)).toEqual(
            expect.arrayContaining(['aurora:leave', 'aurora:app'])
        );
    });
});
