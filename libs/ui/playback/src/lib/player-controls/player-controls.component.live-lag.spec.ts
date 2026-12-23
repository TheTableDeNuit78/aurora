import { type WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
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

// Idea 10 (CHOISIES.md:43-47): the old player's « ⏱ −1:23 · Revenir au
// direct » in place of « ● DIRECT » (`PlayerHost.tsx:3402-3414`).
function createFakeController(withGoToLive: boolean, liveBack: boolean) {
    const state: WritableSignal<PlayerControlsState> = signal({
        ...createEmptyControlsState(),
        status: 'loading',
        isLive: true,
    });
    const goToLive = jest.fn();
    const commands = {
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
        ...(withGoToLive ? { goToLive } : {}),
    } as jest.Mocked<PlayerControlsCommands>;
    const capabilities = signal<PlayerControlsCapabilities>({
        ...DEFAULT_PLAYER_CAPABILITIES,
        liveBack,
    });
    const controller: PlayerController = { capabilities, state, commands };
    return {
        controller,
        capabilities,
        state,
        goToLive,
        seekBy: commands.seekBy,
    };
}

describe('PlayerControlsComponent — « Revenir au direct » (idea 10)', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let fake: ReturnType<typeof createFakeController>;
    let surface: HTMLElement;

    const backToLive = (): HTMLElement | null =>
        fixture.nativeElement.querySelector(
            '[data-test-id="player-controls-back-to-live"]'
        );
    const liveBadge = (): HTMLElement | null =>
        fixture.nativeElement.querySelector(
            '.player-controls__live-badge:not(.player-controls__live-badge--behind)'
        );

    const jump = (way: 'BACK' | 'FORWARD') =>
        fixture.nativeElement.querySelector(
            `button[aria-label$="${way}_10_SECONDS"]`
        ) as HTMLButtonElement;

    async function render(
        withGoToLive = true,
        liveBack = false
    ): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            EMBEDDED_MPV: {
                PLAYER: {
                    LIVE_BADGE: 'DIRECT',
                    BACK_TO_LIVE: 'Revenir au direct',
                    BACK_TO_LIVE_BEHIND:
                        'Revenir au direct — {{lag}} de retard',
                },
            },
        });
        translate.use('fr');

        surface = document.createElement('div');
        document.body.appendChild(surface);
        fake = createFakeController(withGoToLive, liveBack);
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.componentRef.setInput('playerSurface', surface);
        fixture.detectChanges();
        // The page is built; from here the wall clock is the test's.
        jest.useFakeTimers();
    }

    function update(patch: Partial<PlayerControlsState>): void {
        fake.state.update((current) => ({ ...current, ...patch }));
        fixture.detectChanges();
    }

    function wait(seconds: number): void {
        jest.advanceTimersByTime(seconds * 1000);
        fixture.detectChanges();
    }

    /** The place and what is held around it, as the adapter reads them. */
    function moveInWhatIsHeld(): void {
        fake.seekBy.mockImplementation((step) =>
            fake.state.update((current) => ({
                ...current,
                positionSeconds: current.positionSeconds + step,
                liveHeld: current.liveHeld && {
                    behindSeconds: current.liveHeld.behindSeconds + step,
                    aheadSeconds: current.liveHeld.aheadSeconds - step,
                },
            }))
        );
    }

    beforeEach(() => localStorage.removeItem('volume'));

    afterEach(() => {
        fixture?.destroy();
        surface?.remove();
        Reflect.deleteProperty(document, 'exitFullscreen');
        jest.useRealTimers();
    });

    it('turns « DIRECT » into « −0:07 · Revenir au direct » after a 7 s pause', async () => {
        await render();
        update({ status: 'playing', positionSeconds: 3 });
        update({ status: 'paused' });
        wait(5);
        expect(backToLive()).toBeNull();
        expect(liveBadge()?.textContent).toContain('DIRECT');

        wait(2);
        const button = backToLive();
        expect(button?.tagName).toBe('BUTTON');
        expect(button?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
            '−0:07 · Revenir au direct'
        );
        expect(button?.getAttribute('aria-label')).toBe(
            'Revenir au direct — 0:07 de retard'
        );
        expect(liveBadge()).toBeNull();

        wait(76);
        expect(backToLive()?.textContent).toContain('−1:23');
    });

    it('jumps ahead by the delay on a click, and « DIRECT » comes back', async () => {
        await render();
        update({ status: 'playing', positionSeconds: 0 });
        update({ status: 'paused' });
        wait(9);

        backToLive()?.click();
        fixture.detectChanges();
        expect(fake.goToLive).toHaveBeenCalledWith(9);
        expect(backToLive()).toBeNull();
        expect(liveBadge()?.textContent).toContain('DIRECT');

        update({ status: 'playing', positionSeconds: 9 });
        wait(10);
        update({ positionSeconds: 19 });
        expect(backToLive()).toBeNull();
    });

    it('keeps « DIRECT » for an engine that cannot jump to live', async () => {
        await render(false);
        update({ status: 'playing', positionSeconds: 0 });
        update({ status: 'paused' });
        wait(30);
        expect(backToLive()).toBeNull();
        expect(liveBadge()?.textContent).toContain('DIRECT');
        // Nor does it go back (idea 43): no ±10 s at all.
        expect(jump('BACK')).toBeNull();
        expect(jump('FORWARD')).toBeNull();
    });

    // Idea 43: a channel goes back in the minutes the player still holds.
    it('goes back 10 s in what is held, says how late it is, and comes back no nearer than it was', async () => {
        await render(true, true);
        moveInWhatIsHeld();
        const click = (way: 'BACK' | 'FORWARD') => {
            jump(way).click();
            fixture.detectChanges();
        };

        // Nothing held yet: the buttons keep their place, greyed.
        update({ status: 'playing', positionSeconds: 30 });
        expect([jump('BACK').disabled, jump('FORWARD').disabled]).toEqual([
            true,
            true,
        ]);

        // The seconds an engine keeps ahead are no place to go to.
        update({ liveHeld: { behindSeconds: 13, aheadSeconds: 4 } });
        expect([jump('BACK').disabled, jump('FORWARD').disabled]).toEqual([
            false,
            true,
        ]);

        click('BACK');
        expect(backToLive()?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
            '−0:10 · Revenir au direct'
        );
        click('BACK');
        expect(backToLive()?.textContent).toContain('−0:13');
        expect(jump('BACK').disabled).toBe(true);

        click('FORWARD');
        click('FORWARD');
        expect(fake.seekBy.mock.calls).toEqual([[-10], [-3], [10], [3]]);
        expect(jump('FORWARD').disabled).toBe(true);
        expect(liveBadge()?.textContent).toContain('DIRECT');
    });

    // 3.56 (Hugo, 23 Dec 2026, on his phone: ±10 s work on a channel, two
    // touches on the picture did not).
    it('two touches on a side go back or forward in what is held, up to its end; with nothing held, fullscreen as before', async () => {
        await render(true, true);
        moveInWhatIsHeld();
        fake.capabilities.update((all) => ({ ...all, fullscreen: true }));
        const requestFullscreen = jest.fn(async () => undefined);
        surface.requestFullscreen = requestFullscreen;
        // jsdom has none, and without one the player offers no fullscreen.
        Object.assign(document, { exitFullscreen: jest.fn() });
        surface.getBoundingClientRect = () =>
            ({ left: 0, width: 300 }) as DOMRect;
        /** So many touches in a row, and what the bubble says at the last. */
        const touch = (x: number, times: number) => {
            for (let detail = 1; detail <= times; detail += 1) {
                const click = new MouseEvent('click', {
                    bubbles: true,
                    clientX: x,
                    detail,
                });
                Object.defineProperty(click, 'pointerType', { value: 'touch' });
                surface.dispatchEvent(click);
                wait(0.2);
            }
            const said = fixture.componentInstance.feedback.current()?.label;
            wait(2);
            return said;
        };
        const [left, right] = [10, 290];

        update({ status: 'playing', positionSeconds: 30 });
        touch(left, 2);
        expect(requestFullscreen).toHaveBeenCalledTimes(1);

        // At the broadcast: something behind, nothing ahead.
        update({ liveHeld: { behindSeconds: 13, aheadSeconds: 1 } });
        touch(right, 2);
        expect(requestFullscreen).toHaveBeenCalledTimes(2);
        expect(fake.seekBy).not.toHaveBeenCalled();

        // The fourth and fifth touches find nothing left: no fullscreen.
        expect(touch(left, 5)).toBe('-13s');
        expect(touch(right, 2)).toBe('+10s');
        expect(fake.seekBy.mock.calls).toEqual([[-10], [-3], [10]]);
        expect(requestFullscreen).toHaveBeenCalledTimes(2);
    });

    it('keeps ← for itself on such a channel, even with nothing to go back to', async () => {
        await render(true, true);
        const left = () => {
            const event = new KeyboardEvent('keydown', {
                key: 'ArrowLeft',
                bubbles: true,
                cancelable: true,
            });
            document.body.dispatchEvent(event);
            fixture.detectChanges();
            return event.defaultPrevented;
        };
        update({ status: 'playing', positionSeconds: 30 });
        expect(left()).toBe(true);
        expect(fake.seekBy).not.toHaveBeenCalled();

        update({ liveHeld: { behindSeconds: 40, aheadSeconds: 1 } });
        expect(left()).toBe(true);
        expect(fake.seekBy).toHaveBeenCalledWith(-5);
    });
});
