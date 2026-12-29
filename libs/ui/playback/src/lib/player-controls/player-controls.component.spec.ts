import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    afterEveryRender,
    Injector,
    WritableSignal,
    signal,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DEFAULT_PLAYER_CAPABILITIES } from './player-controls-defaults';
import { createEmptyControlsState } from './player-controls-defaults';
import type { PictureBarsAnswer } from './picture-bars';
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

describe('PlayerControlsComponent', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let fake: ReturnType<typeof createFakeController>;

    const setCapabilities = (
        overrides: Partial<PlayerControlsCapabilities>
    ) => {
        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            ...overrides,
        });
    };

    const setState = (overrides: Partial<PlayerControlsState>) => {
        fake.state.set({ ...createEmptyControlsState(), ...overrides });
    };

    const query = (selector: string) =>
        fixture.nativeElement.querySelector(selector) as HTMLElement | null;

    beforeEach(async () => {
        // The volume (0 once muted) outlives a test: each one starts afresh,
        // whatever order they run in.
        localStorage.clear();
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();

        // Load the real English values so aria-labels resolve to the same text
        // the capability/command specs assert against.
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
                    LIVE_STREAM: 'Live stream',
                    PLAYBACK_POSITION: 'Playback position',
                    SETTINGS: 'Settings',
                    MUTE: 'Mute',
                    UNMUTE: 'Unmute',
                    VOLUME: 'Volume',
                    VOLUME_LABEL: 'Volume {{percent}}%',
                    MUTED: 'Muted',
                    AUDIO_TRACKS: 'Audio tracks',
                    SUBTITLES: 'Subtitles',
                    SUBTITLES_OFF: 'Off',
                    PLAYBACK_SPEED: 'Playback speed',
                    SPEED_TOOLTIP: 'Speed: {{speed}}',
                    ASPECT_RATIO: 'Aspect ratio',
                    ASPECT_TOOLTIP: 'Picture format: {{format}}',
                    ASPECT_DEFAULT: 'Whole',
                    ASPECT_FILLED: 'Filled',
                    ENTER_FULLSCREEN: 'Enter fullscreen',
                    EXIT_FULLSCREEN: 'Exit fullscreen',
                },
            },
        });
        translate.use('en');

        fake = createFakeController();
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.detectChanges();
    });

    describe('capability gating', () => {
        it('hides every optional control when no capability is enabled', () => {
            expect(query('[aria-label="Back 10 seconds"]')).toBeNull();
            expect(
                query('[data-test-id="player-controls-settings-button"]')
            ).toBeNull();
            expect(
                query('[data-test-id="player-controls-subtitle-chip"]')
            ).toBeNull();
            expect(
                query('[data-test-id="player-controls-speed-chip"]')
            ).toBeNull();
            expect(query('[aria-label="Enter fullscreen"]')).toBeNull();
            expect(query('[aria-label="Mute"]')).toBeNull();
            expect(
                query('[data-test-id="player-controls-picture-format"]')
            ).toBeNull();
            expect(
                query('[data-test-id="player-controls-previous-episode"]')
            ).toBeNull();
        });

        it('shows seek controls only when the seek capability is on', () => {
            setCapabilities({ seek: true });
            fixture.detectChanges();
            expect(query('[aria-label="Back 10 seconds"]')).not.toBeNull();
            expect(query('[aria-label="Forward 10 seconds"]')).not.toBeNull();
        });

        // C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la
        // supprimer »): the player records nothing — no button, no REC line,
        // even on a live stream with every other control on.
        it('never shows a recording button or a recording status', () => {
            setCapabilities({
                seek: true,
                volume: true,
                audioTracks: true,
                subtitles: true,
                playbackSpeed: true,
                aspectRatio: true,
                fullscreen: true,
            });
            setState({ isLive: true });
            fixture.detectChanges();
            const root = fixture.nativeElement as HTMLElement;
            expect(root.querySelector('[class*="record"]')).toBeNull();
            expect(root.textContent ?? '').not.toMatch(/\bREC\b/);
        });

        it('shows the settings button only with the capability and more than one audio track', () => {
            setCapabilities({ audioTracks: true });
            setState({
                audioTracks: [{ id: 1, label: 'English', selected: true }],
            });
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-settings-button"]')
            ).toBeNull();

            setState({
                audioTracks: [
                    { id: 1, label: 'English', selected: true },
                    { id: 2, label: 'German', selected: false },
                ],
            });
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-settings-button"]')
            ).not.toBeNull();
            expect(query('[aria-label="Settings"]')).not.toBeNull();
        });

        it('shows the speed chip and the settings button per their capabilities', () => {
            setCapabilities({ playbackSpeed: true, aspectRatio: true });
            fixture.detectChanges();
            expect(
                query('[data-test-id="player-controls-speed-chip"]')
            ).not.toBeNull();
            // The picture format has its own button (C624 B).
            expect(
                query('[aria-label="Picture format: Whole"]')
            ).not.toBeNull();
            expect(
                query('[data-test-id="player-controls-settings-button"]')
            ).not.toBeNull();
        });

        it('shows the fullscreen button when supported', () => {
            setCapabilities({ fullscreen: true });
            fixture.detectChanges();
            expect(query('[aria-label="Enter fullscreen"]')).not.toBeNull();
        });
    });

    describe('command wiring', () => {
        it('toggles play/pause', () => {
            query('[aria-label="Play"]')?.click();
            expect(fake.commands.togglePlay).toHaveBeenCalledTimes(1);
        });

        it('presents errors as non-playing and disables playback toggles', () => {
            setState({ status: 'error' });
            fixture.detectChanges();

            const play = query('[aria-label="Play"]') as HTMLButtonElement;
            expect(play.disabled).toBe(true);

            fixture.componentInstance.togglePlay();
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
        });

        it('seeks via the ±10s buttons when seeking is possible', () => {
            setCapabilities({ seek: true });
            setState({ canSeek: true, durationSeconds: 600 });
            fixture.detectChanges();

            query('[aria-label="Forward 10 seconds"]')?.click();
            query('[aria-label="Back 10 seconds"]')?.click();
            expect(fake.commands.seekBy).toHaveBeenCalledWith(10);
            expect(fake.commands.seekBy).toHaveBeenCalledWith(-10);
        });

        it('selects an audio track', () => {
            setCapabilities({ audioTracks: true });
            setState({
                audioTracks: [
                    { id: 1, label: 'English', selected: true },
                    { id: 2, label: 'German', selected: false },
                ],
            });
            fixture.detectChanges();

            query('[data-test-id="player-controls-settings-button"]')?.click();
            fixture.detectChanges();
            const items = fixture.nativeElement.querySelectorAll(
                '[data-test-id="player-settings-audio"] .player-settings__option'
            ) as NodeListOf<HTMLElement>;
            items[1].click();
            expect(fake.commands.setAudioTrack).toHaveBeenCalledWith(2);
        });

        it('disables the timeline when seeking is not possible', () => {
            setCapabilities({ seek: true });
            fixture.detectChanges();
            const slider = query(
                '.player-controls__slider'
            ) as HTMLInputElement | null;
            expect(slider?.disabled).toBe(true);

            setState({ canSeek: true, durationSeconds: 600 });
            fixture.detectChanges();
            const seekable = query(
                '.player-controls__slider'
            ) as HTMLInputElement | null;
            expect(seekable?.disabled).toBe(false);
        });

        it('gives the timeline slider an accessible name', () => {
            setCapabilities({ seek: true });
            fixture.detectChanges();
            expect(query('[aria-label="Playback position"]')).not.toBeNull();
        });

        it('goes to the next picture format from its button and from Z, and says its name', () => {
            setCapabilities({ aspectRatio: true });
            fixture.detectChanges();

            query('[data-test-id="player-controls-picture-format"]')?.click();
            expect(fake.commands.setAspectRatio).toHaveBeenLastCalledWith(
                'cover'
            );
            expect(fixture.componentInstance.feedback.current()).toMatchObject({
                icon: 'aspect_ratio',
                label: 'Filled',
            });

            setState({ aspectRatio: 'fill' });
            fixture.detectChanges();
            document.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'z', bubbles: true })
            );
            expect(fake.commands.setAspectRatio).toHaveBeenLastCalledWith('no');
        });

        // Idea 3 (Hugo, 22 Dec 2026 at 17:40): the bars this film has.
        it.each([
            [
                'the bars measured',
                { aspectRatio: 'no', pictureRatio: 16 / 9 },
                { height: 0.0556, width: 0 },
                [['zoom:5.56:0.00']],
                'Enlarged',
            ],
            [
                'the widest film’s when it does not tell',
                { aspectRatio: 'no', pictureRatio: 16 / 9 },
                null,
                [['zoom']],
                'Enlarged',
            ],
            [
                'nothing without bars, and says why',
                { aspectRatio: 'no', pictureRatio: 16 / 9 },
                { height: 0, width: 0 },
                [['no']],
                'No black bars',
            ],
            [
                'nothing without bars, back to the whole picture',
                { aspectRatio: 'cover', pictureRatio: 4 / 3 },
                { height: 0, width: 0 },
                [['no']],
                'Whole',
            ],
            [
                'nothing once another was chosen',
                { aspectRatio: 'no', pictureRatio: 16 / 9 },
                'keep',
                [],
                undefined,
            ],
        ] as const)(
            'enlarged: it cuts %s',
            async (_name, state, bars, drawn, said) => {
                TestBed.inject(TranslateService).setTranslation(
                    'en',
                    {
                        EMBEDDED_MPV: {
                            PLAYER: {
                                ASPECT_ENLARGED: 'Enlarged',
                                ASPECT_NO_BARS: 'No black bars',
                            },
                        },
                    },
                    true
                );
                // The player fills a 16:9 screen.
                Object.defineProperties(fixture.nativeElement, {
                    clientWidth: { value: 1600 },
                    clientHeight: { value: 900 },
                });
                let answer!: (bars: PictureBarsAnswer) => void;
                const measured = new Promise<PictureBarsAnswer>(
                    (resolve) => (answer = resolve)
                );
                fake.commands.measurePictureBars = jest.fn(() => measured);
                setCapabilities({ aspectRatio: true });
                setState(state);
                fixture.detectChanges();

                query(
                    '[data-test-id="player-controls-picture-format"]'
                )?.click();
                expect(fake.commands.setAspectRatio).not.toHaveBeenCalled();
                answer(bars);
                await measured;
                expect(fake.commands.setAspectRatio.mock.calls).toEqual(drawn);
                expect(
                    fixture.componentInstance.feedback.current()?.label
                ).toBe(said);
            }
        );

        it('has no sound button on a phone, whose own keys set the volume', () => {
            Object.defineProperty(window, 'matchMedia', {
                configurable: true,
                value: () => ({
                    matches: true,
                    addEventListener: () => undefined,
                    removeEventListener: () => undefined,
                }),
            });
            try {
                const phone = TestBed.createComponent(PlayerControlsComponent);
                phone.componentRef.setInput('controller', fake.controller);
                setCapabilities({ volume: true, aspectRatio: true });
                fixture.detectChanges();
                phone.detectChanges();
                const root = phone.nativeElement as HTMLElement;
                expect(
                    root.querySelector('.player-controls__volume')
                ).toBeNull();
                expect(
                    root.querySelector(
                        '[data-test-id="player-controls-picture-format"]'
                    )
                ).not.toBeNull();
                // The PC keeps its own.
                expect(query('.player-controls__volume')).not.toBeNull();
                phone.destroy();
            } finally {
                delete (window as unknown as { matchMedia?: unknown })
                    .matchMedia;
            }
        });

        it('localizes mute feedback through the active locale', () => {
            const translate = TestBed.inject(TranslateService);
            translate.setTranslation('de', {
                EMBEDDED_MPV: { PLAYER: { MUTED: 'Stumm' } },
            });
            translate.use('de');
            setCapabilities({ volume: true });
            fixture.detectChanges();

            fixture.componentInstance.volumeInteractions.toggleMute();

            expect(fixture.componentInstance.feedback.current()?.label).toBe(
                'Stumm'
            );
        });
    });

    describe('auto-hide', () => {
        const bar = () => query('.player-controls__bar') as HTMLElement | null;

        beforeEach(() => {
            jest.useFakeTimers();
            // Auto-hide only runs while playing.
            setState({ status: 'playing' });
            fixture.detectChanges();
        });

        afterEach(() => {
            jest.runOnlyPendingTimers();
            jest.useRealTimers();
        });

        it('does NOT hide while the bar is hovered, then hides after leave', () => {
            expect(fixture.componentInstance.controlsAreVisible()).toBe(true);

            bar()?.dispatchEvent(new MouseEvent('pointerenter'));
            fixture.detectChanges();

            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            // Still visible: the pointer rests over the bar.
            expect(fixture.componentInstance.controlsAreVisible()).toBe(true);

            bar()?.dispatchEvent(new MouseEvent('pointerleave'));
            fixture.detectChanges();

            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            // Now it auto-hides.
            expect(fixture.componentInstance.controlsAreVisible()).toBe(false);
        });

        it('still hides after a tap whose emulated hover lands on the bar', () => {
            // Chromium follows a tap with a mouse-typed pointerenter on the
            // controls fading in under the finger, and no pointerleave.
            const touchDown = new MouseEvent('pointerdown', { bubbles: true });
            Object.defineProperty(touchDown, 'pointerType', { value: 'touch' });
            document.dispatchEvent(touchDown);
            const emulated = new MouseEvent('pointerenter');
            Object.defineProperty(emulated, 'pointerType', { value: 'mouse' });
            bar()?.dispatchEvent(emulated);
            fixture.detectChanges();

            expect(fixture.componentInstance.chrome.hovered()).toBe(false);
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(fixture.componentInstance.controlsAreVisible()).toBe(false);
        });

        it('does not open the volume popover on the emulated hover a tap leaves', () => {
            setCapabilities({ volume: true });
            fixture.detectChanges();
            const anchor = query(
                '.player-controls__popover-anchor'
            ) as HTMLElement;
            const touchDown = new MouseEvent('pointerdown', { bubbles: true });
            Object.defineProperty(touchDown, 'pointerType', { value: 'touch' });
            document.dispatchEvent(touchDown);
            const emulated = new MouseEvent('pointerenter');
            Object.defineProperty(emulated, 'pointerType', { value: 'mouse' });
            anchor.dispatchEvent(emulated);
            fixture.detectChanges();

            expect(fixture.componentInstance.menus.volumeOpen()).toBe(false);
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(fixture.componentInstance.controlsAreVisible()).toBe(false);
        });

        it('opens the volume popover when a real mouse moves over the anchor after a touch', () => {
            setCapabilities({ volume: true });
            fixture.detectChanges();
            const anchor = query(
                '.player-controls__popover-anchor'
            ) as HTMLElement;
            const typed = (type: string, pointerType: string) => {
                const event = new MouseEvent(type, { bubbles: true });
                Object.defineProperty(event, 'pointerType', {
                    value: pointerType,
                });
                return event;
            };
            document.dispatchEvent(typed('pointerdown', 'touch'));
            anchor.dispatchEvent(typed('pointerenter', 'mouse'));
            expect(fixture.componentInstance.menus.volumeOpen()).toBe(false);

            jest.advanceTimersByTime(1500);
            anchor.dispatchEvent(typed('pointermove', 'mouse'));
            fixture.detectChanges();
            expect(fixture.componentInstance.menus.volumeOpen()).toBe(true);
        });

        it('lets a real mouse moving over the bar claim hover after a touch', () => {
            const typed = (type: string, pointerType: string) => {
                const event = new MouseEvent(type, { bubbles: true });
                Object.defineProperty(event, 'pointerType', {
                    value: pointerType,
                });
                return event;
            };
            document.dispatchEvent(typed('pointerdown', 'touch'));
            // A genuine mouse enter inside the touch window is ignored...
            bar()?.dispatchEvent(typed('pointerenter', 'mouse'));
            expect(fixture.componentInstance.chrome.hovered()).toBe(false);

            // ...and its next move, once the window has passed, claims hover.
            jest.advanceTimersByTime(1500);
            bar()?.dispatchEvent(typed('pointermove', 'mouse'));
            fixture.detectChanges();
            expect(fixture.componentInstance.chrome.hovered()).toBe(true);

            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(fixture.componentInstance.controlsAreVisible()).toBe(true);
        });

        describe('a chrome region removed under the pointer (3R-BARRE-COINCEE)', () => {
            const tracks = [
                { id: 1, label: 'English', selected: true },
                { id: 2, label: 'German', selected: false },
            ];
            const panel = () =>
                query('[data-test-id="player-controls-settings-panel"]');
            // Playback goes on: each position tick re-arms the auto-hide.
            const tick = (positionSeconds: number) => {
                setState({
                    status: 'playing',
                    audioTracks: tracks,
                    positionSeconds,
                });
                fixture.detectChanges();
            };
            const openSettingsUnderPointer = () => {
                setCapabilities({ audioTracks: true });
                tick(0);
                query(
                    '[data-test-id="player-controls-settings-button"]'
                )?.click();
                fixture.detectChanges();
                panel()?.dispatchEvent(new MouseEvent('pointerenter'));
                expect(fixture.componentInstance.chrome.hovered()).toBe(true);
            };

            it('hides once the settings sheet closed by its ✕ is gone', () => {
                openSettingsUnderPointer();
                // The ✕ removes the sheet under the resting pointer: the
                // browser sends it no pointerleave.
                query('[data-test-id="player-settings-close"]')?.click();
                fixture.detectChanges();
                expect(panel()).toBeNull();

                tick(1);
                jest.advanceTimersByTime(10000);
                fixture.detectChanges();
                expect(fixture.componentInstance.controlsAreVisible()).toBe(
                    false
                );
            });

            it('stays up when the pointer went on to the bar before the sheet closed', () => {
                openSettingsUnderPointer();
                panel()?.dispatchEvent(new MouseEvent('pointerleave'));
                bar()?.dispatchEvent(new MouseEvent('pointerenter'));
                fixture.componentInstance.settings.close();
                fixture.detectChanges();
                expect(panel()).toBeNull();

                tick(1);
                jest.advanceTimersByTime(10000);
                fixture.detectChanges();
                expect(fixture.componentInstance.controlsAreVisible()).toBe(
                    true
                );
            });

            it('lets the next move over the bar claim the hover again', () => {
                openSettingsUnderPointer();
                query('[data-test-id="player-settings-close"]')?.click();
                fixture.detectChanges();

                bar()?.dispatchEvent(new MouseEvent('pointermove'));
                tick(1);
                jest.advanceTimersByTime(10000);
                fixture.detectChanges();
                expect(fixture.componentInstance.controlsAreVisible()).toBe(
                    true
                );
            });
        });

        it('reveals on focus, stays visible within the bar, and hides after focus leaves', () => {
            setCapabilities({ seek: true });
            setState({
                status: 'playing',
                canSeek: true,
                durationSeconds: 600,
            });
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(fixture.componentInstance.controlsAreVisible()).toBe(false);

            const buttons = Array.from(
                bar()?.querySelectorAll('button') ?? []
            ) as HTMLButtonElement[];
            buttons[0].focus();
            fixture.detectChanges();
            expect(fixture.componentInstance.controlsAreVisible()).toBe(true);

            jest.advanceTimersByTime(10000);
            buttons[1].focus();
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            expect(fixture.componentInstance.controlsAreVisible()).toBe(true);

            const outside = document.createElement('button');
            document.body.appendChild(outside);
            outside.focus();
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(fixture.componentInstance.controlsAreVisible()).toBe(false);
            outside.remove();
        });

        it('does not pin the bar on the focus a mouse press on a control produces', () => {
            setCapabilities({ fullscreen: true });
            setState({ status: 'playing' });
            const surface = document.createElement('div');
            document.body.appendChild(surface);
            (
                surface as unknown as { requestFullscreen: unknown }
            ).requestFullscreen = jest.fn(() => Promise.resolve());
            (
                document as unknown as { exitFullscreen: unknown }
            ).exitFullscreen = jest.fn(() => Promise.resolve());
            fixture.componentRef.setInput('playerSurface', surface);
            fixture.detectChanges();

            const button = query(
                '[aria-label="Enter fullscreen"]'
            ) as HTMLButtonElement;
            const icon = button.querySelector('mat-icon') as HTMLElement;
            // Chromium: pointerdown on the icon moves focus to the button
            // (focusin on the bar). The press is released off the control,
            // so no click completes it and nothing releases that focus.
            bar()?.dispatchEvent(new MouseEvent('pointerenter'));
            icon.dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            button.focus();
            fixture.detectChanges();
            expect(document.activeElement).toBe(button);
            expect(fixture.componentInstance.controlsAreVisible()).toBe(true);

            // The pointer leaves the bar and moves over the video while the
            // button is still the active element.
            bar()?.dispatchEvent(new MouseEvent('pointerleave'));
            surface.dispatchEvent(new MouseEvent('pointermove'));
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(fixture.componentInstance.controlsAreVisible()).toBe(false);

            surface.remove();
            delete (document as unknown as { exitFullscreen?: unknown })
                .exitFullscreen;
        });

        it('still pins the bar for keyboard focus that follows a click on the video', () => {
            const surface = document.createElement('div');
            document.body.appendChild(surface);
            fixture.componentRef.setInput('playerSurface', surface);
            fixture.detectChanges();

            // A click on the viewport, then Tab into the bar within a second:
            // the press did not land on the focused control, so it is
            // keyboard navigation and keeps the controls visible.
            surface.dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            const buttons = Array.from(
                bar()?.querySelectorAll('button') ?? []
            ) as HTMLButtonElement[];
            buttons[0].focus();
            fixture.detectChanges();
            bar()?.dispatchEvent(new MouseEvent('pointerleave'));
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(fixture.componentInstance.controlsAreVisible()).toBe(true);
            surface.remove();
        });

        it('releases a keyboard pin when the mouse clicks another bar control', () => {
            setCapabilities({ seek: true });
            setState({
                status: 'playing',
                canSeek: true,
                durationSeconds: 600,
            });
            fixture.detectChanges();
            const buttons = Array.from(
                bar()?.querySelectorAll('button') ?? []
            ) as HTMLButtonElement[];
            // Tab into the bar: pinned.
            buttons[0].focus();
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            expect(fixture.componentInstance.controlsAreVisible()).toBe(true);

            // Mouse click on a different control. The focus transfer stays
            // inside the bar, which focusout ignores by design.
            bar()?.dispatchEvent(new MouseEvent('pointerenter'));
            buttons[1].dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            buttons[1].focus();
            buttons[1].click();
            fixture.detectChanges();
            bar()?.dispatchEvent(new MouseEvent('pointerleave'));
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(fixture.componentInstance.controlsAreVisible()).toBe(false);
        });

        it('releases a keyboard pin when the mouse presses the focused control itself', () => {
            const buttons = Array.from(
                bar()?.querySelectorAll('button') ?? []
            ) as HTMLButtonElement[];
            buttons[0].focus();
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            expect(fixture.componentInstance.controlsAreVisible()).toBe(true);

            // A press on the already focused button produces no focus event;
            // released off the control it produces no click either, so the
            // pointerdown alone must release the pin.
            bar()?.dispatchEvent(new MouseEvent('pointerenter'));
            buttons[0].dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            fixture.detectChanges();
            expect(document.activeElement).toBe(buttons[0]);
            bar()?.dispatchEvent(new MouseEvent('pointerleave'));
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(fixture.componentInstance.controlsAreVisible()).toBe(false);
        });

        it('pins again when keyboard focus returns to the clicked control within the window', () => {
            setCapabilities({ seek: true });
            setState({
                status: 'playing',
                canSeek: true,
                durationSeconds: 600,
            });
            fixture.detectChanges();
            const buttons = Array.from(
                bar()?.querySelectorAll('button') ?? []
            ) as HTMLButtonElement[];

            // Mouse click on the second control...
            bar()?.dispatchEvent(new MouseEvent('pointerenter'));
            buttons[1].dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            buttons[1].focus();
            buttons[1].click();
            fixture.detectChanges();
            // ...which releases its focus. Tab back into the bar and on to
            // the clicked control before the press expires.
            buttons[0].focus();
            buttons[1].focus();
            fixture.detectChanges();

            bar()?.dispatchEvent(new MouseEvent('pointerleave'));
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(document.activeElement).toBe(buttons[1]);
            expect(fixture.componentInstance.controlsAreVisible()).toBe(true);
        });

        it('pins again after a click on the focused control, Tab away and Shift+Tab back', () => {
            setCapabilities({ seek: true });
            setState({
                status: 'playing',
                canSeek: true,
                durationSeconds: 600,
            });
            fixture.detectChanges();
            const buttons = Array.from(
                bar()?.querySelectorAll('button') ?? []
            ) as HTMLButtonElement[];
            const tab = (shift: boolean) =>
                document.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'Tab',
                        shiftKey: shift,
                        bubbles: true,
                    })
                );

            // Keyboard focus on the second control, then a mouse click on
            // it: no focus event, so the press record is not consumed.
            buttons[1].focus();
            fixture.detectChanges();
            bar()?.dispatchEvent(new MouseEvent('pointerenter'));
            buttons[1].dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            buttons[1].click();
            fixture.detectChanges();
            // Tab to the next control and Shift+Tab back within the window.
            tab(false);
            buttons[2].focus();
            tab(true);
            buttons[1].focus();
            fixture.detectChanges();

            bar()?.dispatchEvent(new MouseEvent('pointerleave'));
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(document.activeElement).toBe(buttons[1]);
            expect(fixture.componentInstance.controlsAreVisible()).toBe(true);
        });

        it('pins the bar when the keyboard operates a control a press left focused', () => {
            setCapabilities({ seek: true });
            setState({
                status: 'playing',
                canSeek: true,
                durationSeconds: 600,
            });
            fixture.detectChanges();
            const buttons = Array.from(
                bar()?.querySelectorAll('button') ?? []
            ) as HTMLButtonElement[];

            // A press released off the control leaves it focused but not
            // pinned (no click completed, so nothing released the focus)...
            bar()?.dispatchEvent(new MouseEvent('pointerenter'));
            buttons[1].dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            buttons[1].focus();
            fixture.detectChanges();
            bar()?.dispatchEvent(new MouseEvent('pointerleave'));
            fixture.detectChanges();

            // ...then Space on that control: no focus event, but keyboard use.
            buttons[1].dispatchEvent(
                new KeyboardEvent('keydown', { key: ' ', bubbles: true })
            );
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(document.activeElement).toBe(buttons[1]);
            expect(fixture.componentInstance.controlsAreVisible()).toBe(true);

            // Focus leaving the bar releases the pin again.
            const outside = document.createElement('button');
            document.body.appendChild(outside);
            outside.focus();
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(fixture.componentInstance.controlsAreVisible()).toBe(false);
            outside.remove();
        });
    });

    describe('pointer focus release', () => {
        const bar = () => query('.player-controls__bar') as HTMLElement | null;

        beforeEach(() => {
            jest.useFakeTimers();
            setState({ status: 'playing' });
            fixture.detectChanges();
        });

        afterEach(() => {
            jest.runOnlyPendingTimers();
            jest.useRealTimers();
        });

        /** A click as Chromium dispatches it: a PointerEvent whose
         * `pointerType` names the device, or is empty for Enter/Space. */
        const click = (target: HTMLElement, pointerType: string) => {
            const event = new MouseEvent('click', {
                bubbles: true,
                cancelable: true,
            });
            Object.defineProperty(event, 'pointerType', {
                value: pointerType,
            });
            target.dispatchEvent(event);
        };

        const space = (target: EventTarget) => {
            const event = new KeyboardEvent('keydown', {
                key: ' ',
                bubbles: true,
                cancelable: true,
            });
            target.dispatchEvent(event);
            return event.defaultPrevented;
        };

        const mountFullscreenSurface = () => {
            const surface = document.createElement('div');
            document.body.appendChild(surface);
            const requestFullscreen = jest.fn(() => Promise.resolve());
            (
                surface as unknown as { requestFullscreen: unknown }
            ).requestFullscreen = requestFullscreen;
            (
                document as unknown as { exitFullscreen: unknown }
            ).exitFullscreen = jest.fn(() => Promise.resolve());
            setCapabilities({ fullscreen: true });
            fixture.componentRef.setInput('playerSurface', surface);
            fixture.detectChanges();
            const button = query(
                '[aria-label="Enter fullscreen"]'
            ) as HTMLButtonElement;
            return {
                button,
                requestFullscreen,
                dispose: () => {
                    surface.remove();
                    delete (document as unknown as { exitFullscreen?: unknown })
                        .exitFullscreen;
                },
            };
        };

        it('releases the focus a mouse click leaves on a button so Space toggles playback again', () => {
            const { button, requestFullscreen, dispose } =
                mountFullscreenSurface();
            const icon = button.querySelector('mat-icon') as HTMLElement;

            // Chromium: pointerdown focuses the button, then the click.
            icon.dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            button.focus();
            expect(document.activeElement).toBe(button);
            click(icon, 'mouse');
            fixture.detectChanges();

            expect(requestFullscreen).toHaveBeenCalledTimes(1);
            expect(document.activeElement).not.toBe(button);
            // Space now reaches the playback shortcut instead of activating
            // the fullscreen button again.
            expect(space(document.activeElement ?? document.body)).toBe(true);
            expect(fake.commands.togglePlay).toHaveBeenCalledTimes(1);
            dispose();
        });

        it('releases focus after a legacy MouseEvent click that completes a recorded press', () => {
            const { button, dispose } = mountFullscreenSurface();
            button.dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            button.focus();

            // jsdom dispatches a click without a pointerType.
            button.click();
            fixture.detectChanges();

            expect(document.activeElement).not.toBe(button);
            dispose();
        });

        it('keeps focus on a control the keyboard activates', () => {
            const { button, requestFullscreen, dispose } =
                mountFullscreenSurface();
            button.focus();

            // Enter/Space: a synthetic click with an empty pointer type...
            click(button, '');
            fixture.detectChanges();
            expect(requestFullscreen).toHaveBeenCalledTimes(1);
            expect(document.activeElement).toBe(button);

            // ...and a legacy synthetic click with no press to attribute.
            button.click();
            fixture.detectChanges();
            expect(requestFullscreen).toHaveBeenCalledTimes(2);
            expect(document.activeElement).toBe(button);
            dispose();
        });

        it('keeps the volume popover open when a mouse click on the mute button releases its focus', () => {
            setCapabilities({ volume: true });
            fixture.detectChanges();
            const anchor = query(
                '.player-controls__popover-anchor'
            ) as HTMLElement;
            const mute = anchor.querySelector('button') as HTMLButtonElement;

            // Hovering the anchor opens the popover; the pointer stays there.
            anchor.dispatchEvent(new MouseEvent('pointerenter'));
            fixture.detectChanges();
            expect(fixture.componentInstance.menus.volumeOpen()).toBe(true);

            mute.dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            mute.focus();
            click(mute, 'mouse');
            fixture.detectChanges();
            expect(document.activeElement).not.toBe(mute);

            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(fixture.componentInstance.menus.volumeOpen()).toBe(true);
            expect(bar()).not.toBeNull();
        });

        it('still closes the volume popover when keyboard focus leaves the anchor', () => {
            setCapabilities({ volume: true });
            fixture.detectChanges();
            const anchor = query(
                '.player-controls__popover-anchor'
            ) as HTMLElement;
            const mute = anchor.querySelector('button') as HTMLButtonElement;

            mute.focus();
            fixture.detectChanges();
            expect(fixture.componentInstance.menus.volumeOpen()).toBe(true);

            const outside = document.createElement('button');
            document.body.appendChild(outside);
            outside.focus();
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(fixture.componentInstance.menus.volumeOpen()).toBe(false);
            outside.remove();
        });
    });

    describe('bar-hover state', () => {
        const bar = () => query('.player-controls__bar') as HTMLElement | null;

        it('tracks chrome hover on bar pointerenter / pointerleave', () => {
            expect(fixture.componentInstance.chrome.hovered()).toBe(false);

            bar()?.dispatchEvent(new MouseEvent('pointerenter'));
            expect(fixture.componentInstance.chrome.hovered()).toBe(true);

            bar()?.dispatchEvent(new MouseEvent('pointerleave'));
            expect(fixture.componentInstance.chrome.hovered()).toBe(false);
        });

        // 5-LECTEUR-SOURIS-SANS-REVERIFIER-F7: heard in the template, each
        // step of the mouse checked the player and all that holds it.
        it('checks nothing while the mouse moves over the bar, until the controls come back', async () => {
            setCapabilities({ volume: true });
            setState({ status: 'playing' });
            fixture.detectChanges();
            await fixture.whenStable();
            let checks = 0;
            afterEveryRender(() => checks++, {
                injector: TestBed.inject(Injector),
            });
            const settle = () =>
                new Promise((resolve) => setTimeout(resolve, 30));
            const moveOver = async (selector: string) => {
                query(selector)?.dispatchEvent(
                    new MouseEvent('pointermove', { bubbles: true })
                );
                await settle();
            };
            bar()?.dispatchEvent(new MouseEvent('pointerenter'));
            query('.player-controls__volume')?.dispatchEvent(
                new MouseEvent('pointerenter')
            );
            // The counter asks for a first check itself.
            await settle();
            checks = 0;

            await moveOver('.player-controls__bar');
            await moveOver('.player-controls__volume');
            expect(checks).toBe(0);

            const component = fixture.componentInstance;
            component.menus.close('volume');
            component.chrome.onPointerLeave();
            component['visibility'].hide();
            await settle();
            expect(bar()?.classList).not.toContain(
                'player-controls__bar--visible'
            );
            checks = 0;

            await moveOver('.player-controls__bar');
            expect(checks).toBeGreaterThan(0);
            expect(component.chrome.hovered()).toBe(true);
            expect(bar()?.classList).toContain('player-controls__bar--visible');

            // The corner, the settings, the two cards and the time bar hear it
            // the same way.
            const templates = ['player-controls', 'player-timeline'].map(
                (name) =>
                    readFileSync(
                        resolve(
                            process.cwd(),
                            `libs/ui/playback/src/lib/player-controls/${name}.component.html`
                        ),
                        'utf8'
                    )
            );
            expect(templates.join()).not.toMatch(/\((pointer|mouse)move\)/);
        });
    });

    describe('keyboard shortcuts', () => {
        const dispatchSpace = () =>
            document.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: ' ',
                    bubbles: true,
                    cancelable: true,
                })
            );

        it('toggles play on Space when controls are visible', () => {
            dispatchSpace();
            expect(fake.commands.togglePlay).toHaveBeenCalledTimes(1);
        });

        it('does not toggle play on Space when controls are hidden', () => {
            fixture.componentRef.setInput('showControls', false);
            fixture.detectChanges();

            dispatchSpace();
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
        });
    });

    describe('episode navigation outputs', () => {
        it('emits previous/next episode requests when navigable', () => {
            const previous = jest.fn();
            const next = jest.fn();
            fixture.componentInstance.previousEpisodeRequested.subscribe(
                previous
            );
            fixture.componentInstance.nextEpisodeRequested.subscribe(next);

            setCapabilities({ seriesNavigation: true });
            setState({ canPreviousEpisode: true, canNextEpisode: true });
            fixture.detectChanges();

            query('[data-test-id="player-controls-previous-episode"]')?.click();
            query('[data-test-id="player-controls-next-episode"]')?.click();

            expect(previous).toHaveBeenCalledTimes(1);
            expect(next).toHaveBeenCalledTimes(1);
        });
    });
});
