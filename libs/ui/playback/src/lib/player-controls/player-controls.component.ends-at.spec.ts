import { WritableSignal, signal } from '@angular/core';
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

// Idea 25 (CHOISIES.md:114-117): « fini à 21:32 » beside the time left.
const NINE_PM = new Date(2026, 10, 23, 21, 0, 0).getTime();

function createFakeController() {
    const capabilities: WritableSignal<PlayerControlsCapabilities> = signal({
        ...DEFAULT_PLAYER_CAPABILITIES,
        seek: true,
        playbackSpeed: true,
    });
    const state: WritableSignal<PlayerControlsState> = signal({
        ...createEmptyControlsState(),
        status: 'playing',
        positionSeconds: 900,
        durationSeconds: 1500,
        canSeek: true,
    });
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
    } as jest.Mocked<PlayerControlsCommands>;
    const controller: PlayerController = { capabilities, state, commands };
    return { controller, state };
}

describe('PlayerControlsComponent — « fini à » (idea 25)', () => {
    let fixture: ComponentFixture<PlayerControlsComponent> | undefined;
    let surface: HTMLElement;

    async function render() {
        jest.useFakeTimers({ now: NINE_PM });
        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            EMBEDDED_MPV: { PLAYER: { ENDS_AT: 'fini à {{time}}' } },
        });
        translate.use('fr');
        surface = document.createElement('div');
        document.body.appendChild(surface);
        const fake = createFakeController();
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.componentRef.setInput('playerSurface', surface);
        refresh();
        return fake;
    }

    function endsAt(): string | null {
        return (
            fixture?.nativeElement
                .querySelector('[data-test-id="player-controls-ends-at"]')
                ?.textContent?.trim() ?? null
        );
    }

    function refresh(): void {
        TestBed.tick();
        fixture?.detectChanges();
    }

    afterEach(() => {
        fixture?.destroy();
        fixture = undefined;
        surface?.remove();
        jest.useRealTimers();
    });

    it('writes the end time beside the time left, at the chosen speed', async () => {
        const { state } = await render();
        expect(
            fixture?.nativeElement.querySelector(
                '[data-test-id="player-controls-remaining-time"]'
            )?.textContent
        ).toContain('10:00');
        expect(endsAt()).toBe('fini à 21:10');

        state.update((s) => ({ ...s, playbackSpeed: 2 }));
        refresh();
        expect(endsAt()).toBe('fini à 21:05');
    });

    it('moves on while paused', async () => {
        const { state } = await render();
        state.update((s) => ({ ...s, status: 'paused' }));
        refresh();
        jest.advanceTimersByTime(60_000);
        refresh();
        expect(endsAt()).toBe('fini à 21:11');
    });

    it('says nothing on a live channel', async () => {
        const { state } = await render();
        state.update((s) => ({
            ...s,
            isLive: true,
            durationSeconds: null,
            canSeek: false,
        }));
        refresh();
        expect(endsAt()).toBeNull();
    });
});
