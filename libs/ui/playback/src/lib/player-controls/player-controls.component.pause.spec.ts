import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { PAUSE_SCREEN_DELAY_MS } from './controls-pause-screen';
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
    PlayerMediaTitle,
} from './player-controls.model';

// Idea 24 (CHOISIES.md:110-113): « Tu regardes », 3 s into a pause.
const EPISODE: PlayerMediaTitle = {
    primary: 'Lost in Space',
    secondary: 'S01E02',
    pause: {
        season: 1,
        episode: 2,
        episodeTitle: 'Diamonds',
        overview: 'The Robinsons find a cave.',
    },
};

function createFakeController() {
    const capabilities: WritableSignal<PlayerControlsCapabilities> = signal({
        ...DEFAULT_PLAYER_CAPABILITIES,
        seek: true,
        // A settings group, so that the panel can open.
        playbackSpeed: true,
    });
    const state: WritableSignal<PlayerControlsState> = signal({
        ...createEmptyControlsState(),
        status: 'playing',
        positionSeconds: 120,
        durationSeconds: 2400,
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

describe('PlayerControlsComponent — « Tu regardes » (idea 24)', () => {
    let fixture: ComponentFixture<PlayerControlsComponent> | undefined;
    let surface: HTMLElement;

    async function render(mediaTitle: PlayerMediaTitle | null) {
        jest.useFakeTimers();
        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();
        surface = document.createElement('div');
        document.body.appendChild(surface);
        const fake = createFakeController();
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.componentRef.setInput('playerSurface', surface);
        fixture.componentRef.setInput('mediaTitle', mediaTitle);
        fixture.detectChanges();
        return { component: fixture.componentInstance, ...fake };
    }

    function screen(): HTMLElement | null {
        return (
            fixture?.nativeElement.querySelector(
                '[data-test-id="player-pause-screen"]'
            ) ?? null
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

    it('recalls the series, the episode and its summary 3 s into a pause', async () => {
        const { state } = await render(EPISODE);
        state.update((s) => ({ ...s, status: 'paused' }));
        refresh();
        jest.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS - 1);
        refresh();
        expect(screen()).toBeNull();

        jest.advanceTimersByTime(1);
        refresh();
        const text = screen()?.textContent?.replace(/\s+/g, ' ') ?? '';
        expect(text).toContain('EMBEDDED_MPV.PLAYER.PAUSE_WATCHING');
        expect(text).toContain('Lost in Space');
        expect(text).toContain('EMBEDDED_MPV.PLAYER.PAUSE_EPISODE — Diamonds');
        expect(text).toContain('The Robinsons find a cave.');

        state.update((s) => ({ ...s, status: 'playing' }));
        refresh();
        expect(screen()).toBeNull();
    });

    it('recalls a film with its year', async () => {
        const { state } = await render({
            primary: 'Arrival',
            pause: { year: '2016', overview: 'Twelve shells land.' },
        });
        state.update((s) => ({ ...s, status: 'paused' }));
        refresh();
        jest.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS);
        refresh();
        const text = screen()?.textContent ?? '';
        expect(text).toContain('Arrival');
        expect(text).toContain('2016');
        expect(text).not.toContain('EMBEDDED_MPV.PLAYER.PAUSE_EPISODE');
    });

    it('stays away while the settings are open, and on a live channel', async () => {
        const { component, state } = await render(EPISODE);
        state.update((s) => ({ ...s, status: 'paused' }));
        refresh();
        jest.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS);
        refresh();
        expect(screen()).not.toBeNull();
        component.settings.open();
        refresh();
        expect(component.settings.isOpen()).toBe(true);
        expect(screen()).toBeNull();

        component.settings.close();
        state.update((s) => ({ ...s, isLive: true }));
        refresh();
        jest.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS);
        refresh();
        expect(screen()).toBeNull();
    });

    it('shows nothing for a title without details', async () => {
        const { state } = await render({ primary: 'France 2' });
        state.update((s) => ({ ...s, status: 'paused' }));
        refresh();
        jest.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS);
        refresh();
        expect(screen()).toBeNull();
    });
});
