import {
    EnvironmentInjector,
    WritableSignal,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    ControlsPauseScreen,
    PAUSE_SCREEN_DELAY_MS,
    pauseScreenOf,
} from './controls-pause-screen';
import type {
    PlayerControlsState,
    PlayerMediaTitle,
} from './player-controls.model';

const EPISODE: PlayerMediaTitle = {
    primary: 'Lost in Space',
    secondary: 'S01E02',
    pause: {
        season: 1,
        episode: 2,
        episodeTitle: 'Diamonds',
        overview: '  The Robinsons find a cave.  ',
    },
};

describe('ControlsPauseScreen — « Tu regardes » (idea 24)', () => {
    const injectors: EnvironmentInjector[] = [];

    beforeEach(() => jest.useFakeTimers());

    afterEach(() => {
        for (const injector of injectors.splice(0)) {
            injector.destroy();
        }
        jest.useRealTimers();
    });

    function screen(media: PlayerMediaTitle | null = EPISODE): {
        pause: ControlsPauseScreen;
        state: WritableSignal<PlayerControlsState>;
        media: WritableSignal<PlayerMediaTitle | null>;
        covered: WritableSignal<boolean>;
        at: (status: string, position?: number, isLive?: boolean) => void;
    } {
        const state = signal({
            status: 'playing',
            positionSeconds: 120,
            durationSeconds: 2400,
            isLive: false,
        } as unknown as PlayerControlsState);
        const mediaTitle = signal(media);
        const covered = signal(false);
        const injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        injectors.push(injector);
        const pause = injector.runInContext(
            () => new ControlsPauseScreen({ state, mediaTitle, covered })
        );
        TestBed.tick();
        const at = (status: string, position = 120, isLive = false) => {
            state.update(
                (value) =>
                    ({
                        ...value,
                        status,
                        positionSeconds: position,
                        isLive,
                    }) as PlayerControlsState
            );
            TestBed.tick();
        };
        return { pause, state, media: mediaTitle, covered, at };
    }

    it('comes 3 s into a pause, and leaves as soon as playback resumes', () => {
        const { pause, at } = screen();
        at('paused');
        jest.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS - 1);
        expect(pause.visible()).toBe(false);
        jest.advanceTimersByTime(1);
        expect(pause.visible()).toBe(true);

        at('playing');
        expect(pause.visible()).toBe(false);

        // A new pause waits its own 3 s.
        at('paused');
        jest.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS - 1);
        expect(pause.visible()).toBe(false);
    });

    it('waits for a real pause: not before the first frame, not at the end, never live', () => {
        const { pause, at } = screen();
        at('paused', 0);
        jest.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS);
        expect(pause.visible()).toBe(false);

        at('ended', 2400);
        jest.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS);
        expect(pause.visible()).toBe(false);

        at('paused', 120, true);
        jest.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS);
        expect(pause.visible()).toBe(false);
    });

    it('yields to what covers the picture, and comes back after', () => {
        const { pause, covered, at } = screen();
        at('paused');
        jest.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS);
        covered.set(true);
        expect(pause.visible()).toBe(false);
        covered.set(false);
        expect(pause.visible()).toBe(true);
    });

    it('recalls the series, « Saison 1, épisode 2 — Diamonds » and the summary', () => {
        const { pause } = screen();
        expect(pause.view()).toEqual({
            title: 'Lost in Space',
            season: 1,
            episode: 2,
            label: null,
            episodeTitle: 'Diamonds',
            year: null,
            overview: 'The Robinsons find a cave.',
        });
    });

    it('writes the episode code when its season is unknown', () => {
        const { pause } = screen({
            primary: 'Lost in Space',
            secondary: 'E03',
            pause: { season: 0, episode: 3 },
        });
        expect(pause.view()).toMatchObject({
            season: null,
            episode: null,
            label: 'E03',
            episodeTitle: null,
            overview: null,
        });
    });

    it('recalls a film with its year', () => {
        const { pause } = screen({
            primary: 'Arrival',
            pause: { year: '2016', overview: 'Twelve shells land.' },
        });
        expect(pause.view()).toMatchObject({
            title: 'Arrival',
            season: null,
            label: null,
            year: '2016',
            overview: 'Twelve shells land.',
        });
    });

    it("writes a film's name as its cards do, and its year once", () => {
        // The provider's name: « FR - », a quality tag, the year again.
        const raw = 'FR - The Godfather 4K (1972)';
        expect(screen({ primary: raw, pause: {} }).pause.view()).toMatchObject({
            title: 'The Godfather',
            year: '1972',
        });
        expect(
            screen({ primary: raw, pause: { year: '1972' } }).pause.view()
        ).toMatchObject({ title: 'The Godfather', year: '1972' });
    });

    it("writes a series' name the same way, without a year on its episode line", () => {
        const { pause } = screen({
            primary: 'FR - Breaking Bad (2008)',
            secondary: 'S01E02',
            pause: { season: 1, episode: 2 },
        });
        expect(pause.view()).toMatchObject({
            title: 'Breaking Bad',
            season: 1,
            episode: 2,
            year: null,
        });
    });

    it('shows nothing without details (a live channel, a plain file)', () => {
        const { pause, at } = screen({ primary: 'France 2' });
        at('paused');
        jest.advanceTimersByTime(PAUSE_SCREEN_DELAY_MS);
        expect(pause.view()).toBeNull();
        expect(pause.visible()).toBe(false);
    });

    it('stops its timer with the player', () => {
        const { at } = screen();
        at('paused');
        expect(jest.getTimerCount()).toBe(1);
        injectors.splice(0).forEach((injector) => injector.destroy());
        expect(jest.getTimerCount()).toBe(0);
    });
});

describe('pauseScreenOf', () => {
    function controls(overrides: Partial<Record<string, boolean>> = {}) {
        const flags = {
            showControls: true,
            settingsOpen: false,
            upNext: false,
            ...overrides,
        };
        return pauseScreenOf({
            state: signal({} as PlayerControlsState),
            mediaTitle: signal(EPISODE),
            showControls: signal(flags.showControls),
            settings: { isOpen: signal(flags.settingsOpen) },
            upNextCard: { item: signal(flags.upNext ? {} : null) },
        });
    }

    it('is covered by the settings, « À suivre » or disabled controls', () => {
        expect(controls().covered()).toBe(false);
        expect(controls({ settingsOpen: true }).covered()).toBe(true);
        expect(controls({ upNext: true }).covered()).toBe(true);
        expect(controls({ showControls: false }).covered()).toBe(true);
    });
});
