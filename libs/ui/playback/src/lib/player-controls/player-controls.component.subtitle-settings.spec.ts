import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PlayerSettingsPanelComponent } from './player-settings-panel.component';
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
    });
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
        loadFilmSubtitles: jest.fn(),
        chooseFilmSubtitle: jest.fn(),
        setSubtitleDelay: jest.fn(),
        setSubtitleFrameRate: jest.fn(),
        setSubtitleStyle: jest.fn(),
        setQualityLevel: jest.fn(),
        setPlaybackSpeed: jest.fn(),
        setAspectRatio: jest.fn(),
        togglePictureInPicture: jest.fn(),
    };
    const controller: PlayerController = { capabilities, state, commands };
    return { controller, capabilities, state, commands };
}

describe('PlayerControlsComponent subtitle settings', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let fake: ReturnType<typeof createFakeController>;

    const setCapabilities = (
        overrides: Partial<PlayerControlsCapabilities>
    ) => {
        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            ...overrides,
        });
    };

    const setState = (overrides: Partial<PlayerControlsState>) => {
        fake.state.set({ ...createEmptyControlsState(), ...overrides });
    };

    const query = (selector: string) =>
        fixture.nativeElement.querySelector(selector) as HTMLElement | null;

    const openSubtitleMenu = () => {
        fixture.componentInstance.settings.open('subtitles');
        fixture.detectChanges();
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            EMBEDDED_MPV: {
                PLAYER: {
                    SUBTITLES: 'Subtitles',
                    SUBTITLES_OFF: 'Off',
                    SUBTITLES_PICTURE: 'as pictures',
                    LOAD_SUBTITLE_FILE: 'Load subtitle file…',
                    FILM_SUBTITLES: 'Film subtitles',
                    FILM_SUBTITLES_LOADING: "Looking for the film's subtitles…",
                    FILM_SUBTITLES_NONE: 'This film has no subtitles',
                    FILM_SUBTITLES_PICTURES:
                        'This film only has picture subtitles',
                    FILM_SUBTITLES_FAILED:
                        "The film's subtitles could not be read",
                    SUBTITLE_DELAY: 'Subtitle delay',
                    SUBTITLE_DELAY_DECREASE: 'Show subtitles earlier',
                    SUBTITLE_DELAY_INCREASE: 'Show subtitles later',
                    SUBTITLE_DELAY_RESET: 'Reset subtitle delay',
                    SUBTITLE_FRAME_RATE: 'Made for another frame rate',
                    SUBTITLE_FRAME_RATE_FILM: 'No',
                    SUBTITLE_FRAME_RATE_25: '25',
                    SUBTITLE_FRAME_RATE_23976: '23.976',
                    SUBTITLE_FRAME_RATE_HINT: 'Earlier and earlier: 25.',
                    SUBTITLE_DIALOGUE_ONLY: 'Dialogue only',
                    SUBTITLE_SIZE: 'Subtitle size',
                    SUBTITLE_COLOR: 'Subtitle color',
                    SUBTITLE_COLOR_DEFAULT: 'Default',
                    SUBTITLE_COLOR_WHITE: 'White',
                    SUBTITLE_COLOR_YELLOW: 'Yellow',
                    SUBTITLE_COLOR_CYAN: 'Cyan',
                },
            },
        });
        translate.use('en');

        fake = createFakeController();
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.detectChanges();
    });

    it('renders the subtitle chip with zero tracks when external loading exists', () => {
        const chip = () =>
            query('[data-test-id="player-controls-subtitle-chip"]');
        expect(chip()).toBeNull();

        setCapabilities({ externalSubtitles: true });
        fixture.detectChanges();

        expect(chip()).not.toBeNull();
        openSubtitleMenu();
        // No track list entries: no Off row without a selectable track…
        expect(query('.player-settings__option--selected')).toBeNull();
        // …but the load action is present.
        const load = query('[data-test-id="player-controls-load-subtitle"]');
        expect(load).not.toBeNull();
        load?.click();
        expect(fake.commands.addExternalSubtitleFile).toHaveBeenCalledTimes(1);
        fixture.detectChanges();
        // The panel stays open: the loaded file appears as a track in it.
        expect(
            query('[data-test-id="player-controls-load-subtitle"]')
        ).not.toBeNull();
    });

    it('hides the load action, delay, and style sections without the capabilities', () => {
        setCapabilities({ subtitles: true });
        setState({
            subtitleTracks: [{ id: 0, label: 'English', selected: false }],
        });
        fixture.detectChanges();
        openSubtitleMenu();

        expect(
            query('[data-test-id="player-controls-load-subtitle"]')
        ).toBeNull();
        expect(
            query('[data-test-id="player-controls-subtitle-delay"]')
        ).toBeNull();
        expect(
            query('[data-test-id="player-controls-subtitle-style"]')
        ).toBeNull();
    });

    it('steps, displays, and resets the subtitle delay', () => {
        setCapabilities({ subtitles: true, subtitleDelay: true });
        setState({
            subtitleTracks: [{ id: 0, label: 'External', selected: true }],
            subtitlesEnabled: true,
            subtitleDelaySeconds: 0.5,
        });
        fixture.detectChanges();
        openSubtitleMenu();

        const section = query(
            '[data-test-id="player-controls-subtitle-delay"]'
        );
        expect(section).not.toBeNull();
        expect(
            section?.querySelector('.player-settings__delay-value')?.textContent
        ).toContain('+0.5 s');

        (
            section?.querySelector(
                '[aria-label="Show subtitles later"]'
            ) as HTMLButtonElement
        ).click();
        expect(fake.commands.setSubtitleDelay).toHaveBeenCalledWith(0.6);

        (
            section?.querySelector(
                '[aria-label="Show subtitles earlier"]'
            ) as HTMLButtonElement
        ).click();
        expect(fake.commands.setSubtitleDelay).toHaveBeenCalledWith(0.4);

        (
            section?.querySelector(
                '[aria-label="Reset subtitle delay"]'
            ) as HTMLButtonElement
        ).click();
        expect(fake.commands.setSubtitleDelay).toHaveBeenLastCalledWith(0);
        // The menu stays open for repeated adjustment.
        fixture.detectChanges();
        expect(
            query('[data-test-id="player-controls-subtitle-delay"]')
        ).not.toBeNull();
    });

    it('a held button repeats its step, then goes faster; the click of its release is not one more (idea 19)', () => {
        fake.commands.setSubtitleDelay.mockImplementation((seconds) =>
            fake.state.update((state) => ({
                ...state,
                subtitleDelaySeconds: seconds,
            }))
        );
        setCapabilities({ subtitles: true, subtitleDelay: true });
        setState({
            subtitleTracks: [{ id: 0, label: 'External', selected: true }],
            subtitlesEnabled: true,
        });
        fixture.detectChanges();
        openSubtitleMenu();
        const later = query(
            '[aria-label="Show subtitles later"]'
        ) as HTMLButtonElement;
        const send = (type: string, init: MouseEventInit = {}) => {
            const event = new MouseEvent(type, {
                bubbles: true,
                cancelable: true,
                ...init,
            });
            later.dispatchEvent(event);
            return event;
        };
        const delay = () => fake.state().subtitleDelaySeconds;

        jest.useFakeTimers();
        try {
            send('pointerdown');
            jest.advanceTimersByTime(399);
            expect(delay()).toBe(0);
            // A finger held opens no menu over it.
            expect(send('contextmenu').defaultPrevented).toBe(true);
            jest.advanceTimersByTime(1);
            expect(delay()).toBe(0.1);
            // Ten steps of a tenth, then half a second at a time.
            jest.advanceTimersByTime(900);
            expect(delay()).toBe(1);
            jest.advanceTimersByTime(200);
            expect(delay()).toBe(2);
            send('pointerup');
            send('click', { detail: 1 });
            jest.advanceTimersByTime(2000);
            expect(delay()).toBe(2);
            expect(send('contextmenu').defaultPrevented).toBe(false);

            // A short press is one step.
            send('pointerdown');
            jest.advanceTimersByTime(150);
            send('pointerup');
            send('click', { detail: 1 });
            jest.advanceTimersByTime(2000);
            expect(delay()).toBe(2.1);

            // The pointer leaves the button: it stops, no click comes, and
            // the next one, from the keyboard, counts.
            send('pointerdown');
            jest.advanceTimersByTime(400);
            send('pointerleave');
            jest.advanceTimersByTime(2000);
            expect(delay()).toBe(2.2);
            later.click();
            expect(delay()).toBe(2.3);

            // The other mouse buttons hold nothing.
            send('pointerdown', { button: 2 });
            jest.advanceTimersByTime(2000);
            expect(delay()).toBe(2.3);

            // The window loses focus, or the panel closes, while held.
            send('pointerdown');
            jest.advanceTimersByTime(400);
            window.dispatchEvent(new Event('blur'));
            jest.advanceTimersByTime(2000);
            expect(delay()).toBe(2.4);
            send('pointerdown');
            jest.advanceTimersByTime(400);
            fixture.componentInstance.settings.close();
            fixture.detectChanges();
            jest.advanceTimersByTime(2000);
            expect(delay()).toBe(2.5);
            // Nothing keeps ticking behind the closed panel.
            expect(jest.getTimerCount()).toBe(0);
        } finally {
            jest.useRealTimers();
        }
    });

    it('asks what frame rate the loaded file was made for, only while one is shown (idea 19)', () => {
        const rates = () =>
            query('[data-test-id="player-controls-subtitle-frame-rate"]');
        const options = () =>
            Array.from(
                rates()?.querySelectorAll<HTMLButtonElement>('button') ?? []
            );
        const checked = () =>
            options()
                .filter((o) => o.getAttribute('aria-checked') === 'true')
                .map((o) => o.textContent?.trim());
        const shown: Partial<PlayerControlsState> = {
            subtitleTracks: [{ id: 0, label: 'mine.srt', selected: true }],
            subtitlesEnabled: true,
        };
        setCapabilities({ subtitles: true, subtitleDelay: true });
        setState(shown);
        fixture.detectChanges();
        openSubtitleMenu();
        // The film's own lines: their delay, no frame rate.
        expect(rates()).toBeNull();
        fixture.componentInstance.subtitleSettings.setFrameRate('25');
        expect(fake.commands.setSubtitleFrameRate).not.toHaveBeenCalled();

        setState({ ...shown, subtitleFrameRate: 'film' });
        fixture.detectChanges();
        expect(options().map((o) => o.textContent?.trim())).toEqual([
            'No',
            '25',
            '23.976',
        ]);
        expect(checked()).toEqual(['No']);
        const says = (attribute: string) =>
            query(`[id="${rates()?.getAttribute(attribute)}"]`)?.textContent;
        expect(says('aria-labelledby')?.trim()).toBe(
            'Made for another frame rate'
        );
        expect(says('aria-describedby')?.trim()).toBe(
            'Earlier and earlier: 25.'
        );

        const setRate = fake.commands.setSubtitleFrameRate;
        options()[1].click();
        expect(setRate).toHaveBeenLastCalledWith('25');
        options()[2].click();
        expect(setRate).toHaveBeenLastCalledWith('23.976');
        expect(setRate).toHaveBeenCalledTimes(2);
        setState({ ...shown, subtitleFrameRate: '23.976' });
        fixture.detectChanges();
        expect(checked()).toEqual(['23.976']);
    });

    it('offers « Dialogue only » with the delay, and turns it on then off, the size kept, never for pictures (idea 18)', () => {
        const button = () =>
            query(
                '[data-test-id="player-controls-subtitle-dialogue-only"]'
            ) as HTMLButtonElement;
        const subtitles = {
            subtitleTracks: [{ id: 0, label: 'movie.srt', selected: true }],
            subtitlesEnabled: true,
        };
        const size = { sizePercent: 150, color: null };
        // A stream's own track: the app does not hold its lines.
        setCapabilities({ subtitles: true, subtitleStyle: true });
        setState({ ...subtitles, subtitleStyle: size });
        fixture.detectChanges();
        openSubtitleMenu();
        expect(button()).toBeNull();

        setCapabilities({
            subtitles: true,
            subtitleStyle: true,
            subtitleDelay: true,
        });
        fixture.detectChanges();
        expect(button().textContent).toContain('Dialogue only');
        expect(button().getAttribute('aria-pressed')).toBe('false');
        button().click();
        expect(fake.commands.setSubtitleStyle).toHaveBeenLastCalledWith({
            ...size,
            dialogueOnly: true,
        });

        setState({
            ...subtitles,
            subtitleStyle: { ...size, dialogueOnly: true },
        });
        fixture.detectChanges();
        expect(button().getAttribute('aria-pressed')).toBe('true');
        button().click();
        expect(fake.commands.setSubtitleStyle).toHaveBeenLastCalledWith(size);

        // Pictures hold no words to leave out; their delay stays.
        setState({
            subtitleTracks: [
                { id: 0, label: 'French', selected: true, picture: true },
            ],
            subtitlesEnabled: true,
        });
        fixture.detectChanges();
        expect(
            query('[data-test-id="player-controls-subtitle-delay"]')
        ).not.toBeNull();
        expect(button()).toBeNull();
    });

    it('applies size and color presets through setSubtitleStyle', () => {
        setCapabilities({ subtitles: true, subtitleStyle: true });
        setState({
            subtitleTracks: [{ id: 0, label: 'English', selected: true }],
            subtitlesEnabled: true,
        });
        fixture.detectChanges();
        openSubtitleMenu();

        const style = query(
            '[data-test-id="player-controls-subtitle-style"]'
        ) as HTMLElement;
        const chips = Array.from(
            style.querySelectorAll<HTMLButtonElement>(
                '.player-settings__seg-item'
            )
        );
        const largeChip = chips.find((chip) =>
            chip.textContent?.includes('150%')
        );
        largeChip?.click();
        expect(fake.commands.setSubtitleStyle).toHaveBeenCalledWith({
            sizePercent: 150,
            color: null,
        });

        (
            style.querySelector('[aria-label="Yellow"]') as HTMLButtonElement
        ).click();
        expect(fake.commands.setSubtitleStyle).toHaveBeenLastCalledWith({
            sizePercent: 100,
            color: '#ffe94f',
        });
    });

    it('says which subtitles are pictures (idea 17), with no size nor colour while one shows', () => {
        setCapabilities({ subtitles: true, subtitleStyle: true });
        const show = (picture: boolean) => {
            setState({
                subtitleTracks: [
                    { id: 0, label: 'French', selected: !picture },
                    {
                        id: 1,
                        label: 'French',
                        selected: picture,
                        picture: true,
                    },
                ],
                subtitlesEnabled: true,
                filmSubtitleLines: [
                    { id: 2, label: 'German', selected: false, picture: true },
                ],
            });
            fixture.detectChanges();
        };
        show(false);
        openSubtitleMenu();
        const style = () =>
            query('[data-test-id="player-controls-subtitle-style"]');
        expect(
            Array.from(
                query(
                    '[data-test-id="player-settings-subtitles"]'
                )?.querySelectorAll('.player-settings__option span') ?? []
            ).map((name) => name.textContent?.replace(/\s+/g, ' ').trim())
        ).toEqual([
            'Off',
            'French',
            'French · as pictures',
            'German · as pictures',
        ]);
        expect(style()).not.toBeNull();
        show(true);
        expect(style()).toBeNull();
    });

    it('guards the new commands behind their capabilities', () => {
        const component = fixture.componentInstance;
        // Without a subtitle group the panel cannot open, and without the
        // capability the load action is not rendered inside it.
        component.settings.open('subtitles');
        fixture.detectChanges();
        expect(
            query('[data-test-id="player-controls-load-subtitle"]')
        ).toBeNull();
        component.subtitleSettings.adjustDelay(0.5);
        component.subtitleSettings.resetDelay();
        component.subtitleSettings.setSize(150);
        component.subtitleSettings.setColor('#ffffff');

        expect(fake.commands.addExternalSubtitleFile).not.toHaveBeenCalled();
        expect(fake.commands.setSubtitleDelay).not.toHaveBeenCalled();
        expect(fake.commands.setSubtitleStyle).not.toHaveBeenCalled();
    });

    it('clamps stepped delays to the supported window', () => {
        setCapabilities({ subtitles: true, subtitleDelay: true });
        setState({
            subtitleTracks: [{ id: 0, label: 'External', selected: true }],
            subtitleDelaySeconds: 60,
        });
        fixture.detectChanges();

        fixture.componentInstance.subtitleSettings.adjustDelay(0.5);
        expect(fake.commands.setSubtitleDelay).toHaveBeenCalledWith(60);
    });

    describe("the film's own subtitles, asked from the menu (C301 step 2)", () => {
        const filmRow = () =>
            query(
                '[data-test-id="player-controls-film-subtitles"]'
            ) as HTMLButtonElement | null;
        const chip = () =>
            query('[data-test-id="player-controls-subtitle-chip"]');

        it('offers the row on a film with no track, and asks for them once per click', () => {
            setState({ filmSubtitles: 'offer' });
            fixture.detectChanges();

            // The subtitle button shows for the row alone.
            expect(chip()).not.toBeNull();
            openSubtitleMenu();
            expect(filmRow()?.textContent?.trim()).toBe('Film subtitles');
            expect(filmRow()?.disabled).toBe(false);

            filmRow()?.click();
            expect(fake.commands.loadFilmSubtitles).toHaveBeenCalledTimes(1);
            fixture.detectChanges();
            // The panel stays open: the languages come into it.
            expect(filmRow()).not.toBeNull();
        });

        it('shows the search, not clickable, while the relay opens or lists', () => {
            setState({ filmSubtitles: 'loading' });
            fixture.detectChanges();
            openSubtitleMenu();

            expect(filmRow()?.textContent?.trim()).toBe(
                "Looking for the film's subtitles…"
            );
            expect(filmRow()?.disabled).toBe(true);
            // Even called past the disabled button, a search in flight
            // never asks a second time.
            const panel = fixture.debugElement.query(
                By.directive(PlayerSettingsPanelComponent)
            ).componentInstance as PlayerSettingsPanelComponent;
            panel.loadFilmSubtitles();
            expect(fake.commands.loadFilmSubtitles).not.toHaveBeenCalled();
        });

        it('says the film has none — or only picture ones —, with no row to click', () => {
            const said = (which: string) =>
                query(
                    `[data-test-id="player-controls-film-subtitles-${which}"]`
                )?.textContent?.trim();
            setState({ filmSubtitles: 'none' });
            fixture.detectChanges();
            openSubtitleMenu();

            expect(filmRow()).toBeNull();
            expect(said('none')).toBe('This film has no subtitles');

            // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4
            setState({ filmSubtitles: 'pictures' });
            fixture.detectChanges();
            expect(filmRow()).toBeNull();
            expect(said('none')).toBeUndefined();
            expect(said('pictures')).toBe(
                'This film only has picture subtitles'
            );
        });

        it('says a failed read and lets the user ask again', () => {
            setState({ filmSubtitles: 'failed' });
            fixture.detectChanges();
            openSubtitleMenu();

            expect(
                query(
                    '[data-test-id="player-controls-film-subtitles-failed"]'
                )?.textContent?.trim()
            ).toBe("The film's subtitles could not be read");
            filmRow()?.click();
            expect(fake.commands.loadFilmSubtitles).toHaveBeenCalledTimes(1);
        });

        it('shows nothing of it for a channel or a film already relayed', () => {
            setCapabilities({ subtitles: true });
            setState({
                filmSubtitles: null,
                subtitleTracks: [{ id: 0, label: 'English', selected: false }],
            });
            fixture.detectChanges();
            openSubtitleMenu();

            expect(filmRow()).toBeNull();
            expect(
                query('[data-test-id="player-controls-film-subtitles-none"]')
            ).toBeNull();
            setState({ filmSubtitles: null });
            fixture.detectChanges();
            expect(chip()).toBeNull();
        });
    });

    describe("the film's subtitles named at once (3R-TEL-SOUS-TITRES-EMBLEE-F5)", () => {
        const filmRow = () =>
            query(
                '[data-test-id="player-controls-film-subtitles"]'
            ) as HTMLButtonElement | null;
        const linesGroup = () =>
            query('[data-test-id="player-controls-film-subtitle-lines"]');
        const options = () =>
            Array.from(
                linesGroup()?.querySelectorAll<HTMLButtonElement>(
                    '.player-settings__option'
                ) ?? []
            );
        const texts = () => options().map((o) => o.textContent?.trim());
        const checked = () =>
            options()
                .filter((o) =>
                    o.classList.contains('player-settings__option--selected')
                )
                .map((o) => o.textContent?.trim());
        const lines = (selected: number | null = null) => [
            { id: 2, label: 'French', selected: selected === 2 },
            { id: 3, label: 'English', selected: selected === 3 },
        ];

        it('lists them when ⚙ opens, Off checked, with no row to touch first', () => {
            setState({ filmSubtitles: 'offer', filmSubtitleLines: lines() });
            fixture.detectChanges();
            openSubtitleMenu();

            expect(filmRow()).toBeNull();
            expect(texts()).toEqual(['Off', 'French', 'English']);
            expect(checked()).toEqual(['Off']);
            // One check mark, on Off.
            expect(linesGroup()?.querySelectorAll('mat-icon').length).toBe(1);
            expect(options()[0].querySelector('mat-icon')).not.toBeNull();

            options()[2].click();
            expect(fake.commands.chooseFilmSubtitle).toHaveBeenCalledTimes(1);
            expect(fake.commands.chooseFilmSubtitle).toHaveBeenCalledWith(3);
            // One gesture: the film is not sent to the relay just to list.
            expect(fake.commands.loadFilmSubtitles).not.toHaveBeenCalled();
            expect(fake.commands.setSubtitleTrack).not.toHaveBeenCalled();
            fixture.detectChanges();
            // The panel stays open: the chosen one shows checked in it.
            expect(linesGroup()).not.toBeNull();
        });

        it('keeps the chosen one checked while its relay opens, and takes no second choice', () => {
            setState({
                filmSubtitles: 'loading',
                filmSubtitleLines: lines(2),
            });
            fixture.detectChanges();
            openSubtitleMenu();

            expect(texts()).toEqual(['Off', 'French', 'English']);
            expect(checked()).toEqual(['French']);
            expect(filmRow()?.disabled).toBe(true);
            options()[2].click();
            expect(fake.commands.chooseFilmSubtitle).not.toHaveBeenCalled();
        });

        it('after a failed read, lets the user choose again from the lines, without the row', () => {
            setState({ filmSubtitles: 'failed', filmSubtitleLines: lines() });
            fixture.detectChanges();
            openSubtitleMenu();

            expect(filmRow()).toBeNull();
            expect(
                query('[data-test-id="player-controls-film-subtitles-failed"]')
            ).not.toBeNull();
            options()[1].click();
            expect(fake.commands.chooseFilmSubtitle).toHaveBeenCalledWith(2);
        });

        it('lists no line once the film is known to have none', () => {
            setState({ filmSubtitles: 'none', filmSubtitleLines: lines() });
            fixture.detectChanges();
            openSubtitleMenu();

            expect(linesGroup()).toBeNull();
            expect(
                query('[data-test-id="player-controls-film-subtitles-none"]')
            ).not.toBeNull();
        });

        it('keeps the row of before when the PC named no line', () => {
            setState({ filmSubtitles: 'offer', filmSubtitleLines: [] });
            fixture.detectChanges();
            openSubtitleMenu();

            expect(linesGroup()).toBeNull();
            expect(filmRow()?.textContent?.trim()).toBe('Film subtitles');
        });

        it('shows one Off only when a loaded file is listed above them', () => {
            setCapabilities({ subtitles: true });
            setState({
                filmSubtitles: 'offer',
                subtitleTracks: [{ id: 0, label: 'External', selected: true }],
                subtitlesEnabled: true,
                filmSubtitleLines: lines(),
            });
            fixture.detectChanges();
            openSubtitleMenu();

            expect(texts()).toEqual(['French', 'English']);
            expect(checked()).toEqual([]);
            const offs = Array.from(
                fixture.nativeElement.querySelectorAll(
                    '.player-settings__option--default'
                ) as NodeListOf<HTMLElement>
            );
            expect(offs.length).toBe(1);
        });
    });
});
