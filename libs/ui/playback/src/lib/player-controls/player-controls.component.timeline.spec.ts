import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { buildCatchupTimelineSegments } from './catchup-timeline-segments';
import { formatEndTime } from './controls-end-time';
import { HIDE_CONTROLS_DELAY_MS } from './controls-visibility';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import { PlayerControlsComponent } from './player-controls.component';
import type {
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerController,
} from './player-controls.model';

function createFakeController() {
    const capabilities = signal({ ...DEFAULT_PLAYER_CAPABILITIES });
    const state: WritableSignal<PlayerControlsState> = signal(
        createEmptyControlsState()
    );
    const commands: jest.Mocked<PlayerControlsCommands> = {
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
    };
    const controller: PlayerController = {
        capabilities,
        state,
        commands,
    };
    return { controller, capabilities, state, commands };
}

describe('PlayerControlsComponent timeline scrubbing', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let fake: ReturnType<typeof createFakeController>;

    const setState = (overrides: Partial<PlayerControlsState>) =>
        fake.state.set({ ...createEmptyControlsState(), ...overrides });

    const slider = () =>
        fixture.nativeElement.querySelector(
            '.player-controls__slider'
        ) as HTMLInputElement;

    const currentTimeText = () =>
        (
            fixture.nativeElement.querySelector(
                '.player-controls__time--current'
            ) as HTMLElement
        ).textContent;

    const dispatch = (
        type: 'input' | 'change',
        value: string,
        rawValue = false
    ) => {
        const element = slider();
        if (rawValue) {
            Object.defineProperty(element, 'value', {
                configurable: true,
                value,
                writable: true,
            });
        } else {
            element.value = value;
        }
        element.dispatchEvent(new Event(type, { bubbles: true }));
        fixture.detectChanges();
        return element;
    };

    beforeEach(async () => {
        localStorage.removeItem('volume');
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();

        fake = createFakeController();
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            seek: true,
        });
        setState({
            canSeek: true,
            durationSeconds: 600,
            positionSeconds: 30,
        });
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
    });

    it('previews timeline input locally without seeking', () => {
        const element = dispatch('input', '120');

        expect(fake.commands.seekTo).not.toHaveBeenCalled();
        expect(element.value).toBe('120');
        expect(element.style.getPropertyValue('--slider-progress')).toBe('20%');
        expect(element.getAttribute('aria-valuetext')).toBe('2:00');
        expect(currentTimeText()).toBe('2:00');
    });

    it('keeps the local preview while controller position updates', () => {
        dispatch('input', '60');

        setState({
            canSeek: true,
            durationSeconds: 600,
            positionSeconds: 45,
        });
        fixture.detectChanges();

        expect(fake.commands.seekTo).not.toHaveBeenCalled();
        expect(slider().value).toBe('60');
        expect(slider().getAttribute('aria-valuetext')).toBe('1:00');
        expect(currentTimeText()).toBe('1:00');
    });

    it('clears the local preview when controller state becomes non-seekable', () => {
        dispatch('input', '120');

        setState({
            canSeek: false,
            isLive: false,
            positionSeconds: 5,
        });
        fixture.detectChanges();

        expect(fixture.componentInstance.scrubPosition()).toBeNull();
        // The real position, never the 2:00 preview.
        expect(currentTimeText()).toBe('0:05');
    });

    // 3R-DIRECT-COMPTEUR-TEMPS: a live channel shows no position at all.
    it('clears the local preview when the stream turns live, and shows no position', () => {
        dispatch('input', '120');

        setState({
            canSeek: false,
            isLive: true,
            positionSeconds: 5,
        });
        fixture.detectChanges();

        expect(fixture.componentInstance.scrubPosition()).toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '.player-controls__time--current'
            )
        ).toBeNull();
    });

    it('does not resurrect a preview after seek capability is restored', () => {
        dispatch('input', '120');

        fake.capabilities.set({ ...DEFAULT_PLAYER_CAPABILITIES });
        fixture.detectChanges();
        expect(fixture.componentInstance.scrubPosition()).toBeNull();
        expect(slider()).toBeNull();

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            seek: true,
        });
        setState({
            canSeek: true,
            durationSeconds: 300,
            positionSeconds: 15,
        });
        fixture.detectChanges();

        expect(slider().value).toBe('15');
        expect(currentTimeText()).toBe('0:15');
    });

    it('commits exactly one seek on change and clears the preview', () => {
        dispatch('input', '55');
        dispatch('input', '60');

        expect(fake.commands.seekTo).not.toHaveBeenCalled();
        expect(currentTimeText()).toBe('1:00');

        const element = dispatch('change', '60');

        expect(fake.commands.seekTo).toHaveBeenCalledTimes(1);
        expect(fake.commands.seekTo).toHaveBeenCalledWith(60);
        expect(element.value).toBe('30');
        expect(element.style.getPropertyValue('--slider-progress')).toBe('5%');
        expect(element.getAttribute('aria-valuetext')).toBe('0:30');
        expect(currentTimeText()).toBe('0:30');
    });

    it.each([
        ['below', '-10', 0, '0:00'],
        ['above', '999', 600, '10:00'],
    ])(
        'clamps %s-range scrub values before commit',
        (_boundary, raw, expected, expectedTime) => {
            const element = dispatch('input', raw, true);

            expect(fake.commands.seekTo).not.toHaveBeenCalled();
            expect(element.getAttribute('aria-valuetext')).toBe(expectedTime);
            expect(currentTimeText()).toBe(expectedTime);

            dispatch('change', raw, true);
            expect(fake.commands.seekTo).toHaveBeenCalledTimes(1);
            expect(fake.commands.seekTo).toHaveBeenCalledWith(expected);
        }
    );

    it('ignores invalid scrub values without seeking', () => {
        dispatch('input', 'not-a-number', true);
        dispatch('change', 'not-a-number', true);

        expect(fake.commands.seekTo).not.toHaveBeenCalled();
        expect(currentTimeText()).toBe('0:30');
    });

    // 4.49: each change here had a phone draw its whole page again.
    it.each([
        ['stands still on a phone', true, '0:30'],
        ['goes on at the PC, for a screen reader', false, '0:32'],
    ])('hidden while it plays, %s', (_what, onPhone, whileHidden) => {
        jest.useFakeTimers();
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            value: () => ({
                matches: onPhone,
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
            }),
        });
        const playsAt = (positionSeconds: number) => {
            setState({
                status: 'playing',
                canSeek: true,
                durationSeconds: 600,
                positionSeconds,
            });
            fixture.detectChanges();
        };
        try {
            fixture.destroy();
            fixture = TestBed.createComponent(PlayerControlsComponent);
            fixture.componentRef.setInput('controller', fake.controller);
            playsAt(30);
            jest.advanceTimersByTime(HIDE_CONTROLS_DELAY_MS);
            fixture.detectChanges();
            const root = fixture.nativeElement as HTMLElement;
            expect(
                root.querySelector('.player-controls__bar--visible')
            ).toBeNull();

            const drawn = new MutationObserver(() => undefined);
            drawn.observe(root, {
                attributes: true,
                characterData: true,
                childList: true,
                subtree: true,
            });
            playsAt(32);
            expect(currentTimeText()).toBe(whileHidden);
            expect(drawn.takeRecords().length === 0).toBe(onPhone);
            drawn.disconnect();

            // Shown again: up to date at once.
            fixture.componentInstance.reveal();
            fixture.detectChanges();
            expect(currentTimeText()).toBe('0:32');
            expect(slider().value).toBe('32');
        } finally {
            jest.useRealTimers();
            delete (window as unknown as { matchMedia?: unknown }).matchMedia;
        }
    });
});

describe('PlayerControlsComponent timeline value text', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let fake: ReturnType<typeof createFakeController>;
    let translate: TranslateService;

    const slider = () =>
        fixture.nativeElement.querySelector(
            '.player-controls__slider'
        ) as HTMLInputElement;

    const valueText = () => slider().getAttribute('aria-valuetext');

    /** A keyboard step: the range input moves, then commits. */
    const step = (value: number) => {
        const element = slider();
        element.value = String(value);
        element.dispatchEvent(new Event('input', { bubbles: true }));
        fixture.detectChanges();
    };

    beforeEach(async () => {
        localStorage.removeItem('volume');
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();
        translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            EMBEDDED_MPV: {
                PLAYER: { TIMELINE_SEGMENT_POSITION: '{{title}} · {{time}}' },
            },
        });
        translate.use('en');

        fake = createFakeController();
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        fake.capabilities.set({ ...DEFAULT_PLAYER_CAPABILITIES, seek: true });
        fake.state.set({
            ...createEmptyControlsState(),
            canSeek: true,
            durationSeconds: 3600,
            positionSeconds: 300,
        });
    });

    afterEach(() => {
        fixture.destroy();
    });

    it('reads the plain time without segments', () => {
        fixture.detectChanges();

        expect(valueText()).toBe('5:00');
    });

    it('names the catch-up programme at the position and at the keyboard target', () => {
        const programme = (title: string, start: number, stop: number) => ({
            title,
            start: '',
            stop: '',
            startTimestamp: start,
            stopTimestamp: stop,
        });
        const active = programme('Morning Report', 50_000, 51_800);
        fixture.componentRef.setInput(
            'timelineSegments',
            buildCatchupTimelineSegments(
                [active, programme('Weather', 51_800, 53_600)],
                active,
                53_600
            )
        );
        fixture.detectChanges();

        expect(valueText()).toBe('Morning Report · 5:00');

        step(1801);
        expect(valueText()).toBe('Weather · 30:01');
    });

    it('follows the locale template', () => {
        translate.setTranslation('de', {
            EMBEDDED_MPV: {
                PLAYER: { TIMELINE_SEGMENT_POSITION: '{{time}} – {{title}}' },
            },
        });
        fixture.componentRef.setInput('timelineSegments', [
            { startSeconds: 0, endSeconds: 600, title: 'Kapitel 1' },
        ]);
        fixture.detectChanges();

        translate.use('de');
        fixture.detectChanges();

        expect(valueText()).toBe('5:00 – Kapitel 1');
    });
});

describe('PlayerControlsComponent catch-up arriving as it plays', () => {
    // Defect (m), seen by the fifth window on 23 Nov 2026 at 04:57: FRANCE 2
    // FHD, « Pays et marchés du monde » (04:55-05:10) played from its start;
    // ten seconds in, the engine had loaded 29 s of it (its seekable end)
    // and the bar read « 0:09 / −0:19 / fini à 04:58 ».
    const now = new Date(2026, 10, 23, 4, 57, 48).getTime();
    const programmeStart = Math.floor(
        new Date(2026, 10, 23, 4, 55).getTime() / 1000
    );
    const programme = {
        title: 'Pays et marchés du monde',
        start: '',
        stop: '',
        startTimestamp: programmeStart,
        stopTimestamp: programmeStart + 900,
    };
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let fake: ReturnType<typeof createFakeController>;

    const slider = () =>
        fixture.nativeElement.querySelector(
            '.player-controls__slider'
        ) as HTMLInputElement;
    const text = (testId: string) =>
        (
            fixture.nativeElement.querySelector(
                `[data-test-id="${testId}"]`
            ) as HTMLElement | null
        )?.textContent?.trim() ?? null;
    const setState = (overrides: Partial<PlayerControlsState>) => {
        fake.state.set({
            ...createEmptyControlsState(),
            canSeek: true,
            isLive: false,
            durationSeconds: 29,
            positionSeconds: 9,
            ...overrides,
        });
        fixture.detectChanges();
    };

    beforeEach(async () => {
        localStorage.removeItem('volume');
        // Before the controls exist: their end time keeps `Date.now`.
        jest.spyOn(Date, 'now').mockReturnValue(now);
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            EMBEDDED_MPV: {
                PLAYER: {
                    ENDS_AT: 'ends at {{time}}',
                    TIMELINE_SEGMENT_POSITION: '{{title}} · {{time}}',
                },
            },
        });
        translate.use('en');

        fake = createFakeController();
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        fake.capabilities.set({ ...DEFAULT_PLAYER_CAPABILITIES, seek: true });
    });

    afterEach(() => {
        fixture.destroy();
        jest.restoreAllMocks();
    });

    it('counts the programme, not what is loaded so far', () => {
        fixture.componentRef.setInput(
            'timelineSegments',
            buildCatchupTimelineSegments([programme], programme)
        );
        setState({});

        expect(slider().max).toBe('900');
        expect(slider().getAttribute('aria-valuetext')).toBe(
            'Pays et marchés du monde · 0:09'
        );
        expect(text('player-controls-remaining-time')).toBe('−14:51');
        expect(text('player-controls-ends-at')).toBe(
            `ends at ${formatEndTime(now, 891, 1, 'en')}`
        );
        // Not the loaded length's end (« fini à 04:58 »).
        expect(formatEndTime(now, 891, 1, 'en')).not.toBe(
            formatEndTime(now, 20, 1, 'en')
        );

        // More of it arrives: the bar keeps its length.
        setState({ durationSeconds: 38, positionSeconds: 19 });
        expect(slider().max).toBe('900');
        expect(text('player-controls-remaining-time')).toBe('−14:41');
    });

    it('is what really played once an archive cut short has ended', () => {
        fixture.componentRef.setInput(
            'timelineSegments',
            buildCatchupTimelineSegments([programme], programme)
        );
        setState({
            status: 'ended',
            durationSeconds: 360,
            positionSeconds: 360,
        });

        expect(slider().max).toBe('360');
        expect(text('player-controls-remaining-time')).toBe('−0:00');
    });

    it('waits for the engine before drawing the programme, as it did', () => {
        fixture.componentRef.setInput(
            'timelineSegments',
            buildCatchupTimelineSegments([programme], programme)
        );
        setState({ canSeek: false, durationSeconds: null, positionSeconds: 0 });

        expect(fixture.componentInstance.timeline.duration()).toBe(0);
        expect(
            fixture.nativeElement.querySelectorAll(
                '.player-controls__timeline-segment--titled'
            )
        ).toHaveLength(0);
    });

    it('still seeks no further than what is loaded', () => {
        fixture.componentRef.setInput(
            'timelineSegments',
            buildCatchupTimelineSegments([programme], programme)
        );
        setState({});

        const element = slider();
        element.value = '600';
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        fixture.detectChanges();

        expect(fake.commands.seekTo).toHaveBeenCalledTimes(1);
        expect(fake.commands.seekTo).toHaveBeenCalledWith(29);
    });

    it('keeps the engine duration without programmes, and live', () => {
        setState({});
        expect(slider().max).toBe('29');
        expect(text('player-controls-remaining-time')).toBe('−0:20');

        fixture.componentRef.setInput(
            'timelineSegments',
            buildCatchupTimelineSegments([programme], programme)
        );
        setState({ isLive: true, durationSeconds: null });
        expect(fixture.componentInstance.timeline.duration()).toBe(0);
    });
});
