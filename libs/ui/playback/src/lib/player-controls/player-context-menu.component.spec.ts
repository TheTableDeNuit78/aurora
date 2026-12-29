import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatMenuTrigger } from '@angular/material/menu';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import { PlayerControlsComponent } from './player-controls.component';
import type {
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
} from './player-controls.model';

// Idea 34: « clic droit sur l'image : langue, sous-titres, vitesse, format,
// épisode suivant, plein écran, là où est ta souris ». In the real player
// controls: what they give the menu is part of it.
describe('the right-click menu of the player', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let component: PlayerControlsComponent;
    let surface: HTMLElement;
    let picture: HTMLElement;
    let capabilities: WritableSignal<PlayerControlsCapabilities>;
    let state: WritableSignal<PlayerControlsState>;
    let commands: jest.Mocked<PlayerControlsCommands>;
    let fullscreenElement: Element | null;

    const panels = () => [
        ...document.querySelectorAll<HTMLElement>('.mat-mdc-menu-panel'),
    ];
    const rows = (panel: HTMLElement = panels()[0]) => [
        ...panel.querySelectorAll<HTMLButtonElement>('[mat-menu-item]'),
    ];
    const words = (row: Element) =>
        [...row.querySelectorAll('.mat-mdc-menu-item-text > span')]
            .map((word) => word.textContent?.trim())
            .join(' | ');
    const row = (id: string) =>
        document.querySelector<HTMLButtonElement>(
            `[data-test-id="player-context-${id}"]`
        );
    const veil = () =>
        document.querySelector<HTMLElement>('.cdk-overlay-backdrop');
    const place = () => {
        const { left, top } = fixture.nativeElement.querySelector(
            '.player-context-menu__anchor'
        ).style;
        return [left, top];
    };

    const rightClick = (
        on: Element,
        at: MouseEventInit & { pointerType?: string } = {}
    ) => {
        const event = new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: 300,
            clientY: 200,
            ...at,
        });
        Object.assign(event, { pointerType: at.pointerType ?? 'mouse' });
        on.dispatchEvent(event);
        fixture.detectChanges();
        return event.defaultPrevented;
    };
    const click = (on: HTMLElement | null) => {
        on?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        on?.click();
        fixture.detectChanges();
    };

    const create = () => {
        fixture = TestBed.createComponent(PlayerControlsComponent);
        component = fixture.componentInstance;
        // As the player holds them: the controls lie over the picture.
        surface.append(fixture.nativeElement);
        fixture.componentRef.setInput('controller', {
            capabilities,
            state,
            commands,
        });
        fixture.componentRef.setInput('playerSurface', surface);
        fixture.detectChanges();
    };

    beforeEach(async () => {
        localStorage.clear();
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            EMBEDDED_MPV: {
                PLAYER: { PLAYBACK_SPEED: 'Speed', NEXT_EPISODE: 'Next' },
            },
        });
        translate.use('en');

        fullscreenElement = null;
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: () => fullscreenElement,
        });
        surface = document.createElement('div');
        picture = surface.appendChild(document.createElement('video'));
        document.body.append(surface);
        const enter = async () => {
            fullscreenElement = surface;
            document.dispatchEvent(new Event('fullscreenchange'));
        };
        Object.assign(surface, { requestFullscreen: enter });
        Object.assign(document, { exitFullscreen: jest.fn() });

        capabilities = signal({
            ...DEFAULT_PLAYER_CAPABILITIES,
            playbackSpeed: true,
            fullscreen: true,
            seriesNavigation: true,
        });
        state = signal({
            ...createEmptyControlsState(),
            status: 'playing',
            canNextEpisode: true,
            speedPresets: [
                { value: 1, label: '1×' },
                { value: 1.5, label: '1.5×' },
            ],
        });
        commands = {
            togglePlay: jest.fn(),
            seekTo: jest.fn(),
            seekBy: jest.fn(),
            setVolume: jest.fn(),
            setAudioTrack: jest.fn(),
            setSubtitleTrack: jest.fn(),
            addExternalSubtitleFile: jest.fn(),
            listFilmTracks: jest.fn(),
            setSubtitleDelay: jest.fn(),
            setSubtitleStyle: jest.fn(),
            setQualityLevel: jest.fn(),
            setPlaybackSpeed: jest.fn(),
            setAspectRatio: jest.fn(),
            togglePictureInPicture: jest.fn(),
        };
        create();
    });

    afterEach(() => {
        fixture.destroy();
        surface.remove();
        Reflect.deleteProperty(document, 'fullscreenElement');
        Reflect.deleteProperty(document, 'exitFullscreen');
        Reflect.deleteProperty(document, 'elementsFromPoint');
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('tells the subtitles that are pictures from the ones that are words', () => {
        capabilities.update((can) => ({ ...can, subtitles: true }));
        state.update((now) => ({
            ...now,
            subtitlesEnabled: true,
            subtitleTracks: [
                { id: 1, label: 'Français', selected: false },
                { id: 2, label: 'Français', selected: true, picture: true },
            ],
        }));
        const read = (on: Element | null) =>
            on && words(on).replace(/\s+/g, ' ');
        const asPictures = 'Français · EMBEDDED_MPV.PLAYER.SUBTITLES_PICTURE';

        rightClick(picture);
        expect(read(row('subtitles'))).toBe(
            `EMBEDDED_MPV.PLAYER.SUBTITLES | ${asPictures}`
        );
        click(row('subtitles'));
        expect(rows(panels()[1]).map(read)).toEqual([
            'EMBEDDED_MPV.PLAYER.SUBTITLES_OFF',
            'Français',
            asPictures,
        ]);
    });

    it('opens at the pointer, and a choice made there closes it', () => {
        jest.spyOn(
            fixture.nativeElement,
            'getBoundingClientRect'
        ).mockReturnValue({ left: 100, top: 50 } as DOMRect);
        expect(document.querySelector('mat-menu')).toBeNull();

        expect(rightClick(picture)).toBe(true);
        expect(rows().map(words)).toEqual([
            'Speed | 1×',
            'Next',
            'EMBEDDED_MPV.PLAYER.ENTER_FULLSCREEN',
        ]);
        // In the player, which starts at 100, 50.
        expect(place()).toEqual(['200px', '150px']);
        expect(commands.listFilmTracks).toHaveBeenCalledTimes(1);

        click(row('speed'));
        const choices = rows(panels()[1]);
        expect(choices.map((choice) => choice.getAttribute('role'))).toEqual([
            'menuitemradio',
            'menuitemradio',
        ]);
        expect(
            choices.map((choice) => choice.getAttribute('aria-checked'))
        ).toEqual(['true', 'false']);
        // The press on a row is a press out of the player: it closes ⚙ and
        // the volume, never the menu it is made in.
        expect(component.menus.contextOpen()).toBe(true);
        click(choices[1]);
        expect(commands.setPlaybackSpeed).toHaveBeenCalledWith(1.5);
        expect(panels()).toEqual([]);
        expect(component.anyMenuOpen()).toBe(false);
    });

    // C83 B: each edge, and the margins, are held by the card's menu
    // (`catalog-card-menu.component.spec.ts`), on the same code.
    it('stays at the pointer in the corner of the window, slid up and left just enough', async () => {
        const [x, y] = [window.innerWidth - 30, window.innerHeight - 20];
        const native = Element.prototype.getBoundingClientRect;
        jest.spyOn(
            Element.prototype,
            'getBoundingClientRect'
        ).mockImplementation(function (this: Element) {
            if (this === fixture.nativeElement) {
                return new DOMRect(100, 50, 800, 600);
            }
            // Where Material puts it there: before and above the pointer.
            return this.classList.contains('cdk-overlay-pane')
                ? new DOMRect(x - 230, y - 120, 230, 120)
                : native.call(this);
        });
        const placedAgain = jest.spyOn(
            MatMenuTrigger.prototype,
            'updatePosition'
        );
        rightClick(picture, { clientX: x, clientY: y });
        await fixture.whenStable();

        // In the player, which starts at 100, 50.
        expect(place()).toEqual([
            `${window.innerWidth - 20 - 100}px`,
            `${window.innerHeight - 4 - 50}px`,
        ]);
        expect(placedAgain).toHaveBeenCalledTimes(1);
        // Still the same menu, on screen.
        expect(panels()).toHaveLength(1);
    });

    it('keeps the controls on screen while it is open, and closes ⚙', () => {
        jest.useFakeTimers();
        component.settings.open();
        rightClick(picture);
        expect(component.settings.isOpen()).toBe(false);
        jest.advanceTimersByTime(60_000);
        expect(component.controlsAreVisible()).toBe(true);

        // The click that closes it is the veil's: the film goes on.
        click(veil());
        expect(panels()).toEqual([]);
        expect(commands.togglePlay).not.toHaveBeenCalled();
        jest.advanceTimersByTime(60_000);
        expect(component.controlsAreVisible()).toBe(false);

        // Escape closes it too, and gives the dock back its rest.
        rightClick(picture);
        jest.advanceTimersByTime(60_000);
        panels()[0].dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Escape',
                keyCode: 27,
                bubbles: true,
                cancelable: true,
            })
        );
        fixture.detectChanges();
        expect(panels()).toEqual([]);
        jest.advanceTimersByTime(60_000);
        expect(component.controlsAreVisible()).toBe(false);
    });

    it('goes where the next right-click is; off the picture, that one closes it', () => {
        rightClick(picture);
        const first = panels()[0];
        const under = (...elements: Element[]) =>
            Object.assign(document, {
                elementsFromPoint: () => [veil(), ...elements],
            });

        under(picture, surface);
        expect(rightClick(veil() as Element, { clientX: 40 })).toBe(true);
        expect(place()).toEqual(['40px', '200px']);
        expect(panels()).toHaveLength(1);
        // A new one: Material would leave the first at its old place.
        expect(panels()[0]).not.toBe(first);

        // On the menu itself: nothing.
        expect(rightClick(rows()[0], { clientX: 60 })).toBe(true);
        expect(place()).toEqual(['40px', '200px']);

        under(document.body);
        expect(rightClick(veil() as Element)).toBe(true);
        expect(panels()).toEqual([]);
        expect(component.menus.contextOpen()).toBe(false);
    });

    it('is on the picture only, for a mouse, and never empty', () => {
        const button = surface.appendChild(document.createElement('button'));
        const dock = fixture.nativeElement.querySelector(
            '.player-controls__bar'
        );
        expect(rightClick(dock)).toBe(false);
        expect(rightClick(button)).toBe(false);
        expect(rightClick(document.body)).toBe(false);
        expect(rightClick(picture, { pointerType: 'touch' })).toBe(false);
        // Taken already: the lock of a phone's player swallows it.
        const swallow = (event: Event) => event.preventDefault();
        picture.addEventListener('contextmenu', swallow);
        rightClick(picture);
        picture.removeEventListener('contextmenu', swallow);

        capabilities.set({ ...DEFAULT_PLAYER_CAPABILITIES });
        fixture.detectChanges();
        expect(rightClick(picture)).toBe(false);
        expect(panels()).toEqual([]);
    });

    it('is not there on a phone', () => {
        fixture.destroy();
        const real = window.matchMedia;
        window.matchMedia = ((query: string) => ({
            matches: query.includes('hover: none'),
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        })) as unknown as typeof window.matchMedia;
        create();
        expect(rightClick(picture)).toBe(false);
        window.matchMedia = real;
        expect(panels()).toEqual([]);
    });

    it('goes to the next episode, greyed when there is none or while one loads', () => {
        const asked = jest.fn();
        component.nextEpisodeRequested.subscribe(asked);
        rightClick(picture);
        click(row('next-episode'));
        expect(asked).toHaveBeenCalledTimes(1);

        rightClick(picture);
        expect(row('next-episode')?.disabled).toBe(false);
        state.update((now) => ({ ...now, canNextEpisode: false }));
        fixture.detectChanges();
        expect(row('next-episode')?.disabled).toBe(true);
        state.update((now) => ({
            ...now,
            canNextEpisode: true,
            status: 'loading',
        }));
        fixture.detectChanges();
        expect(row('next-episode')?.disabled).toBe(true);
    });

    it('goes to full screen and back, and closes when the screen changes by itself', async () => {
        rightClick(picture);
        click(row('fullscreen'));
        await fixture.whenStable();
        fixture.detectChanges();
        expect(component.isFullscreen()).toBe(true);

        rightClick(picture);
        expect(words(row('fullscreen') as Element)).toBe(
            'EMBEDDED_MPV.PLAYER.EXIT_FULLSCREEN'
        );
        fullscreenElement = null;
        document.dispatchEvent(new Event('fullscreenchange'));
        fixture.detectChanges();
        expect(panels()).toEqual([]);
    });

    it('goes with the controls: the player is not held open behind an error', () => {
        rightClick(picture);
        fixture.componentRef.setInput('showControls', false);
        fixture.detectChanges();
        expect(panels()).toEqual([]);
        expect(component.anyMenuOpen()).toBe(false);
    });
});
