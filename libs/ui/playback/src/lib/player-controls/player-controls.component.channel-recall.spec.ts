import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { FullscreenPanelOpener } from '../fullscreen-channel-panel/fullscreen-panel-opener';
import {
    PLAYER_CHANNEL_RECALL,
    type PlayerChannelRecallHost,
} from './player-channel-recall';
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

// Idea 34 (CHOISIES.md:161-164): the old player's corner button
// (`PlayerHost.tsx:3265-3272`, « Chaîne précédente (⌫) »), shown on live
// playback once there is a channel to go back to — here with its name.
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
    return { controller, capabilities, state };
}

describe('PlayerControlsComponent — the previous channel (idea 34)', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let fake: ReturnType<typeof createFakeController>;
    let surface: HTMLElement;
    const previousName = signal<string | null>('TF1 HD');
    const previousId = signal<number | null>(101);
    const goBack = jest.fn();
    const host: PlayerChannelRecallHost = { previousName, previousId, goBack };

    const query = (testId: string): HTMLElement | null =>
        fixture.nativeElement.querySelector(`[data-test-id="${testId}"]`);
    const recallButton = () => query('player-controls-previous-channel');
    const listButton = () => query('player-controls-open-list');
    const corner = (): HTMLElement | null =>
        fixture.nativeElement.querySelector('.player-controls__corner');

    async function render(options: { provided?: boolean } = {}): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
            providers: [
                FullscreenPanelOpener,
                ...(options.provided === false
                    ? []
                    : [{ provide: PLAYER_CHANNEL_RECALL, useValue: host }]),
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            EMBEDDED_MPV: {
                PLAYER: {
                    PREVIOUS_CHANNEL: 'Chaîne précédente : {{name}} (⌫)',
                    CHANNEL_LIST: 'Liste des chaînes',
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

    beforeEach(() => {
        localStorage.removeItem('volume');
        previousName.set('TF1 HD');
        goBack.mockClear();
    });

    afterEach(() => {
        fixture?.destroy();
        surface?.remove();
    });

    it('names the channel it goes back to, and goes back on a click', async () => {
        await render();

        const button = recallButton();
        expect(button).not.toBeNull();
        expect(button?.getAttribute('aria-label')).toBe(
            'Chaîne précédente : TF1 HD (⌫)'
        );
        // Alone in the corner: the title keeps clear of one button.
        expect(corner()?.children).toHaveLength(1);
        expect(corner()?.firstElementChild).toBe(button);
        expect(
            corner()?.classList.contains('player-controls__corner--wide')
        ).toBe(false);

        // What Direct reads as the button goes down (`askListAhead`).
        expect(button?.dataset['liveChannel']).toBe('101');

        button?.click();
        expect(goBack).toHaveBeenCalledTimes(1);

        previousName.set('France 2');
        fixture.detectChanges();
        expect(recallButton()?.getAttribute('aria-label')).toBe(
            'Chaîne précédente : France 2 (⌫)'
        );
    });

    it('shows nothing while there is no channel to go back to', async () => {
        await render();
        previousName.set(null);
        fixture.detectChanges();

        expect(recallButton()).toBeNull();
        expect(corner()).toBeNull();
    });

    // 4.57: on a phone, `FullscreenChannelPanelComponent` offers its list.
    it('opens the side list that offers itself, first in the corner and counted', async () => {
        await render();
        expect(listButton()).toBeNull();

        const { offer } = TestBed.inject(FullscreenPanelOpener);
        const open = jest.fn();
        offer.set({ labelKey: 'EMBEDDED_MPV.PLAYER.CHANNEL_LIST', open });
        fixture.detectChanges();
        expect(corner()?.children).toHaveLength(2);
        expect(corner()?.firstElementChild).toBe(listButton());
        expect(listButton()?.getAttribute('aria-label')).toBe(
            'Liste des chaînes'
        );
        // Counted: the title stops before both.
        expect(
            corner()?.classList.contains('player-controls__corner--wide')
        ).toBe(true);

        listButton()?.click();
        expect(open).toHaveBeenCalledTimes(1);
        expect(goBack).not.toHaveBeenCalled();

        // An episode: alone in the corner, and gone with its offer.
        fake.state.set({ ...fake.state(), isLive: false });
        fixture.detectChanges();
        expect(corner()?.children).toHaveLength(1);
        offer.set(null);
        fixture.detectChanges();
        expect(corner()).toBeNull();
    });

    it('shows nothing on a film or an episode', async () => {
        await render();
        fake.state.set({ ...fake.state(), isLive: false });
        fixture.detectChanges();

        expect(recallButton()).toBeNull();
    });

    it('shows nothing when the host keeps no channels', async () => {
        await render({ provided: false });

        expect(recallButton()).toBeNull();
        expect(corner()).toBeNull();
    });

    it('brings the corner and its scrim, and takes them with it', async () => {
        await render();

        expect(recallButton()).not.toBeNull();
        expect(query('player-controls-top-scrim')).not.toBeNull();

        previousName.set(null);
        fixture.detectChanges();
        expect(corner()).toBeNull();
        expect(query('player-controls-top-scrim')).toBeNull();
    });

    // 3R-ENLEVER-INFOS-DU-FLUX-F4: the info button was in every corner, so its
    // scrim was always there. The phone's top row (‹, the title, the lock),
    // drawn by the host, still needs one when the corner is empty.
    it('leaves the phone a scrim for its top row, shown with the controls', async () => {
        await render();
        const phoneRow = (): HTMLElement | null =>
            fixture.nativeElement.querySelector(
                '.player-controls__top-scrim--phone-row'
            );
        const scrims = () =>
            fixture.nativeElement.querySelectorAll(
                '.player-controls__top-scrim'
            );
        const visible = 'player-controls__top-scrim--visible';
        expect(phoneRow()).toBeNull();
        expect(scrims()).toHaveLength(1);

        previousName.set(null);
        fixture.detectChanges();
        // One scrim, never two: they would darken the picture twice.
        expect(scrims()).toHaveLength(1);
        expect(phoneRow()?.classList.contains(visible)).toBe(true);

        fixture.componentInstance['visibility'].hide();
        fixture.detectChanges();
        expect(phoneRow()?.classList.contains(visible)).toBe(false);
    });
});
