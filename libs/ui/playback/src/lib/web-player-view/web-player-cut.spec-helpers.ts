import { ComponentFixture, TestBed } from '@angular/core/testing';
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
import {
    FILM_RESTED,
    type FilmRested,
} from '../html-video-player/html-video-rest';
import { FILM_WANTED, type FilmWanted } from '../player-controls/film-wanted';
import {
    PLAYER_CHANNEL_ZAP,
    type PlayerChannelZapDirection,
} from '../player-controls/player-channel-zap';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import { WebPlayerReconnectingComponent } from './web-player-reconnecting.component';
import {
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
} from './web-player-view.spec-stubs';
import type { WebPlayerViewComponent as WebPlayerViewComponentInstance } from './web-player-view.component';

export const FILM = 'https://example.com/movie/u/p/42.mkv';
const page = window as unknown as {
    AuroraPhone?: { tell: () => void };
    electron?: {
        onFilmRedemand: (
            asked: (url: string, cut: boolean) => Promise<boolean>
        ) => void;
        onWindowHiddenToTray: (heard: () => void) => () => void;
        filmsRested: (urls: readonly string[]) => void;
    };
};

/**
 * The player's view with a film in it, built again before each test of the
 * `describe` that calls it: what its engine and the account say, what he does,
 * and what is on screen. `phone`: in the phone app, without a PC.
 */
export function cutFilmView({ phone = false } = {}) {
    let WebPlayerViewComponent: typeof import('./web-player-view.component').WebPlayerViewComponent;
    let fixture: ComponentFixture<WebPlayerViewComponentInstance>;
    let component: WebPlayerViewComponentInstance;
    let place: PlaceAfterCut | Error;
    const failures: string[] = [];
    const notes: PlaybackCut[] = [];
    /** What the PC asks before Chromium's own request leaves. */
    let redemand: (url: string, cut?: boolean) => Promise<boolean>;
    /** Aurora hidden, the PC locked or asleep: what plays was paused. */
    let appPaused: () => void;
    const forgetsAppPaused = jest.fn();
    /** The films the page says asleep to the PC. */
    const filmsRested = jest.fn();
    /** The page's list: whether a press of « suivant » tuned a channel. */
    const zaps = jest.fn<boolean, [PlayerChannelZapDirection, boolean?]>();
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
        failures.length = 0;
        notes.length = 0;
        ask.mockClear();
        zaps.mockReset().mockReturnValue(false);
        forgetsAppPaused.mockClear();
        filmsRested.mockClear();
        if (phone) page.AuroraPhone = { tell: jest.fn() };
        appPaused = () => sayPhone('aurora:leave', { playing: [] });
        page.electron = phone
            ? undefined
            : {
                  filmsRested,
                  onFilmRedemand: (asked) =>
                      (redemand = (url, cut = true) => asked(url, cut)),
                  onWindowHiddenToTray: (heard) => {
                      appPaused = () => {
                          heard();
                          fixture.detectChanges();
                      };
                      return forgetsAppPaused;
                  },
              };
        await TestBed.configureTestingModule({
            imports: [WebPlayerViewComponent, TranslateModule.forRoot()],
            providers: [
                { provide: ASK_PLACE_AFTER_CUT, useValue: ask },
                {
                    provide: PLAYER_CHANNEL_ZAP,
                    useValue: {
                        zapChannel: zaps,
                        zapTarget: (direction: PlayerChannelZapDirection) => ({
                            name: direction,
                        }),
                    },
                },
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
                    useValue: { isElectron: !phone },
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
        delete page.AuroraPhone;
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    return {
        get fixture() {
            return fixture;
        },
        get component() {
            return component;
        },
        /** What the account answers from now on. */
        set place(answer: PlaceAfterCut | Error) {
            place = answer;
        },
        redemand: (url: string, cut?: boolean) => redemand(url, cut),
        after,
        /** The phone app in sight again, as `phone.js` says it. */
        appBack: () => sayPhone('aurora:app', { order: 'back', args: [] }),
        appPaused: () => appPaused(),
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
        rests,
        show,
        shown,
        stage,
        stopButton,
        wants,
        words,
        zaps,
    };

    function sayPhone(type: string, detail: object): void {
        window.dispatchEvent(new CustomEvent(type, { detail }));
        fixture.detectChanges();
    }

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

    /**
     * Lets `ms` pass, the answers and the screen with it. Ten seconds at a
     * time: in one leap the screen never follows, and a second try goes unseen.
     */
    async function after(ms: number): Promise<void> {
        for (let left = ms; left > 0; left -= 10_000) {
            await jest.advanceTimersByTimeAsync(Math.min(left, 10_000));
            fixture.detectChanges();
        }
        await jest.advanceTimersByTimeAsync(0);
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

    /** Its connection closed in a long pause, as the player says it. */
    function rests(closedAt = Date.now()): void {
        fixture.debugElement
            .query(By.css('[data-test-id="stub-html-player"]'))
            .nativeElement.dispatchEvent(
                new CustomEvent<FilmRested>(FILM_RESTED, {
                    bubbles: true,
                    detail: { closedAt },
                })
            );
        fixture.detectChanges();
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
}

/** What his phone reported on 22 Dec 2026 at 21:24 (#2622). */
export function issue(): PlaybackDiagnostic {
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
