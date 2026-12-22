import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    WebPlayerResumeOffer,
    provideWebPlayerResumeOffer,
} from '../web-player-view/web-player-resume-offer';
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

function createFakeController() {
    const capabilities: WritableSignal<PlayerControlsCapabilities> = signal({
        ...DEFAULT_PLAYER_CAPABILITIES,
        seek: true,
    });
    // A film its server serves without Range: a timeline, no jump.
    const state: WritableSignal<PlayerControlsState> = signal({
        ...createEmptyControlsState(),
        status: 'loading',
        positionSeconds: 0,
        durationSeconds: 7200,
        isLive: false,
        canSeek: true,
        jumpsBlocked: true,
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
    return { controller, state, capabilities, commands };
}

// C491 A (Hugo, 10 Dec 2026 at 21:50: « 491A »; 3R-TEL-REPRISE-SAUT-IGNORE-F4
// + 3R-SAUT-SANS-RANGE-RETOUR-A-0-F4): a film its server serves without Range
// lets Chromium jump nowhere — the resume is not reached, and every jump went
// back to 0:00. The bar and ±10 s stay where the film is; in place of the
// « Recommencer depuis le début » that would lie, the bandeau says why;
// ±10 s or the bar say it again, once; the time left still shows.
describe('PlayerControlsComponent — a film its server lets jump nowhere (C491 A)', () => {
    let fixtures: ComponentFixture<PlayerControlsComponent>[] = [];
    let surfaces: HTMLElement[] = [];

    async function configure() {
        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
            providers: provideWebPlayerResumeOffer(),
        }).compileComponents();
        return TestBed.inject(WebPlayerResumeOffer);
    }

    function mount() {
        const surface = document.createElement('div');
        document.body.appendChild(surface);
        surfaces.push(surface);
        const fake = createFakeController();
        const fixture = TestBed.createComponent(PlayerControlsComponent);
        fixtures.push(fixture);
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.componentRef.setInput('playerSurface', surface);
        fixture.detectChanges();
        const refresh = () => {
            TestBed.tick();
            fixture.detectChanges();
        };
        const find = (testId: string): HTMLElement | null =>
            fixture.nativeElement.querySelector(`[data-test-id="${testId}"]`);
        // It starts from its beginning: the resume was not reached.
        const play = () => {
            fake.state.update((s) => ({
                ...s,
                status: 'playing',
                positionSeconds: 24,
            }));
            refresh();
        };
        const controls = fixture.componentInstance;
        return { ...fake, fixture, refresh, find, play, controls };
    }

    function slider(value: number): Event {
        const input = document.createElement('input');
        input.type = 'range';
        input.max = '7200';
        input.value = String(value);
        return { target: input } as unknown as Event;
    }

    afterEach(() => {
        fixtures.forEach((fixture) => fixture.destroy());
        fixtures = [];
        surfaces.forEach((surface) => surface.remove());
        surfaces = [];
        jest.useRealTimers();
    });

    it('says the resume it could not reach, offers no « start over », and still shows the time left', async () => {
        const offer = await configure();
        offer.observe('film-42', 60, false);
        const { find, play } = mount();
        play();

        const refused = find('player-resume-refused');
        expect(refused?.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.RESUME_REFUSED'
        );
        expect(find('player-resume-restart')).toBeNull();
        expect(find('player-resume-offer-time')).toBeNull();
        expect(find('player-resume-close')).not.toBeNull();
        expect(
            find('player-resume-offer')?.classList.contains(
                'player-resume-offer--refused'
            )
        ).toBe(true);
        // Before, its blocked timeline showed « --:-- », its duration unknown.
        expect(
            find('player-controls-remaining-time')?.textContent?.trim()
        ).toBeTruthy();
    });

    it('±10 s leaves the film where it is, and says why again, once', async () => {
        const offer = await configure();
        offer.observe('film-42', 60, false);
        const { find, play, refresh, controls, commands } = mount();
        play();
        // Asked while it says it already: nothing more, and not spent.
        controls.seekBy(10);
        refresh();
        expect(find('player-resume-refused')).not.toBeNull();
        find('player-resume-close')?.click();
        refresh();
        expect(find('player-resume-offer')).toBeNull();

        controls.seekBy(10);
        refresh();
        expect(commands.seekBy).not.toHaveBeenCalled();
        expect(find('player-resume-refused')?.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.RESUME_REFUSED'
        );
        expect(controls.resume.label()).toBe('1:00');

        find('player-resume-close')?.click();
        refresh();
        controls.seekBy(-10);
        refresh();
        expect(commands.seekBy).not.toHaveBeenCalled();
        expect(find('player-resume-offer')).toBeNull();
    });

    it('the bar goes back under the film, jumps nowhere, and says why', async () => {
        await configure();
        const { find, play, refresh, controls, commands } = mount();
        play();
        expect(find('player-resume-offer')).toBeNull();

        const moved = slider(3000);
        controls.onTimelineInput(moved);
        refresh();
        expect((moved.target as HTMLInputElement).value).toBe('24');
        expect(controls.scrubPosition()).toBeNull();
        const committed = slider(3000);
        controls.onTimelineCommit(committed);
        refresh();
        expect((committed.target as HTMLInputElement).value).toBe('24');
        expect(commands.seekTo).not.toHaveBeenCalled();
        // It resumed nothing: what it says is its server's.
        expect(find('player-jumps-refused')?.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.JUMPS_REFUSED'
        );
        expect(find('player-resume-refused')).toBeNull();
    });

    it('the word said again leaves by itself 10 s later', async () => {
        jest.useFakeTimers();
        await configure();
        const { find, play, refresh, controls } = mount();
        play();
        controls.seekBy(10);
        refresh();
        expect(find('player-jumps-refused')).not.toBeNull();

        jest.advanceTimersByTime(9_999);
        refresh();
        expect(find('player-jumps-refused')).not.toBeNull();
        jest.advanceTimersByTime(1);
        refresh();
        expect(find('player-resume-offer')).toBeNull();
    });

    it('without a resume offer (a player that keeps no place), a jump still says why', async () => {
        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const { find, play, refresh, controls, commands } = mount();
        play();
        expect(find('player-resume-offer')).toBeNull();

        controls.seekBy(10);
        refresh();
        expect(commands.seekBy).not.toHaveBeenCalled();
        expect(find('player-jumps-refused')).not.toBeNull();
        expect(controls.resume.label()).toBe('0:00');
    });

    it('the next film in the same player is its own: not the last one’s resume, said again, its own 10 s', async () => {
        jest.useFakeTimers();
        const offer = await configure();
        offer.observe('film-42', 60, false);
        const { find, play, refresh, controls, state } = mount();
        play();
        find('player-resume-close')?.click();
        refresh();
        controls.seekBy(10);
        refresh();
        expect(find('player-resume-refused')).not.toBeNull();
        jest.advanceTimersByTime(5_000);

        // The next episode loads: no timeline yet, then its own, blocked too.
        state.update((s) => {
            const next = {
                ...s,
                status: 'loading' as const,
                positionSeconds: 0,
            };
            delete next.jumpsBlocked;
            return next;
        });
        refresh();
        expect(find('player-resume-offer')).toBeNull();
        state.update((s) => ({
            ...s,
            status: 'playing',
            positionSeconds: 3,
            jumpsBlocked: true,
        }));
        refresh();
        jest.advanceTimersByTime(1_000);

        controls.seekBy(10);
        refresh();
        // It resumed nothing: not « cannot resume at 1:00 », the last film's.
        expect(find('player-jumps-refused')).not.toBeNull();
        expect(find('player-resume-refused')).toBeNull();
        // The last film's 10 s would end here: this one keeps its own.
        jest.advanceTimersByTime(4_000);
        refresh();
        expect(find('player-jumps-refused')).not.toBeNull();
        jest.advanceTimersByTime(6_000);
        refresh();
        expect(find('player-resume-offer')).toBeNull();
    });

    it('a film that can jump jumps, and offers to start over, as before', async () => {
        const offer = await configure();
        offer.observe('film-42', 60, false);
        const { find, play, refresh, controls, commands, state } = mount();
        state.update((s) => {
            const canJump = { ...s };
            delete canJump.jumpsBlocked;
            return canJump;
        });
        play();
        expect(find('player-resume-restart')).not.toBeNull();
        expect(find('player-resume-refused')).toBeNull();

        controls.seekBy(10);
        refresh();
        expect(commands.seekBy).toHaveBeenCalledWith(10);
        controls.onTimelineInput(slider(3000));
        expect(controls.scrubPosition()).toBe(3000);
        controls.onTimelineCommit(slider(3000));
        expect(commands.seekTo).toHaveBeenCalledWith(3000);
    });
});
