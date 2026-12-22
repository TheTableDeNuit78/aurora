import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PLAYER_CHANNEL_RECALL } from './player-channel-recall';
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
    PLAYER_START_OVER,
    type PlayerStartOverHost,
} from './player-start-over';

// Idea 17 (CHOISIES.md:80-83, C105): « Revoir depuis le début » — the
// programme on air, replayed from its start out of the channel's archive; the
// old Aurora left it unfinished (D628). In the corner, beside « Chaîne
// précédente » (idea 34); while the replay plays, the broadcast back.
function createFakeController(streamStats: boolean) {
    const capabilities: WritableSignal<PlayerControlsCapabilities> = signal({
        ...DEFAULT_PLAYER_CAPABILITIES,
        streamStats,
    });
    const state: WritableSignal<PlayerControlsState> = signal({
        ...createEmptyControlsState(),
        status: 'playing',
        isLive: true,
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
    const controller: PlayerController = {
        capabilities,
        state,
        commands,
        streamStats: { sample: () => null },
    };
    return { controller, state };
}

describe('PlayerControlsComponent — « Revoir depuis le début » (idea 17)', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let fake: ReturnType<typeof createFakeController>;
    let surface: HTMLElement;
    const programTitle = signal<string | null>('Le 20h');
    const replaying = signal(false);
    const startOver = jest.fn();
    const backToLive = jest.fn();
    const host: PlayerStartOverHost = {
        programTitle,
        startOver,
        replaying,
        backToLive,
    };

    const query = (testId: string): HTMLElement | null =>
        fixture.nativeElement.querySelector(`[data-test-id="${testId}"]`);
    const startOverButton = () => query('player-controls-start-over');
    const liveButton = () => query('player-controls-start-over-live');
    const corner = (): HTMLElement | null =>
        fixture.nativeElement.querySelector('.player-controls__corner');
    const cornerIs = (modifier: string) =>
        corner()?.classList.contains(`player-controls__corner--${modifier}`);

    async function render(
        options: {
            streamStats?: boolean;
            provided?: boolean;
            recall?: boolean;
        } = {}
    ): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
            providers: [
                ...(options.provided === false
                    ? []
                    : [{ provide: PLAYER_START_OVER, useValue: host }]),
                ...(options.recall
                    ? [
                          {
                              provide: PLAYER_CHANNEL_RECALL,
                              useValue: {
                                  previousName: signal('TF1 HD'),
                                  goBack: jest.fn(),
                              },
                          },
                      ]
                    : []),
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            EMBEDDED_MPV: {
                PLAYER: {
                    START_OVER: 'Revoir depuis le début : {{title}}',
                    BACK_TO_LIVE: 'Revenir au direct',
                    PREVIOUS_CHANNEL: 'Chaîne précédente : {{name}} (⌫)',
                },
            },
        });
        translate.use('fr');

        surface = document.createElement('div');
        document.body.appendChild(surface);
        fake = createFakeController(options.streamStats ?? true);
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.componentRef.setInput('playerSurface', surface);
        fixture.detectChanges();
    }

    const playArchive = () => {
        fake.state.set({ ...fake.state(), isLive: false });
        fixture.detectChanges();
    };

    beforeEach(() => {
        localStorage.removeItem('volume');
        programTitle.set('Le 20h');
        replaying.set(false);
        startOver.mockClear();
        backToLive.mockClear();
    });

    afterEach(() => {
        fixture?.destroy();
        surface?.remove();
    });

    it('names the programme on air and replays it from its start on a click', async () => {
        await render();

        const button = startOverButton();
        expect(button).not.toBeNull();
        expect(button?.getAttribute('aria-label')).toBe(
            'Revoir depuis le début : Le 20h'
        );
        expect(button?.querySelector('mat-icon')?.getAttribute('svgIcon')).toBe(
            'replay'
        );
        // Before the stream info, in the same corner.
        expect(corner()?.firstElementChild).toBe(button);
        expect(cornerIs('wide')).toBe(true);
        expect(cornerIs('wider')).toBe(false);

        button?.click();
        expect(startOver).toHaveBeenCalledTimes(1);

        programTitle.set('Météo');
        fixture.detectChanges();
        expect(startOverButton()?.getAttribute('aria-label')).toBe(
            'Revoir depuis le début : Météo'
        );
    });

    it('shows nothing while the archive does not hold the programme on air', async () => {
        await render();
        programTitle.set(null);
        fixture.detectChanges();

        expect(startOverButton()).toBeNull();
        expect(liveButton()).toBeNull();
        expect(query('player-controls-stream-info-button')).not.toBeNull();
        expect(cornerIs('wide')).toBe(false);
    });

    it('offers the broadcast back while the replay plays, and nothing on a film', async () => {
        await render();
        playArchive();
        expect(startOverButton()).toBeNull();
        expect(liveButton()).toBeNull();

        replaying.set(true);
        fixture.detectChanges();
        const button = liveButton();
        expect(button?.getAttribute('aria-label')).toBe('Revenir au direct');
        expect(button?.querySelector('mat-icon')?.getAttribute('svgIcon')).toBe(
            'live_tv'
        );
        expect(startOverButton()).toBeNull();

        button?.click();
        expect(backToLive).toHaveBeenCalledTimes(1);
        expect(startOver).not.toHaveBeenCalled();
    });

    it('shows nothing when the host has no archive to offer', async () => {
        await render({ provided: false });

        expect(startOverButton()).toBeNull();
        expect(liveButton()).toBeNull();
        expect(query('player-controls-stream-info-button')).not.toBeNull();
    });

    it('sits between the previous channel and the stream info, and the title keeps clear of three buttons', async () => {
        await render({ recall: true });

        const buttons = Array.from(
            corner()?.querySelectorAll(
                ':scope > button, :scope > div > button'
            ) ?? []
        ).map((button) => button.getAttribute('data-test-id'));
        expect(buttons).toEqual([
            'player-controls-previous-channel',
            'player-controls-start-over',
            'player-controls-stream-info-button',
        ]);
        expect(cornerIs('wide')).toBe(true);
        expect(cornerIs('wider')).toBe(true);
    });

    it('keeps its corner and scrim on an engine without stream info', async () => {
        await render({ streamStats: false });

        expect(startOverButton()).not.toBeNull();
        expect(query('player-controls-top-scrim')).not.toBeNull();

        programTitle.set(null);
        fixture.detectChanges();
        expect(corner()).toBeNull();
        expect(query('player-controls-top-scrim')).toBeNull();
    });
});
