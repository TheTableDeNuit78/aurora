import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    PLAYER_CHANNEL_RECALL,
    type PlayerChannelRecallHost,
} from './player-channel-recall';
import {
    PLAYER_CHANNEL_ZAP,
    type PlayerChannelZapHost,
} from './player-channel-zap';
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

// Idea 38 (CHOISIES.md:177-180): the keyboard's media keys reach the player
// through the page's media session — the four engines drawn in the page share
// these controls.
class FakeMediaSession {
    readonly handlers = new Map<string, MediaSessionActionHandler>();
    metadata: unknown = null;

    setActionHandler(
        action: MediaSessionAction,
        handler: MediaSessionActionHandler | null
    ): void {
        if (handler) {
            this.handlers.set(action, handler);
        } else {
            this.handlers.delete(action);
        }
    }

    press(action: MediaSessionAction): void {
        this.handlers.get(action)?.({ action } as MediaSessionActionDetails);
    }
}

function createFakeController(initial: Partial<PlayerControlsState>) {
    const capabilities: WritableSignal<PlayerControlsCapabilities> = signal({
        ...DEFAULT_PLAYER_CAPABILITIES,
        seek: true,
    });
    const state: WritableSignal<PlayerControlsState> = signal({
        ...createEmptyControlsState(),
        status: 'playing',
        ...initial,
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
    return { controller, state, commands };
}

describe('PlayerControlsComponent — the keyboard media keys (idea 38)', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let fake: ReturnType<typeof createFakeController>;
    let surface: HTMLElement;
    let session: FakeMediaSession;
    const goBack = jest.fn();
    const recall: PlayerChannelRecallHost = {
        previousName: signal<string | null>('TF1 HD'),
        goBack,
    };

    async function render(
        initial: Partial<PlayerControlsState>,
        options: { showControls?: boolean; zap?: PlayerChannelZapHost } = {}
    ): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
            providers: [
                { provide: PLAYER_CHANNEL_RECALL, useValue: recall },
                ...(options.zap
                    ? [{ provide: PLAYER_CHANNEL_ZAP, useValue: options.zap }]
                    : []),
            ],
        }).compileComponents();
        surface = document.createElement('div');
        document.body.appendChild(surface);
        fake = createFakeController(initial);
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.componentRef.setInput('playerSurface', surface);
        if (options.showControls === false) {
            fixture.componentRef.setInput('showControls', false);
        }
        fixture.detectChanges();
    }

    beforeEach(() => {
        localStorage.removeItem('volume');
        goBack.mockClear();
        session = new FakeMediaSession();
        Object.defineProperty(navigator, 'mediaSession', {
            configurable: true,
            value: session,
        });
    });

    afterEach(() => {
        fixture?.destroy();
        surface?.remove();
        delete (navigator as { mediaSession?: unknown }).mediaSession;
    });

    it('pauses a live channel and goes back to the channel before', async () => {
        await render({ isLive: true });

        session.press('pause');
        session.press('previoustrack');
        session.press('nexttrack');

        expect(fake.commands.togglePlay).toHaveBeenCalledTimes(1);
        expect(goBack).toHaveBeenCalledTimes(2);
    });

    // C151 (Hugo, 27 Nov 2026 at 02:12 and 02:21): live, in Direct's list.
    it('zaps along the live host’s list, before the channel last watched', async () => {
        const zapChannel = jest.fn(() => true);
        await render({ isLive: true }, { zap: { zapChannel } });

        session.press('nexttrack');
        session.press('previoustrack');

        expect(zapChannel.mock.calls).toEqual([['next'], ['previous']]);
        expect(goBack).not.toHaveBeenCalled();
    });

    it('goes back to the channel before when the list tunes nothing', async () => {
        const zapChannel = jest.fn(() => false);
        await render({ isLive: true }, { zap: { zapChannel } });

        session.press('nexttrack');
        session.press('previoustrack');

        expect(zapChannel).toHaveBeenCalledTimes(2);
        expect(goBack).toHaveBeenCalledTimes(2);
    });

    it('plays the next episode on « suivant »', async () => {
        await render({ isLive: false, canNextEpisode: true });
        const next = jest.fn();
        fixture.componentInstance.nextEpisodeRequested.subscribe(next);

        session.press('nexttrack');

        expect(next).toHaveBeenCalledTimes(1);
    });

    it('jumps 15 s in a film with no next episode', async () => {
        await render({ isLive: false, canSeek: true });

        session.press('nexttrack');
        session.press('previoustrack');

        expect(fake.commands.seekBy.mock.calls).toEqual([[15], [-15]]);
    });

    it('gives the keys back when the player closes', async () => {
        await render({ isLive: true });
        expect(session.handlers.size).toBe(4);

        fixture.destroy();

        expect(session.handlers.size).toBe(0);
    });

    it('takes no key while its controls are hidden by the host', async () => {
        await render({ isLive: true }, { showControls: false });

        expect(session.handlers.size).toBe(0);
    });
});
