import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    HELP_SAME_MOVE_MS,
    HELP_SETTLED_MS,
    PLAYER_HELP_SUBTITLES,
} from './controls-help-subtitles';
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
    PlayerTrack,
} from './player-controls.model';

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
        togglePictureInPicture: jest.fn(),
    } as jest.Mocked<PlayerControlsCommands>;
    const controller: PlayerController = { capabilities, state, commands };
    return { controller, capabilities, state, commands };
}

let fixture: ComponentFixture<PlayerControlsComponent> | undefined;
let surface: HTMLElement;

async function render(
    title: string | null,
    fake = createFakeController(),
    providers: unknown[] = []
) {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
        imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        providers: [
            ...(title
                ? [
                      {
                          provide: PLAYER_TITLE_SOURCE,
                          useValue: { playbackSessionKey: signal(title) },
                      },
                  ]
                : []),
            ...providers,
        ],
    }).compileComponents();
    surface = document.createElement('div');
    document.body.appendChild(surface);
    fixture = TestBed.createComponent(PlayerControlsComponent);
    fixture.componentRef.setInput('controller', fake.controller);
    fixture.componentRef.setInput('playerSurface', surface);
    fixture.detectChanges();
    return { component: fixture.componentInstance, ...fake };
}

function memory(): Record<string, Record<string, unknown>> {
    return JSON.parse(localStorage.getItem(TITLE_MEMORY_STORAGE_KEY) ?? '{}');
}

beforeEach(() => localStorage.removeItem(TITLE_MEMORY_STORAGE_KEY));

afterEach(() => {
    fixture?.destroy();
    fixture = undefined;
    surface?.remove();
});

// Idea 35 (CHOISIES.md:165-168): what the settings menu chooses for a title
// comes back the next time it plays — the player view names the title.
describe('PlayerControlsComponent — the memory per title (idea 35)', () => {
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

// Idea 16 (IDEES-DEC-2026.md): the subtitles come while the sound is cut, and
// after a short jump back, up to where the film was; then they leave.
describe('PlayerControlsComponent — the subtitles that come by themselves (idea 16)', () => {
    const track = (id: number, label: string, language: string) => ({
        id,
        label,
        language,
        selected: false,
    });
    const FORCED = track(0, 'Français forcé', 'fr');
    const FRENCH = track(1, 'Français', 'fr');
    const GERMAN = track(2, 'Deutsch', 'de');

    let clock: number;
    let player: Awaited<ReturnType<typeof render>>;
    const settings = {
        whenMuted: signal(true),
        afterBack: signal(true),
        language: signal('fr'),
    };

    const update = (patch: Partial<PlayerControlsState>) => {
        player.state.update((state) => ({ ...state, ...patch }));
        fixture?.detectChanges();
    };
    /** The film plays up to that second. */
    const at = (positionSeconds: number) => update({ positionSeconds });
    const showing = () =>
        player.state().subtitleTracks.find(({ selected }) => selected)?.label;
    const mute = () => {
        player.component.volumeInteractions.toggleMute();
        fixture?.detectChanges();
    };
    const jump = (seconds: number) => {
        player.component.seekBy(seconds);
        fixture?.detectChanges();
    };

    /** An engine that does what it is told, at 100 s of a film. */
    async function open(
        tracks: PlayerTrack[] = [FORCED, FRENCH, GERMAN],
        {
            help = true,
            state = {},
            capabilities = {},
        }: {
            help?: boolean;
            state?: Partial<PlayerControlsState>;
            capabilities?: Partial<PlayerControlsCapabilities>;
        } = {}
    ) {
        const fake = createFakeController();
        fake.capabilities.update((all) => ({
            ...all,
            volume: true,
            subtitles: true,
            ...capabilities,
        }));
        fake.state.update((all) => ({
            ...all,
            canSeek: true,
            durationSeconds: 6000,
            positionSeconds: 100,
            subtitleTracks: tracks,
            ...state,
        }));
        fake.commands.setSubtitleTrack.mockImplementation((id) =>
            fake.state.update((all) => ({
                ...all,
                subtitleTracks: all.subtitleTracks.map((line) => ({
                    ...line,
                    selected: line.id === id,
                })),
            }))
        );
        fake.commands.setVolume.mockImplementation((volume) =>
            fake.state.update((all) => ({ ...all, volume }))
        );
        fake.commands.seekBy.mockImplementation((seconds) =>
            fake.state.update((all) => ({
                ...all,
                positionSeconds: Math.max(0, all.positionSeconds + seconds),
            }))
        );
        player = await render(
            FILM,
            fake,
            help ? [{ provide: PLAYER_HELP_SUBTITLES, useValue: settings }] : []
        );
        clock += HELP_SETTLED_MS;
        fixture?.detectChanges();
    }

    beforeEach(() => {
        localStorage.removeItem('volume');
        clock = 1_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => clock);
        settings.whenMuted.set(true);
        settings.afterBack.set(true);
        settings.language.set('fr');
    });

    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.removeItem('volume');
    });

    it('shows the full ones while the sound is cut, and keeps nothing of it for the film', async () => {
        await open();
        expect(showing()).toBeUndefined();

        mute();
        expect(showing()).toBe('Français');
        at(160);
        expect(showing()).toBe('Français');

        mute();
        expect(showing()).toBeUndefined();
        expect(memory()[FILM]).toBeUndefined();
    });

    it('shows them in the language of the settings, and none when the film has none', async () => {
        settings.language.set('de');
        await open();
        mute();
        expect(showing()).toBe('Deutsch');
        fixture?.destroy();

        settings.language.set('it');
        localStorage.removeItem('volume');
        await open();
        mute();
        expect(player.commands.setSubtitleTrack).not.toHaveBeenCalled();
    });

    it('leaves a film opened without sound the time to get its own first', async () => {
        localStorage.setItem('volume', '0');
        await open([], { state: { status: 'loading' } });
        update({ status: 'playing', subtitleTracks: [FORCED, FRENCH] });
        clock += HELP_SETTLED_MS - 1;
        at(101);
        expect(showing()).toBeUndefined();

        clock += 1;
        at(102);
        expect(showing()).toBe('Français');
    });

    it('takes the place of a forced track, then gives it back', async () => {
        await open([{ ...FORCED, selected: true }, FRENCH]);

        mute();
        expect(showing()).toBe('Français');
        mute();
        expect(showing()).toBe('Français forcé');

        // Idea 17: the pictures of that name, not its text.
        fixture?.destroy();
        await open([
            FORCED,
            FRENCH,
            { ...FORCED, id: 9, picture: true, selected: true },
        ]);
        mute();
        expect(showing()).toBe('Français');
        mute();
        expect(player.commands.setSubtitleTrack).toHaveBeenLastCalledWith(9);
    });

    it('leaves the subtitles already on alone', async () => {
        await open([FORCED, FRENCH, { ...GERMAN, selected: true }]);

        mute();
        jump(-10);
        at(120);
        mute();

        expect(showing()).toBe('Deutsch');
        expect(player.commands.setSubtitleTrack).not.toHaveBeenCalled();
    });

    it('gives way to a choice of the menu, until the sound is cut again', async () => {
        await open();
        mute();
        player.component.menuSelection.subtitleTrack(-1);
        at(101);
        expect(showing()).toBeUndefined();
        mute();
        expect(showing()).toBeUndefined();

        mute();
        expect(showing()).toBe('Français');
        player.component.menuSelection.subtitleTrack(GERMAN.id);
        at(102);
        mute();
        expect(showing()).toBe('Deutsch');

        // The very line it brought, touched in the menu: chosen, it stays.
        player.component.menuSelection.subtitleTrack(-1);
        at(103);
        mute();
        expect(showing()).toBe('Français');
        player.component.menuSelection.subtitleTrack(FRENCH.id);
        at(104);
        mute();
        expect(showing()).toBe('Français');
    });

    it('shows them after a jump back, up to where the film was', async () => {
        await open();

        jump(-10);
        expect(showing()).toBe('Français');
        at(99);
        expect(showing()).toBe('Français');
        at(100);
        expect(showing()).toBeUndefined();

        // Three of them add up; ahead again, nothing is left to hear twice.
        jump(-10);
        jump(-10);
        jump(-10);
        expect(player.state().positionSeconds).toBe(70);
        expect(showing()).toBe('Français');
        at(95);
        expect(showing()).toBe('Français');
        jump(10);
        expect(showing()).toBeUndefined();
        expect(memory()[FILM]).toBeUndefined();
    });

    it('waits for the picture to be seen behind, right after the jump', async () => {
        await open();
        // An engine that still says the second before the jump.
        player.commands.seekBy.mockImplementation(() => undefined);

        jump(-10);
        at(100.2);
        expect(showing()).toBe('Français');
        at(90.3);
        expect(showing()).toBe('Français');
        at(100.1);
        expect(showing()).toBeUndefined();
    });

    it('brings none further back than 30 s, until another move', async () => {
        await open();
        at(200);

        for (let press = 0; press < 3; press++) jump(-10);
        expect(showing()).toBe('Français');
        jump(-10);
        expect(showing()).toBeUndefined();
        // The same move still: no subtitles for its last press alone.
        jump(-10);
        expect(showing()).toBeUndefined();

        clock += HELP_SAME_MOVE_MS;
        jump(-10);
        expect(showing()).toBe('Français');
        at(150);
        expect(showing()).toBeUndefined();
    });

    it('stays while one of the two reasons stands', async () => {
        await open();
        mute();
        jump(-10);
        at(101);
        expect(showing()).toBe('Français');

        jump(-10);
        mute();
        expect(showing()).toBe('Français');
        at(101);
        expect(showing()).toBeUndefined();
    });

    it('follows its two settings, each on its own', async () => {
        settings.whenMuted.set(false);
        await open();
        mute();
        expect(showing()).toBeUndefined();
        jump(-10);
        expect(showing()).toBe('Français');
        at(100);

        settings.whenMuted.set(true);
        settings.afterBack.set(false);
        fixture?.detectChanges();
        expect(showing()).toBe('Français');
        mute();
        jump(-10);
        expect(showing()).toBeUndefined();
    });

    it('brings none where the player view gives no setting, nor without a sound to cut', async () => {
        await open(undefined, { help: false });
        mute();
        jump(-10);
        expect(player.commands.setSubtitleTrack).not.toHaveBeenCalled();
        fixture?.destroy();

        localStorage.setItem('volume', '0');
        await open(undefined, { capabilities: { volume: false } });
        at(101);
        expect(player.commands.setSubtitleTrack).not.toHaveBeenCalled();
    });

    it('shows its track again when the relay brings it back', async () => {
        await open();
        mute();
        update({ subtitleTracks: [] });
        update({ subtitleTracks: [FORCED, FRENCH, GERMAN] });

        expect(showing()).toBe('Français');
        mute();
        expect(showing()).toBeUndefined();
    });

    it('looks for its track again in the next episode, once this one has its own', async () => {
        await open();
        mute();
        // The number of the French track is the German one's there.
        const next = [track(1, 'Deutsch', 'de'), track(2, 'Français', 'fr')];
        update({ subtitleTracks: [] });
        update({ subtitleTracks: next, positionSeconds: 0 });
        expect(showing()).toBeUndefined();

        clock += HELP_SETTLED_MS;
        at(2);
        expect(showing()).toBe('Français');
    });

    it('goes back in a live channel the same way', async () => {
        await open(undefined, {
            capabilities: { seek: false, liveBack: true },
            state: {
                isLive: true,
                canSeek: false,
                durationSeconds: null,
                liveHeld: { behindSeconds: 60, aheadSeconds: 0 },
            },
        });

        jump(-10);
        expect(player.commands.seekBy).toHaveBeenCalledWith(-10);
        expect(showing()).toBe('Français');
        at(100);
        expect(showing()).toBeUndefined();
    });
});
