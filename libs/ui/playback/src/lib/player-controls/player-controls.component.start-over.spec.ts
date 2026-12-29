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
function createFakeController() {
    const capabilities: WritableSignal<PlayerControlsCapabilities> = signal({
        ...DEFAULT_PLAYER_CAPABILITIES,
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
        togglePictureInPicture: jest.fn(),
    } as jest.Mocked<PlayerControlsCommands>;
    const controller: PlayerController = {
        capabilities,
        state,
        commands,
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
    const startOverAhead = jest.fn();
    const backToLive = jest.fn();
    const host: PlayerStartOverHost = {
        programTitle,
        startOver,
        startOverAhead,
        replaying,
        backToLive,
    };

    const query = (testId: string): HTMLElement | null =>
        fixture.nativeElement.querySelector(`[data-test-id="${testId}"]`);
    const startOverButton = () => query('player-controls-start-over');
    const liveButton = () => query('player-controls-start-over-live');
    const corner = (): HTMLElement | null =>
        fixture.nativeElement.querySelector('.player-controls__corner');
    const cornerIsWide = () =>
        corner()?.classList.contains('player-controls__corner--wide');

    async function render(
        options: {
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
        fake = createFakeController();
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
        startOverAhead.mockClear();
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
        // Alone in the corner: the title keeps clear of one button.
        expect(corner()?.children).toHaveLength(1);
        expect(corner()?.firstElementChild).toBe(button);
        expect(cornerIsWide()).toBe(false);

        // Told as the button goes down on it (5-EMISSION-PASSEE-DEMARRE-F5).
        const press = new MouseEvent('pointerdown', { bubbles: true });
        button?.dispatchEvent(press);
        expect(startOverAhead.mock.calls).toEqual([[press]]);
        expect(startOver).not.toHaveBeenCalled();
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
        expect(corner()).toBeNull();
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
        // Direct asks for the channel as the button goes down on it.
        expect(button?.matches('[data-return-to-live]')).toBe(true);

        button?.click();
        expect(backToLive).toHaveBeenCalledTimes(1);
        expect(startOver).not.toHaveBeenCalled();
    });

    it('shows nothing when the host has no archive to offer', async () => {
        await render({ provided: false });

        expect(startOverButton()).toBeNull();
        expect(liveButton()).toBeNull();
        expect(corner()).toBeNull();
    });

    it('sits after the previous channel, and the title keeps clear of two buttons', async () => {
        await render({ recall: true });

        const buttons = Array.from(
            corner()?.querySelectorAll('button') ?? []
        ).map((button) => button.getAttribute('data-test-id'));
        expect(buttons).toEqual([
            'player-controls-previous-channel',
            'player-controls-start-over',
        ]);
        expect(cornerIsWide()).toBe(true);
    });

    it('brings the corner and its scrim, and takes them with it', async () => {
        await render();

        expect(startOverButton()).not.toBeNull();
        expect(query('player-controls-top-scrim')).not.toBeNull();

        programTitle.set(null);
        fixture.detectChanges();
        expect(corner()).toBeNull();
        expect(query('player-controls-top-scrim')).toBeNull();
    });
});
