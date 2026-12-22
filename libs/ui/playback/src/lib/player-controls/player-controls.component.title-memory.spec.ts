import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    PLAYER_TITLE_SOURCE,
    TITLE_MEMORY_STORAGE_KEY,
} from './controls-title-memory';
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

// Idea 35 (CHOISIES.md:165-168): what the settings menu chooses for a title
// comes back the next time it plays — the player view names the title.
const FILM = '4:vod|2:p1|2:42|0:|0:|0:';

function createFakeController() {
    const capabilities: WritableSignal<PlayerControlsCapabilities> = signal({
        ...DEFAULT_PLAYER_CAPABILITIES,
        seek: true,
        audioTracks: true,
        playbackSpeed: true,
    });
    const state: WritableSignal<PlayerControlsState> = signal({
        ...createEmptyControlsState(),
        status: 'playing',
        audioTracks: [
            { id: 0, label: 'Français', selected: true },
            { id: 1, label: 'English', selected: false },
        ],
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

describe('PlayerControlsComponent — the memory per title (idea 35)', () => {
    let fixture: ComponentFixture<PlayerControlsComponent> | undefined;
    let surface: HTMLElement;

    async function render(title: string | null) {
        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
            providers: title
                ? [
                      {
                          provide: PLAYER_TITLE_SOURCE,
                          useValue: { playbackSessionKey: signal(title) },
                      },
                  ]
                : [],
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

    function memory(): Record<string, Record<string, unknown>> {
        return JSON.parse(
            localStorage.getItem(TITLE_MEMORY_STORAGE_KEY) ?? '{}'
        );
    }

    beforeEach(() => localStorage.removeItem(TITLE_MEMORY_STORAGE_KEY));

    afterEach(() => {
        fixture?.destroy();
        fixture = undefined;
        surface?.remove();
    });

    it('plays the title again with the speed and track its menu chose', async () => {
        const first = await render(FILM);
        first.component.menuSelection.speed(1.5);
        first.component.menuSelection.audioTrack(1);
        expect(first.commands.setPlaybackSpeed).toHaveBeenCalledWith(1.5);
        expect(first.commands.setAudioTrack).toHaveBeenCalledWith(1);
        expect(memory()[FILM]).toMatchObject({ speed: 1.5, audio: 'English' });
        fixture?.destroy();

        const again = await render(FILM);

        expect(again.commands.setPlaybackSpeed).toHaveBeenCalledTimes(1);
        expect(again.commands.setPlaybackSpeed).toHaveBeenCalledWith(1.5);
        expect(again.commands.setAudioTrack).toHaveBeenCalledWith(1);
    });

    it('remembers nothing where no player view names the title', async () => {
        const { component, commands } = await render(null);

        component.menuSelection.speed(2);

        expect(commands.setPlaybackSpeed).toHaveBeenCalledWith(2);
        expect(localStorage.getItem(TITLE_MEMORY_STORAGE_KEY)).toBeNull();
    });
});
