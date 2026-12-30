import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { ControlsChannelButtons } from './controls-channel-buttons';
import {
    PLAYER_CHANNEL_RECALL,
    type PlayerChannelRecallHost,
} from './player-channel-recall';
import {
    PLAYER_CHANNEL_ZAP,
    type PlayerChannelZapDirection,
    type PlayerChannelZapHost,
    type PlayerChannelZapTarget,
} from './player-channel-zap';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import { PlayerControlsComponent } from './player-controls.component';
import { playerRemoteIn } from './player-remote';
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
    readonly setPositionState = jest.fn();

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

    press(action: MediaSessionAction, seekTime?: number): void {
        this.handlers.get(action)?.({ action, seekTime });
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
        togglePictureInPicture: jest.fn(),
    } as jest.Mocked<PlayerControlsCommands>;
    const controller: PlayerController = {
        capabilities,
        state,
        commands,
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

    // The mobile app, 3.35: a phone has no media key.
    describe('the two channel buttons of a phone', () => {
        const matchMedia = window.matchMedia;
        const button = (name: string) =>
            (
                fixture.nativeElement as HTMLElement
            ).querySelector<HTMLButtonElement>(
                `[data-test-id="player-controls-channel-${name}"]`
            );
        const onPhone = (phone: boolean) => {
            window.matchMedia = ((query: string) => ({
                matches: phone,
                media: query,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            })) as unknown as typeof window.matchMedia;
        };

        afterEach(() => {
            window.matchMedia = matchMedia;
        });

        it('zap along Direct’s list, each side of Play', async () => {
            onPhone(true);
            const zapChannel = jest.fn(() => true);
            await render({ isLive: true }, { zap: { zapChannel } });

            button('after')?.click();
            button('before')?.click();

            expect(zapChannel.mock.calls).toEqual([['next'], ['previous']]);
            fixture.detectChanges();
            expect(button('after')?.disabled).toBe(false);
            const row = [
                ...(button('before')?.parentElement?.querySelectorAll(
                    'button'
                ) ?? []),
            ].map((one) => one.getAttribute('data-test-id'));
            expect(row[0]).toBe('player-controls-channel-before');
            expect(row).toContain('player-controls-play');
            expect(row[row.length - 1]).toBe('player-controls-channel-after');
        });

        // Idea 180 (« Sur une chaîne, le même geste change de chaîne »).
        it('a finger that slides over the picture changes channel too, once, as it lifts', async () => {
            onPhone(true);
            const zapChannel = jest.fn(() => true);
            const zapTarget = jest.fn<
                PlayerChannelZapTarget | null,
                [PlayerChannelZapDirection]
            >();
            const zapAims = jest.fn();
            await render(
                { isLive: true, canSeek: true, durationSeconds: 60 },
                { zap: { zapChannel, zapTarget, zapAims } }
            );
            surface.getBoundingClientRect = () =>
                ({ left: 0, width: 300 }) as DOMRect;
            const feedback = fixture.componentInstance.feedback;
            const finger = (type: string, x: number) => {
                const event = new MouseEvent(type, {
                    bubbles: true,
                    clientX: x,
                });
                Object.defineProperties(event, {
                    pointerType: { value: 'touch' },
                    pointerId: { value: 1 },
                    isPrimary: { value: true },
                });
                surface.dispatchEvent(event);
            };

            const said = () => {
                fixture.detectChanges();
                const bubble = (
                    fixture.nativeElement as HTMLElement
                ).querySelector('.player-controls__feedback');
                return [
                    bubble?.querySelector('span')?.textContent,
                    bubble?.querySelector('small')?.textContent,
                    [...(bubble?.classList ?? [])]
                        .map((name) => name.split('--')[1])
                        .filter(Boolean)
                        .join(),
                ];
            };

            // To the left, the next page of the list; then to the right. The
            // channel's name and what is on there (4.25, C720 A), its name
            // alone, or the words of a page that names none.
            const words = 'EMBEDDED_MPV.PLAYER.CHANNEL_';
            const targets: [
                PlayerChannelZapDirection,
                PlayerChannelZapTarget | null,
            ][] = [
                ['next', { name: 'France 2', programme: 'Journal de 20 h' }],
                ['previous', { name: 'TF1', programme: null }],
                ['next', null],
                ['previous', null],
            ];
            for (const [direction, target] of targets) {
                const next = direction === 'next';
                const x = next ? 105 : 195;
                const label =
                    target?.name ?? `${words}${next ? 'AFTER' : 'BEFORE'}`;
                zapChannel.mockClear();
                zapAims.mockClear();
                zapTarget.mockReset().mockReturnValue(target);
                finger('pointerdown', 150);
                finger('pointermove', x);
                expect(feedback.current()).toMatchObject({
                    icon: next ? 'skip_next' : 'skip_previous',
                    label,
                    held: true,
                });
                expect(said()).toEqual([
                    label,
                    target?.programme ?? undefined,
                    target ? 'channel' : '',
                ]);
                expect(zapTarget.mock.calls).toEqual([[direction]]);
                expect(zapChannel).not.toHaveBeenCalled();
                finger('pointerup', x);
                expect(zapChannel.mock.calls).toEqual([[direction]]);
                expect(feedback.current()?.held).toBe(false);
                // It stays the same as it fades.
                expect(said()[2]).toBe(target ? 'channel' : '');
                // Its end is the change itself, never told before it.
                expect(zapAims.mock.calls).toEqual([[true]]);
            }

            // Too short, or brought back: the channel stays.
            zapAims.mockClear();
            zapChannel.mockClear();
            for (const way of [[110], [105, 140]]) {
                finger('pointerdown', 150);
                for (const x of way) finger('pointermove', x);
                expect(feedback.current()?.held).not.toBe(true);
                finger('pointerup', way[way.length - 1]);
            }
            expect(zapChannel).not.toHaveBeenCalled();
            expect(zapAims.mock.calls).toEqual([
                [true],
                [false],
                [true],
                [false],
            ]);
            expect(fake.commands.seekTo).not.toHaveBeenCalled();
        });

        it('grey out when the list holds no other channel, until one plays', async () => {
            onPhone(true);
            await render(
                { isLive: true },
                { zap: { zapChannel: () => false } }
            );

            button('after')?.click();
            fixture.detectChanges();
            expect(button('after')?.disabled).toBe(true);
            expect(button('before')?.disabled).toBe(true);

            fixture.componentRef.setInput('mediaTitle', { primary: 'TF1' });
            fixture.detectChanges();
            expect(button('after')?.disabled).toBe(false);
        });

        it('can be tried again once the controls were hidden', () => {
            onPhone(true);
            const visible = signal(true);
            const buttons = new ControlsChannelButtons({
                channelZap: { zapChannel: () => false },
                state: signal({ ...createEmptyControlsState(), isLive: true }),
                mediaTitle: signal({ primary: 'TF1' }),
                controlsAreVisible: visible,
                reveal: jest.fn(),
            });

            buttons.zap('next');
            expect(buttons.alone()).toBe(true);
            visible.set(false);
            expect(buttons.alone()).toBe(false);
        });

        it('stay away from the PC, from a film and from a host without a list', async () => {
            const zap = { zapChannel: () => true };
            onPhone(false);
            await render({ isLive: true }, { zap });
            expect(button('after')).toBeNull();

            fixture.destroy();
            TestBed.resetTestingModule();
            onPhone(true);
            await render({ isLive: false, canSeek: true }, { zap });
            expect(button('after')).toBeNull();

            fixture.destroy();
            TestBed.resetTestingModule();
            await render({ isLive: true });
            expect(button('after')).toBeNull();
        });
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

    // Idea 2: the little window over Windows drives the player by it.
    it('lends its commands to the little window while it lives', async () => {
        const zapChannel = jest.fn(() => true);
        await render(
            { isLive: false, canSeek: true, canNextEpisode: true },
            { zap: { zapChannel, canZap: () => true } }
        );
        const page = fixture.nativeElement.parentElement as HTMLElement;
        const remote = playerRemoteIn(page);

        expect(remote?.canSeek()).toBe(true);
        remote?.seekBy(-10);
        expect(fake.commands.seekBy.mock.calls).toEqual([[-10]]);
        expect(remote?.next()).toBe('episode');
        // No subtitle in this title: no button for them.
        expect(remote?.subtitles()).toBeNull();
        fake.state.update((state) => ({ ...state, canNextEpisode: false }));
        expect(remote?.next()).toBe('channel');
        remote?.playNext();
        expect(zapChannel.mock.calls).toEqual([['next']]);

        // Another player's page has none of it, nor this one once closed.
        expect(playerRemoteIn(surface)).toBeNull();
        fixture.destroy();
        expect(playerRemoteIn(page)).toBeNull();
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

    // APK-MOBILE.md, 3.11: Android's card (`MediaButtons.java`).
    describe('in the phone app', () => {
        const page = globalThis as {
            AuroraPhone?: unknown;
            ResizeObserver?: unknown;
        };
        const originalResizeObserver = page.ResizeObserver;
        const film = {
            isLive: false,
            canSeek: true,
            positionSeconds: 60,
            durationSeconds: 3000,
            playbackSpeed: 1.5,
        };

        beforeEach(() => {
            page.AuroraPhone = { tell: jest.fn() };
            page.ResizeObserver = class {
                observe = jest.fn();
                unobserve = jest.fn();
                disconnect = jest.fn();
            };
        });

        afterEach(() => {
            delete page.AuroraPhone;
            page.ResizeObserver = originalResizeObserver;
        });

        it('says where the film is, and moves it', async () => {
            await render(film);
            expect(session.setPositionState).toHaveBeenLastCalledWith({
                position: 60,
                duration: 3000,
                playbackRate: 1.5,
            });

            fake.state.update((state) => ({ ...state, positionSeconds: 61 }));
            fixture.detectChanges();
            expect(session.setPositionState).toHaveBeenLastCalledWith(
                expect.objectContaining({ position: 61 })
            );
            session.press('seekto', 900);
            expect(fake.commands.seekTo.mock.calls).toEqual([[900]]);

            // The next one is a channel: no place, and none to go to.
            fake.state.update((state) => ({
                ...state,
                isLive: true,
                canSeek: false,
                durationSeconds: null,
            }));
            fixture.detectChanges();
            expect(session.setPositionState).toHaveBeenLastCalledWith(
                undefined
            );
            expect(session.handlers.has('seekto')).toBe(false);
        });

        it('leaves a film where it is when its server allows no jump', async () => {
            await render({ ...film, jumpsBlocked: true });

            session.press('seekto', 900);

            expect(fake.commands.seekTo).not.toHaveBeenCalled();
        });

        it('leaves nothing behind when the player closes', async () => {
            await render(film);
            expect(session.handlers.has('seekto')).toBe(true);

            fixture.destroy();

            expect(session.handlers.size).toBe(0);
            expect(session.setPositionState).toHaveBeenLastCalledWith();
        });
    });

    it('says no place on the PC, whose keys have no use for it', async () => {
        await render({ isLive: false, canSeek: true, durationSeconds: 3000 });

        expect(session.setPositionState).not.toHaveBeenCalled();
        expect(session.handlers.has('seekto')).toBe(false);
    });
});
