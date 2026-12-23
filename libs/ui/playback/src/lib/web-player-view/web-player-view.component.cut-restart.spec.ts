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
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import { PlayingStreamsService } from './playing-streams.service';
import { WebPlayerReconnectingComponent } from './web-player-reconnecting.component';
import {
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
} from './web-player-view.spec-stubs';
import type { WebPlayerViewComponent as WebPlayerViewComponentInstance } from './web-player-view.component';

const FILM = 'https://example.com/movie/u/p/42.mkv';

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
        await after(10_000);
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

        // The place is free again: the film goes on by itself.
        await after(10_000);
        expect(component.reloadToken()).toBe(0);
        place = 'free';
        await after(10_000);
        expect(component.reloadToken()).toBe(1);
        expect(component.effectiveStartTime()).toBe(2918);
        expect(shown()).toEqual({ round: true, panel: false });
    });

    it('stops asking after a minute; « Réessayer » stays his', async () => {
        place = 'full';
        plays(2918);
        cut();
        await after(1_000);
        for (let asked = 0; asked < 8; asked++) await after(10_000);
        expect(ask).toHaveBeenCalledTimes(1 + 6);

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
        [
            'a film he had paused',
            {
                moment: {
                    phase: 'play',
                    positionSeconds: 60,
                    durationSeconds: 120,
                    positionBuffered: false,
                    paused: true,
                },
            },
            [['paused', null, 0]],
        ],
    ])('leaves %s to its panel at once', async (_, change, noted) => {
        plays(60);
        cut(change);
        expect(shown()).toEqual({ round: false, panel: true });
        await after(10_000);
        expect(component.reloadToken()).toBe(0);
        expect(ask).not.toHaveBeenCalled();
        expect(ends()).toEqual(noted);
    });

    it('leaves a film that never played, Direct and a device offline alone', async () => {
        cut();
        expect(shown()).toEqual({ round: false, panel: true });

        show('https://example.com/live/u/p/7.ts', true);
        await after(0);
        plays(5);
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

    /** Each cut noted: its end, the account's last answer, the tries. */
    function ends(): unknown[] {
        return notes.map(({ end, place, attempts }) => [end, place, attempts]);
    }

    function panel(): PlaybackDiagnosticPanelComponent {
        return fixture.debugElement.query(
            By.directive(PlaybackDiagnosticPanelComponent)
        ).componentInstance as PlaybackDiagnosticPanelComponent;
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
