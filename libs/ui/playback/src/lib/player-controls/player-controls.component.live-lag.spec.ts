import { type WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import { PlayerControlsComponent } from './player-controls.component';
import type {
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerController,
} from './player-controls.model';

// Idea 10 (CHOISIES.md:43-47): the old player's « ⏱ −1:23 · Revenir au
// direct » in place of « ● DIRECT » (`PlayerHost.tsx:3402-3414`).
function createFakeController(withGoToLive: boolean) {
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
        toggleRecording: jest.fn(),
        togglePictureInPicture: jest.fn(),
        ...(withGoToLive ? { goToLive } : {}),
    } as jest.Mocked<PlayerControlsCommands>;
    const controller: PlayerController = {
        capabilities: signal(DEFAULT_PLAYER_CAPABILITIES),
        state,
        commands,
    };
    return { controller, state, goToLive };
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

    async function render(withGoToLive = true): Promise<void> {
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
        fake = createFakeController(withGoToLive);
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

    beforeEach(() => localStorage.removeItem('volume'));

    afterEach(() => {
        fixture?.destroy();
        surface?.remove();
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
    });
});
