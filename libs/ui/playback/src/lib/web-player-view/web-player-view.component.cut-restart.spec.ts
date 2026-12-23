import {
    ComponentFixture,
    DeferBlockBehavior,
    TestBed,
} from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslateModule } from '@ngx-translate/core';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import {
    ASK_PLACE_AFTER_CUT,
    NOTE_PLAYBACK_CUT,
    RuntimeCapabilitiesService,
    SettingsStore,
    type PlaceAfterCut,
} from '@iptvnator/services';
import type { PlaybackCut } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { FILM_WANTED, type FilmWanted } from '../player-controls/film-wanted';
import { PictureInPictureTestEnvironment } from '../player-controls/picture-in-picture.spec-helpers';
import { releaseVideoPictureInPicture } from '../player-controls/web-video-picture-in-picture-lifecycle';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import { noteMiniOut } from './film-in-sight';
import { PlayingStreamsService } from './playing-streams.service';
import { WebPlayerReconnectingComponent } from './web-player-reconnecting.component';
import {
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
} from './web-player-view.spec-stubs';
import type { WebPlayerViewComponent as WebPlayerViewComponentInstance } from './web-player-view.component';

const FILM = 'https://example.com/movie/u/p/42.mkv';
const page = window as unknown as {
    electron?: {
        onFilmRedemand: (
            asked: (url: string, cut: boolean) => Promise<boolean>
        ) => void;
    };
};

/**
 * 3R-FILM-COUPE-REPART-SEUL-F1 and 3R-COMPTE-PLEIN-MUET-APRES-COUPURE-F1
 * (C647 B, Hugo, 22 Dec 2026 at 21:35): his film was cut twice on his phone,
 * a parent on the same account; the app neither started again nor said why.
 */
describe('WebPlayerViewComponent: a film cut while it plays (C647 B)', () => {
    let WebPlayerViewComponent: typeof import('./web-player-view.component').WebPlayerViewComponent;
    let fixture: ComponentFixture<WebPlayerViewComponentInstance>;
    let component: WebPlayerViewComponentInstance;
    let place: PlaceAfterCut | Error;
    let failures: string[];
    let notes: PlaybackCut[];
    /** What the PC asks before Chromium's own request leaves. */
    let redemand: (url: string, cut?: boolean) => Promise<boolean>;
    const ask = jest.fn(() =>
        place instanceof Error ? Promise.reject(place) : Promise.resolve(place)
    );

    beforeAll(async () => {
        ({ WebPlayerViewComponent } =
            await import('./web-player-view.component'));
    });

    beforeEach(async () => {
        localStorage.removeItem('aurora-stopped-streams');
        place = 'free';
        failures = [];
        notes = [];
        ask.mockClear();
        page.electron = {
            onFilmRedemand: (asked) =>
                (redemand = (url, cut = true) => asked(url, cut)),
        };
        await TestBed.configureTestingModule({
            deferBlockBehavior: DeferBlockBehavior.Playthrough,
            imports: [WebPlayerViewComponent, TranslateModule.forRoot()],
            providers: [
                { provide: ASK_PLACE_AFTER_CUT, useValue: ask },
                {
                    provide: NOTE_PLAYBACK_CUT,
                    useValue: (cut: PlaybackCut) => notes.push(cut),
                },
                {
                    provide: StorageMap,
                    useValue: { get: jest.fn(() => of(undefined)) },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
                },
                {
                    provide: ElectronStreamHeadersService,
                    useValue: { apply: jest.fn(() => null), clear: jest.fn() },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        showCaptions: () => false,
                        webPlayerSharedControls: () => false,
                    },
                },
            ],
        })
            .overrideComponent(WebPlayerViewComponent, {
                set: {
                    imports: [
                        PlaybackDiagnosticPanelComponent,
                        StubFullscreenChannelPanelComponent,
                        StubHtmlVideoPlayerComponent,
                        WebPlayerReconnectingComponent,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(WebPlayerViewComponent);
        component = fixture.componentInstance;
        component.playbackFailed.subscribe((code) => failures.push(code));
        fixture.componentRef.setInput('playbackSessionKey', 'film-42');
        show(FILM);
        await render();
        jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    });

    afterEach(() => {
        fixture.destroy();
        delete page.electron;
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('starts again at the same second once the account has a place', async () => {
        plays(2918);
        cut();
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
        place = 'full';
        await after(1);
        expect(shown()).toEqual({ round: false, panel: true });
        expect(restartCut).not.toHaveBeenCalled();

        // The place is free again: the panel goes, the film comes.
        place = 'free';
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
        place = 'full';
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
        place = 'free';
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
                place = 'full';
                plays(2918);
                cut();
                await after(1_000);
                expect(shown()).toEqual({ round: false, panel: true });

                place = 'free';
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

    // Its own place is still counted 302 s after the server closed it.
    it('asks six minutes, longer than its own place is counted; « Réessayer » stays his', async () => {
        place = 'full';
        plays(2918);
        cut();
        await after(1_000);
        for (let asked = 0; asked < 11; asked++) await after(30_000);
        expect(ask).toHaveBeenCalledTimes(1 + 11);
        for (let asked = 0; asked < 3; asked++) await after(30_000);
        expect(ask).toHaveBeenCalledTimes(1 + 12);

        place = 'free';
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
            place = answer;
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
        place = 'unknown';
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
            plays(60);
            cutInPause();
            expect(shown()).toEqual({ round: false, panel: false });
            expect(component.playbackInteractionEnabled()).toBe(true);
            expect(ends()).toEqual([['paused', null, 0]]);
            await after(3_600_000);
            expect(ask).not.toHaveBeenCalled();
            expect(component.reloadToken()).toBe(0);

            pressPlay();
            expect(shown()).toEqual({ round: true, panel: false });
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
            place = 'full';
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
            place = 'free';
            await after(120_000);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(component.reloadToken()).toBe(0);

            place = 'full';
            pressPlay();
            await after(0);
            expect(shown()).toEqual({ round: false, panel: true });
            expect(component.accountFull()).toBe(true);
            expect(component.reloadToken()).toBe(0);
            // He wants it playing now: the place free, it starts by itself.
            place = 'free';
            await after(30_000);
            expect(component.reloadToken()).toBe(1);
        });

        it('forgets what the account said during the pause', async () => {
            place = 'full';
            plays(60);
            await redemand(FILM);
            cutInPause();
            place = 'free';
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
            place = 'full';
            plays(2918);
            const go = jest.fn();
            wants(go);
            await after(0);
            expect(shown()).toEqual({ round: false, panel: true });
            expect(component.accountFull()).toBe(true);
            // A key of his headphones, under the panel.
            expect(wants(go)).toBe(false);
            place = 'free';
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
            place = 'unreachable';
            plays(60);
            const go = jest.fn();
            wants(go);
            await after(0);
            expect(go).not.toHaveBeenCalled();
            place = 'free';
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
        place = 'full';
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

            place = 'full';
            jest.spyOn(player(), 'letGoOfCutFilm').mockImplementation(cut);
            expect(await redemand(FILM, false)).toBe(false);
            expect(component.accountFull()).toBe(true);
            expect(streams.placesHeld()).toEqual([]);
        });

        it('is dropped while somebody holds the place: « Compte plein » at once', async () => {
            place = 'full';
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
            place = 'free';
            await after(30_000);
            expect(component.reloadToken()).toBe(1);
            expect(ask).toHaveBeenCalledTimes(2);
            expect(await redemand(FILM)).toBe(true);
            expect(ask).toHaveBeenCalledTimes(2);
            // Cut once more before its first picture: asked.
            place = 'full';
            expect(await redemand(FILM)).toBe(false);
        });

        it('« Réessayer » leaves unasked: his own choice', async () => {
            place = 'full';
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
            place = 'unreachable';
            plays(60);
            const said = jest.fn();
            const letGo = jest.spyOn(player(), 'letGoOfCutFilm');
            void redemand(FILM).then(said);
            await after(10_000);
            expect(said).not.toHaveBeenCalled();
            expect(shown()).toEqual({ round: false, panel: false });
            place = 'free';
            await after(1_000);
            expect(said).toHaveBeenCalledWith(true);

            plays(90);
            place = 'unreachable';
            void redemand(FILM).then(said);
            await after(31_000);
            expect(said).toHaveBeenLastCalledWith(false);
            expect(component.accountFull()).toBe(false);
            expect(letGo).not.toHaveBeenCalled();
        });

        it('is dropped once the film is left, or shown as cut meanwhile', async () => {
            place = 'unreachable';
            plays(60);
            const said = jest.fn();
            void redemand(FILM).then(said);
            await after(500);
            // Nothing left to play: the player's own count says it.
            cut();
            expect(shown()).toEqual({ round: true, panel: false });
            place = 'free';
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
            place = 'full';
            given();
            expect(await redemand(FILM)).toBe(true);
            expect(ask).not.toHaveBeenCalled();
        });
    });

    // IDEE-46: a channel down longer than its engine tries.
    describe('a channel its engine gave up on', () => {
        const CHANNEL = 'https://example.com/live/u/p/7.ts';

        beforeEach(async () => {
            show(CHANNEL, true);
            await after(0);
            plays(5);
        });

        it('is asked for every thirty seconds, and comes back however late', async () => {
            place = 'unreachable';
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

            place = 'free';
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
            place = 'full';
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

        it('starts nothing while somebody holds the place, and says « Compte plein »', async () => {
            place = 'full';
            cut({ sourceUrl: CHANNEL });
            await after(30_000);
            expect(shown()).toEqual({ round: false, panel: true });
            expect(component.accountFull()).toBe(true);
            await after(300_000);
            expect(component.reloadToken()).toBe(0);

            // The place it counted was the channel's own.
            place = 'free';
            await after(30_000);
            expect(component.reloadToken()).toBe(1);
            expect(shown()).toEqual({ round: true, panel: false });
        });

        it('stops asking for a taken place after six minutes', async () => {
            place = 'full';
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
        const CHANNEL = 'https://example.com/live/u/p/7.ts';
        let places: PlayingStreamsService;

        beforeEach(async () => {
            places = TestBed.inject(PlayingStreamsService);
            show(CHANNEL, true);
            await after(0);
            plays(5);
        });

        // The provider counts a place six minutes more: asked at the first
        // cut, « Compte plein » would speak of ourselves.
        it('goes at once at a first cut, and asks only when cut again within fifteen seconds', async () => {
            place = 'full';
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
            place = 'free';
            expect(await engineAsks()).toBe('free');
            expect(places.lostUrls()).toEqual([]);

            place = 'full';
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
            place = 'full';
            await cutTwice();
            expect(await engineAsks()).toBe('full');
            cut({ sourceUrl: CHANNEL });
            expect(shown()).toEqual({ round: false, panel: true });
            expect(component.accountFull()).toBe(true);
            expect(places.lostUrls()).toEqual([CHANNEL]);
            await after(29_999);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(component.reloadToken()).toBe(0);

            place = 'free';
            await after(1);
            expect(component.reloadToken()).toBe(1);
            expect(places.lostUrls()).toEqual([]);
            expect(shown()).toEqual({ round: true, panel: false });
        });

        it('says it of a refusal too, once the account is known full', async () => {
            place = 'full';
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

        // APK-MOBILE.md, 3.19: the phone app, hidden, closed it itself.
        describe('let go by the phone app', () => {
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

            it('says « Compte plein » when somebody took it, then comes back by itself', async () => {
                place = 'full';
                player().connectionLetGo.emit();
                expect(await engineAsks()).toBe('full');
                cut({ sourceUrl: CHANNEL, moment: undefined });
                expect(shown()).toEqual({ round: false, panel: true });
                expect(component.accountFull()).toBe(true);

                place = 'free';
                await after(30_000);
                expect(component.reloadToken()).toBe(1);
                expect(places.lostUrls()).toEqual([]);
            });

            it('says the channel is down while its account stays silent, and awaits it', async () => {
                place = 'unreachable';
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
                place = 'free';
                await after(30_000);
                expect(component.reloadToken()).toBe(1);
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

    it('gives a cut film its place back when he chooses it again', async () => {
        const places = TestBed.inject(PlayingStreamsService);
        place = 'full';
        plays(5);
        cut();
        await after(1_000);
        expect(places.placesHeld()).toEqual([]);

        show(FILM);
        await after(0);
        expect(places.placesHeld()).toEqual([FILM]);
    });

    it('asks for a film its engine loads again, and leaves the rest to the cut film', async () => {
        place = 'full';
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

    /** What the engine asks before each of its own tries. */
    function engineAsks(): Promise<unknown> | undefined {
        return player().askPlace()?.();
    }

    function show(streamUrl: string, isLive = false): void {
        fixture.componentRef.setInput('streamUrl', streamUrl);
        fixture.componentRef.setInput('playback', {
            streamUrl,
            title: 'Film',
            isLive,
        });
    }

    async function render(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    /** Lets `ms` pass, the answers and the screen with it. */
    async function after(ms: number): Promise<void> {
        await jest.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
        await jest.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
    }

    function player(): StubHtmlVideoPlayerComponent {
        return fixture.debugElement.query(
            By.directive(StubHtmlVideoPlayerComponent)
        ).componentInstance as StubHtmlVideoPlayerComponent;
    }

    /** Where its `<video>` stands. */
    function stage(): HTMLElement {
        return fixture.debugElement.query(
            By.css('[data-test-id="stub-html-player"]')
        ).nativeElement;
    }

    function plays(currentTime: number): void {
        player().timeUpdate.emit({
            currentTime,
            duration: 8861,
            playing: true,
        });
        fixture.detectChanges();
    }

    function cut(change: Partial<PlaybackDiagnostic> = {}): void {
        player().playbackIssue.emit({ ...issue(), ...change });
        fixture.detectChanges();
    }

    function cutInPause(): void {
        cut({
            moment: {
                phase: 'play',
                positionSeconds: 60,
                durationSeconds: 8861,
                positionBuffered: false,
                paused: true,
            },
        });
    }

    /** « Lecture », as the `<video>` says it: the event does not bubble. */
    function pressPlay(): void {
        stage().dispatchEvent(new Event('play'));
        fixture.detectChanges();
    }

    /** A button wants the film on: true, it may move at once. */
    function wants(
        go: () => void,
        closed: PlaybackDiagnostic | null = issue()
    ): boolean {
        const wanted = new CustomEvent<FilmWanted>(FILM_WANTED, {
            bubbles: true,
            cancelable: true,
            detail: { go, ...(closed ? { closed } : {}) },
        });
        const goes = stage().dispatchEvent(wanted);
        fixture.detectChanges();
        return goes;
    }

    /** Each cut noted: its end, the account's last answer, the tries. */
    function ends(): unknown[] {
        return notes.map(({ end, place, attempts }) => [end, place, attempts]);
    }

    function panel(): PlaybackDiagnosticPanelComponent {
        return fixture.debugElement.query(
            By.directive(PlaybackDiagnosticPanelComponent)
        ).componentInstance as PlaybackDiagnosticPanelComponent;
    }

    function words(): string | undefined {
        return (fixture.nativeElement as HTMLElement)
            .querySelector('.web-player-reconnecting__text')
            ?.textContent?.trim()
            .split('.')
            .pop();
    }

    function stopButton(): HTMLButtonElement | null {
        return (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test-id="player-reconnecting-stop"]'
        );
    }

    function shown(): { round: boolean; panel: boolean } {
        const host = fixture.nativeElement as HTMLElement;
        return {
            round: !!host.querySelector('[data-test-id="player-reconnecting"]'),
            panel: !!host.querySelector(
                '[data-test-id="playback-diagnostic-banner"]'
            ),
        };
    }
});

/** What his phone reported on 22 Dec 2026 at 21:24 (#2622). */
function issue(): PlaybackDiagnostic {
    return {
        code: PlaybackDiagnosticCode.NetworkError,
        source: PlaybackDiagnosticSource.Native,
        sourceUrl: FILM,
        container: 'mkv',
        player: 'html5',
        audioCodecs: [],
        videoCodecs: [],
        nativeErrorCode: 2,
        nativeErrorMessage: 'PIPELINE_ERROR_READ',
        sourceReadBefore: true,
        moment: {
            phase: 'play',
            positionSeconds: 2918.4,
            durationSeconds: 8861,
            positionBuffered: false,
        },
    };
}
