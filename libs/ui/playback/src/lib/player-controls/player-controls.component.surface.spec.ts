import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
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

describe('PlayerControlsComponent surface, fullscreen and shortcuts', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let component: PlayerControlsComponent;
    let fake: ReturnType<typeof createFakeController>;
    let surface: HTMLElement;
    let fullscreenElement: Element | null;
    let requestFullscreen: jest.Mock;
    let exitFullscreen: jest.Mock;

    const setCapabilities = (overrides: Partial<PlayerControlsCapabilities>) =>
        fake.capabilities.set({ ...DEFAULT_PLAYER_CAPABILITIES, ...overrides });

    const setState = (overrides: Partial<PlayerControlsState>) =>
        fake.state.set({ ...createEmptyControlsState(), ...overrides });

    const pressKey = (key: string) => {
        const event = new KeyboardEvent('keydown', {
            key,
            cancelable: true,
        });
        document.dispatchEvent(event);
        return event.defaultPrevented;
    };

    beforeEach(async () => {
        localStorage.removeItem('volume');
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();

        surface = document.createElement('div');
        document.body.appendChild(surface);

        fullscreenElement = null;
        requestFullscreen = jest.fn(async () => {
            fullscreenElement = surface;
            document.dispatchEvent(new Event('fullscreenchange'));
        });
        exitFullscreen = jest.fn(async () => {
            fullscreenElement = null;
            document.dispatchEvent(new Event('fullscreenchange'));
        });
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: () => fullscreenElement,
        });
        (surface as HTMLElement & { requestFullscreen: jest.Mock })[
            'requestFullscreen'
        ] = requestFullscreen;
        (document as Document & { exitFullscreen: jest.Mock })[
            'exitFullscreen'
        ] = exitFullscreen;

        fake = createFakeController();
        fixture = TestBed.createComponent(PlayerControlsComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.componentRef.setInput('playerSurface', surface);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        surface.remove();
        jest.useRealTimers();
    });

    describe('surface interactions', () => {
        it('reveals hidden controls on pointer movement over the surface', () => {
            jest.useFakeTimers();
            setState({ status: 'playing' });
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            expect(component.controlsAreVisible()).toBe(false);

            surface.dispatchEvent(new MouseEvent('pointermove'));
            expect(component.controlsAreVisible()).toBe(true);
        });

        it('does not toggle playback from the surface while loading', () => {
            setState({ status: 'loading' });
            fixture.detectChanges();

            surface.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            setState({ status: 'playing' });
            fixture.detectChanges();

            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
        });

        it('a click pauses at once; a double-click undoes it, even if the film starts loading in between, and toggles fullscreen', () => {
            setCapabilities({ fullscreen: true });
            setState({ status: 'playing' });
            fixture.detectChanges();

            surface.dispatchEvent(
                new MouseEvent('click', { bubbles: true, detail: 1 })
            );
            expect(fake.commands.togglePlay).toHaveBeenCalledTimes(1);

            setState({ status: 'loading' });
            fixture.detectChanges();
            surface.dispatchEvent(
                new MouseEvent('click', { bubbles: true, detail: 2 })
            );
            surface.dispatchEvent(
                new MouseEvent('dblclick', { bubbles: true, detail: 2 })
            );

            expect(fake.commands.togglePlay).toHaveBeenCalledTimes(2);
            expect(requestFullscreen).toHaveBeenCalledTimes(1);
        });

        it('a click restarts a finished film only once no second click can follow', () => {
            jest.useFakeTimers();
            setState({ status: 'ended' });
            fixture.detectChanges();

            surface.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();

            jest.advanceTimersByTime(500);
            expect(fake.commands.togglePlay).toHaveBeenCalledTimes(1);
        });

        it('detaches surface interactions while controls are disabled', () => {
            setCapabilities({ fullscreen: true });
            const reveal = jest.spyOn(component, 'reveal');
            fixture.componentRef.setInput('showControls', false);
            fixture.detectChanges();

            surface.dispatchEvent(new MouseEvent('pointermove'));
            surface.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            surface.dispatchEvent(
                new MouseEvent('dblclick', { bubbles: true })
            );

            expect(reveal).not.toHaveBeenCalled();
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
            expect(requestFullscreen).not.toHaveBeenCalled();
        });

        it('ignores clicks and double-clicks on interactive elements', () => {
            setCapabilities({ fullscreen: true });
            fixture.detectChanges();
            const button = document.createElement('button');
            surface.appendChild(button);

            button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
            expect(requestFullscreen).not.toHaveBeenCalled();
        });

        // Idea 173, the finger's own jumps (`ControlsFingerJumps`).
        it('two touches on the right jump 10 s, the controls away while the film loads there, back at its next cut; never out of fullscreen', () => {
            jest.useFakeTimers();
            setCapabilities({ fullscreen: true, seek: true });
            const film = { canSeek: true, durationSeconds: 7200 };
            const become = (state: Partial<PlayerControlsState>) => {
                setState({ ...film, ...state });
                fixture.detectChanges();
            };
            surface.getBoundingClientRect = () =>
                ({ left: 0, width: 300 }) as DOMRect;
            const touchTwice = () => {
                for (const detail of [1, 2]) {
                    const click = new MouseEvent('click', {
                        bubbles: true,
                        clientX: 290,
                        detail,
                    });
                    Object.defineProperty(click, 'pointerType', {
                        value: 'touch',
                    });
                    surface.dispatchEvent(click);
                }
                fixture.detectChanges();
            };
            fullscreenElement = surface;
            document.dispatchEvent(new Event('fullscreenchange'));
            become({ status: 'playing' });
            jest.advanceTimersByTime(10000);
            expect(component.controlsAreVisible()).toBe(false);

            touchTwice();
            expect(fake.commands.seekBy.mock.calls).toEqual([[10]]);
            expect(component.feedback.current()).toMatchObject({
                icon: 'forward_10',
                label: '+10s',
            });
            become({ status: 'loading' });
            expect(component.controlsAreVisible()).toBe(false);
            jest.advanceTimersByTime(5000);
            fixture.detectChanges();
            expect(component.controlsAreVisible()).toBe(false);

            become({ status: 'playing' });
            expect(component.controlsAreVisible()).toBe(false);
            become({ status: 'loading' });
            expect(component.controlsAreVisible()).toBe(true);

            // A jump that loads nothing leaves the next cut alone too.
            become({ status: 'playing' });
            touchTwice();
            jest.advanceTimersByTime(1000);
            fixture.detectChanges();
            expect(component.controlsAreVisible()).toBe(false);
            become({ status: 'loading' });
            expect(component.controlsAreVisible()).toBe(true);

            // A film its server lets jump nowhere stays where it is.
            become({ status: 'playing', jumpsBlocked: true });
            touchTwice();
            expect(fake.commands.seekBy).toHaveBeenCalledTimes(2);
            expect(exitFullscreen).not.toHaveBeenCalled();
        });

        // Idea 180, the finger that slides (`ControlsFingerSlide`).
        it('a slide shows the time it aims at, in large, and goes there once, as it lifts, the controls away', () => {
            jest.useFakeTimers();
            setCapabilities({ seek: true });
            const become = (state: Partial<PlayerControlsState>) => {
                setState({
                    status: 'playing',
                    canSeek: true,
                    durationSeconds: 7200,
                    ...state,
                });
                fixture.detectChanges();
            };
            surface.getBoundingClientRect = () =>
                ({ left: 0, width: 300 }) as DOMRect;
            const finger = (type: string, x: number) => {
                const event = new MouseEvent(type, {
                    bubbles: true,
                    clientX: x,
                });
                Object.defineProperties(event, {
                    pointerType: { value: 'touch' },
                    pointerId: { value: 1 },
                    isPrimary: { value: true },
                });
                surface.dispatchEvent(event);
                fixture.detectChanges();
            };
            const slide = (from: number, ...to: number[]) => {
                finger('pointerdown', from);
                for (const x of to) finger('pointermove', x);
            };
            const shown = () => {
                const bubble = (
                    fixture.nativeElement as HTMLElement
                ).querySelector<HTMLElement>('.player-controls__feedback');
                return bubble
                    ? {
                          time: bubble.querySelector('span')?.textContent,
                          by: bubble.querySelector('small')?.textContent,
                          large: bubble.classList.contains(
                              'player-controls__feedback--aim'
                          ),
                          fades: bubble.style.animationName !== 'none',
                      }
                    : null;
            };
            const { seekTo } = fake.commands;
            become({ positionSeconds: 1000 });
            jest.advanceTimersByTime(10000);
            expect(component.controlsAreVisible()).toBe(false);

            // Half the width: two minutes and a half; a tenth: six seconds.
            slide(30, 180);
            become({ positionSeconds: 1002 });
            jest.advanceTimersByTime(5000);
            expect(shown()).toEqual({
                time: '19:10',
                by: '+2:30',
                large: true,
                fades: false,
            });
            finger('pointermove', 60);
            expect(shown()).toMatchObject({ time: '16:46', by: '+0:06' });
            finger('pointermove', 180);
            expect(component.timeline.value()).toBe(1150);
            expect(seekTo).not.toHaveBeenCalled();

            finger('pointerup', 180);
            expect(seekTo.mock.calls).toEqual([[1150]]);
            expect(component.timeline.value()).toBe(1002);
            expect(shown()).toMatchObject({ time: '19:10', fades: true });
            become({ status: 'loading' });
            jest.advanceTimersByTime(5000);
            fixture.detectChanges();
            expect(shown()).toBeNull();
            expect(component.controlsAreVisible()).toBe(false);

            // Back where it started, or taken by the phone: nothing.
            for (const [x, end] of [
                [30, 'pointerup'],
                [180, 'pointercancel'],
            ] as const) {
                become({ positionSeconds: 1000 });
                slide(30, 180, x);
                finger(end, x);
                expect(shown()).toBeNull();
                expect(component.timeline.value()).toBe(1000);
            }
            expect(seekTo).toHaveBeenCalledTimes(1);

            // Never before the start, nor at the very end, which would play
            // the next episode; a short film is slid over whole.
            const goes = (
                state: Partial<PlayerControlsState>,
                from: number,
                to: number
            ) => {
                seekTo.mockClear();
                become(state);
                slide(from, to);
                finger('pointerup', to);
                return seekTo.mock.calls;
            };
            expect(goes({ positionSeconds: 3 }, 300, 0)).toEqual([[0]]);
            expect(goes({ positionSeconds: 7000 }, 0, 300)).toEqual([[7195]]);
            expect(goes({ positionSeconds: 7198 }, 0, 300)).toEqual([]);
            const short = { durationSeconds: 60 };
            expect(goes({ ...short, positionSeconds: 10 }, 0, 150)).toEqual([
                [25],
            ]);
            // A catch-up's bar goes further than what is loaded.
            fixture.componentRef.setInput('timelineSegments', [
                { startSeconds: 0, endSeconds: 1800, title: 'Le film' },
            ]);
            expect(goes({ ...short, positionSeconds: 10 }, 0, 300)).toEqual([
                [55],
            ]);

            // A film its server lets jump nowhere aims at nothing.
            seekTo.mockClear();
            jest.advanceTimersByTime(1000);
            become({ jumpsBlocked: true });
            slide(0, 150);
            expect(shown()).toBeNull();
            finger('pointerup', 150);
            expect(seekTo).not.toHaveBeenCalled();
            expect(component.timeline.scrubPosition()).toBeNull();
        });

        it('a click while a menu is open dismisses it instead of pausing', () => {
            component.toggleMenu('settings');
            expect(component.anyMenuOpen()).toBe(true);

            surface.dispatchEvent(new MouseEvent('click', { bubbles: true }));

            expect(component.anyMenuOpen()).toBe(false);
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
        });

        it('keeps menus open for pointerdown inside the sibling controls root; an outside one closes them, and does nothing once none is open', () => {
            const controlsRoot = fixture.nativeElement as HTMLElement;
            const popoverChild = document.createElement('button');
            controlsRoot.appendChild(popoverChild);
            document.body.appendChild(controlsRoot);
            component.toggleMenu('settings');

            popoverChild.dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            expect(component.anyMenuOpen()).toBe(true);

            document.body.dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            expect(component.anyMenuOpen()).toBe(false);

            document.body.dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            expect(component.anyMenuOpen()).toBe(false);
        });
    });

    describe('fullscreen', () => {
        beforeEach(() => {
            setCapabilities({ fullscreen: true });
            fixture.detectChanges();
        });

        it('enters fullscreen on the surface and tracks the change event', async () => {
            await component.toggleFullscreen();
            expect(requestFullscreen).toHaveBeenCalledTimes(1);
            expect(component.isFullscreen()).toBe(true);
        });

        it('exits fullscreen when the surface is already fullscreen', async () => {
            fullscreenElement = surface;
            await component.toggleFullscreen();
            expect(exitFullscreen).toHaveBeenCalledTimes(1);
            expect(requestFullscreen).not.toHaveBeenCalled();
            expect(component.isFullscreen()).toBe(false);
        });

        it('puts a host-supplied fullscreen target into fullscreen instead of the surface', async () => {
            const target = document.createElement('div');
            const requestTargetFullscreen = jest.fn(async () => {
                fullscreenElement = target;
                document.dispatchEvent(new Event('fullscreenchange'));
            });
            target.requestFullscreen = requestTargetFullscreen;
            fixture.componentRef.setInput('fullscreenTarget', target);
            fixture.detectChanges();

            await component.toggleFullscreen();
            expect(requestTargetFullscreen).toHaveBeenCalledTimes(1);
            expect(requestFullscreen).not.toHaveBeenCalled();
            expect(component.isFullscreen()).toBe(true);

            await component.toggleFullscreen();
            expect(exitFullscreen).toHaveBeenCalledTimes(1);
            expect(component.isFullscreen()).toBe(false);
        });

        it('adopts a fullscreen target that is already fullscreen when it attaches', () => {
            // Controls remounted for the next episode attach inside the
            // host's still-active fullscreen; no fullscreenchange fires for
            // that, so the state has to come from the sync on attach.
            const target = document.createElement('div');
            fullscreenElement = target;
            expect(component.isFullscreen()).toBe(false);

            fixture.componentRef.setInput('fullscreenTarget', target);
            fixture.detectChanges();

            expect(component.isFullscreen()).toBe(true);
        });

        it('does nothing when the engine does not support fullscreen', async () => {
            setCapabilities({ fullscreen: false });
            fixture.detectChanges();

            await component.toggleFullscreen();
            expect(requestFullscreen).not.toHaveBeenCalled();
        });

        it('restores the fullscreen cursor when controls are disabled', () => {
            jest.useFakeTimers();
            surface.style.cursor = 'crosshair';
            fullscreenElement = surface;
            document.dispatchEvent(new Event('fullscreenchange'));
            setState({ status: 'playing' });
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(component.hideCursor()).toBe(true);
            const host = fixture.nativeElement as HTMLElement;
            expect(
                host.classList.contains('player-controls-host--cursor-hidden')
            ).toBe(true);
            expect(surface.style.cursor).toBe('none');
            fixture.componentRef.setInput('showControls', false);
            fixture.detectChanges();
            expect(component.hideCursor()).toBe(false);
            expect(surface.style.cursor).toBe('crosshair');
        });
    });

    describe('keyboard shortcuts', () => {
        it('holds Space and K without toggling playback while status is error', () => {
            setState({ status: 'error' });
            fixture.detectChanges();

            // 3R-ESPACE-RELAIS: nothing to toggle, but the page under a
            // mounted player never scrolls on its play/pause key.
            expect(pressKey(' ')).toBe(true);
            expect(pressKey('k')).toBe(true);
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
        });

        // 3R-ESPACE-DEFILE-PAGE (Hugo, 7 Dec 2026: « espace fait descendre la
        // page et ne met pas en pause le lecteur »): Space is the player's
        // while the film loads or buffers too — it pauses, the page stays.
        it.each([
            ['loading', { status: 'loading' }],
            ['buffering', { status: 'playing', stalled: true }],
        ] as const)(
            'Space and K pause a film that is %s, never scrolling the page',
            (_name, partial) => {
                setState(partial);
                fixture.detectChanges();

                expect(pressKey(' ')).toBe(true);
                expect(pressKey('k')).toBe(true);
                expect(fake.commands.togglePlay).toHaveBeenCalledTimes(2);
            }
        );

        it('the play button answers while the film loads', () => {
            setState({ status: 'loading' });
            fixture.detectChanges();
            const play = fixture.nativeElement.querySelector(
                '[data-test-id="player-controls-play"]'
            ) as HTMLButtonElement;

            expect(play.disabled).toBe(false);
            play.click();
            expect(fake.commands.togglePlay).toHaveBeenCalledTimes(1);
        });

        it('Escape closes an open menu', () => {
            component.toggleMenu('settings');
            expect(component.anyMenuOpen()).toBe(true);

            pressKey('Escape');
            expect(component.anyMenuOpen()).toBe(false);
        });

        it('f toggles fullscreen', () => {
            expect(pressKey('f')).toBe(false);
            expect(requestFullscreen).not.toHaveBeenCalled();

            setCapabilities({ fullscreen: true });
            fixture.detectChanges();

            expect(pressKey('f')).toBe(true);
            expect(requestFullscreen).toHaveBeenCalledTimes(1);
        });

        it('arrow left/right seek by ±5 seconds', () => {
            setCapabilities({ seek: true });
            setState({ canSeek: true, durationSeconds: 600 });
            fixture.detectChanges();

            expect(pressKey('ArrowRight')).toBe(true);
            expect(fake.commands.seekBy).toHaveBeenCalledWith(5);

            expect(pressKey('ArrowLeft')).toBe(true);
            expect(fake.commands.seekBy).toHaveBeenCalledWith(-5);
        });

        it('arrow down lowers the volume and flashes feedback', () => {
            setCapabilities({ volume: true });
            fixture.detectChanges();
            expect(pressKey('ArrowDown')).toBe(true);

            expect(fake.commands.setVolume).toHaveBeenCalledWith(0.95);
            expect(component.feedback.current()?.label).toBe('95%');
        });

        it('m mutes the player', () => {
            setCapabilities({ volume: true });
            fixture.detectChanges();
            expect(pressKey('m')).toBe(true);
            expect(fake.commands.setVolume).toHaveBeenCalledWith(0);
            expect(component.displayVolume()).toBe(0);
        });

        it('ignores playback shortcuts while shortcuts are disabled', () => {
            setCapabilities({ volume: true });
            fixture.componentRef.setInput('shortcutsEnabled', false);
            fixture.detectChanges();

            pressKey(' ');
            pressKey('m');
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
            expect(fake.commands.setVolume).not.toHaveBeenCalled();
        });
    });

    describe('episode navigation', () => {
        it('emits only when a previous/next episode exists', () => {
            const previous = jest.fn();
            const next = jest.fn();
            component.previousEpisodeRequested.subscribe(previous);
            component.nextEpisodeRequested.subscribe(next);

            component.requestPreviousEpisode();
            component.requestNextEpisode();
            expect(previous).not.toHaveBeenCalled();
            expect(next).not.toHaveBeenCalled();

            setState({ canPreviousEpisode: true, canNextEpisode: true });
            fixture.detectChanges();

            component.requestPreviousEpisode();
            component.requestNextEpisode();
            expect(previous).toHaveBeenCalledTimes(1);
            expect(next).toHaveBeenCalledTimes(1);
        });
    });
});
