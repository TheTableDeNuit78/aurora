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
    const state: WritableSignal<PlayerControlsState> = signal({
        ...createEmptyControlsState(),
        status: 'loading',
        positionSeconds: 0,
        durationSeconds: 7200,
        isLive: false,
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
        togglePictureInPicture: jest.fn(),
    } as jest.Mocked<PlayerControlsCommands>;
    const controller: PlayerController = { capabilities, state, commands };
    return { controller, state, capabilities, commands };
}

// C143 a (Hugo, 25 nov. 2026 à 16:22): the old player's bandeau
// (`PlayerHost.tsx:3137-3159`) — « Reprise à 1:23:45 », « Recommencer depuis
// le début », ×, for 10 s after a resume.
describe('PlayerControlsComponent — « Recommencer depuis le début » (C143 a)', () => {
    let fixtures: ComponentFixture<PlayerControlsComponent>[] = [];
    let surfaces: HTMLElement[] = [];

    async function configure(withOffer = true) {
        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
            providers: withOffer ? provideWebPlayerResumeOffer() : [],
        }).compileComponents();
        return withOffer ? TestBed.inject(WebPlayerResumeOffer) : null;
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
        const play = () => {
            fake.state.update((s) => ({
                ...s,
                status: 'playing',
                positionSeconds: 5025,
            }));
            refresh();
        };
        return { ...fake, fixture, refresh, find, play };
    }

    afterEach(() => {
        fixtures.forEach((fixture) => fixture.destroy());
        fixtures = [];
        surfaces.forEach((surface) => surface.remove());
        surfaces = [];
        jest.useRealTimers();
    });

    it('waits for the resumed title to play, then says where it resumed', async () => {
        const offer = await configure();
        offer?.observe('film-42', 5025, false);
        const { find, play, refresh, state } = mount();
        refresh();
        expect(find('player-resume-offer')).toBeNull();

        play();
        const time = () =>
            find('player-resume-offer-time')?.textContent?.trim();
        const bandeau = find('player-resume-offer');
        expect(bandeau?.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.RESUMED_AT'
        );
        expect(time()).toBe('1:23:45');
        expect(find('player-resume-restart')?.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.RESTART_FROM_START'
        );
        expect(find('player-resume-close')?.getAttribute('aria-label')).toBe(
            'CLOSE'
        );

        // Its sound converted, it started on the keyframe before: the second
        // the bar shows, not the one asked.
        state.update((s) => ({
            ...s,
            positionSeconds: 5022,
            resumedSeconds: 5022,
        }));
        refresh();
        expect(time()).toBe('1:23:42');
    });

    it('« Recommencer depuis le début » goes back to 0, and the bandeau leaves', async () => {
        const offer = await configure();
        offer?.observe('film-42', 5025, false);
        const { find, play, refresh, commands } = mount();
        play();

        find('player-resume-restart')?.click();
        refresh();
        expect(commands.seekTo).toHaveBeenCalledWith(0);
        expect(find('player-resume-offer')).toBeNull();
        expect(offer?.position()).toBeNull();
    });

    it('the × closes it and leaves the playback where it resumed', async () => {
        const offer = await configure();
        offer?.observe('film-42', 5025, false);
        const { find, play, refresh, commands } = mount();
        play();

        find('player-resume-close')?.click();
        refresh();
        expect(commands.seekTo).not.toHaveBeenCalled();
        expect(find('player-resume-offer')).toBeNull();
    });

    it('leaves by itself 10 s after it showed, not after the load', async () => {
        jest.useFakeTimers();
        const offer = await configure();
        offer?.observe('film-42', 5025, false);
        const { find, play, refresh } = mount();
        jest.advanceTimersByTime(30_000);
        play();
        expect(find('player-resume-offer')).not.toBeNull();

        jest.advanceTimersByTime(9_999);
        refresh();
        expect(find('player-resume-offer')).not.toBeNull();
        jest.advanceTimersByTime(1);
        refresh();
        expect(find('player-resume-offer')).toBeNull();
    });

    // 3R-HTML5-SAUT-EPISODE-SANS-SON: a title whose sound the browser drops
    // plays a moment, then loads again in the sound relay — measured in the
    // e2e: shown at 0.3 s, hidden 1.5 → 3.9 s, gone at 10.3 s.
    it('counts its 10 s while it shows only: a load again in between spends none', async () => {
        jest.useFakeTimers();
        const offer = await configure();
        offer?.observe('film-42', 5025, false);
        const { find, play, state, refresh } = mount();
        play();
        jest.advanceTimersByTime(3_000);

        state.update((s) => ({ ...s, status: 'loading' }));
        refresh();
        expect(find('player-resume-offer')).toBeNull();
        jest.advanceTimersByTime(60_000);
        expect(offer?.position()).toBe(5025);

        play();
        expect(find('player-resume-offer')).not.toBeNull();
        jest.advanceTimersByTime(6_999);
        refresh();
        expect(find('player-resume-offer')).not.toBeNull();
        jest.advanceTimersByTime(1);
        refresh();
        expect(find('player-resume-offer')).toBeNull();
    });

    it('stays paused too: a resumed title held on pause still offers it', async () => {
        const offer = await configure();
        offer?.observe('film-42', 5025, false);
        const { find, state, refresh } = mount();
        state.update((s) => ({
            ...s,
            status: 'paused',
            positionSeconds: 5025,
        }));
        refresh();
        expect(find('player-resume-offer')).not.toBeNull();
    });

    it('offers nothing where the stream cannot seek back to 0', async () => {
        const offer = await configure();
        offer?.observe('film-42', 5025, false);
        const { find, play, capabilities, refresh } = mount();
        capabilities.update((c) => ({ ...c, seek: false }));
        play();
        refresh();
        expect(find('player-resume-offer')).toBeNull();
    });

    // The old player's D313: one launch, one bandeau — remounted controls (a
    // recovery, a source switch) do not bring it back.
    it('does not come back with remounted controls once it left', async () => {
        const offer = await configure();
        offer?.observe('film-42', 5025, false);
        const first = mount();
        first.play();
        first.find('player-resume-close')?.click();
        first.refresh();
        first.fixture.destroy();
        fixtures = fixtures.filter((fixture) => fixture !== first.fixture);

        const second = mount();
        second.play();
        expect(second.find('player-resume-offer')).toBeNull();
    });

    it('shows nothing under a host that offers nothing', async () => {
        await configure(false);
        const { find, play } = mount();
        play();
        expect(find('player-resume-offer')).toBeNull();
    });
});
