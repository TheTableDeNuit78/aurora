import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    INTRO_MEMORY_STORAGE_KEY,
    PLAYER_INTRO_AUTO_SKIP,
} from './controls-intro';
import { PLAYER_TITLE_SOURCE } from './controls-title-memory';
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

// Idea 16 (CHOISIES.md:74-79): « Passer le générique » in the controls'
// corner, and the « Générique » menu of the settings panel.
const EPISODE = '7:episode|2:p1|3:501|2:77|1:1|1:1';
const FILM = '4:vod|2:p1|2:42|0:|0:|0:';
const SEASON_1 = '2:p1|2:77|1:1';

function createFakeController() {
    const capabilities: WritableSignal<PlayerControlsCapabilities> = signal({
        ...DEFAULT_PLAYER_CAPABILITIES,
        seek: true,
        playbackSpeed: true,
    });
    const state: WritableSignal<PlayerControlsState> = signal({
        ...createEmptyControlsState(),
        status: 'paused',
        positionSeconds: 20,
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
    return { controller, state, commands };
}

describe('PlayerControlsComponent — « Passer le générique » (idea 16)', () => {
    let fixture: ComponentFixture<PlayerControlsComponent> | undefined;
    let surface: HTMLElement;

    async function render(title: string, autoSkip: boolean) {
        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: PLAYER_TITLE_SOURCE,
                    useValue: { playbackSessionKey: signal(title) },
                },
                { provide: PLAYER_INTRO_AUTO_SKIP, useValue: signal(autoSkip) },
            ],
        }).compileComponents();
        surface = document.createElement('div');
        document.body.appendChild(surface);
        const fake = createFakeController();
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.componentRef.setInput('playerSurface', surface);
        fixture.detectChanges();
        return { component: fixture.componentInstance, ...fake };
    }

    function find(testId: string): HTMLElement | null {
        return (
            fixture?.nativeElement.querySelector(
                `[data-test-id="${testId}"]`
            ) ?? null
        );
    }

    function refresh(): void {
        TestBed.tick();
        fixture?.detectChanges();
    }

    function markSeasonOne(): void {
        localStorage.setItem(
            INTRO_MEMORY_STORAGE_KEY,
            JSON.stringify({ [SEASON_1]: [10, 70, 1] })
        );
    }

    beforeEach(() => localStorage.removeItem(INTRO_MEMORY_STORAGE_KEY));

    afterEach(() => {
        fixture?.destroy();
        fixture = undefined;
        surface?.remove();
        jest.useRealTimers();
    });

    it('offers to skip the marked opening, and leaves after it', async () => {
        markSeasonOne();
        const { state, commands } = await render(EPISODE, false);
        state.update((s) => ({ ...s, status: 'playing' }));
        refresh();

        const button = find('player-intro-skip');
        expect(button?.textContent).toContain('EMBEDDED_MPV.PLAYER.SKIP_INTRO');
        button?.click();
        expect(commands.seekTo).toHaveBeenCalledWith(70);

        state.update((s) => ({ ...s, positionSeconds: 70 }));
        refresh();
        expect(find('player-intro-skip')).toBeNull();
    });

    it('skips it by itself, then offers to watch it again for 8 s', async () => {
        jest.useFakeTimers();
        markSeasonOne();
        const { state, commands } = await render(EPISODE, true);
        state.update((s) => ({ ...s, status: 'playing' }));
        refresh();
        expect(commands.seekTo).toHaveBeenCalledWith(70);

        state.update((s) => ({ ...s, positionSeconds: 70 }));
        refresh();
        const rewatch = find('player-intro-rewatch');
        expect(rewatch?.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.REWATCH_INTRO'
        );
        rewatch?.click();
        expect(commands.seekTo).toHaveBeenLastCalledWith(10);
        refresh();
        expect(find('player-intro-rewatch')).toBeNull();
    });

    // Seen by the e2e on its 30 s clip: the card covered the button.
    it('stands above the « Up next » card when a short episode shows both', async () => {
        markSeasonOne();
        const { controller, state } = await render(EPISODE, false);
        (
            controller.capabilities as WritableSignal<PlayerControlsCapabilities>
        ).update((c) => ({ ...c, seriesNavigation: true }));
        fixture?.componentRef.setInput('upNext', {
            label: 'S01E03',
            title: 'Next one',
            thumbnailUrl: null,
            progressPercent: null,
            showCountdown: false,
        });
        state.update((s) => ({
            ...s,
            status: 'playing',
            durationSeconds: 100,
            positionSeconds: 30,
        }));
        refresh();
        const button = () =>
            fixture?.nativeElement.querySelector('app-player-intro-skip');
        expect(find('player-intro-skip')).not.toBeNull();
        expect(find('player-controls-up-next')).toBeNull();
        expect(button()?.classList).not.toContain(
            'player-intro-skip--above-card'
        );

        // 35 s left: the card's 40 s lead is reached, the opening still runs.
        state.update((s) => ({ ...s, positionSeconds: 65 }));
        refresh();
        expect(find('player-controls-up-next')).not.toBeNull();
        expect(button()?.classList).toContain('player-intro-skip--above-card');
    });

    it('marks the season from the settings panel, then forgets it', async () => {
        const { component, state } = await render(EPISODE, true);
        component.settings.open();
        refresh();

        expect(find('player-intro-note')?.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.INTRO_HINT'
        );
        expect(find('player-intro-skip')).toBeNull();
        find('player-intro-mark-start')?.click();
        refresh();
        expect(find('player-intro-note')?.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.INTRO_STARTED'
        );

        state.update((s) => ({ ...s, positionSeconds: 85 }));
        refresh();
        find('player-intro-mark-end')?.click();
        refresh();

        const stored = JSON.parse(
            localStorage.getItem(INTRO_MEMORY_STORAGE_KEY) ?? '{}'
        );
        expect(stored[SEASON_1]?.slice(0, 2)).toEqual([20, 85]);
        expect(find('player-intro-note')?.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.INTRO_SAVED'
        );

        find('player-intro-forget')?.click();
        refresh();
        expect(
            JSON.parse(localStorage.getItem(INTRO_MEMORY_STORAGE_KEY) ?? '{}')[
                SEASON_1
            ]
        ).toBeUndefined();
        expect(find('player-intro-note')?.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.INTRO_FORGOTTEN'
        );
    });

    it('has neither button nor menu for a film', async () => {
        const { component, state, commands } = await render(FILM, true);
        state.update((s) => ({ ...s, status: 'playing' }));
        component.settings.open();
        refresh();

        expect(find('player-controls-settings-panel')).not.toBeNull();
        expect(find('player-settings-intro')).toBeNull();
        expect(find('player-intro-skip')).toBeNull();
        expect(commands.seekTo).not.toHaveBeenCalled();
    });
});
