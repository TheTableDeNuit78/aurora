import { Component, WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { COMPACT_LAYOUT_MAX_WIDTH } from './controls-layout';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import { PlayerControlsComponent } from './player-controls.component';
import type {
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerController,
} from './player-controls.model';
import {
    PLAYER_LIVE_PROGRAMME,
    type PlayerLiveProgramme,
} from './player-live-programme';

type ResizeCallback = (entries: ResizeObserverEntry[]) => void;

function createFakeController() {
    const capabilities: WritableSignal<PlayerControlsCapabilities> = signal({
        ...DEFAULT_PLAYER_CAPABILITIES,
    });
    const state: WritableSignal<PlayerControlsState> = signal(
        createEmptyControlsState()
    );
    const commands: jest.Mocked<PlayerControlsCommands> = {
        togglePlay: jest.fn(),
        seekTo: jest.fn(),
        seekBy: jest.fn(),
        setVolume: jest.fn(),
        setAudioTrack: jest.fn(),
        setSubtitleTrack: jest.fn(),
        addExternalSubtitleFile: jest.fn(),
        setSubtitleDelay: jest.fn(),
        setSubtitleStyle: jest.fn(),
        setQualityLevel: jest.fn(),
        setPlaybackSpeed: jest.fn(),
        setAspectRatio: jest.fn(),
        togglePictureInPicture: jest.fn(),
    };
    const controller: PlayerController = { capabilities, state, commands };
    return { controller, capabilities, state, commands };
}

/** A player as every page draws it: in an `@if`, so built, then put in place. */
@Component({
    imports: [PlayerControlsComponent],
    template: `@if (controller(); as shown) {
        <app-player-controls [controller]="shown" />
    }`,
})
class PlayerPageComponent {
    readonly controller = signal<PlayerController | null>(null);
}

/**
 * The "Hybrid" dock: scrim backdrop, remaining time, timeline hover label,
 * the accent play button, and the compact/wide layout branches.
 */
describe('PlayerControlsComponent dock', () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    let resizeCallbacks: ResizeCallback[];
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let component: PlayerControlsComponent;
    let fake: ReturnType<typeof createFakeController>;
    /** What a live page says is on air; null as without a guide. */
    const onAir = signal<PlayerLiveProgramme | null>(null);

    const query = (selector: string) =>
        fixture.nativeElement.querySelector(selector) as HTMLElement | null;

    const labelPart = (part: 'title' | 'time') =>
        query(`[data-test-id="player-controls-timeline-label-${part}"]`)
            ?.textContent ?? null;

    const setCapabilities = (overrides: Partial<PlayerControlsCapabilities>) =>
        fake.capabilities.set({ ...DEFAULT_PLAYER_CAPABILITIES, ...overrides });

    const setState = (overrides: Partial<PlayerControlsState>) =>
        fake.state.set({ ...createEmptyControlsState(), ...overrides });

    const resizeTo = (width: number) => {
        for (const callback of resizeCallbacks) {
            callback([
                {
                    borderBoxSize: [{ inlineSize: width, blockSize: 300 }],
                    contentRect: { width } as DOMRectReadOnly,
                } as unknown as ResizeObserverEntry,
            ]);
        }
        fixture.detectChanges();
    };

    beforeEach(async () => {
        resizeCallbacks = [];
        class FakeResizeObserver {
            constructor(callback: ResizeCallback) {
                resizeCallbacks.push(callback);
            }
            observe(): void {
                /* noop */
            }
            unobserve(): void {
                /* noop */
            }
            disconnect(): void {
                /* noop */
            }
        }
        globalThis.ResizeObserver =
            FakeResizeObserver as unknown as typeof ResizeObserver;
        localStorage.removeItem('volume');
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
            providers: [
                { provide: PLAYER_LIVE_PROGRAMME, useValue: { onAir } },
            ],
        }).compileComponents();
        onAir.set(null);

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            EMBEDDED_MPV: {
                PLAYER: {
                    PLAY: 'Play',
                    PAUSE: 'Pause',
                    PREVIOUS_EPISODE: 'Previous episode',
                    NEXT_EPISODE: 'Next episode',
                    BACK_10_SECONDS: 'Back 10 seconds',
                    FORWARD_10_SECONDS: 'Forward 10 seconds',
                    MUTE: 'Mute',
                    UNMUTE: 'Unmute',
                    LIVE_STREAM: 'Live stream',
                    LIVE_BADGE: 'LIVE',
                    DURATION_UNKNOWN: 'Duration unknown',
                    PROGRAMME_ON_AIR: '{{title}}, {{start}} to {{stop}}',
                    LIVE_HELD: 'You can go back {{time}}',
                },
            },
        });
        translate.use('en');

        fake = createFakeController();
        fixture = TestBed.createComponent(PlayerControlsComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        globalThis.ResizeObserver = originalResizeObserver;
    });

    it('backs the dock with a bottom scrim that fades with the controls', () => {
        const scrim = query('[data-test-id="player-controls-bottom-scrim"]');
        expect(scrim).not.toBeNull();
        expect(scrim?.classList).toContain(
            'player-controls__bottom-scrim--visible'
        );
        expect(scrim?.getAttribute('aria-hidden')).toBe('true');

        fixture.componentRef.setInput('showControls', false);
        fixture.detectChanges();
        expect(
            query('[data-test-id="player-controls-bottom-scrim"]')
        ).toBeNull();
    });

    it('renders the accent play button with Play/Pause names', () => {
        const play = query('[data-test-id="player-controls-play"]');
        expect(play?.tagName).toBe('BUTTON');
        expect(play?.getAttribute('aria-label')).toBe('Play');
        const icon = () =>
            play?.querySelector('mat-icon')?.getAttribute('data-mat-icon-name');
        expect(icon()).toBe('play_arrow');

        setState({ status: 'playing' });
        fixture.detectChanges();
        expect(play?.getAttribute('aria-label')).toBe('Pause');
        expect(icon()).toBe('pause');

        play?.click();
        expect(fake.commands.togglePlay).toHaveBeenCalledTimes(1);
    });

    it('orders the wide transport as previous, back, play, forward, next', () => {
        setCapabilities({ seek: true, seriesNavigation: true });
        setState({ canSeek: true, durationSeconds: 100 });
        fixture.detectChanges();

        const labels = Array.from(
            fixture.nativeElement.querySelectorAll(
                '.player-controls__transport button'
            ) as NodeListOf<HTMLElement>
        ).map((button) => button.getAttribute('aria-label'));
        expect(labels).toEqual([
            'Previous episode',
            'Back 10 seconds',
            'Play',
            'Forward 10 seconds',
            'Next episode',
        ]);
    });

    describe('timeline row', () => {
        it('shows the remaining time instead of the total duration', () => {
            setCapabilities({ seek: true });
            setState({
                canSeek: true,
                durationSeconds: 600,
                positionSeconds: 30,
            });
            fixture.detectChanges();

            expect(query('.player-controls__time--current')?.textContent).toBe(
                '0:30'
            );
            expect(
                query('[data-test-id="player-controls-remaining-time"]')
                    ?.textContent
            ).toBe('−9:30');
            expect(query('.player-controls__live-badge')).toBeNull();
        });

        it('follows the scrub preview in the remaining time, the place of each time kept', () => {
            setCapabilities({ seek: true });
            setState({
                canSeek: true,
                durationSeconds: 3599.6,
                positionSeconds: 30,
            });
            fixture.detectChanges();
            const remaining = () =>
                query('[data-test-id="player-controls-remaining-time"]');
            const endsAt = () =>
                query('[data-test-id="player-controls-ends-at"]');
            // The total on each side, whatever the time: the bar stays put
            // under the drag (DEFAUT-BARRE-BOUGE-SOUS-LE-CLIC).
            const places = () => [
                query('.player-controls__time--current')?.dataset['widest'],
                remaining()?.dataset['widest'],
            ];
            expect(remaining()?.textContent).toBe('−59:30');
            expect(places()).toEqual(['1:00:00', '−1:00:00']);
            expect(endsAt()?.classList).not.toContain(
                'player-controls__time--unseen'
            );

            const slider = query(
                '.player-controls__slider--timeline'
            ) as HTMLInputElement;
            const drag = (value: string) => {
                slider.value = value;
                slider.dispatchEvent(new Event('input', { bubbles: true }));
                fixture.detectChanges();
            };
            drag('3540');
            expect(remaining()?.textContent).toBe('−1:00');
            expect(places()).toEqual(['1:00:00', '−1:00:00']);

            // At the very end nothing is left to end: its place stays, unseen.
            setState({
                canSeek: true,
                durationSeconds: 3600,
                positionSeconds: 30,
            });
            fixture.detectChanges();
            drag('3600');
            expect(remaining()?.textContent).toBe('−0:00');
            expect(places()).toEqual(['1:00:00', '−1:00:00']);
            expect(endsAt()?.classList).toContain(
                'player-controls__time--unseen'
            );

            // A live channel has no end to keep a place for.
            setState({ canSeek: true, isLive: true, durationSeconds: 3600 });
            fixture.detectChanges();
            expect(endsAt()).toBeNull();
        });

        it('shows a placeholder for unknown durations and LIVE for live streams', () => {
            setState({ canSeek: false, isLive: false });
            fixture.detectChanges();
            const placeholder = query('.player-controls__time--end');
            expect(placeholder?.textContent).toBe('--:--');
            // Assistive technology hears the name, not the dashes.
            expect(placeholder?.getAttribute('role')).toBe('img');
            expect(placeholder?.getAttribute('aria-label')).toBe(
                'Duration unknown'
            );

            setState({ canSeek: false, isLive: true });
            fixture.detectChanges();
            expect(query('.player-controls__time--end')).toBeNull();
            const badge = query('.player-controls__live-badge');
            expect(badge?.textContent?.trim()).toBe('LIVE');
            // A name on a role-less span is never announced.
            expect(badge?.getAttribute('role')).toBe('img');
            expect(badge?.getAttribute('aria-label')).toBe('Live stream');
        });

        // 3R-DIRECT-COMPTEUR-TEMPS: « 0:21 » on a live channel was the time
        // watched since the click (no figure of what he watches).
        it('shows no position on a live channel, only the LIVE badge', () => {
            setState({ canSeek: false, isLive: true, positionSeconds: 21 });
            fixture.detectChanges();
            expect(query('.player-controls__time--current')).toBeNull();
            expect(
                query('.player-controls__live-badge')?.textContent?.trim()
            ).toBe('LIVE');

            // A stream of unknown length that is not live keeps its position.
            setState({ canSeek: false, isLive: false, positionSeconds: 21 });
            fixture.detectChanges();
            expect(query('.player-controls__time--current')?.textContent).toBe(
                '0:21'
            );
        });

        // 5-BARRE-PROGRAMME-F5 (C351 c; Hugo, #766): the guide's programme on
        // air in place of LIVE alone, where the broadcast is by the clock.
        describe('the programme on air, on a live channel', () => {
            const START = new Date(2026, 11, 22, 21, 0).getTime();
            const NEWS = {
                title: 'Le Grand Journal',
                startMs: START,
                stopMs: START + 3_600_000,
            };
            const bar = '[data-test-id="player-controls-programme"]';
            const clock = (part: 'start' | 'stop') =>
                query(`[data-test-id="player-controls-programme-${part}"]`)
                    ?.textContent?.replace(/\s/g, ' ')
                    .trim() ?? null;
            const filled = () =>
                query(`${bar} .player-controls__timeline-fill`)?.style.width;

            beforeEach(() => {
                jest.useFakeTimers({ now: START + 15 * 60_000 });
                // The engine could seek; a live stream cannot.
                setCapabilities({ seek: true });
                setState({ canSeek: false, isLive: true, positionSeconds: 21 });
                onAir.set(NEWS);
                fixture.detectChanges();
            });
            afterEach(() => jest.useRealTimers());

            it('shows its start, how far it is, its end, then LIVE; its name for a pointer and a screen reader', () => {
                expect(clock('start')).toBe('09:00 PM');
                expect(clock('stop')).toBe('10:00 PM');
                expect(filled()).toBe('25%');
                expect(query(bar)?.getAttribute('role')).toBe('img');
                expect(
                    query(bar)?.getAttribute('aria-label')?.replace(/\s/g, ' ')
                ).toBe('Le Grand Journal, 09:00 PM to 10:00 PM');
                expect(
                    query(
                        `${bar} ~ .player-controls__live-badge`
                    )?.textContent?.trim()
                ).toBe('LIVE');
                // Nothing to drag, and never the time watched (0:21).
                expect(query('.player-controls__slider--timeline')).toBeNull();
                expect(query('app-player-timeline')?.textContent).not.toContain(
                    '0:21'
                );
            });

            it('moves with the clock, stays full past its end until the guide names the next', () => {
                jest.advanceTimersByTime(15 * 60_000);
                fixture.detectChanges();
                expect(filled()).toBe('50%');

                jest.advanceTimersByTime(40 * 60_000);
                fixture.detectChanges();
                expect(filled()).toBe('100%');

                onAir.set({
                    title: 'Météo',
                    startMs: NEWS.stopMs,
                    stopMs: NEWS.stopMs + 20 * 60_000,
                });
                fixture.detectChanges();
                expect(clock('start')).toBe('10:00 PM');
                expect(clock('stop')).toBe('10:20 PM');
                expect(filled()).toBe('50%');
            });

            // Idea 43: a mark as far back as one can go; once one went back, a
            // point where the picture is. An hour is 3,600 s: 36 s are 1 %.
            it('marks how far back one can go, and where the picture is, nothing to drag', () => {
                const left = (part: string) =>
                    query(`.player-controls__timeline-${part}`)?.style.left;
                fake.commands.seekBy.mockImplementation((step) =>
                    fake.state.update((current) => ({
                        ...current,
                        positionSeconds: current.positionSeconds + step,
                        liveHeld: { behindSeconds: 54, aheadSeconds: 38 },
                    }))
                );
                setCapabilities({ seek: false, liveBack: true });
                setState({
                    canSeek: false,
                    isLive: true,
                    status: 'playing',
                    positionSeconds: 100,
                    liveHeld: { behindSeconds: 90, aheadSeconds: 2 },
                });
                fixture.detectChanges();
                expect(left('marker')).toBe('22.5%');
                expect(filled()).toBe('25%');
                expect(query('.player-controls__timeline-knob')).toBeNull();

                component.seekBy(-36);
                fixture.detectChanges();
                expect(left('marker')).toBe('22.5%');
                expect(left('knob')).toBe('24%');
                expect(filled()).toBe('24%');
                expect(
                    query('.player-controls__timeline-ahead')?.style.width
                ).toBe('1%');
                expect(query('.player-controls__slider--timeline')).toBeNull();

                // Held since before the programme began: its start.
                onAir.set({
                    title: 'Météo',
                    startMs: Date.now() - 36_000,
                    stopMs: Date.now() + 3_564_000,
                });
                fixture.detectChanges();
                expect(left('marker')).toBe('0%');

                // Without a programme, the bar is the last three minutes.
                onAir.set(null);
                fixture.detectChanges();
                const held = query(
                    '[data-test-id="player-controls-live-held"]'
                );
                expect(held?.getAttribute('aria-label')).toBe(
                    'You can go back 0:54'
                );
                expect(left('marker')).toBe('50%');
                expect(left('knob')).toBe('80%');
            });

            it('leaves LIVE alone without a programme, and a film, an archive still loading or a seekable stream its own bar', () => {
                onAir.set(null);
                fixture.detectChanges();
                expect(query(bar)).toBeNull();
                expect(clock('start')).toBeNull();
                expect(clock('stop')).toBeNull();
                expect(
                    query('.player-controls__live-badge')?.textContent?.trim()
                ).toBe('LIVE');
                // No clock left running for it.
                expect(jest.getTimerCount()).toBe(0);

                onAir.set(NEWS);
                for (const [isLive, canSeek] of [
                    [false, true],
                    [false, false],
                    [true, true],
                ]) {
                    setState({
                        canSeek,
                        isLive,
                        durationSeconds: 200,
                        positionSeconds: 50,
                    });
                    fixture.detectChanges();
                    expect(query(bar)).toBeNull();
                    expect(
                        query('.player-controls__slider--timeline')
                    ).not.toBeNull();
                }
            });
        });

        it('draws the progress fill and knob from the timeline progress', () => {
            setCapabilities({ seek: true });
            setState({
                canSeek: true,
                durationSeconds: 200,
                positionSeconds: 50,
            });
            fixture.detectChanges();

            expect(query('.player-controls__timeline-fill')?.style.width).toBe(
                '25%'
            );
            expect(query('.player-controls__timeline-knob')?.style.left).toBe(
                '25%'
            );

            setState({
                canSeek: false,
                durationSeconds: 200,
                positionSeconds: 50,
            });
            fixture.detectChanges();
            expect(query('.player-controls__timeline-knob')).toBeNull();
            expect(
                query('.player-controls__timeline-bar')?.classList
            ).toContain('player-controls__timeline-bar--disabled');
        });

        it('shows the hovered time above the bar and clears it on leave', () => {
            setCapabilities({ seek: true });
            setState({
                canSeek: true,
                durationSeconds: 400,
                positionSeconds: 0,
            });
            fixture.detectChanges();

            const bar = query('.player-controls__timeline-bar') as HTMLElement;
            bar.getBoundingClientRect = () =>
                ({ left: 100, width: 200 }) as DOMRect;

            bar.dispatchEvent(
                new MouseEvent('pointermove', { clientX: 150, bubbles: true })
            );
            fixture.detectChanges();

            const label = query(
                '[data-test-id="player-controls-timeline-label"]'
            );
            expect(label?.textContent?.trim()).toBe('1:40');
            expect(label?.style.getPropertyValue('--anchor-x')).toBe('25%');
            expect(query('.player-controls__timeline-marker')?.style.left).toBe(
                '25%'
            );
            expect(fake.commands.seekTo).not.toHaveBeenCalled();

            bar.dispatchEvent(
                new MouseEvent('pointerleave', { bubbles: true })
            );
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-timeline-label"]')
            ).toBeNull();
        });

        it('draws host segments proportionally with per-segment fills', () => {
            setCapabilities({ seek: true });
            setState({
                canSeek: true,
                durationSeconds: 400,
                positionSeconds: 150,
            });
            fixture.componentRef.setInput('timelineSegments', [
                { startSeconds: 100, endSeconds: 300, title: 'The news' },
                { startSeconds: 0, endSeconds: 100, title: 'The film' },
            ]);
            fixture.detectChanges();

            const segments = Array.from(
                fixture.nativeElement.querySelectorAll(
                    '.player-controls__timeline-segment'
                ) as NodeListOf<HTMLElement>
            );
            expect(
                segments.map((s) => s.dataset['segmentTitle'] ?? null)
            ).toEqual(['The film', 'The news', null]);
            // Positioned by time, so boundaries match the linear seek input.
            expect(segments.map((s) => s.style.left)).toEqual([
                '0%',
                '25%',
                '75%',
            ]);
            expect(segments.at(-1)?.style.width).toBe('25%');
            // A separator fills the gap before every following segment.
            const separators = Array.from(
                fixture.nativeElement.querySelectorAll(
                    '.player-controls__timeline-separator'
                ) as NodeListOf<HTMLElement>
            ).map((separator) => separator.style.left);
            expect(separators).toHaveLength(2);
            expect(separators[0]).toContain('calc(25% - 2px)');
            expect(separators[1]).toContain('calc(75% - 2px)');
            expect(
                segments.map(
                    (s) =>
                        (
                            s.querySelector(
                                '.player-controls__timeline-fill'
                            ) as HTMLElement
                        ).style.width
                )
            ).toEqual(['100%', '25%', '0%']);
            // The knob still reads the overall progress.
            expect(query('.player-controls__timeline-knob')?.style.left).toBe(
                '37.5%'
            );
        });

        it('names the hovered segment in the timeline label', () => {
            setCapabilities({ seek: true });
            setState({
                canSeek: true,
                durationSeconds: 400,
                positionSeconds: 0,
            });
            fixture.componentRef.setInput('timelineSegments', [
                { startSeconds: 0, endSeconds: 200, title: 'Intro' },
            ]);
            fixture.detectChanges();

            const bar = query('.player-controls__timeline-bar') as HTMLElement;
            bar.getBoundingClientRect = () =>
                ({ left: 0, width: 400 }) as DOMRect;
            bar.dispatchEvent(
                new MouseEvent('pointermove', { clientX: 100, bubbles: true })
            );
            fixture.detectChanges();
            // Two parts, so a long title can ellipsize without the time.
            expect(labelPart('title')).toBe('Intro');
            expect(labelPart('time')).toBe('1:40');

            bar.dispatchEvent(
                new MouseEvent('pointermove', { clientX: 300, bubbles: true })
            );
            fixture.detectChanges();
            expect(labelPart('title')).toBeNull();
            expect(labelPart('time')).toBe('5:00');
        });

        it('labels the keyboard position without a pointer marker', () => {
            setCapabilities({ seek: true });
            setState({
                canSeek: true,
                durationSeconds: 400,
                positionSeconds: 100,
            });
            fixture.componentRef.setInput('timelineSegments', [
                { startSeconds: 0, endSeconds: 200, title: 'Intro' },
            ]);
            fixture.detectChanges();
            const slider = query(
                '.player-controls__slider--timeline'
            ) as HTMLInputElement;
            Object.defineProperty(slider, 'matches', {
                value: (selector: string) => selector === ':focus-visible',
            });

            slider.dispatchEvent(new FocusEvent('focus'));
            fixture.detectChanges();
            expect(labelPart('title')).toBe('Intro');
            expect(labelPart('time')).toBe('1:40');
            expect(query('.player-controls__timeline-marker')).toBeNull();

            slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
            slider.value = '400';
            slider.dispatchEvent(new Event('input', { bubbles: true }));
            fixture.detectChanges();
            expect(labelPart('title')).toBeNull();
            expect(labelPart('time')).toBe('6:40');
            // The step commits at once, as a key press does.
            slider.dispatchEvent(new Event('change', { bubbles: true }));
            fixture.detectChanges();
            expect(fake.commands.seekTo).toHaveBeenCalledWith(400);

            slider.dispatchEvent(new FocusEvent('blur'));
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-timeline-label"]')
            ).toBeNull();
        });

        it('moves the label by its measured width to stay inside the player', () => {
            setCapabilities({ seek: true });
            setState({
                canSeek: true,
                durationSeconds: 400,
                positionSeconds: 0,
            });
            fixture.detectChanges();
            // The player spans 0–800px; the bar 70–730px.
            const host = fixture.nativeElement as HTMLElement;
            host.getBoundingClientRect = () =>
                ({ left: 0, right: 800, width: 800 }) as DOMRect;
            const bar = query('.player-controls__timeline-bar') as HTMLElement;
            bar.getBoundingClientRect = () =>
                ({ left: 70, width: 660 }) as DOMRect;
            const offsetWidth = Object.getOwnPropertyDescriptor(
                HTMLElement.prototype,
                'offsetWidth'
            );
            Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
                configurable: true,
                get(this: HTMLElement) {
                    return this.matches('.player-controls__timeline-label')
                        ? 390
                        : 0;
                },
            });

            try {
                bar.dispatchEvent(
                    new MouseEvent('pointermove', {
                        clientX: 70,
                        bubbles: true,
                    })
                );
                fixture.detectChanges();
                const label = query(
                    '[data-test-id="player-controls-timeline-label"]'
                ) as HTMLElement;
                // 8px in from the player's left edge, in bar coordinates.
                expect(label.style.left).toBe('-62px');
                expect(label.style.transform).toBe('none');

                bar.dispatchEvent(
                    new MouseEvent('pointermove', {
                        clientX: 730,
                        bubbles: true,
                    })
                );
                fixture.detectChanges();
                // Its right edge 8px in from the player's right edge.
                expect(label.style.left).toBe(`${800 - 8 - 390 - 70}px`);

                // The player narrows with the anchor and text unchanged (a
                // paused player, the slider held): the label is re-placed.
                host.getBoundingClientRect = () =>
                    ({ left: 0, right: 600, width: 600 }) as DOMRect;
                bar.getBoundingClientRect = () =>
                    ({ left: 70, width: 460 }) as DOMRect;
                resizeTo(600);
                expect(
                    (
                        query(
                            '[data-test-id="player-controls-timeline-label"]'
                        ) as HTMLElement
                    ).style.left
                ).toBe(`${600 - 8 - 390 - 70}px`);
            } finally {
                if (offsetWidth) {
                    Object.defineProperty(
                        HTMLElement.prototype,
                        'offsetWidth',
                        offsetWidth
                    );
                }
            }
        });

        it('does not hover-label a non-seekable timeline', () => {
            setCapabilities({ seek: true });
            setState({ canSeek: false, durationSeconds: 400 });
            fixture.detectChanges();

            const bar = query('.player-controls__timeline-bar') as HTMLElement;
            bar.getBoundingClientRect = () =>
                ({ left: 0, width: 200 }) as DOMRect;
            bar.dispatchEvent(
                new MouseEvent('pointermove', { clientX: 50, bubbles: true })
            );
            fixture.detectChanges();

            expect(
                query('[data-test-id="player-controls-timeline-label"]')
            ).toBeNull();
        });
    });

    describe('up next card', () => {
        const nearTheEnd = () =>
            setState({
                canSeek: true,
                canNextEpisode: true,
                durationSeconds: 1200,
                positionSeconds: 1200 - 30,
            });

        beforeEach(() => {
            setCapabilities({
                seek: true,
                seriesNavigation: true,
                playbackSpeed: true,
            });
            fixture.componentRef.setInput('upNext', {
                label: 'S01E03',
                title: 'The Third One',
                thumbnailUrl: null,
                progressPercent: null,
            });
            fixture.detectChanges();
        });

        it('appears within the last minutes and plays the next episode on click', () => {
            setState({
                canSeek: true,
                canNextEpisode: true,
                // Five minutes left of a 20-minute episode: still too early
                // for the 30 s lead.
                durationSeconds: 1200,
                positionSeconds: 1200 - 5 * 60,
            });
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-up-next"]')
            ).toBeNull();

            nearTheEnd();
            fixture.detectChanges();
            const card = query('[data-test-id="player-controls-up-next"]');
            expect(card).not.toBeNull();
            expect(card?.textContent).toContain('The Third One');

            const next = jest.fn();
            component.nextEpisodeRequested.subscribe(next);
            card?.click();
            expect(next).toHaveBeenCalledTimes(1);
        });

        it('offers the next season across the season boundary', () => {
            setState({
                canSeek: true,
                canNextEpisode: false,
                durationSeconds: 1200,
                positionSeconds: 1200 - 30,
            });
            fixture.detectChanges();
            const card = query('[data-test-id="player-controls-up-next"]');
            expect(card).not.toBeNull();
            // The transport's next button is disabled, but the card still
            // hands the request to the host, which picks the next season.
            expect(
                (
                    query(
                        '[data-test-id="player-controls-next-episode"]'
                    ) as HTMLButtonElement
                ).disabled
            ).toBe(true);
            const next = jest.fn();
            component.nextEpisodeRequested.subscribe(next);
            card?.click();
            expect(next).toHaveBeenCalledTimes(1);
        });

        it('yields to the settings panel and needs a next episode', () => {
            nearTheEnd();
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-up-next"]')
            ).not.toBeNull();

            component.settings.open('speed');
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-up-next"]')
            ).toBeNull();
            component.settings.close();
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-up-next"]')
            ).not.toBeNull();

            fixture.componentRef.setInput('upNext', null);
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-up-next"]')
            ).toBeNull();
        });

        // 3R-CODE-MORT-CHAPITRES-LECTEUR-F4 (Hugo, 18 Dec 2026 at 02:09): only
        // MPV named a file's chapters, gone since C318 c. The bar's segments
        // are a catch-up's programmes: their titles never move the card.
        it('keeps its 30 s lead whatever the bar segments are called', () => {
            fixture.componentRef.setInput('timelineSegments', [
                { startSeconds: 0, endSeconds: 1080, title: 'Episode' },
                { startSeconds: 1080, endSeconds: 1200, title: 'Credits' },
            ]);
            setState({
                canSeek: true,
                canNextEpisode: true,
                durationSeconds: 1200,
                positionSeconds: 1200 - 31,
            });
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-up-next"]')
            ).toBeNull();

            nearTheEnd();
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-up-next"]')
            ).not.toBeNull();
        });

        it('stays closed for this episode once dismissed', () => {
            nearTheEnd();
            fixture.detectChanges();
            query('[data-test-id="player-controls-up-next-close"]')?.click();
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-up-next"]')
            ).toBeNull();

            setState({
                canSeek: true,
                canNextEpisode: true,
                durationSeconds: 1200,
                positionSeconds: 1200 - 10,
            });
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-up-next"]')
            ).toBeNull();
        });

        it('uses the compact card on a compact dock', () => {
            nearTheEnd();
            resizeTo(400);
            expect(
                query('[data-test-id="player-controls-up-next"]')?.closest(
                    '.player-controls__up-next--compact'
                )
            ).not.toBeNull();
        });
    });

    describe('layout modes', () => {
        beforeEach(() => {
            setCapabilities({ volume: true });
            fixture.detectChanges();
        });

        it('starts wide with the volume slider inline', () => {
            expect(component.isCompact()).toBe(false);
            expect(query('.player-controls__bar')?.classList).not.toContain(
                'player-controls__bar--compact'
            );
            expect(query('.player-controls__slider--inline')).not.toBeNull();
            expect(query('.player-controls__volume-popover')).toBeNull();
        });

        it('mutes on a wide volume button click without opening a popover', () => {
            component.volumeInteractions.hoverEnter();
            fixture.detectChanges();
            expect(query('.player-controls__volume-popover')).toBeNull();

            (query('[aria-label="Mute"]') as HTMLButtonElement).dispatchEvent(
                new MouseEvent('click', { bubbles: true })
            );
            fixture.detectChanges();

            expect(fake.commands.setVolume).toHaveBeenCalledWith(0);
            expect(query('[aria-label="Unmute"]')).not.toBeNull();
        });

        it('moves the volume slider behind a popover once compact', () => {
            resizeTo(COMPACT_LAYOUT_MAX_WIDTH);

            expect(component.isCompact()).toBe(true);
            expect(query('.player-controls__bar')?.classList).toContain(
                'player-controls__bar--compact'
            );
            expect(query('.player-controls__slider--inline')).toBeNull();
            expect(query('.player-controls__volume-popover')).toBeNull();

            component.volumeInteractions.hoverEnter();
            fixture.detectChanges();
            expect(query('.player-controls__volume-popover')).not.toBeNull();

            resizeTo(COMPACT_LAYOUT_MAX_WIDTH + 200);
            expect(component.isCompact()).toBe(false);
            expect(query('.player-controls__slider--inline')).not.toBeNull();
        });

        // 5-LECTEUR-BARRE-DEUX-RANGEES-AU-DEPART-F4: drawn wide first, a small
        // player wrapped its buttons on two rows for one image, then lost one.
        it('draws a small player compact from its first image', () => {
            const measured: number[] = [];
            const rect = jest
                .spyOn(Element.prototype, 'getBoundingClientRect')
                .mockImplementation(function (this: Element) {
                    const width = this.isConnected
                        ? COMPACT_LAYOUT_MAX_WIDTH - 100
                        : 0;
                    if (this.matches('app-player-controls')) {
                        measured.push(width);
                    }
                    return { width, height: 0, top: 0, left: 0 } as DOMRect;
                });
            const page = TestBed.createComponent(PlayerPageComponent);
            page.componentInstance.controller.set(fake.controller);
            // One pass and no resize told: what the first image shows.
            page.detectChanges();
            const bar = page.nativeElement.querySelector(
                '.player-controls__bar'
            ) as HTMLElement;

            // Built out of the page, where nothing has a width yet.
            expect(measured[0]).toBe(0);
            expect(bar.classList).toContain('player-controls__bar--compact');
            expect(
                bar.querySelector('.player-controls__slider--inline')
            ).toBeNull();

            page.destroy();
            rect.mockRestore();
        });

        it('keeps episode navigation reachable in the compact transport', () => {
            setCapabilities({ volume: true, seriesNavigation: true });
            resizeTo(400);

            expect(
                query('[data-test-id="player-controls-next-episode"]')
            ).not.toBeNull();
            expect(
                query('[data-test-id="player-controls-previous-episode"]')
            ).not.toBeNull();
        });
    });
});
